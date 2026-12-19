import type { Page } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { createRequire } from 'node:module';
import { access, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { solve, solveFloats, pageUnits, pageColumns, DEFAULT_PENALTIES, type Capacity, type Float, type Penalties, type Page as PlannedPage } from './core.ts';
import { install, type BrowserPenalties, type MeasuredUnit, type TieRule } from './browser.ts';
import { readPdf, type PdfLine } from './pdftext.ts';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export { solve, greedy } from './core.ts';

type PdfOptions = NonNullable<Parameters<Page['pdf']>[0]>;

export interface HyphenateOptions {
  // Pattern names of the hyphen package, or 'auto': the languages of the document's lang attributes that Chromium
  // does not hyphenate by itself, among AUTO_LANGUAGES.
  languages: string[] | 'auto';
  selector?: string;
  exclude?: string;
  minLeft?: number;
  minRight?: number;
  minWord?: number;
}

// Where a line must not break (the space becomes a no-break space, a tie as ~ in TeX). Polish: the rules for setting
// Polish text as J. M. Nowacki gives them after BN-65/7440-03 and PN-83/P-55366 (GUST 6, 1995): no single-letter
// word, initial, title before a name, enumeration mark or abbreviation of a unit after its number at a line end,
// itp. and itd. not alone at a line start. Czech and Slovak: the single-letter words of the vlna program.
export const TIE_RULES: Record<string, TieRule> = {
  pl: {
    letters: 'aiouwz',
    more: true,
    after: ['prof.', 'dr', 'dr.', 'mgr', 'inż.', 'hab.', 'doc.', 'ks.', 'św.', 'gen.', 'płk', 'nr', 'nr.', 's.', 't.', 'art.', 'ust.', 'pkt', 'pkt.', '§', 'ul.', 'al.', 'pl.', 'tab.', 'rys.', 'zob.', 'por.', 'tzw.'],
    before: ['itp.', 'itd.', 'etc.'],
  },
  cs: { letters: 'aikosuvz' },
  sk: { letters: 'aikosuvz' },
};

// Presets: options for a typesetting tradition, each from a named source. The caller's own options win, key by key
// (penalties one by one).
export const PRESETS: Record<string, PaginateOptions> = {
  // Polish books (J. M. Nowacki, Zasady składania w języku polskim, GUST 6, 1995, after BN-65/7440-03 and
  // PN-83/P-55366): ties, Polish hyphenation, the last page of a chapter at least 1/6 full. At least three lines
  // under a heading at the foot of a page holds without a preset.
  pl: { ties: { languages: ['pl'] }, hyphenate: { languages: ['pl'] }, penalties: { runtFill: 1 / 6 } },
};

function withPreset(options: PaginateOptions): PaginateOptions {
  if (!options.preset) {
    return options;
  }
  const preset = PRESETS[options.preset];
  return { ...preset, ...options, penalties: { ...preset.penalties, ...options.penalties } };
}

export interface TiesOptions {
  // Language codes of TIE_RULES, or 'auto': those of the document's lang attributes.
  languages: string[] | 'auto';
  exclude?: string;
}

export interface PaginateOptions {
  pdf?: PdfOptions;
  root?: string;
  atomic?: string;
  densities?: number[];
  // CSS for a density k (from densities), added to the margins scaled by k: for spacing the document sets with its
  // own variables or paddings, e.g. k => `:root { --gap: ${k}; }`.
  spacing?: (k: number) => string;
  // Floating figures (as in LaTeX): each stands right after its anchor or at the top of the next page or column,
  // never before it, in their source order. anchor is a selector in which {name} stands for the figure's attribute of
  // that name, e.g. { selector: 'figure[data-ref]', anchor: '#{data-ref}' }; without it, a figure's anchor is its own
  // place in the source, and it can only move down.
  floats?: { selector: string; anchor?: string };
  // Columns end level and pages but the last end at the foot (as LaTeX's flushbottom): the room left is spread over
  // the blocks of each column, half above and half below each block's content, at most max px a block (default
  // 22). Lines of a paragraph, headings and table rows are not stretched. A plan that no longer holds with it is
  // tried without.
  fill?: boolean | { max?: number };
  // Font scales to try, largest first, when the next larger one does not save a page (Chromium's own scale option,
  // so everything shrinks together). Off unless given: [1, 0.975, 0.95] lets the text shrink by up to 5%.
  scales?: number[];
  penalties?: Partial<Penalties & BrowserPenalties>;
  hyphenate?: HyphenateOptions | false;
  ties?: TiesOptions | false;
  // A typesetting tradition (PRESETS), under the options given with it.
  preset?: 'pl';
  apply?: 'when-better' | 'always';
  minGain?: number;
  toc?: TocOptions;
  running?: RunningOptions;
}

export interface TocOptions {
  // Links to headings (href="#id"); each gets the page number of its target.
  links: string;
}

export interface RunningOptions {
  // Headings up to this level (1 = h1) name the chapter; the page shows the first such heading on it, or the last
  // one before it.
  level?: number;
  box?: 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
  // Declarations for the margin box, e.g. "font: 9pt serif; color: #555".
  style?: string;
  // Also on the first page (default: from the second page on).
  firstPage?: boolean;
}

export interface PaginateResult {
  pdf: Buffer;
  pages: number;
  chromiumPages: number;
  applied: boolean;
  density: number;
  scale: number;
  // With the fill option: whether the columns were filled.
  filled?: boolean;
  reason?: 'no-plan' | 'over-limit' | 'render-mismatch' | 'no-gain';
  hyphens: { kept: number; dropped: number };
  // Spaces after single-letter words made no-break by the ties option.
  ties: number;
  planned?: PlannedPage[];
  toc?: number;
  running?: boolean;
}

const BROWSER_PENALTIES: BrowserPenalties = {
  line: 50,
  orphan: 1000,
  widow: 1000,
  hyphen: 3000,
  row: 30,
  fewRows: 800,
  avoid: 1e5,
};

// Plans are tried at the full page height first; the render check rejects any that overflow.
const SAFETY = [1, 0.99];
const MAX_SHRINK = 1.5;

export function toPx(value: string | number | undefined): number {
  if (value === undefined) {
    return 0;
  }
  if (typeof value === 'number') {
    return value;
  }
  const m = /^\s*([\d.]+)\s*(mm|cm|in|px)?\s*$/.exec(value);
  if (!m) {
    throw new Error(`breakwise: unsupported length "${value}"`);
  }
  const n = parseFloat(m[1]);
  return { mm: (n * 96) / 25.4, cm: (n * 960) / 25.4, in: n * 96, px: n }[m[2] ?? 'px']!;
}

// The printed page is not the nominal paper size: Playwright passes A4 as 8.27 x 11.7 in and Chromium prints it as
// 595.92 x 842.88 pt, and margins are floored to whole CSS pixels. The measuring layout must match the printed one
// to the pixel, or lines wrap differently than in the PDF.

export interface PrintBox {
  width: number;
  height: number;
  firstHeight: number;
  top: number;
  bottom: number;
  left: number;
}

// @page rules of the document, with the @media conditions around them.
async function pageRules(page: Page): Promise<string> {
  return page.evaluate(() => {
    const out: string[] = [];
    const walk = (rules: CSSRuleList, wrap: (t: string) => string) => {
      for (const r of rules) {
        if (r instanceof CSSPageRule) {
          out.push(wrap(r.cssText));
        } else if (r instanceof CSSMediaRule) {
          walk(r.cssRules, t => wrap(`@media ${r.conditionText} { ${t} }`));
        } else if (r instanceof CSSImportRule) {
          try {
            const media = r.media.mediaText;
            walk(r.styleSheet!.cssRules, t => wrap(media ? `@media ${media} { ${t} }` : t));
          } catch {
            // Unreadable cross-origin import.
          }
        } else if ('cssRules' in r && !(r instanceof CSSStyleRule)) {
          walk((r as CSSGroupingRule).cssRules, wrap);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        const media = sheet.media.mediaText;
        walk(sheet.cssRules, t => (media ? `@media ${media} { ${t} }` : t));
      } catch {
        // Unreadable cross-origin sheet.
      }
    }
    return out.join('\n');
  });
}

const boxes = new Map<string, PrintBox>();

// The page area as Chromium prints it. Without @page margins, padding or size it follows from the paper size
// (read from a probe PDF: Playwright's A4 prints as 595.92 x 842.88 pt) and the margins floored to whole pixels.
// With them, the document's @page rules are printed with 8 px lines behind spacers of 0 to 7 px: the line counts
// on the first and on a later page give both page heights to a pixel, and two markers give the width.
export async function printBox(page: Page, pdf: PdfOptions): Promise<PrintBox> {
  const browser = page.context().browser();
  const rules = await pageRules(page);
  // Margin boxes (running headers and footers with each document's own text) do not change the page area.
  const area = rules.replace(/@(top|bottom|left|right)-[a-z-]+\s*\{[^{}]*\}/g, '');
  const shaping = /\b(margin|padding|size)\b/.test(area);
  const options = { ...pdf, path: undefined };
  const key = `${browser?.version()} ${JSON.stringify(options)} ${shaping ? area : ''}`;
  const cached = boxes.get(key);
  if (cached) {
    return cached;
  }
  const open = () => (browser ? browser.newPage() : page.context().newPage());
  const px = (pt: number) => (pt * 96) / 72;
  let box: PrintBox;
  if (!shaping) {
    const probe = await open();
    const size = (await PDFDocument.load(await probe.pdf(options))).getPage(0).getSize();
    await probe.close();
    const m = pdf.margin ?? {};
    const [top, bottom, left, right] = [m.top, m.bottom, m.left, m.right].map(v => Math.floor(toPx(v)));
    const height = px(size.height) - top - bottom;
    box = { width: px(size.width) - left - right, height, firstHeight: height, top, bottom, left };
  } else {
    const head = `<!doctype html><html><head><style>${rules}
      html, body { margin: 0 !important; padding: 0 !important; border: 0 !important; }
      div { font: 8px/8px monospace; height: 8px; margin: 0; padding: 0; overflow: hidden; }</style></head><body>`;
    const lines = Array.from({ length: 700 }, (_, k) => `<div>L${String(k).padStart(3, '0')}</div>`).join('');
    const print = async (body: string) => {
      const probe = await open();
      await probe.setContent(head + body);
      const data = await probe.pdf(options);
      await probe.close();
      return { data, pages: await readPdf(data) };
    };
    const count = (p: { lines: { text: string }[] }) => p.lines.filter(l => /^L\d{3}$/.test(l.text)).length;
    const shifts = [0, 1, 2, 3, 4, 5, 6, 7];
    // First page: spacer s, then lines. Later pages: a forced break first, so page 2 starts the same way.
    const firsts = await Promise.all(shifts.map(s => print(`<div style="height:${s}px"></div>${lines}`)));
    const laters = await Promise.all(shifts.map(s => print(`<div style="height:1px;break-after:page"></div><div style="height:${s}px"></div>${lines}`)));
    const fit = (counts: number[]) => {
      const lo = Math.max(...counts.map((n, s) => s + 8 * n));
      const hi = Math.min(...counts.map((n, s) => s + 8 * n + 8));
      return (lo + Math.min(hi, lo + 1)) / 2;
    };
    const firstHeight = fit(firsts.map(f => count(f.pages[0])));
    const height = fit(laters.map(f => count(f.pages[1])));
    // Width: rows of two inline blocks, together w px wide in steps of 1/64 px around the estimate from the left
    // margin; the first row that wraps (and so pushes its label 2 px further) lies just past the page width.
    const marks = await print(`<div style="break-after:page">[</div><div>[</div>`);
    const later = marks.pages[1];
    const leftMark = later.lines.find(l => l.text === '[')!;
    const left = px(leftMark.x0);
    const guess = px(later.width) - 2 * left;
    const steps = Array.from({ length: 1281 }, (_, k) => guess - 10 + k / 64);
    const rows = steps.map((w, k) => `<div>W${String(k).padStart(4, '0')}</div><p style="margin:0;font-size:0;line-height:0;height:auto"><span style="display:inline-block;width:${w / 2}px;height:2px"></span><span style="display:inline-block;width:${w / 2}px;height:2px"></span></p>`).join('');
    const wraps = await print(`<div style="height:1px;break-after:page"></div>${rows}`);
    const labels = wraps.pages.slice(1).flatMap((p, n) => p.lines.filter(l => /^W\d{4}$/.test(l.text)).map(l => ({ k: Number(l.text.slice(1)), y: n * 10000 + l.top })));
    let width = steps[steps.length - 1];
    for (let i = 0; i + 1 < labels.length; i++) {
      const gap = labels[i + 1].y - labels[i].y;
      if (labels[i + 1].k === labels[i].k + 1 && gap > (labels[1].y - labels[0].y) + 0.75 && gap < 50) {
        width = steps[labels[i].k] - 1 / 128;
        break;
      }
    }
    const top = px(laters[0].pages[1].lines[0].top) - 1;
    box = { width, height, firstHeight, top, bottom: px(later.height) - top - height, left };
  }
  boxes.set(key, box);
  return box;
}

// Patterns that 'auto' uses: hyph-utf8 files whose own header offers MIT, BSD, the Unlicense or a plain permission to
// copy (read 11.12.2026 at github.com/hyphenation/tex-hyphen). Files under GPL, LGPL, MPL or the LPPL alone, or with
// no licence, are left out, and so is Russian; any pattern of the hyphen package can still be named in languages.
// Church Slavonic (cu) is left out: its pattern file in the hyphen package does not load.
export const AUTO_LANGUAGES = ['af', 'be', 'bg', 'cy', 'da', 'de-1901', 'de-1996', 'de-ch-1901', 'en-gb', 'en-us', 'es', 'et',
  'fi-x-school', 'fr', 'fur', 'ga', 'gl', 'it', 'la', 'la-x-classic', 'la-x-liturgic', 'lt', 'mn-cyrl', 'nb', 'nn', 'no', 'oc', 'pl',
  'pms', 'pt', 'rm', 'sk', 'sl', 'sq', 'tk', 'uk'];
const PREFERRED: Record<string, string> = { en: 'en-us', de: 'de-1996', mn: 'mn-cyrl', fi: 'fi-x-school' };

// The pattern 'auto' uses for a lang attribute, if any.
export function autoPattern(lang: string): string | null {
  const l = lang.toLowerCase();
  if (AUTO_LANGUAGES.includes(l)) {
    return l;
  }
  const primary = l.split('-')[0];
  return AUTO_LANGUAGES.includes(primary) ? primary : PREFERRED[primary] ?? null;
}

const VOWELS = /[aąeęioóuyäöüáéíúůýěàèìòùâêîôûæøå]/i;
const require = createRequire(import.meta.url);

export function hyphenator(options: HyphenateOptions): (text: string, lang: string) => string {
  const minLeft = options.minLeft ?? 2;
  const minRight = options.minRight ?? 3;
  const engines = new Map<string, (t: string, o: object) => string>();
  for (const lang of options.languages === 'auto' ? AUTO_LANGUAGES : options.languages) {
    engines.set(lang.toLowerCase(), require(`hyphen/${lang.toLowerCase()}`).hyphenateSync);
  }
  const pick = (lang: string) => {
    const l = lang.toLowerCase();
    const found = engines.get(l) ?? engines.get(l.split('-')[0]) ?? [...engines].find(([k]) => k.split('-')[0] === l.split('-')[0])?.[1];
    // A document without lang attributes and a single language given: that language.
    return found ?? (l === '' && engines.size === 1 ? [...engines.values()][0] : undefined);
  };
  return (text, lang) => {
    const engine = pick(lang);
    if (!engine) {
      return text;
    }
    const polish = lang.toLowerCase().startsWith('pl');
    return engine(text, { minWordLength: options.minWord ?? 7 }).replace(/\S*­\S*/g, (word: string) => {
      const plain = word.replace(/­/g, '');
      // Words with a capital inside (names, acronyms) and addresses (a URL, an e-mail) are left whole; a capital
      // after an opening quote or bracket is the word's first letter.
      const letters = plain.replace(/^[^\p{L}\p{N}]+/u, '');
      if (/\p{Lu}/u.test(letters.slice(1)) || /[/@]|:\/\/|\.\p{L}/u.test(plain)) {
        return plain;
      }
      const cuts: number[] = [];
      let at = 0;
      for (const part of word.split('­').slice(0, -1)) {
        at += part.length;
        cuts.push(at);
      }
      let out = '';
      let prev = 0;
      for (const cut of cuts) {
        const left = plain.slice(prev, cut);
        const right = plain.slice(cut);
        const ok = cut >= minLeft && plain.length - cut >= minRight && (!polish || (VOWELS.test(left) && VOWELS.test(right)));
        if (ok && /\p{L}$/u.test(left) && /^\p{L}/u.test(right)) {
          out += left + '­';
          prev = cut;
        }
      }
      return out + plain.slice(prev);
    });
  };
}

// Letters and digits only: the print adds self-link marks (§, ¶) and typographic quotes that the DOM text lacks.
const norm = (s: string) => s.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

// digits: false compares page starts without digits (contents page numbers are filled in after planning).
// skips: the height above each page start that repeats on every page (a table header), in px of the page.
async function verify(pdf: Buffer, expected: number, starts: string[], box: { top: number; bottom: number }, digits = true, skips: number[] = []): Promise<boolean> {
  const debug = process.env.BREAKWISE_DEBUG;
  const count = (await PDFDocument.load(pdf)).getPageCount();
  if (count !== expected && !debug) {
    return false;
  }
  const pages = await readPdf(pdf);
  const pt = (px: number) => (px * 72) / 96;
  const body = (k: number) => pages[k].lines.filter(l => l.top >= pt(box.top + (k > 0 ? skips[k - 1] ?? 0 : 0)) - 2 && l.bottom <= pages[k].height - pt(box.bottom) + 2);
  const strip = (t: string) => (digits ? norm(t) : norm(t).replace(/\d/g, ''));
  // The first lines with text, together: the planned text can run on past a short first line (a line of
  // preformatted text), and a list marker ("2.") or generated text ("Example 1") can print before it. A float
  // shares its first line with the text beside it, so the whole first line counts too.
  const bad = starts.findIndex((text, k) => {
    const want = strip(text).slice(0, 10);
    if (want === '') {
      return false;
    }
    const all = k + 1 < pages.length ? body(k + 1).filter(l => strip(l.text)) : [];
    // A formula's superscript or numerator prints above the line it belongs to: everything within 24 pt of the
    // page's first line counts as its first line. Columns side by side share lines, so the first column alone counts
    // too.
    const found = (text: (l: PdfLine) => string) => {
      const lines = all.map(l => strip(text(l))).filter(Boolean);
      const top = all.filter(l => l.top < all[0].top + 24).map(l => strip(text(l))).join('');
      // A short first line can end the planned text early: the expected text runs on into the next block.
      return lines.length > 0 && (lines[0].includes(want) || top.includes(want) || lines.slice(0, 3).join('').slice(0, want.length + 12).includes(want)
        || (lines[0].length >= 5 && want.startsWith(lines[0])));
    };
    return !(found(l => l.text) || found(l => l.segments[0]));
  });
  if (debug && (bad >= 0 || count !== expected)) {
    console.error(`breakwise: rendered ${count} pages, planned ${expected}`);
    if (bad >= 0) {
      const prev = body(bad);
      for (let q = Math.max(1, bad - 1); q <= bad + 1 && q < pages.length; q++) {
        const b = body(q);
        console.error(`    page ${q + 1}: "${b[0]?.text.slice(0, 40)}" .. "${b.at(-1)?.text.slice(0, 30)}" @${Math.round(b.at(-1)?.bottom ?? 0)}; planned start "${(starts[q - 1] ?? '').slice(0, 40)}"`);
      }
      console.error(`  first wrong page ${bad + 2}: page ${bad + 1} ends "${prev.at(-1)?.text.slice(0, 50)}" at ${Math.round(prev.at(-1)?.bottom ?? 0)} pt; page ${bad + 2} starts "${pages[bad + 1] ? body(bad + 1).slice(0, 2).map(l => l.text).join(' | ').slice(0, 70) : '-'}", planned "${starts[bad].slice(0, 40)}"`);
    }
  }
  return count === expected && bad < 0;
}

const running = new WeakSet<Page>();

export async function paginate(page: Page, given: PaginateOptions = {}): Promise<PaginateResult> {
  validate(given);
  const options = withPreset(given);
  const root = options.root ?? 'body';
  // Selectors are tried on the page; root has to match.
  const selectors: [string, string | undefined][] = [['root', root], ['toc.links', options.toc?.links], ['atomic', options.atomic],
    ['floats.selector', options.floats?.selector], ['hyphenate.selector', options.hyphenate ? options.hyphenate.selector : undefined],
    ['hyphenate.exclude', options.hyphenate ? options.hyphenate.exclude : undefined]];
  for (const [name, sel] of selectors) {
    if (sel === undefined) {
      continue;
    }
    const found = await page.evaluate(s => {
      try {
        return document.querySelector(s) ? 'yes' : 'no';
      } catch {
        return 'syntax';
      }
    }, sel);
    if (found === 'syntax' || (name === 'root' && found === 'no')) {
      throw new Error(`breakwise: ${name} "${sel}" ${found === 'syntax' ? 'is not a valid selector' : 'matches nothing on the page'}`);
    }
  }
  if (options.pdf?.path) {
    const where = await stat(options.pdf.path).catch(() => null);
    if (where?.isDirectory()) {
      throw new Error(`breakwise: pdf.path "${options.pdf.path}" is a folder, not a file`);
    }
    await access(dirname(options.pdf.path)).catch(() => {
      throw new Error(`breakwise: no folder for pdf.path "${options.pdf!.path}"`);
    });
  }
  if (running.has(page)) {
    throw new Error('breakwise: paginate() is already running on this page; call it once per page at a time');
  }
  running.add(page);
  // The caller's own print emulation is put back afterwards.
  const printing = await page.evaluate(() => matchMedia('print').matches).catch(() => false);
  try {
    return await compose(page, options);
  } finally {
    running.delete(page);
    await page.evaluate(() => (window as any).__bw?.restore()).catch(() => undefined);
    await page.emulateMedia({ media: printing ? 'print' : null }).catch(() => undefined);
  }
}

const OPTION_KEYS = ['pdf', 'root', 'atomic', 'densities', 'scales', 'spacing', 'penalties', 'hyphenate', 'ties', 'preset', 'apply', 'minGain', 'toc', 'running', 'floats', 'fill'];

// Mistakes in the options fail at once with a message, instead of a protocol error halfway or no effect at all.
function validate(options: PaginateOptions) {
  const fail = (what: string) => {
    throw new Error(`breakwise: ${what}`);
  };
  const keys = (name: string, value: object | undefined, allowed: string[]) => {
    for (const key of Object.keys(value ?? {})) {
      if (!allowed.includes(key)) {
        fail(`unknown option "${name ? `${name}.` : ''}${key}" (${name || 'options'}: ${allowed.join(', ')})`);
      }
    }
  };
  const number = (name: string, value: unknown, min: number, max = Infinity) => {
    if (value !== undefined && !(typeof value === 'number' && value >= min && value <= max)) {
      fail(`${name} must be a number from ${min}${max < Infinity ? ` to ${max}` : ' up'}, got ${String(value)}`);
    }
  };
  keys('', options, OPTION_KEYS);
  if (options.apply !== undefined && !['when-better', 'always'].includes(options.apply)) {
    fail(`apply must be "when-better" or "always", got "${options.apply}"`);
  }
  number('minGain', options.minGain, 0);
  keys('penalties', options.penalties, [...Object.keys(DEFAULT_PENALTIES), ...Object.keys(BROWSER_PENALTIES)]);
  for (const [key, value] of Object.entries(options.penalties ?? {})) {
    number(`penalties.${key}`, value, 0);
  }
  // Nested options are objects (fill may also be true or false).
  for (const name of ['toc', 'running', 'floats', 'penalties', 'fill'] as const) {
    const value = options[name];
    if (value !== undefined && !(name === 'fill' && typeof value === 'boolean') && (typeof value !== 'object' || value === null || Array.isArray(value))) {
      fail(`${name} must be an object${name === 'fill' ? ' or a boolean' : ''}, got ${JSON.stringify(value)}`);
    }
  }
  if (options.toc !== undefined) {
    keys('toc', options.toc, ['links']);
    if (typeof options.toc.links !== 'string' || !options.toc.links) {
      fail('toc.links (a selector for the contents links) is required');
    }
  }
  if (options.running !== undefined) {
    keys('running', options.running, ['level', 'box', 'style', 'firstPage']);
    const boxes = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
    if (options.running.box !== undefined && !boxes.includes(options.running.box)) {
      fail(`running.box must be one of ${boxes.join(', ')}, got "${options.running.box}"`);
    }
    number('running.level', options.running.level, 1, 6);
  }
  if (options.floats !== undefined) {
    keys('floats', options.floats, ['selector', 'anchor']);
    if (typeof options.floats.selector !== 'string' || !options.floats.selector) {
      fail('floats.selector is required');
    }
  }
  if (typeof options.fill === 'object') {
    keys('fill', options.fill, ['max']);
    number('fill.max', options.fill.max, 0);
  }
  if (options.hyphenate !== undefined && options.hyphenate !== false && (typeof options.hyphenate !== 'object' || options.hyphenate === null)) {
    fail(`hyphenate must be false or an object like { languages: ['pl'] }, got ${JSON.stringify(options.hyphenate)}`);
  }
  if (options.hyphenate) {
    keys('hyphenate', options.hyphenate, ['languages', 'selector', 'exclude', 'minLeft', 'minRight', 'minWord']);
    number('hyphenate.minLeft', options.hyphenate.minLeft, 1);
    number('hyphenate.minRight', options.hyphenate.minRight, 1);
    number('hyphenate.minWord', options.hyphenate.minWord, 1);
  }
  if (options.preset !== undefined && !Object.hasOwn(PRESETS, options.preset)) {
    fail(`preset must be one of ${Object.keys(PRESETS).join(', ')}, got ${JSON.stringify(options.preset)}`);
  }
  if (options.ties !== undefined && options.ties !== false && (typeof options.ties !== 'object' || options.ties === null)) {
    fail(`ties must be false or an object like { languages: ['pl'] }, got ${JSON.stringify(options.ties)}`);
  }
  if (options.ties) {
    keys('ties', options.ties, ['languages', 'exclude']);
    const langs = options.ties.languages;
    if (langs !== 'auto' && (!Array.isArray(langs) || langs.some(l => typeof l !== 'string' || !TIE_RULES[l.toLowerCase()]))) {
      fail(`ties.languages must be 'auto' or a list of ${Object.keys(TIE_RULES).join(', ')}, got ${JSON.stringify(langs)}`);
    }
  }
  if (options.pdf !== undefined && (typeof options.pdf !== 'object' || options.pdf === null || Array.isArray(options.pdf))) {
    fail('pdf must be an object of page.pdf options');
  }
  number('pdf.scale', options.pdf?.scale, 0.1, 2);
  if (options.pdf?.pageRanges !== undefined) {
    parseRanges(options.pdf.pageRanges);
  }
  if (options.spacing !== undefined && typeof options.spacing !== 'function') {
    fail('spacing must be a function from a density k to CSS, e.g. k => `:root { --gap: ${k}; }`');
  }
  for (const k of options.densities ?? []) {
    if (!(k > 0 && k <= 1)) {
      fail(`densities must lie in (0, 1], got ${k}`);
    }
  }
  const scales = options.scales ?? [];
  for (const k of scales) {
    if (!(k >= 0.1 && k <= 2)) {
      fail(`scales must lie between 0.1 and 2 (Chromium's range), got ${k}`);
    }
  }
  if (scales.some((k, i) => i > 0 && k >= scales[i - 1])) {
    fail(`scales are tried largest first and must be in decreasing order, got [${scales.join(', ')}]`);
  }
  const anchor = options.floats?.anchor;
  if (anchor !== undefined && (anchor.split('{').length !== anchor.split('}').length || /\{(?![\w-]+\})/.test(anchor))) {
    fail(`floats.anchor "${anchor}" has a { without a matching attribute name and }`);
  }
  if (options.hyphenate && options.hyphenate.languages !== 'auto') {
    if (!Array.isArray(options.hyphenate.languages)) {
      fail(`hyphenate.languages must be a list of pattern names or 'auto', got ${JSON.stringify(options.hyphenate.languages)}`);
    }
    for (const lang of options.hyphenate.languages) {
      try {
        require(`hyphen/${lang.toLowerCase()}`);
      } catch (e) {
        fail(`no hyphenation patterns "${lang}" in the hyphen package${(e as { code?: string }).code === 'MODULE_NOT_FOUND' ? '' : ` (${(e as Error).message})`}`);
      }
    }
  }
}

// Gaps at the foot of pages and a nearly empty last page, read from the PDF itself, so Chromium's layout and a
// plan are scored the same way.
async function layoutCost(pdf: Buffer, box: { top: number; bottom: number; height: number }, p: Penalties): Promise<number> {
  const pages = await readPdf(pdf);
  const pt = (px: number) => (px * 72) / 96;
  const height = pt(box.height);
  let cost = 0;
  pages.forEach((page, k) => {
    const lines = page.lines.filter(l => l.top >= pt(box.top) - 2 && l.bottom <= page.height - pt(box.bottom) + 2);
    const used = lines.length ? Math.min(1, (Math.max(...lines.map(l => l.bottom)) - pt(box.top)) / height) : 0;
    if (k < pages.length - 1) {
      cost += p.hole * (1 - used) * (1 - used);
    } else if (k > 0 && used < p.runtFill) {
      cost += p.runt * (1 - used / p.runtFill);
    }
  });
  return cost;
}

// Page numbers of link targets (href="#fragment" as written), from the named destinations Chromium writes for them.
// Chromium names a destination by the percent-encoded id ("rozdzia%C5%82-1" for id="rozdział-1"), while a link may
// spell the fragment either way, so each spelling is tried.
async function linkPages(pdf: Buffer, fragments: string[]): Promise<Map<string, number>> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const out = new Map<string, number>();
  for (const fragment of new Set(fragments)) {
    let decoded = fragment;
    try {
      decoded = decodeURIComponent(fragment);
    } catch {
      // A lone % stays as written.
    }
    for (const name of new Set([fragment, decoded, encodeURIComponent(decoded), encodeURI(decoded)])) {
      const dest = await doc.getDestination(name).catch(() => null);
      if (dest) {
        out.set(fragment, (await doc.getPageIndex(dest[0])) + 1);
        break;
      }
    }
  }
  return out;
}

// Pages of all headings, in document order, from the PDF outline (page.pdf with outline: true).
async function headingPages(pdf: Buffer): Promise<{ title: string; page: number }[]> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const out: { title: string; page: number }[] = [];
  const walk = async (items: any[] | null) => {
    for (const item of items ?? []) {
      const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
      if (dest) {
        out.push({ title: item.title, page: (await doc.getPageIndex(dest[0])) + 1 });
      }
      await walk(item.items);
    }
  };
  await walk(await doc.getOutline());
  return out;
}

const MARGIN_BOXES = ['top-left-corner', 'top-left', 'top-center', 'top-right', 'top-right-corner', 'bottom-left-corner', 'bottom-left',
  'bottom-center', 'bottom-right', 'bottom-right-corner', 'left-top', 'left-middle', 'left-bottom', 'right-top', 'right-middle', 'right-bottom'];

// Chapter headers are drawn onto the finished PDF, so they never change its layout. The document itself prints
// them first, with its content hidden, so its @page rules and fonts apply: page 1 carries the first page's header,
// then one page per distinct header, each a named page whose other margin boxes are emptied. pdf-lib then places
// each one on its pages.
async function overlayHeaders(pdf: Buffer, print: (css: string, count: number) => Promise<Buffer>, titles: (string | null)[], r: RunningOptions): Promise<Buffer> {
  const distinct = [...new Set(titles.slice(1).filter((t): t is string => t !== null))];
  const sheet = [titles[0], ...distinct];
  const at = r.box ?? 'top-center';
  const style = r.style ?? 'font: 9pt sans-serif; color: #57606a;';
  const css = sheet
    .map((t, i) => {
      const boxes = MARGIN_BOXES.map(b => (b === at && t !== null ? `@${b} { content: ${cssString(t)}; ${style} }` : `@${b} { content: none; }`));
      return `@page bw-h${i} { background: none; border: none; ${boxes.join(' ')} }`;
    })
    .join('\n');
  const heads = await PDFDocument.load(await print(css, sheet.length));
  const doc = await PDFDocument.load(pdf);
  const embedded = await doc.embedPdf(heads, sheet.map((_, i) => i));
  doc.getPages().forEach((p, k) => {
    const t = titles[k];
    if (t !== null) {
      p.drawPage(embedded[k === 0 ? 0 : 1 + distinct.indexOf(t)]);
    }
  });
  return Buffer.from(await doc.save());
}

const cssString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\s+/g, ' ')}"`;

type Move = { u: number; after?: number; before?: number };

// A plan over measured units. With floating figures, the flow (everything else) and the figures are planned together
// (solveFloats) and the result is given in measured units again: each page's first unit and column starts, and where
// each figure moves. A figure stays in the flow when its anchor is in another band or a figure itself.
type Planned = PlannedPage & { seq: number[] };

// Padding that fills the columns (the fill option): [unit, px] for blocks of the plan's pages, px measured as units are.
function fillPads(units: MeasuredUnit[], pages: Planned[], capacities: { first: number; rest: number }, max: number, share = 1): [number, number][] {
  const out: [number, number][] = [];
  pages.forEach((pg, n) => {
    const seq = pg.seq.map(u => units[u]);
    const capacity = n === 0 ? capacities.first : capacities.rest;
    // The columns as the plan split them.
    const runs = pageColumns(seq, (pg.columns ?? []).map(u => pg.seq.indexOf(u)));
    // Room left at the foot of a page that is not the last, kept 2 px short of it.
    const slack = n < pages.length - 1 ? Math.max(0, capacity - pg.used - 2) : 0;
    runs.forEach((run, r) => {
      if (!run.band) {
        return;
      }
      const target = run.height + (r === runs.length - 1 ? slack : 0);
      for (const [from, to, height] of run.cols) {
        const blocks = [];
        for (let k = from; k < to; k++) {
          if (seq[k].kind === 'block' && !seq[k].heading) {
            blocks.push(pg.seq[k]);
          }
        }
        const per = blocks.length ? Math.min(max, ((target - height) * share) / blocks.length) : 0;
        if (per > 0.5) {
          out.push(...blocks.map(u => [u, per] as [number, number]));
        }
      }
    });
  });
  return out;
}

function planUnits(units: MeasuredUnit[], capacities: Capacity, penalties?: Partial<Penalties>): { pages: Planned[]; moves: Move[] } | null {
  // A unit a figure may stand after: the last of its paragraph or table; one it may stand before: the first.
  const last = (u: number) => u + 1 >= units.length || units[u + 1].group !== units[u].group;
  const firstOf = (u: number) => u === 0 || units[u - 1].group !== units[u].group;
  const floating = units.map((u, i) => !!u.float && u.anchor !== undefined && (u.anchor < 0 || (!units[u.anchor].float && (units[u.anchor].band === u.band || !!u.spans))) && i >= 0);
  if (!floating.some(Boolean)) {
    const pages = solve(units, capacities, penalties);
    return pages && { pages: pages.map(pg => ({ ...pg, seq: Array.from({ length: pg.end - pg.start }, (_, k) => pg.start + k) })), moves: [] };
  }
  const flowIdx = units.map((_, i) => i).filter(i => !floating[i]);
  const position = new Map(flowIdx.map((u, k) => [u, k]));
  // The anchor moves to the end of its paragraph or table.
  const end = (u: number) => {
    let e = u;
    while (!last(e)) {
      e++;
    }
    return e;
  };
  const figures = units
    .map((u, i) => ({ i, anchor: floating[i] ? (u.anchor! < 0 ? -1 : position.get(end(u.anchor!)) ?? -1) : -2 }))
    .filter(f => f.anchor > -2)
    .sort((a, b) => a.anchor - b.anchor || a.i - b.i);
  // A figure cannot go before a unit in the middle of a paragraph or a table.
  const flow = flowIdx.map(u => ({ ...units[u], ...(firstOf(u) ? {} : { noFloatBefore: true }) }));
  const floats: Float[] = figures.map(f => ({ unit: units[f.i], anchor: f.anchor }));
  const pages = solveFloats(flow, floats, capacities, penalties);
  if (!pages) {
    return null;
  }
  const moves: Move[] = [];
  const planned = pages.map(pg => {
    const q = Math.min(...pg.floats.map(f => f.k), floats.length);
    const r = pg.floats.length ? Math.max(...pg.floats.map(f => f.k)) + 1 : q;
    const seq = pageUnits(flow, floats, pg.start, pg.end, q, r).map(x => (x.flow !== undefined ? flowIdx[x.flow] : figures[x.float!].i));
    for (const f of pg.floats) {
      const a = floats[f.k].anchor;
      moves.push(f.here ? (a < 0 ? { u: figures[f.k].i, before: flowIdx[0] } : { u: figures[f.k].i, after: flowIdx[a] }) : { u: figures[f.k].i, before: flowIdx[pg.start] });
    }
    return { start: seq[0], end: seq[seq.length - 1] + 1, used: pg.used, cost: pg.cost, seq, ...(pg.columns ? { columns: pg.columns.map(c => seq[c]) } : {}) };
  });
  return { pages: planned, moves };
}

async function compose(page: Page, options: PaginateOptions): Promise<PaginateResult> {
  // path and pageRanges apply to the finished PDF only (every print before it is a trial of the whole document), and
  // the caller's scale multiplies every font scale tried.
  const { path: savePath, pageRanges, scale: userScale = 1, ...given } = options.pdf ?? {};
  const pdfOptions: PdfOptions = { format: 'A4', printBackground: true, ...given };
  const root = options.root ?? 'body';
  const box = await printBox(page, pdfOptions);
  const penalties = { ...BROWSER_PENALTIES, ...options.penalties };
  const pagePenalties = { ...DEFAULT_PENALTIES, ...options.penalties };
  const densities = options.densities ?? [1, 0.85, 0.7];
  const det = <T>(fn: string, arg?: unknown) => page.evaluate(([f, a]) => (window as any).__bw[f as string](a), [fn, arg] as const) as Promise<T>;

  await page.emulateMedia({ media: 'print' });
  await page.evaluate(install);
  await det('enter');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  let ties = 0;
  if (options.ties) {
    const langs = options.ties.languages;
    const rules = langs === 'auto' ? TIE_RULES : Object.fromEntries(langs.map(l => [l.toLowerCase(), TIE_RULES[l.toLowerCase()]]));
    ties = await page.evaluate(([r, exc, l]) => (window as any).__bw.tie(r, exc, l),
      [root, options.ties.exclude ?? 'code, pre, kbd, samp, script, style, textarea, math, svg, .katex, .no-ties', rules] as const);
  }
  if (options.hyphenate) {
    const h = options.hyphenate;
    const targets: [string, string][] = await page.evaluate(
      ([r, sel, exc]) => (window as any).__bw.hyphenTargets(r, sel, exc),
      [root, h.selector ?? 'p, li, dd, blockquote, figcaption', h.exclude ?? 'code, pre, a, abbr, h1, h2, h3, h4, h5, h6, table, .no-hyphen'] as const,
    );
    let languages = h.languages;
    if (languages === 'auto') {
      // The document's languages with a pattern, less those Chromium hyphenates itself (tried on a sample of each).
      const found = new Map<string, string>();
      const samples = new Map<string, string>();
      for (const [text, lang] of targets) {
        const pattern = autoPattern(lang);
        if (pattern) {
          found.set(lang, pattern);
          samples.set(lang, ((samples.get(lang) ?? '') + ' ' + text).slice(0, 400));
        }
      }
      const native = await det<string[]>('nativeHyphens', [...samples]);
      languages = [...new Set([...found].filter(([lang]) => !native.includes(lang)).map(([, pattern]) => pattern))];
      if (process.env.BREAKWISE_DEBUG) {
        console.error(`breakwise: hyphenate auto: ${JSON.stringify([...found])}, Chromium itself: ${JSON.stringify(native)}`);
      }
    }
    const hyph = hyphenator({ ...h, languages });
    await det('setHyphenated', targets.map(([t, lang]) => hyph(t, lang)));
  }
  // Content wider than the paper makes Chromium lay the page out wider and shrink it to fit, at most by 1.5
  // (its maximum shrink factor 2 over its minimum 4/3, measured from PDF font sizes). The mirror follows, and the
  // page height grows by the same factor.
  const mirror = async (scale: number) => page.evaluate(([w, h]) => (window as any).__bw.mirror(w, h), [box.width * scale, box.height * scale]) as Promise<number>;
  // The caller's scale lays the page out 1/scale wider, as Chromium does.
  const laid = 1 / userScale;
  const overflow = await mirror(laid);
  const scale = laid * (overflow > box.width * laid + 1 ? Math.min(overflow / (box.width * laid), MAX_SHRINK) : 1);
  if (scale !== laid) {
    await mirror(scale);
  }
  const hyphens = await det<{ kept: number; dropped: number }>('dropUnusedHyphens');
  // Chromium's own layout before any placeholder: what a contents step that cannot be kept falls back to.
  let untouched: { pdf: Buffer; mark: number } | null = null;
  if (options.toc) {
    // Placeholders as wide as the page numbers will be, so the contents take their final space in every measurement.
    const mark = await det<number>('checkpoint');
    await det('hideMirror', true);
    const pdf = await page.pdf({ ...pdfOptions, scale: userScale });
    await det('hideMirror', false);
    untouched = { pdf, mark };
    const digits = Math.max(2, String((await PDFDocument.load(pdf)).getPageCount()).length);
    const count = (await det<string[]>('tocTargets', options.toc.links)).length;
    await det('fillToc', { selector: options.toc.links, numbers: Array(count).fill('0'.repeat(digits)) });
    await mirror(scale);
  }
  await det('begin', root);
  let printOptions: PdfOptions = { ...pdfOptions, scale: userScale };
  // The mirror is built once per font scale; it leaves the layout while the live page prints.
  const print = async (options = printOptions) => {
    await det('hideMirror', true);
    const data = await page.pdf(options);
    await det('hideMirror', false);
    return data;
  };

  // Chromium's own layout is both the fallback and the ceiling: a plan may never add a page.
  const baseline = await print();
  const limit = (await PDFDocument.load(baseline)).getPageCount();
  let reason: PaginateResult['reason'] = 'no-plan';
  let baselineCost: number | undefined;
  type Candidate = { k: number; pages: Planned[]; moves: Move[]; units: MeasuredUnit[]; cost: number; safety: number };
  // A layout found: a plan (c, with the text each page should start with), or Chromium's own with tighter settings.
  type Outcome = { pdf: Buffer; pages: number; k: number; scale: number; c?: Candidate; starts?: string[]; skips?: number[]; filled?: boolean };
  const atScale = (fontScale: number) => ({ ...pdfOptions, scale: userScale * fontScale });
  const scales = options.scales ?? [1];
  // A named page of another size (a wide table printed in landscape) breaks the single page box a plan assumes.
  // Breaks to a left or right page (break-before: left, right, recto, verso) can add blank pages, which no plan models.
  const otherSize = await page.evaluate(selector => {
    const names = new Set<string>();
    const side = /(page-)?break-(before|after)\s*:\s*(left|right|recto|verso)/;
    let sided = false;
    const walk = (rules: CSSRuleList) => {
      for (const r of rules) {
        try {
          if (r instanceof CSSStyleRule && side.test(r.cssText)) {
            sided = true;
          }
          if (r instanceof CSSPageRule) {
            const name = r.selectorText.split(':')[0].trim();
            if (name && r.style.getPropertyValue('size')) {
              names.add(name);
            }
          } else if (r instanceof CSSImportRule) {
            walk(r.styleSheet!.cssRules);
          } else if ('cssRules' in r) {
            walk((r as CSSGroupingRule).cssRules);
          }
        } catch {
          // Unreadable cross-origin rules.
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        walk(sheet.cssRules);
      } catch {
        // Unreadable cross-origin sheet.
      }
    }
    const all = [...(document.querySelector(selector) ?? document.body).querySelectorAll('*')];
    sided ||= all.some(e => side.test(e.getAttribute('style') ?? ''));
    const sides = new Set(['left', 'right', 'recto', 'verso']);
    return (names.size > 0 && all.some(e => names.has(getComputedStyle(e).page) && e.checkVisibility()))
      || (sided && all.some(e => (sides.has(getComputedStyle(e).breakBefore) || sides.has(getComputedStyle(e).breakAfter)) && e.checkVisibility()));
  }, root);
  // Every font scale, largest first: the plans measured at it, and when none holds, Chromium's own layout with
  // tighter spacing and no forced breaks. The fewest pages win; a tie keeps the larger font and the looser spacing.
  // A smaller font or tighter spacing has to save a page on what was found before.
  let best: Outcome | null = null;
  // The outcome whose changes are on the live page; the chosen one stays there (until paginate() restores the page)
  // for the finishing steps.
  let live: Outcome | null = null;
  let mirrorAt = 1;
  const measureAt = async (fontScale: number) => {
    const f = scale / fontScale;
    if (fontScale !== mirrorAt) {
      await mirror(f);
      mirrorAt = fontScale;
    }
    const measureOptions = { root, atomic: options.atomic ?? 'figure, img, svg, pre, [data-keep]', capacity: box.height * f, penalties, floats: options.floats };
    const out: { k: number; units: MeasuredUnit[] }[] = [];
    for (const k of densities) {
      await det('density', { k, css: k === 1 ? '' : options.spacing?.(k) ?? '' });
      out.push({ k, units: await det<MeasuredUnit[]>('measure', measureOptions) });
      await det('keepRefs', `${fontScale} ${k}`);
    }
    return out;
  };
  // One try of a plan; share: the part of the room left that the fill option spreads.
  const applyOnce = async (fontScale: number, c: Candidate, share: number) => {
    const f = scale / fontScale;
    await det('density', { k: c.k, css: c.k === 1 ? '' : options.spacing?.(c.k) ?? '' });
    await det('useRefs', `${fontScale} ${c.k}`);
    await det('setDensity', { k: c.k, css: c.k === 1 ? '' : options.spacing?.(c.k) ?? '' });
    const starts: string[] = await det('apply', { starts: c.pages.slice(1).map(p => p.start), columns: c.pages.flatMap(p => p.columns ?? []), moves: c.moves });
    if (share) {
      const max = typeof options.fill === 'object' ? options.fill.max ?? 22 : 22;
      await det('pad', fillPads(c.units, c.pages, { first: (box.firstHeight * f - (c.units[0].above ?? 0)) * c.safety, rest: box.height * f * c.safety }, max, share));
    }
    // A header repeated above a page start, in px of the printed page.
    const skips = c.pages.slice(1).map(p => (c.units[p.start].kind === 'row' ? 0 : (c.units[p.start].repeat ?? 0) / f));
    const pdf = await print(atScale(fontScale));
    return { pdf, starts, skips, ok: await verify(pdf, c.pages.length, starts, box, true, skips) };
  };
  // A plan is tried as it is first: one that does not hold gains nothing from filled columns. One that holds is tried
  // with the fill option's columns, then with half of it, and kept as it is when neither holds.
  const applyPlan = async (fontScale: number, c: Candidate): Promise<{ pdf: Buffer; starts: string[]; skips: number[]; ok: boolean; filled: boolean }> => {
    const plain = await applyOnce(fontScale, c, 0);
    if (!plain.ok || !options.fill) {
      return { ...plain, filled: false };
    }
    for (const share of [1, 0.5]) {
      await det('reset');
      const filled = await applyOnce(fontScale, c, share);
      if (filled.ok) {
        return { ...filled, filled: true };
      }
      if (process.env.BREAKWISE_DEBUG) {
        console.error(`breakwise: scale ${fontScale}, density ${c.k}: the plan does not hold with ${share * 100}% fill`);
      }
    }
    await det('reset');
    return { ...(await applyOnce(fontScale, c, 0)), filled: false };
  };
  for (const fontScale of scales) {
    if (best?.pages === 1) {
      break;
    }
    if (live) {
      await det('reset');
      live = null;
    }
    const ceiling: number = best ? best.pages : limit;
    let found: Outcome | null = null;
    if (!otherSize) {
      const f = scale / fontScale;
      const candidates: Candidate[] = [];
      for (const { k, units } of await measureAt(fontScale)) {
        // Nothing measured (an empty body): nothing to plan.
        if (!units.length) {
          continue;
        }
        const capacities = { first: box.firstHeight * f - (units[0].above ?? 0), rest: box.height * f };
        for (const safety of SAFETY) {
          const plan = planUnits(units, { first: capacities.first * safety, rest: capacities.rest * safety }, options.penalties);
          if (plan) {
            candidates.push({ k, pages: plan.pages, moves: plan.moves, units, cost: plan.pages.reduce((s, p) => s + p.cost, 0), safety });
          }
        }
      }
      candidates.sort((a, b) => a.pages.length - b.pages.length || b.k - a.k || b.safety - a.safety || a.cost - b.cost);
      const allowed: Candidate[] = candidates.filter(c => (c.k === 1 && fontScale === 1 ? c.pages.length <= limit : c.pages.length < ceiling));
      if (!allowed.length && candidates.length && reason === 'no-plan') {
        reason = 'over-limit';
      }
      if (process.env.BREAKWISE_DEBUG && candidates.length) {
        console.error(`breakwise: scale ${fontScale}: best plan ${candidates[0].pages.length} pages, Chromium ${limit}, so far ${ceiling}`);
      }
      for (const c of allowed) {
        const tried = await applyPlan(fontScale, c);
        if (!tried.ok) {
          await det('reset');
          reason = 'render-mismatch';
          if (process.env.BREAKWISE_DEBUG) {
            console.error(`breakwise: scale ${fontScale}, density ${c.k}: planned ${c.pages.length} pages, render disagreed`);
          }
          continue;
        }
        baselineCost ??= await layoutCost(baseline, box, pagePenalties);
        const gain = c.pages.length < limit ? Infinity : baselineCost - (await layoutCost(tried.pdf, box, pagePenalties));
        if ((options.apply ?? 'when-better') === 'always' || gain >= (options.minGain ?? 100)) {
          found = { pdf: tried.pdf, pages: c.pages.length, k: c.k, scale: fontScale, c, starts: tried.starts, skips: tried.skips, filled: tried.filled };
          live = found;
          break;
        }
        await det('reset');
        reason = 'no-gain';
        break;
      }
    }
    if (!found) {
      // Chromium's own layout, tighter: the page count alone decides. The tightest spacing first: when even it saves
      // no page at this font size, no looser one does; when it does, the loosest spacing with as few pages wins.
      const tryAt = async (k: number) => {
        const mark = await det<number>('checkpoint');
        await det('setDensity', { k, css: k === 1 ? '' : options.spacing?.(k) ?? '' });
        const pdf = await print(atScale(fontScale));
        await det('rollback', mark);
        return { pdf, pages: (await PDFDocument.load(pdf)).getPageCount(), k, scale: fontScale };
      };
      const order = densities.filter(k => !(k === 1 && fontScale === 1)).sort((a, b) => a - b);
      const tightest = order.length ? await tryAt(order[0]) : null;
      if (tightest && tightest.pages < ceiling) {
        found = tightest;
        for (const k of order.slice(1).reverse()) {
          const loose = await tryAt(k);
          if (loose.pages <= tightest.pages) {
            found = loose;
            break;
          }
        }
      }
    }
    if (found) {
      best = found;
    }
  }
  // The winner goes back onto the live page for the finishing steps, unless it is still there.
  if (best && live !== best) {
    if (live) {
      await det('reset');
      live = null;
    }
    if (best.c) {
      if (best.scale !== mirrorAt) {
        await measureAt(best.scale);
      }
      const again = await applyPlan(best.scale, best.c);
      if (again.ok) {
        best = { ...best, pdf: again.pdf, starts: again.starts, skips: again.skips, filled: again.filled };
      } else {
        await det('reset');
        best = null;
        reason = 'render-mismatch';
      }
    } else {
      await det('setDensity', { k: best.k, css: best.k === 1 ? '' : options.spacing?.(best.k) ?? '' });
    }
  }
  if (best) {
    printOptions = atScale(best.scale);
    reason = best.c ? undefined : reason;
  }
  const pages = best ? best.pages : limit;
  const result: PaginateResult = best
    ? { pdf: best.pdf, pages, chromiumPages: limit, applied: true, density: best.k, scale: best.scale, hyphens, ties, ...(best.c ? { planned: best.c.pages.map(({ seq, ...pg }) => pg), filled: !!best.filled } : { reason }) }
    : { pdf: baseline, pages, chromiumPages: limit, applied: false, density: 1, scale: 1, reason, hyphens, ties };
  const chosen = best?.c ? { starts: best.starts!, skips: best.skips! } : null;
  // A finishing step is kept only if the layout survives it: same page count and, with a plan, same page starts.
  const holds = async (pdf: Buffer) => (chosen ? verify(pdf, pages, chosen.starts, box, !options.toc, chosen.skips) : (await PDFDocument.load(pdf)).getPageCount() === pages);

  if (options.toc) {
    const mark = await det<number>('checkpoint');
    const ids = await det<string[]>('tocTargets', options.toc.links);
    let pdf = result.pdf;
    let ok = false;
    let found = new Map<string, number>();
    for (let pass = 0; pass < 3 && !ok; pass++) {
      const at = await linkPages(pdf, ids);
      found = at;
      const changed = await det<boolean>('fillToc', { selector: options.toc.links, numbers: ids.map(id => String(at.get(id) ?? '')) });
      if (changed) {
        pdf = await print();
      }
      ok = !changed && (await holds(pdf));
      if (process.env.BREAKWISE_DEBUG) {
        console.error(`breakwise: toc pass ${pass}: changed ${changed}, holds ${ok}`);
      }
    }
    if (ok) {
      result.pdf = pdf;
      // Entries whose target is in the PDF; the others got no number.
      result.toc = ids.filter(id => found.has(id)).length;
    } else {
      // Given up: the numbers and the placeholders go, and the layout has to hold without them; otherwise the page is
      // put back as it was and Chromium's own PDF of it is returned.
      await det('rollback', mark);
      await det('clearToc', options.toc.links);
      const bare = await print();
      if (await holds(bare)) {
        result.pdf = bare;
      } else {
        await det('rollback', untouched!.mark);
        Object.assign(result, { pdf: untouched!.pdf, pages: (await PDFDocument.load(untouched!.pdf)).getPageCount(), applied: false, density: 1, scale: 1,
          planned: undefined, filled: undefined, reason: 'render-mismatch' });
        printOptions = atScale(1);
      }
    }
  }

  if (options.running) {
    const r = options.running;
    await det('hideMirror', true);
    // Chromium writes the outline only into a tagged PDF.
    const outlined = await page.pdf({ ...printOptions, outline: true, tagged: true, path: undefined });
    await det('hideMirror', false);
    const found = await headingPages(outlined);
    const levels = await det<[number, string][]>('headings');
    // Outline entries and headings are both in document order and are paired by text: the outline can hold more
    // (role="heading" elements) and its titles can repeat the heading text, so title and level come from the heading.
    const key = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
    const chapters: { page: number; title: string; level: number }[] = [];
    let next = 0;
    for (const [level, title] of levels) {
      const j = found.findIndex((h, i) => i >= next && key(title) !== '' && key(h.title).startsWith(key(title)));
      if (j >= 0) {
        next = j + 1;
        if (level <= (r.level ?? 2)) {
          chapters.push({ page: found[j].page, title, level });
        }
      }
    }
    const perPage = Array.from({ length: result.pages }, (_, k) => {
      const first = chapters.findIndex(h => h.page === k + 1);
      return k === 0 && !r.firstPage ? -1 : first >= 0 ? first : chapters.findLastIndex(h => h.page < k + 1);
    });
    const same = (await PDFDocument.load(outlined)).getPageCount() === result.pages;
    result.running = same && perPage.some(c => c >= 0);
    if (result.running) {
      const printHeads = async (css: string, count: number) => {
        const mark = await det<number>('checkpoint');
        await det('headerPages', { css, count });
        try {
          return await page.pdf({ ...printOptions, path: undefined, outline: false, tagged: false, displayHeaderFooter: false });
        } finally {
          await det('rollback', mark);
        }
      };
      result.pdf = await overlayHeaders(result.pdf, printHeads, perPage.map(c => (c >= 0 ? chapters[c].title : null)), r);
    }
    if (process.env.BREAKWISE_DEBUG) {
      console.error('breakwise: running', JSON.stringify({ perPage, same }));
    }
  }
  if (pageRanges) {
    result.pdf = await selectPages(result.pdf, pageRanges);
  }
  if (savePath) {
    await writeFile(savePath, result.pdf);
  }
  return result;
}

// page.pdf's pageRanges ("1-5, 8, 11-13", "-3", "4-") as [from, to] pairs, 1-based; an open end is Infinity.
function parseRanges(ranges: string): [number, number][] {
  const bad = () => new Error(`breakwise: pdf.pageRanges "${ranges}" is not a list of page numbers from 1 like "1-5, 8, 11-13"`);
  if (typeof ranges !== 'string') {
    throw bad();
  }
  return ranges.split(',').map(p => p.trim()).filter(Boolean).map(part => {
    const m = /^(\d*)\s*(-\s*(\d*))?$/.exec(part);
    if (!m || part === '-') {
      throw bad();
    }
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : Infinity) : from;
    if (from < 1 || to < from) {
      throw bad();
    }
    return [from, to];
  });
}

// The pages page.pdf's pageRanges names, taken from the finished PDF.
async function selectPages(pdf: Buffer, ranges: string): Promise<Buffer> {
  const src = await PDFDocument.load(pdf);
  const count = src.getPageCount();
  const wanted: number[] = [];
  for (const [from, to] of parseRanges(ranges)) {
    for (let n = from; n <= Math.min(to, count); n++) {
      wanted.push(n - 1);
    }
  }
  if (!wanted.length) {
    throw new Error(`breakwise: pdf.pageRanges "${ranges}" selects none of the ${count} pages`);
  }
  const out = await PDFDocument.create();
  for (const p of await out.copyPages(src, wanted)) {
    out.addPage(p);
  }
  return Buffer.from(await out.save());
}
