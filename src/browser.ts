// Runs inside the page (page.evaluate(install)). Must stay self-contained: no imports, no outer references.
// The live page is never resized: layout is measured in a mirror, a script-free copy of the document in a hidden
// iframe as wide as the printed page. The plan is then applied to the live DOM, and every live change is logged
// with its inverse so the page can be returned exactly as it was.

export interface BrowserPenalties {
  line: number;
  orphan: number;
  widow: number;
  hyphen: number;
  row: number;
  fewRows: number;
  avoid: number;
}

export interface MeasureOptions {
  root: string;
  atomic: string;
  capacity: number;
  penalties: BrowserPenalties;
  // Floating figures: the selector, and the anchor each one belongs after, a selector in which {name} stands for the
  // figure's attribute of that name (without one, the figure's own place in the source).
  floats?: { selector: string; anchor?: string };
}

// A language's ties rules (TIE_RULES in index.ts).
export interface TieRule {
  letters: string;
  // Also initials, enumeration marks and numbers before words or units.
  more?: boolean;
  // Words that keep the next word on their line (titles, reference abbreviations), in lower case.
  after?: string[];
  // Words that stay on the line of the word before them.
  before?: string[];
}

export interface MeasuredUnit {
  h: number;
  hb: number;
  brk: number;
  forced: boolean;
  repeat: number;
  tail: number;
  kind: 'line' | 'row' | 'block';
  text: string;
  band?: number;
  cols?: number;
  // Units of one paragraph or one table share a group.
  group: number;
  // On the first unit: the height above it on the first page.
  above?: number;
  // A floating figure, and the unit it belongs after (-1 before the first).
  float?: boolean;
  anchor?: number;
  heading?: boolean;
  // An element spanning all columns: as a figure it can stand anywhere in its multi-column box.
  spans?: boolean;
  // The part of brk for a heading left with less than three lines under it above the break (see Unit.lead).
  lead?: number;
}

export function install(): void {
  if ((window as any).__bw) {
    return;
  }
  const SHY = '­';
  const BLOCKISH = new Set(['block', 'list-item', 'table', 'flex', 'grid', 'flow-root']);
  const FORCED = new Set(['page', 'always', 'left', 'right', 'recto', 'verso']);
  const AVOID = new Set(['avoid', 'avoid-page']);

  // stop: the element a split stops at (the multi-column box or the table cell the unit sits in).
  type Ref = (
    | { kind: 'block'; el: Element }
    | { kind: 'row'; el: Element }
    | { kind: 'line'; el: Element; x: number; y: number }
  ) & { stop?: Element };

  interface Mirror {
    frame: HTMLIFrameElement;
    doc: Document;
    win: Window;
    live: Map<Node, Node>;
    copy: Map<Node, Node>;
    margins: Map<HTMLElement, [number, number, string, string]> | null;
    narrow: Map<Element, number> | null;
    floated: boolean;
  }

  const state: { refs: Ref[]; heads: Map<Element, string>; mirror: Mirror | null; root: string } = {
    refs: [],
    heads: new Map(),
    mirror: null,
    root: 'body',
  };

  const log: (() => void)[] = [];
  let mark = 0;
  let scroll = [0, 0];
  // Undone by restoring the attribute text itself: setting a property back would rewrite it ("height:50px" becomes
  // "height: 50px;").
  const css = (el: Element, prop: string, value: string) => {
    const old = el.getAttribute('style');
    log.push(() => {
      // Chromium writes a changed inline style back to the attribute lazily, so it is read first: otherwise the
      // pending write brings back an empty style="" after the removal.
      el.getAttribute('style');
      if (old === null) {
        el.removeAttribute('style');
      } else {
        el.setAttribute('style', old);
      }
    });
    (el as HTMLElement).style.setProperty(prop, value, 'important');
  };
  const setText = (node: Text, data: string) => {
    const old = node.data;
    log.push(() => {
      node.data = old;
    });
    node.data = data;
  };
  const setAttr = (el: Element, name: string, value: string) => {
    const old = el.getAttribute(name);
    log.push(() => (old === null ? el.removeAttribute(name) : el.setAttribute(name, old)));
    el.setAttribute(name, value);
  };

  const liveOf = <T extends Node>(n: T): T => (state.mirror?.live.get(n) as T) ?? n;
  const short = (s: string) => s.replace(/­/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);

  // A sheet's rules as text for the mirror. Relative url()s resolve against the sheet, not the document, so they
  // are made absolute, and @import rules are replaced by the imported rules.
  const absolute = (text: string, base: string) =>
    text.replace(/url\((['"]?)(?!data:|[a-z][a-z0-9+.-]*:|#)([^'")]+)\1\)/gi, (m, q, u) => {
      try {
        return `url("${new URL(u, base).href}")`;
      } catch {
        return m;
      }
    });

  function serialize(sheet: CSSStyleSheet): string {
    const base = sheet.href ?? document.baseURI;
    return [...sheet.cssRules]
      .map(r => {
        if (r instanceof CSSImportRule) {
          try {
            const inner = serialize(r.styleSheet!);
            return r.media.mediaText ? `@media ${r.media.mediaText} { ${inner} }` : inner;
          } catch {
            return absolute(r.cssText, base);
          }
        }
        return absolute(r.cssText, base);
      })
      .join('\n');
  }

  async function mirror(width: number, height: number) {
    dropMirror();
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = `position:absolute;left:-100000px;top:0;width:${width}px;height:${height}px;border:0;visibility:hidden;`;
    document.documentElement.appendChild(frame);
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    doc.open();
    doc.write(document.compatMode === 'CSS1Compat' ? '<!doctype html><html></html>' : '<html></html>');
    doc.close();
    const clone = doc.importNode(document.documentElement, true);
    doc.replaceChild(clone, doc.documentElement);
    const live = new Map<Node, Node>();
    const copy = new Map<Node, Node>();
    const pair = (a: Node, b: Node) => {
      live.set(b, a);
      copy.set(a, b);
      for (let x = a.firstChild, y = b.firstChild; x && y; x = x.nextSibling, y = y.nextSibling) {
        pair(x, y);
      }
    };
    pair(document.documentElement, clone);
    copy.get(frame)?.parentNode?.removeChild(copy.get(frame)!);
    for (const s of clone.querySelectorAll('script')) {
      s.remove();
    }
    // Embedded frames keep their box but load nothing: their content is not part of the parent's layout.
    for (const f of clone.querySelectorAll('iframe')) {
      f.removeAttribute('src');
      f.removeAttribute('srcdoc');
    }
    const head = clone.querySelector('head') ?? clone;
    const base = doc.createElement('base');
    base.href = document.baseURI;
    head.prepend(base);
    // Stylesheets: copy what the CSSOM holds (rules added with insertRule never appear in the markup).
    const waits: Promise<unknown>[] = [];
    for (const sheet of [...document.styleSheets]) {
      const owner = sheet.ownerNode;
      const twin = owner && copy.get(owner);
      if (!twin) {
        continue;
      }
      let text: string | null = null;
      try {
        text = serialize(sheet as CSSStyleSheet);
      } catch {
        text = null;
      }
      if (text === null) {
        if ((twin as Element).tagName === 'LINK') {
          waits.push(new Promise(res => {
            (twin as HTMLLinkElement).addEventListener('load', res, { once: true });
            (twin as HTMLLinkElement).addEventListener('error', res, { once: true });
            setTimeout(res, 3000);
          }));
        }
        continue;
      }
      const style = doc.createElement('style');
      if (sheet.media.mediaText) {
        style.media = sheet.media.mediaText;
      }
      style.textContent = text;
      (twin as Element).replaceWith(style);
    }
    const adopted = (document as any).adoptedStyleSheets as CSSStyleSheet[] | undefined;
    if (adopted?.length) {
      const style = doc.createElement('style');
      style.textContent = adopted.map(serialize).join('\n');
      head.appendChild(style);
    }
    for (const [a, b] of copy) {
      if (a.nodeType !== Node.ELEMENT_NODE) {
        continue;
      }
      const el = a as any;
      const twin = b as any;
      if (el.shadowRoot && !twin.shadowRoot) {
        const root = twin.attachShadow({ mode: 'open' });
        root.innerHTML = el.shadowRoot.innerHTML;
        const sheets = (el.shadowRoot.adoptedStyleSheets ?? []) as CSSStyleSheet[];
        if (sheets.length) {
          const style = doc.createElement('style');
          style.textContent = sheets.map(serialize).join('\n');
          root.appendChild(style);
        }
      }
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
        twin.value = el.value;
        if ('checked' in el) {
          twin.checked = el.checked;
        }
      }
      // Images print as they are on the live page: a lazy image that never loaded prints as an empty box.
      if (el.tagName === 'IMG') {
        if (el.complete && el.naturalWidth > 0) {
          twin.loading = 'eager';
          waits.push(twin.decode().catch(() => undefined));
        } else {
          twin.removeAttribute('src');
          twin.removeAttribute('srcset');
        }
      }
    }
    await Promise.all(waits);
    await doc.fonts.ready;
    state.mirror = { frame, doc, win, live, copy, margins: null, narrow: null, floated: false };
    return doc.documentElement.scrollWidth;
  }

  function dropMirror() {
    state.mirror?.frame.remove();
    state.mirror = null;
  }

  // The mirror stays in the document between measurements and is taken out of layout while the page prints.
  function hideMirror(hidden: boolean) {
    state.mirror?.frame.style.setProperty('display', hidden ? 'none' : 'block', 'important');
  }

  // Text that prints: anything but the white space that collapses (a no-break space prints a line).
  const INK = /[^ \t\n\r\f]/;
  // Elements that print without text: controls, rules and line breaks always, an image or a frame only when it has a
  // size (a 0x0 tracking image prints nothing).
  const PRINTS = 'input, textarea, select, button, hr, br, math';
  const REPLACED = 'img, svg, video, canvas, iframe, object, embed';
  const prints = (el: Element) => el.matches(PRINTS) || !!el.querySelector(PRINTS)
    || [...(el.matches(REPLACED) ? [el] : []), ...el.querySelectorAll(REPLACED)].some(r => {
      const b = r.getBoundingClientRect();
      return b.width > 0 && b.height > 0;
    });

  // Whether a node beside blocks shows anything: an empty inline element (an anchor before a heading,
  // <a name="x"></a>) makes no line of its own.
  const shows = (n: Node) => (n.nodeType === Node.TEXT_NODE ? INK.test((n as Text).data)
    : INK.test(n.textContent ?? '') || prints(n as Element) || (n as Element).getBoundingClientRect().width > 0);

  // An element that prints nothing: no text, nothing replaced (an image, a rule, a control), and no height unless it
  // is inline. The text is checked first: a style or size read after the live page changed lays it out again.
  // An element that forces a break (a page divider) is not empty: it is where a page ends.
  const empty = (el: Element) => {
    if (INK.test(el.textContent ?? '') || prints(el)) {
      return false;
    }
    const s = getComputedStyle(el);
    if (s.breakBefore !== 'auto' || s.breakAfter !== 'auto') {
      return false;
    }
    return s.display === 'inline' ? !shows(el) : el.getBoundingClientRect().height === 0;
  };

  // Lines of an element's content, or of a run of nodes (text and inline elements beside blocks).
  function lineBoxes(doc: Document, target: Element | Node[]): { top: number; bottom: number; x: number; hyphen: boolean }[] {
    const range = doc.createRange();
    if (Array.isArray(target)) {
      range.setStartBefore(target[0]);
      range.setEndAfter(target[target.length - 1]);
    } else {
      range.selectNodeContents(target);
    }
    const rects = [...range.getClientRects()].filter(r => r.width > 0 || r.height > 0).sort((a, b) => a.top - b.top);
    const lines: { top: number; bottom: number; x: number; hyphen: boolean }[] = [];
    for (const r of rects) {
      const last = lines[lines.length - 1];
      if (last && r.top < last.bottom - 1) {
        last.bottom = Math.max(last.bottom, r.bottom);
        last.x = Math.min(last.x, r.left);
      } else {
        lines.push({ top: r.top, bottom: r.bottom, x: r.left, hyphen: false });
      }
    }
    const texts: Text[] = [];
    for (const n of Array.isArray(target) ? target : [target]) {
      if (n.nodeType === Node.TEXT_NODE) {
        texts.push(n as Text);
        continue;
      }
      const walker = doc.createTreeWalker(n, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
        texts.push(t);
      }
    }
    for (const node of texts) {
      for (let i = node.data.indexOf(SHY); i >= 0; i = node.data.indexOf(SHY, i + 1)) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = [...range.getClientRects()].find(q => q.width > 0.5);
        const line = r && lines.find(l => r.top >= l.top - 1 && r.top < l.bottom);
        if (line) {
          line.hyphen = true;
        }
      }
    }
    return lines;
  }

  // Multi-column boxes are measured as one column of the column width: the box keeps its width, its right padding
  // takes up the other columns, and elements that span all columns reach back over it with a negative margin. Lines
  // then wrap as in the columns and units stack in reading order. A box inside another one stays whole.
  function narrow(root: Element): Map<Element, number> {
    const m = state.mirror!;
    if (m.narrow) {
      return m.narrow;
    }
    const cs = (el: Element) => m.win.getComputedStyle(el);
    const found = new Map<Element, number>();
    const rules: string[] = [];
    for (const el of root.querySelectorAll('*')) {
      const s = cs(el);
      if (s.display === 'none' || (s.columnCount === 'auto' && s.columnWidth === 'auto') || [...found.keys()].some(o => o.contains(el))) {
        continue;
      }
      const width = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      const gap = s.columnGap === 'normal' ? parseFloat(s.fontSize) : parseFloat(s.columnGap);
      let n = s.columnCount === 'auto' ? Infinity : parseInt(s.columnCount);
      if (s.columnWidth !== 'auto') {
        n = Math.min(n, Math.max(1, Math.floor((width + gap) / (parseFloat(s.columnWidth) + gap))));
      }
      if (!(n > 1) || !BLOCKISH.has(s.display)) {
        continue;
      }
      const extra = width - (width - (n - 1) * gap) / n;
      const id = found.size;
      el.setAttribute('data-bw-mc', String(id));
      rules.push(`[data-bw-mc="${id}"] { column-count: auto !important; column-width: auto !important; padding-right: ${parseFloat(s.paddingRight) + extra}px !important; }`);
      let k = 0;
      for (const span of el.querySelectorAll('*')) {
        const ss = cs(span);
        if (ss.columnSpan === 'all' && ss.display !== 'none') {
          span.setAttribute('data-bw-span', `${id}-${k}`);
          rules.push(`[data-bw-span="${id}-${k++}"] { margin-right: ${parseFloat(ss.marginRight) - extra}px !important; }`);
        }
      }
      found.set(el, n);
    }
    if (rules.length) {
      const style = m.doc.createElement('style');
      style.textContent = rules.join('\n');
      (m.doc.head ?? m.doc.documentElement).appendChild(style);
    }
    m.narrow = found;
    return found;
  }

  // The anchor of a figure, as a block a figure can follow: the table for anything inside one, the nearest block
  // otherwise.
  function anchorOf(doc: Document, el: Element, template: string): Element | null {
    const selector = template.replace(/\{([\w-]+)\}/g, (_, name) => CSS.escape(el.getAttribute(name) ?? ''));
    let anchor: Element | null = null;
    try {
      anchor = [...doc.querySelectorAll(selector)].filter(a => a.checkVisibility()).pop() ?? null;
    } catch {
      return null;
    }
    if (!anchor) {
      return null;
    }
    const win = doc.defaultView!;
    // A table around the anchor, unless it holds the figure too (a layout table around the whole document).
    const table = anchor.closest('table');
    if (table && !table.contains(el)) {
      return table;
    }
    for (let a: Element | null = anchor; a && a !== doc.body; a = a.parentElement) {
      if (BLOCKISH.has(win.getComputedStyle(a).display) || win.getComputedStyle(a).display === 'flex' || win.getComputedStyle(a).display === 'grid') {
        return a;
      }
    }
    return anchor;
  }

  // In the mirror, every figure with an anchor moves right after it before anything is measured, so it is measured
  // where it will stand: CSS can size it by its place (a figure that spans the columns only where the source has it).
  function relocate(root: Element, selector: string, template: string) {
    const m = state.mirror!;
    anchors.clear();
    // Figures sharing an anchor keep their source order: each follows the one moved there before it.
    const last = new Map<Element, Element>();
    for (const el of [...root.querySelectorAll(selector)]) {
      const anchor = anchorOf(m.doc, el, template);
      if (anchor && anchor !== el && !anchor.contains(el) && !el.contains(anchor)) {
        (last.get(anchor) ?? anchor).after(el);
        last.set(anchor, el);
        anchors.set(el, anchor);
      }
    }
  }

  // Figures moved in the mirror and the anchor each now follows.
  const anchors = new Map<Element, Element>();

  function measure(opts: MeasureOptions): MeasuredUnit[] {
    const m = state.mirror!;
    const { doc, win } = m;
    const cs = (el: Element) => win.getComputedStyle(el);
    if (opts.floats?.anchor && !m.floated) {
      relocate(doc.querySelector(opts.root) ?? doc.body, opts.floats.selector, opts.floats.anchor);
      m.floated = true;
    }
    const columnBoxes = narrow(doc.querySelector(opts.root) ?? doc.body);
    // Where the walk is: the band of a multi-column box (null outside one and inside a spanning element), the element
    // a split stops at, and the repeated table header and footer around a table cell taller than a page.
    let band: { id: number; n: number } | null = null;
    let stop: Element | undefined;
    let repeatAround = 0;
    let tailAround = 0;
    let bands = 0;
    const visible = (el: Element) => {
      const s = cs(el);
      return s.display !== 'none' && s.position !== 'absolute' && s.position !== 'fixed';
    };
    const hasBlockChildren = (el: Element) => [...el.children].some(c => visible(c) && BLOCKISH.has(cs(c).display));
    // Children one under another in source order (a grid can place a caption that comes first under the rest).
    const stacked = (el: Element) => {
      const boxes = [...el.children].filter(visible).map(c => c.getBoundingClientRect()).filter(r => r.height > 0);
      return boxes.every((r, i) => i === 0 || r.top >= boxes[i - 1].bottom - 1);
    };
    const docTop = (r: DOMRect) => r.top + win.scrollY;
    const root = doc.querySelector(opts.root) ?? doc.body;
    state.refs = [];
    state.heads = new Map();
    const p = opts.penalties;
    const units: (MeasuredUnit & { top: number; bottom: number })[] = [];
    let pending = 0;
    // Polish rules (Nowacki, GUST 1995, after BN-65/7440-03): a heading at the foot of a column needs at least three
    // lines of text under it. A break with less than that between the first unit after the heading and itself costs
    // as an orphan does (lead). lead: that first unit's index, -1 when no heading is open.
    let lead = -1;
    const rootStyle = win.getComputedStyle(root);
    const lineHeight = parseFloat(rootStyle.lineHeight) || (parseFloat(rootStyle.fontSize) || 16) * 1.2;
    let forcedNext = false;

    let groups = 0;
    let groupOf: Element | null = null;
    const floated: [number, Element][] = [];
    const push = (u: Omit<MeasuredUnit, 'h' | 'hb' | 'forced' | 'group'> & { top: number; bottom: number }, ref: Ref) => {
      const owner = ref.kind === 'row' ? ref.el.closest('table') : ref.el;
      if (ref.kind === 'block' || owner !== groupOf) {
        groups++;
      }
      groupOf = owner;
      let orphaned = 0;
      if (lead >= 0 && units.length > lead) {
        if (u.top - units[lead].top < 3 * lineHeight - 1) {
          orphaned = p.orphan;
        } else {
          lead = -1;
        }
      }
      units.push({ ...u, repeat: u.repeat || repeatAround, tail: u.tail || tailAround, brk: u.brk + pending + orphaned, forced: forcedNext, h: 0, hb: 0,
        group: groups, ...(band ? { band: band.id, cols: band.n } : {}), ...(orphaned ? { lead: orphaned } : {}) });
      state.refs.push({ ...ref, stop });
      pending = 0;
      forcedNext = false;
    };
    const block = (el: Element) => {
      const box = el.getBoundingClientRect();
      push({ top: docTop(box), bottom: docTop(box) + box.height, brk: 0, repeat: 0, tail: 0, kind: 'block', text: short(el.textContent ?? ''),
        ...(/^H[1-6]$/.test(el.tagName) ? { heading: true } : {}) }, { kind: 'block', el });
    };

    const textLeaf = (el: Element) => {
      const s = cs(el);
      const box = el.getBoundingClientRect();
      const lines = lineBoxes(doc, el);
      if (lines.length <= 1) {
        block(el);
        return;
      }
      const orphans = parseInt(s.orphans) || 2;
      const widows = parseInt(s.widows) || 2;
      lines.forEach((line, k) => {
        let brk = 0;
        if (k > 0) {
          brk = p.line;
          if (k < orphans) {
            brk += p.orphan;
          }
          if (lines.length - k < widows) {
            brk += p.widow;
          }
          if (lines[k - 1].hyphen) {
            brk += p.hyphen;
          }
        }
        const top = k === 0 ? docTop(box) : line.top + win.scrollY;
        const bottom = k === lines.length - 1 ? docTop(box) + box.height : line.bottom + win.scrollY;
        push({ top, bottom, brk, repeat: 0, tail: 0, kind: 'line', text: k === 0 ? short(el.textContent ?? '') : '' },
          { kind: 'line', el, x: Math.max(line.x, box.left) + 1, y: (line.top + line.bottom) / 2 + win.scrollY });
      });
    };

    // Text and inline elements beside blocks (an anonymous block: "<div>text<p>..</p></div>", an item with a nested
    // list) are lines like a paragraph's; a page start among them splits the text where the line begins.
    const anonymous = (el: Element, run: Node[]) => {
      const s = cs(el);
      const lines = lineBoxes(doc, run);
      const orphans = parseInt(s.orphans) || 2;
      const widows = parseInt(s.widows) || 2;
      const text = short(run.map(n => n.textContent ?? '').join(''));
      lines.forEach((line, k) => {
        let brk = 0;
        if (k > 0) {
          brk = p.line + (k < orphans ? p.orphan : 0) + (lines.length - k < widows ? p.widow : 0) + (lines[k - 1].hyphen ? p.hyphen : 0);
        }
        push({ top: line.top + win.scrollY, bottom: line.bottom + win.scrollY, brk, repeat: 0, tail: 0, kind: 'line', text: k === 0 ? text : '' },
          { kind: 'line', el, x: line.x + 1, y: (line.top + line.bottom) / 2 + win.scrollY });
      });
    };

    const table = (el: HTMLTableElement) => {
      const box = el.getBoundingClientRect();
      // A page starting at a row in a column would need the table split around a spanning break: it stays whole.
      if (band) {
        block(el);
        return;
      }
      const head = el.tHead;
      const foot = el.tFoot;
      const spacing = parseFloat(cs(el).borderSpacing.split(' ').pop() ?? '0') || 0;
      const repeat = head ? head.getBoundingClientRect().height + spacing : 0;
      const tail = foot ? foot.getBoundingClientRect().height + spacing : 0;
      const rows = [...el.tBodies].flatMap(b => [...b.rows]).filter(visible);
      if (!rows.length) {
        block(el);
        return;
      }
      const spanned = new Set<number>();
      rows.forEach((r, i) => {
        for (const c of r.cells) {
          for (let k = 1; k < c.rowSpan; k++) {
            spanned.add(i + k);
          }
        }
      });
      const headText = head ? short(head.textContent ?? '') : '';
      rows.forEach((r, i) => {
        const rb = r.getBoundingClientRect();
        // A row taller than a page with a single cell (a layout table around the whole document, its header repeated
        // on every page) is broken inside its cell, under the repeated header and above the footer.
        const cells = [...r.cells].filter(visible);
        if (rb.height > opts.capacity && cells.length === 1 && !spanned.has(i)) {
          const saved = [stop, repeatAround, tailAround] as const;
          [stop, repeatAround, tailAround] = [cells[0], repeat, tail];
          if (i > 0) {
            pending += p.row;
          }
          if (hasBlockChildren(cells[0])) {
            walk(cells[0]);
          } else {
            textLeaf(cells[0]);
          }
          [stop, repeatAround, tailAround] = saved;
          return;
        }
        let brk = 0;
        if (i > 0) {
          brk = spanned.has(i) ? Infinity : p.row + (i < 2 || rows.length - i < 2 ? p.fewRows : 0);
        }
        const top = i === 0 ? docTop(box) : docTop(rb);
        const bottom = i === rows.length - 1 ? docTop(box) + box.height : docTop(rb) + rb.height;
        push({ top, bottom, brk, repeat: i > 0 ? repeat : 0, tail: i > 0 ? tail : 0, kind: 'row', text: i === 0 ? short(el.textContent ?? '') : short(r.textContent ?? '') }, { kind: 'row', el: r });
        state.heads.set(r, headText);
      });
    };

    const walk = (el: Element) => {
      let run: Node[] = [];
      const flush = () => {
        if (run.some(shows)) {
          anonymous(el, run);
        }
        run = [];
      };
      for (const node of [...el.childNodes]) {
        if (node.nodeType === Node.TEXT_NODE) {
          run.push(node);
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) {
          continue;
        }
        const child = node as Element;
        if (!visible(child)) {
          continue;
        }
        if (cs(child).display === 'inline') {
          run.push(child);
          continue;
        }
        flush();
        const s = cs(child);
        if (FORCED.has(s.breakBefore) && units.length) {
          forcedNext = true;
        }
        if (AVOID.has(s.breakBefore) && units.length) {
          pending += p.avoid;
        }
        const tall = child.getBoundingClientRect().height > opts.capacity;
        const sideBySide = (s.display === 'flex' || s.display === 'grid') && !stacked(child);
        // Scroll containers are monolithic in print, and a break inside clipped content (a collapsed "show more"
        // box) moves the whole box, so neither is split.
        const clipped = /auto|scroll/.test(s.overflowY) || (s.overflowY !== 'visible' && child.scrollHeight > child.clientHeight + 1);
        // Multi-column content is laid out column by column, so its lines do not stack down the page.
        const columns = s.columnCount !== 'auto' || s.columnWidth !== 'auto';
        // Chromium splits a box taller than a page anyway (a long pre, a figure with several parts), so only replaced
        // content stays whole then.
        const kept = child.matches(opts.atomic) && !(tall && !child.matches('img, svg, canvas, video, iframe, object, embed'));
        const columnBox = band ? undefined : columnBoxes.get(child);
        const atomic = kept || !BLOCKISH.has(s.display) || sideBySide || clipped || (columns && !columnBox) || (child as any).shadowRoot || (AVOID.has(s.breakInside) && !tall);
        const spanner = !!band && s.columnSpan === 'all';
        const around = { band, stop };
        // A floating figure is one block, measured where it stands; the plan decides where it goes.
        if (opts.floats && !tall && child.matches(opts.floats.selector)) {
          // A spanning figure is in no band; the text around it stays in one, which it splits only where it stands.
          const keep = band;
          band = spanner ? null : band;
          block(child);
          band = keep;
          units[units.length - 1].float = true;
          units[units.length - 1].spans = spanner;
          floated.push([units.length - 1, child]);
          continue;
        }
        if (columnBox && !atomic) {
          band = { id: bands++, n: columnBox };
          stop = child;
        } else if (spanner) {
          band = null;
        }
        if (atomic) {
          block(child);
        } else if (s.display === 'table' && child.tagName === 'TABLE') {
          table(child as HTMLTableElement);
        } else if (hasBlockChildren(child)) {
          walk(child);
        } else {
          textLeaf(child);
        }
        if (columnBox && !atomic) {
          ({ band, stop } = around);
        } else if (spanner) {
          // Content after a spanning element is a new band.
          band = around.band;
          band!.id = bands++;
        }
        if (AVOID.has(s.breakAfter) || /^H[1-6]$/.test(child.tagName)) {
          pending += p.avoid;
        }
        if (/^H[1-6]$/.test(child.tagName)) {
          lead = units.length;
        }
        if (FORCED.has(s.breakAfter)) {
          forcedNext = true;
        }
      }
      flush();
    };

    walk(root);
    units.forEach((u, i) => {
      u.hb = u.bottom - u.top;
      u.h = i + 1 < units.length ? units[i + 1].top - u.top : u.hb;
    });
    // Anchors: the last unit inside the last visible element the anchor selector finds, or else the unit before the
    // figure in the source.
    for (const [u] of floated) {
      // The mirror already has each figure right after its anchor (relocate), so the anchor is the unit before it.
      let at = -1;
      for (let k = u - 1; k >= 0; k--) {
        if (!units[k].float) {
          at = k;
          break;
        }
      }
      units[u].anchor = at;
    }
    // The last page also holds what stands below the last unit (the paddings and borders it closes, a table footer),
    // apart from the bottom margin that collapses to the end of the document, which the print drops.
    if (units.length) {
      let end = 0;
      for (let el: Element | null = doc.documentElement; el; ) {
        const s = win.getComputedStyle(el);
        end = Math.max(end, parseFloat(s.marginBottom) || 0);
        if ((parseFloat(s.paddingBottom) || 0) > 0 || (parseFloat(s.borderBottomWidth) || 0) > 0 || !BLOCKISH.has(s.display)) {
          break;
        }
        el = [...el.children].reverse().find(c => {
          const cs = win.getComputedStyle(c);
          return cs.display !== 'none' && cs.position !== 'absolute' && cs.position !== 'fixed' && cs.float === 'none';
        }) ?? null;
      }
      const last = units[units.length - 1];
      // The document's own bottom (its scroll height is at least the measuring frame's, a page).
      const html = doc.documentElement;
      const edge = () => html.getBoundingClientRect().bottom + win.scrollY + (parseFloat(win.getComputedStyle(html).marginBottom) || 0);
      let bottom = edge();
      // A document stretched to the frame (min-height: 100vh on html or body) is read again without the stretch: in
      // print it fills its page anyway, and only what its content needs counts.
      if (bottom >= win.innerHeight - 1 && doc.body) {
        const saved = [html, doc.body].map(el => [el, el.getAttribute('style')] as const);
        for (const [el] of saved) {
          (el as HTMLElement).style.setProperty('min-height', '0', 'important');
        }
        bottom = Math.min(bottom, edge());
        for (const [el, attr] of saved) {
          el.getAttribute('style');
          if (attr === null) {
            el.removeAttribute('style');
          } else {
            el.setAttribute('style', attr);
          }
        }
      }
      const below = Math.max(0, bottom - end - last.bottom);
      last.hb += below;
      last.h += below;
    }
    // The first page also holds what stands above the first unit (its top margin, the body's padding), apart from a
    // repeated table header, which the unit counts itself.
    return units.map(({ top, bottom, ...u }, i) => (i === 0 ? { ...u, above: Math.max(0, top - u.repeat) } : u));
  }

  function isAtStart(node: Node, child: Node | null): boolean {
    for (let c = node.firstChild; c && c !== child; c = c.nextSibling) {
      if (c.nodeType === Node.TEXT_NODE ? (c as Text).data.trim() : c.nodeType === Node.ELEMENT_NODE) {
        return false;
      }
    }
    return true;
  }

  function continuation(orig: HTMLElement, clone: HTMLElement) {
    clone.removeAttribute('id');
    clone.style.setProperty('margin-top', '0', 'important');
    clone.style.setProperty('padding-top', '0', 'important');
    clone.style.setProperty('border-top', 'none', 'important');
    clone.style.setProperty('text-indent', '0', 'important');
    css(orig, 'margin-bottom', '0');
    css(orig, 'padding-bottom', '0');
    css(orig, 'border-bottom', 'none');
    if (justified.has(orig)) {
      css(orig, 'text-align-last', 'justify');
    }
    if (orig.tagName === 'LI') {
      clone.style.setProperty('list-style-type', 'none', 'important');
    }
    // Generated content belongs to one end of the box: a label (::before) and its counter stay with the first part,
    // closing content (::after) moves to the last.
    clone.setAttribute('data-bw-cont', '');
    clone.style.setProperty('counter-increment', 'none', 'important');
    clone.style.setProperty('counter-reset', 'none', 'important');
    setAttr(orig, 'data-bw-split', '');
    if (!document.getElementById('bw-split-style')) {
      const style = document.createElement('style');
      style.id = 'bw-split-style';
      style.textContent = '[data-bw-cont]::before, [data-bw-split]::after { content: none !important; }';
      document.head.appendChild(style);
      log.push(() => style.remove());
    }
  }

  // Live elements with justified text, read from the mirror before apply() changes anything: a computed style read
  // in between would restyle the whole live page (the mirror frame sits in it) after every split.
  let justified = new Set<Element>();

  function splitAt(root: Element, parent: Node, before: Node | null): Element {
    let node: Node = parent;
    let ref: Node | null = before;
    while (node !== root) {
      if (isAtStart(node, ref)) {
        ref = node;
        node = node.parentNode!;
        continue;
      }
      const owner = node as HTMLElement;
      const clone = owner.cloneNode(false) as HTMLElement;
      for (let c = ref; c; ) {
        const next: Node | null = c.nextSibling;
        clone.appendChild(c);
        c = next;
      }
      owner.after(clone);
      log.push(() => {
        while (clone.firstChild) {
          owner.appendChild(clone.firstChild);
        }
        clone.remove();
      });
      continuation(owner, clone);
      ref = clone;
      node = node.parentNode!;
    }
    return ref as Element;
  }

  // A forced break keeps the margins after it, so every box that begins at the page start loses its top margin:
  // the one that takes the break and those inside it down to the first content (a heading inside a section).
  function startPage(el: Element, first: Node | null = el, brk: 'page' | 'column' | null = 'page') {
    if (brk) {
      css(el, 'break-before', brk);
    }
    let e: Element | null = first && (first.nodeType === Node.ELEMENT_NODE ? (first as Element) : first.parentElement);
    for (; e && el.contains(e); e = e.parentElement) {
      css(e, 'margin-top', '0');
    }
  }

  // The first visible characters from a point in the mirror on, as the page's first line will print them: text
  // hidden in print (definition panels) is skipped, and whole subtrees are never read (a section can hold most of a
  // long document).
  function leading(node: Node, offset = 0, n = 60): string {
    const m = state.mirror!;
    const walker = m.doc.createTreeWalker(m.doc.body, NodeFilter.SHOW_TEXT);
    let t: Node | null;
    if (node.nodeType === Node.TEXT_NODE) {
      t = node;
    } else {
      const at = node.childNodes[offset] ?? null;
      walker.currentNode = at ?? node;
      t = at?.nodeType === Node.TEXT_NODE ? at : walker.nextNode();
      offset = 0;
    }
    walker.currentNode = t ?? node;
    let out = '';
    for (; t && out.length < n; t = walker.nextNode(), offset = 0) {
      if (t.parentElement?.checkVisibility({ visibilityProperty: true })) {
        out += (t.textContent ?? '').slice(offset);
      }
    }
    return out;
  }

  // A page that begins in a column: Chromium ignores a forced page break on content in a column, but honours one on
  // an element spanning the columns, so an empty one goes before it. The columns above it balance, and the column
  // breaks of the plan decide how.
  function pageInColumns(piece: Element) {
    const bar = document.createElement('div');
    bar.setAttribute('aria-hidden', 'true');
    bar.style.cssText = 'column-span: all !important; display: block !important; height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; break-before: page !important;';
    piece.before(bar);
    log.push(() => bar.remove());
  }

  // starts: units that begin pages 2, 3, ...; columns: units that begin a column within a page. Returns the text each
  // page start should print first.
  // The element a figure is placed after or before when it stands next to unit u: a table for a row, the paragraph
  // for a line.
  function placeOf(u: number): Element {
    const ref = state.refs[u];
    return liveOf(ref.kind === 'row' ? ref.el.closest('table')! : ref.el);
  }

  // Floating figures go where the plan puts them: right after their anchor, as in the mirror (a figure without one
  // stays where it is), or before the element of the page's first unit. Each move is logged, so the figure returns
  // to its place.
  function moveFloats(moves: { u: number; after?: number; before?: number }[]) {
    // Figures after one anchor keep their order, as in the mirror: each follows the one moved there before it.
    const last = new Map<Element, Element>();
    for (const move of [...moves].sort((a, b) => a.u - b.u)) {
      const mirrored = state.refs[move.u].el;
      const el = liveOf(mirrored);
      const anchor = anchors.get(mirrored);
      if (move.after !== undefined && !anchor) {
        continue;
      }
      const home = document.createComment('bw-float');
      el.before(home);
      if (move.after !== undefined) {
        (last.get(anchor!) ?? liveOf(anchor!)).after(el);
        last.set(anchor!, el);
      } else {
        placeOf(move.before!).before(el);
      }
      log.push(() => {
        home.before(el);
        home.remove();
      });
    }
  }

  function apply(arg: { starts: number[]; columns: number[]; moves?: { u: number; after?: number; before?: number }[] }): string[] {
    const m = state.mirror!;
    const root = document.querySelector(state.root) ?? document.body;
    const breaks = [...arg.starts.map(u => ({ u, page: true })), ...arg.columns.map(u => ({ u, page: false }))];
    // Everything read from the mirror is read before the live page changes: the mirror frame sits in the live page,
    // so a style or layout read in it after a live change restyles the whole live page, once per read. Line starts
    // and the text each piece begins with come first, then the justified elements.
    const points = breaks.map(({ u }) => {
      const ref = state.refs[u];
      if (ref.kind !== 'line') {
        return null;
      }
      m.win.scrollTo(0, ref.y - m.win.innerHeight / 2);
      const pos = (m.doc as any).caretPositionFromPoint(ref.x, ref.y - m.win.scrollY) as CaretPosition | null;
      if (!pos) {
        throw new Error('breakwise: no caret position for a line start');
      }
      return { node: liveOf(pos.offsetNode), offset: pos.offset, text: leading(pos.offsetNode, pos.offset) };
    });
    const leads = breaks.map(({ u }, i) => {
      const ref = state.refs[u];
      if (ref.kind === 'row') {
        // Cells spanning several rows print where they choose (often in the middle), so they are left out.
        const own = [...(ref.el as HTMLTableRowElement).cells].filter(c => c.rowSpan === 1).map(c => leading(c)).join(' ');
        return state.heads.get(ref.el) || short(own || leading(ref.el));
      }
      if (ref.kind === 'block') {
        return ref.el.matches('svg, img, canvas') || ref.el.querySelector('svg, img, canvas') ? '' : short(leading(ref.el));
      }
      return short(points[i]!.text);
    });
    justified = new Set();
    for (const el of m.doc.querySelectorAll(`${state.root} *`)) {
      if (m.win.getComputedStyle(el).textAlign === 'justify') {
        justified.add(liveOf(el));
      }
    }
    moveFloats(arg.moves ?? []);
    for (const ol of root.querySelectorAll('ol')) {
      let n = (ol as HTMLOListElement).start || 1;
      for (const li of ol.children) {
        if (li.tagName === 'LI') {
          setAttr(li, 'value', String(n++));
        }
      }
    }
    const texts: string[] = [];
    const order = breaks.map((b, i) => i).sort((a, b) => breaks[b].u - breaks[a].u);
    for (const i of order) {
      const { u, page } = breaks[i];
      const ref = state.refs[u];
      const stop = ref.stop ? liveOf(ref.stop) : root;
      // Anywhere in a multi-column box, spanning elements included, the split ends at the box, so the piece that
      // starts a page is content in a column.
      const inBox = !!ref.stop && !!m.narrow?.has(ref.stop);
      const brk = !page ? 'column' : inBox ? null : 'page';
      // The piece that begins the page or column, split off up to the stop, and the content it begins with.
      let piece: Element;
      let first: Node | null;
      const text = leads[i];
      if (ref.kind === 'row') {
        piece = liveOf(ref.el);
        first = piece;
      } else if (ref.kind === 'block') {
        const el = liveOf(ref.el);
        piece = splitAt(stop, el.parentNode!, el);
        first = el;
      } else {
        const { node, offset } = points[i]!;
        let parent: Node;
        let before: Node | null;
        if (node.nodeType === Node.TEXT_NODE) {
          const t = node as Text;
          parent = t.parentNode!;
          if (offset > 0) {
            const tail = t.splitText(offset);
            log.push(() => {
              t.data += tail.data;
              tail.remove();
            });
            before = tail;
          } else {
            before = t;
          }
        } else {
          parent = node;
          before = node.childNodes[offset] ?? null;
        }
        piece = splitAt(stop, parent, before);
        first = before ?? parent;
      }
      startPage(piece, first, brk);
      // Empty elements just before the piece (an anchor before a heading, an empty paragraph, the half of a section cut
      // right after its anchor) would be left after the last block of the page, and with no room there Chromium gives
      // them a page of their own: they go into the piece, so links to them still land on the page it starts. Spaces
      // and comments between them stay where they are.
      // Not into a table, where a block would make a row of its own; a moved block loses its margins, which would
      // otherwise open a gap at the top of the page.
      if (ref.kind !== 'row' && !getComputedStyle(piece).display.startsWith('table')) {
        let prev = piece.previousSibling;
        while (prev && (prev.nodeType === Node.COMMENT_NODE || (prev.nodeType === Node.TEXT_NODE && !INK.test((prev as Text).data))
          || (prev.nodeType === Node.ELEMENT_NODE && empty(prev as Element)))) {
          const node = prev;
          prev = node.previousSibling;
          if (node.nodeType === Node.ELEMENT_NODE) {
            const parent = node.parentNode!;
            const next = node.nextSibling;
            piece.insertBefore(node, piece.firstChild);
            log.push(() => parent.insertBefore(node, next));
            if (getComputedStyle(node as Element).display !== 'inline') {
              css(node as Element, 'margin', '0');
            }
          }
        }
      }
      if (page && inBox) {
        pageInColumns(piece);
      }
      if (page) {
        texts[arg.starts.indexOf(u)] = text;
      }
    }
    return texts;
  }

  // Vertical margins scaled by k and the caller's spacing CSS, set in the mirror only (no rebuild); setDensity copies
  // them to the live page.
  function density({ k, css: extra }: { k: number; css: string }) {
    const m = state.mirror!;
    let sheet = m.doc.getElementById('bw-spacing');
    if (extra && !sheet) {
      sheet = m.doc.createElement('style');
      sheet.id = 'bw-spacing';
      (m.doc.head ?? m.doc.documentElement).appendChild(sheet);
    }
    if (sheet) {
      sheet.textContent = extra;
    }
    if (!m.margins) {
      m.margins = new Map();
      const root = m.doc.querySelector(state.root) ?? m.doc.body;
      for (const el of root.querySelectorAll<HTMLElement>('*')) {
        const s = m.win.getComputedStyle(el);
        if ((BLOCKISH.has(s.display) || s.display === 'table-row') && m.live.has(el)) {
          const top = parseFloat(s.marginTop);
          const bottom = parseFloat(s.marginBottom);
          if (top > 0 || bottom > 0) {
            m.margins.set(el, [top, bottom, el.style.cssText, el.getAttribute('style') ?? '']);
          }
        }
      }
    }
    for (const [el, [top, bottom, text, attr]] of m.margins) {
      if (k === 1) {
        if (attr || el.hasAttribute('style')) {
          el.style.cssText = text;
        }
        if (!attr) {
          el.removeAttribute('style');
        }
        continue;
      }
      if (top > 0) {
        el.style.setProperty('margin-top', `${top * k}px`, 'important');
      }
      if (bottom > 0) {
        el.style.setProperty('margin-bottom', `${bottom * k}px`, 'important');
      }
    }
  }

  function setDensity({ k, css: extra }: { k: number; css: string }) {
    const m = state.mirror!;
    if (extra) {
      const sheet = document.createElement('style');
      sheet.textContent = extra;
      document.head.appendChild(sheet);
      log.push(() => sheet.remove());
    }
    if (k === 1 || !m.margins) {
      return;
    }
    for (const [el, [top, bottom]] of m.margins) {
      const target = liveOf(el);
      if (top > 0) {
        css(target, 'margin-top', `${top * k}px`);
      }
      if (bottom > 0) {
        css(target, 'margin-bottom', `${bottom * k}px`);
      }
    }
  }

  function enter() {
    scroll = [window.scrollX, window.scrollY];
  }

  function begin(root: string) {
    state.root = root;
    mark = log.length;
  }

  function undo(to: number) {
    while (log.length > to) {
      log.pop()!();
    }
  }

  function reset() {
    undo(mark);
    state.refs = [];
  }

  function restore() {
    kept.clear();
    tocCache = null;
    dropMirror();
    undo(0);
    mark = 0;
    state.refs = [];
    hyphenNodes = [];
    window.scrollTo(scroll[0], scroll[1]);
    delete (window as any).__bw;
  }

  // Text nodes found by hyphenTargets, in order, for setHyphenated.
  let hyphenNodes: Text[] = [];

  function hyphenTargets(root: string, selector: string, exclude: string): [string, string][] {
    const scope = document.querySelector(root) ?? document.body;
    const nodes: Text[] = [];
    const seen = new Set<Text>();
    for (const el of scope.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (node.parentElement && !node.parentElement.closest(exclude) && node.data.trim() && !seen.has(node)) {
          seen.add(node);
          nodes.push(node);
        }
      }
    }
    hyphenNodes = nodes;
    return nodes.map(n => [n.data, n.parentElement?.closest('[lang]')?.getAttribute('lang') ?? document.documentElement.lang ?? '']);
  }

  // Languages Chromium hyphenates by itself: the three longest words of a sample of each language, each alone in a
  // box narrower than itself. Without hyphenation a word stays on one line and overflows; hyphenated, it takes more
  // lines than with hyphens: manual. (Positions of single letters mislead: with hyphens: auto, letters near a line end
  // report rectangles on the next line.) The boxes are removed at once.
  function nativeHyphens(samples: [string, string][]): string[] {
    const out: string[] = [];
    for (const [lang, text] of samples) {
      const words = [...new Set(text.match(/\p{L}{8,}/gu) ?? [])].sort((x, y) => y.length - x.length).slice(0, 3);
      const height = (word: string, mode: string) => {
        const box = document.createElement('div');
        box.lang = lang;
        box.style.cssText = `position: absolute; left: -10000px; top: 0; width: 40px; font: 16px serif; hyphens: ${mode}; -webkit-hyphens: ${mode}; overflow-wrap: normal; word-break: normal; white-space: normal;`;
        box.textContent = word.toLowerCase();
        document.body.appendChild(box);
        const h = box.getBoundingClientRect().height;
        box.remove();
        return h;
      };
      if (words.some(w => height(w, 'auto') > height(w, 'manual') + 2)) {
        out.push(lang);
      }
    }
    return out;
  }

  // The ties option: whitespace becomes one no-break space where a line must not break (rules by language, see
  // TIE_RULES): after a single-letter word, a title or a reference abbreviation, an initial, an enumeration mark
  // or a number before a word, a unit or a group of digits; before itp. and itd. A word is read across the
  // elements of its block (<b>w</b> domu is tied, ann<b>a</b> ma is not). Returns the number of ties.
  function tie(root: string, exclude: string, rules: Record<string, TieRule>): number {
    const scope = document.querySelector(root) ?? document.body;
    const BLOCK = 'p, li, dd, dt, td, th, h1, h2, h3, h4, h5, h6, blockquote, figcaption, caption, div, section, article';
    const SPACE = /[ \t\n\r\f]+/g;
    const OPENING = /^[(\[{„“"'«‚]+/;
    const CLOSING = /[,;:)\]}”"'»]+$/;
    const docLang = document.documentElement.lang;
    let count = 0;
    let prevBlock: Element | null = null;
    // The word before the next whitespace, read across text nodes of one block, and whether it opens the block.
    let tail = '';
    let first = true;
    const tied = (rule: TieRule, before: string, after: string | null, opens: boolean) => {
      const word = before.replace(OPENING, '');
      const lower = word.toLowerCase();
      if (word.length === 1 && rule.letters.includes(lower)) {
        return true;
      }
      if (!rule.more) {
        return false;
      }
      if (rule.after?.includes(lower) || /^[A-ZĄĆĘŁŃÓŚŹŻ]\.([A-ZĄĆĘŁŃÓŚŹŻ]\.)*$/.test(word)) {
        return true;
      }
      if (/^[0-9a-z]{1,2}\)$/i.test(word) || (opens && /^[0-9]{1,2}\.$/.test(word))) {
        return true;
      }
      if (after === null) {
        return false;
      }
      const next = after.replace(CLOSING, '');
      if (/^[0-9]+([.,][0-9]+)?$/.test(word) && /^([^\s0-9]|[0-9]{3}$)/.test(next)) {
        return true;
      }
      return !!rule.before?.includes(next.toLowerCase());
    };
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const parent = node.parentElement;
      if (!parent || parent.closest(exclude)) {
        tail = '';
        first = false;
        continue;
      }
      const block = parent.closest(BLOCK);
      if (block !== prevBlock) {
        prevBlock = block;
        tail = '';
        first = true;
      }
      const lang = (parent.closest('[lang]')?.getAttribute('lang') ?? docLang ?? '').toLowerCase().split('-')[0];
      const rule = rules[lang];
      const s = node.data;
      if (!rule) {
        const words = s.split(/[\s\u00a0]+/);
        tail = words.length > 1 ? words[words.length - 1] : tail + s;
        first = first && !/\S[\s\u00a0]/.test(s);
        continue;
      }
      let out = '';
      let from = 0;
      for (const m of s.matchAll(SPACE)) {
        const at = m.index!;
        const end = at + m[0].length;
        const piece = s.slice(from, at);
        const words = piece.split('\u00a0');
        const before = words.length > 1 || from > 0 ? words[words.length - 1] : tail + piece;
        const opens = first;
        const rest = s.slice(end);
        const after = rest === '' ? null : rest.split(/[\s\u00a0]/)[0];
        out += piece;
        if (before !== '' && tied(rule, before, after, opens)) {
          out += '\u00a0';
          count++;
        } else {
          out += m[0];
        }
        if (before !== '') {
          first = false;
        }
        from = end;
      }
      const last = s.slice(from);
      out += last;
      const words = last.split('\u00a0');
      tail = from > 0 || words.length > 1 ? words[words.length - 1] : tail + last;
      if (out !== s) {
        setText(node, out);
      }
    }
    return count;
  }

  function setHyphenated(texts: string[]) {
    const nodes = hyphenNodes;
    nodes.forEach((n, i) => {
      if (n.data !== texts[i]) {
        setText(n, texts[i]);
      }
    });
  }

  // Soft hyphens that did not end up at a line end are removed (in the mirror, where the layout is right), until
  // the layout stops changing; the result is copied to the live text.
  function dropUnusedHyphens(): { kept: number; dropped: number } {
    const m = state.mirror!;
    const range = m.doc.createRange();
    const changed = new Set<Text>();
    let dropped = 0;
    let kept = 0;
    for (let pass = 0; pass < 8; pass++) {
      const cuts: [Text, number[]][] = [];
      kept = 0;
      const walker = m.doc.createTreeWalker(m.doc.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        if (!node.data.includes(SHY)) {
          continue;
        }
        const unused: number[] = [];
        for (let i = node.data.indexOf(SHY); i >= 0; i = node.data.indexOf(SHY, i + 1)) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          if ([...range.getClientRects()].some(r => r.width > 0.5)) {
            kept++;
          } else {
            unused.push(i);
          }
        }
        if (unused.length) {
          cuts.push([node, unused]);
        }
      }
      if (!cuts.length) {
        break;
      }
      for (const [node, unused] of cuts) {
        let text = node.data;
        for (const i of unused.reverse()) {
          text = text.slice(0, i) + text.slice(i + 1);
        }
        node.data = text;
        changed.add(node);
        dropped += unused.length;
      }
    }
    for (const node of changed) {
      const target = liveOf(node);
      if (target !== node && target.data !== node.data) {
        setText(target, node.data);
      }
    }
    return { kept, dropped };
  }

  // Table of contents: the number goes into a [data-page] element inside each link, or a span appended to it.
  // made: the spans breakwise added, so clearToc can take them out again.
  const made = new WeakSet<Element>();
  function tocSlot(link: Element): Element {
    let slot = link.querySelector('[data-page]');
    if (!slot) {
      slot = document.createElement('span');
      slot.setAttribute('data-page', '');
      slot.className = 'bw-toc-page';
      (slot as HTMLElement).style.marginLeft = '0.5em';
      const s = slot;
      link.appendChild(s);
      made.add(s);
      log.push(() => s.remove());
    }
    return slot;
  }

  // One number per entry: when an entry holds several links on one line (a number link and a title link), only
  // the last one gets it. The links are found once, before any split: a split list loses its id in the clone, and
  // the selector may name it.
  let tocCache: Element[] | null = null;

  function tocLinks(selector: string): Element[] {
    if (!tocCache) {
      const all = [...document.querySelectorAll(selector)];
      const line = (a: Element) => a.getClientRects()[0]?.top ?? NaN;
      tocCache = all.filter((a, i) => {
        const next = all[i + 1];
        return !(next && a.parentElement === next.parentElement && Math.abs(line(a) - line(next)) < 2);
      });
    }
    return tocCache;
  }

  // The fragment of each link as written (decoding happens where the PDF's destinations are matched).
  function tocTargets(selector: string): string[] {
    return tocLinks(selector).map(a => (a.getAttribute('href') ?? '').replace(/^#/, ''));
  }

  // Each slot's content is replaced by its number; the nodes it held come back on undo, markup and all.
  // original: what a document's own slot held before the first number, for clearToc.
  const original = new WeakMap<Element, Node[]>();
  function setSlot(slot: Element, text: string) {
    const old = [...slot.childNodes];
    if (!original.has(slot)) {
      original.set(slot, old);
    }
    log.push(() => slot.replaceChildren(...old));
    slot.textContent = text;
  }

  function fillToc(arg: { selector: string; numbers: string[] }): boolean {
    let changed = false;
    tocLinks(arg.selector).forEach((a, i) => {
      const slot = tocSlot(a);
      if (slot.textContent !== arg.numbers[i]) {
        setSlot(slot, arg.numbers[i]);
        changed = true;
      }
    });
    return changed;
  }

  // The placeholders out again when the contents step is given up: spans breakwise added go, and a document's own
  // [data-page] elements get their content back.
  function clearToc(selector: string) {
    for (const a of tocLinks(selector)) {
      const slot = a.querySelector('[data-page]');
      if (slot && made.has(slot)) {
        const next = slot.nextSibling;
        slot.remove();
        log.push(() => a.insertBefore(slot, next));
      } else if (slot && original.has(slot)) {
        const now = [...slot.childNodes];
        slot.replaceChildren(...original.get(slot)!);
        log.push(() => slot.replaceChildren(...now));
      }
    }
  }

  function headings(): [number, string][] {
    return [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter(h => (h as HTMLElement).offsetParent !== null || getComputedStyle(h).position === 'fixed')
      .filter(h => (h.textContent ?? '').trim())
      .map(h => [Number(h.tagName[1]), (h.textContent ?? '').replace(/­/g, '').replace(/\s+/g, ' ').trim()]);
  }

  // Empty pages for the chapter headers: everything else is hidden, backgrounds included, so the printed pages hold
  // only their margin boxes.
  function headerPages(arg: { css: string; count: number }) {
    const style = document.createElement('style');
    style.textContent = `${arg.css}
      body > :not(bw-heads) { display: none !important; }
      html, body { background: none !important; border: none !important; }`;
    document.head.appendChild(style);
    const box = document.createElement('bw-heads');
    box.style.cssText = 'display: block !important; margin: 0 !important; padding: 0 !important; border: none !important;';
    for (let i = 0; i < arg.count; i++) {
      const p = document.createElement('bw-head');
      p.style.cssText = `display: block !important; height: 1px !important; margin: 0 !important; padding: 0 !important; border: none !important; page: bw-h${i} !important;${i < arg.count - 1 ? ' break-after: page !important;' : ''}`;
      box.appendChild(p);
    }
    document.body.appendChild(box);
    log.push(() => {
      style.remove();
      box.remove();
    });
  }

  const kept = new Map<string, [Ref[], Map<Element, string>]>();

  function keepRefs(k: string) {
    kept.set(k, [state.refs, state.heads]);
  }

  function useRefs(k: string) {
    [state.refs, state.heads] = kept.get(k)!;
  }

  // Padding added half above and half below the content of blocks (the fill option): the paddings are read from the
  // mirror first, all at once, then written to the live elements.
  function pad(list: [number, number][]) {
    const m = state.mirror!;
    const now = list.map(([u]) => {
      const s = m.win.getComputedStyle(state.refs[u].el);
      return [parseFloat(s.paddingTop), parseFloat(s.paddingBottom)];
    });
    list.forEach(([u, px], k) => {
      const el = liveOf(state.refs[u].el);
      css(el, 'padding-top', `${now[k][0] + px / 2}px`);
      css(el, 'padding-bottom', `${now[k][1] + px / 2}px`);
    });
  }

  function checkpoint(): number {
    return log.length;
  }

  function rollback(to: number) {
    undo(to);
  }

  (window as any).__bw = { clearToc, pad, nativeHyphens, keepRefs, useRefs, headerPages, tocTargets, fillToc, headings, checkpoint, rollback, enter, mirror, dropMirror, hideMirror, density, measure, apply, begin, reset, restore, setDensity, hyphenTargets, setHyphenated, dropUnusedHyphens, tie };
}
