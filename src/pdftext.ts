import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

// segments: the line's text split where a gap is wider than 1.2 times the font size (side-by-side columns).
export interface PdfLine { y: number; top: number; bottom: number; text: string; x0: number; x1: number; gaps: number[]; size: number; segments: string[] }
export interface PdfPage { width: number; height: number; lines: PdfLine[] }

export async function readPdf(data: Uint8Array): Promise<PdfPage[]> {
  const doc = await getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise;
  const pages: PdfPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = content.items.flatMap(i => ('str' in i && i.str.trim() ? [{
      str: i.str, x: i.transform[4], y: view.height - i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height,
    }] : []));
    // Larger text first, so a superscript finds the line of the word it is glued to already there.
    items.sort((a, b) => b.h - a.h || a.y - b.y || a.x - b.x);
    const lines: PdfLine[] = [];
    for (const it of items) {
      // The line's baseline; or a superscript or subscript: smaller, off the baseline and glued to a word of the
      // line (a numerator or a smaller item in the next column stays on its own line).
      const glued = (o: { x: number; y: number; w: number; h: number }) => {
        const big = Math.max(o.h, it.h);
        const [base, small] = o.h >= it.h ? [o, it] : [it, o];
        const touches = Math.abs(small.x - (base.x + base.w)) < big * 0.1 || Math.abs(base.x - (small.x + small.w)) < big * 0.1;
        // At least half the size: a drop cap beside the first lines of its paragraph is not a superscript.
        return Math.abs(o.y - it.y) < big * 0.55 && small.h < big * 0.9 && small.h > big * 0.5 && touches;
      };
      // The baseline tolerance follows the larger size, unless the line is a drop cap's (more than twice the size).
      const tolerance = (l: PdfLine) => 0.4 * (l.size <= 2 * it.h ? Math.max(it.h, l.size) : it.h);
      // One baseline per size: two lines of small text beside a large heading stay two lines.
      const other = (l: PdfLine) => (l as any).items.some((o: { y: number; h: number }) => Math.abs(o.h - it.h) < it.h * 0.1 && Math.abs(o.y - it.y) >= it.h * 0.4);
      // A second index beside or under one already on the line (x² then a subscript i, an isotope's mass and atomic
      // numbers): the same size as that index, touching or overlapping it, within the line's height, and that index
      // glued to a larger word of the line (two lines of small text beside a heading are not indexes).
      type Item = { x: number; y: number; w: number; h: number };
      const near = (a: Item, b: Item, gap: number) => a.x <= b.x + b.w + gap && b.x <= a.x + a.w + gap;
      const paired = (l: PdfLine) => l.size * 0.9 > it.h && Math.abs(l.y - it.y) < l.size * 0.6
        && (l as any).items.some((o: Item) => Math.abs(o.h - it.h) < it.h * 0.1 && Math.abs(o.y - l.y) >= l.size * 0.15
          && near(it, o, it.h * 0.1) && (l as any).items.some((b: Item) => b.h > o.h * 1.1 && near(o, b, o.h * 0.1)));
      const line = lines.find(l => Math.abs(l.y - it.y) < tolerance(l) && !other(l)) ?? lines.find(l => (l as any).items.some(glued))
        ?? lines.find(paired);
      if (line) {
        (line as any).items.push(it);
        line.size = Math.max(line.size, it.h);
      } else {
        lines.push({ y: it.y, top: it.y - it.h * 0.8, bottom: it.y + it.h * 0.2, text: '', x0: 0, x1: 0, gaps: [], size: it.h, items: [it] } as any);
      }
    }
    // A drop cap (more than twice the size of every other text on its line) begins the highest line it spans that
    // starts right after it; it counts for the text only, not for the line's size or place.
    for (const home of [...lines] as any[]) {
      const c = home.items.reduce((a: any, b: any) => (b.h > a.h ? b : a));
      if (home.items.some((i: any) => i !== c && i.h * 2 >= c.h)) {
        continue;
      }
      const starts = (l: any) => Math.min(...l.items.filter((i: any) => i !== c).map((i: any) => i.x)) - (c.x + c.w);
      const first = (lines as any[])
        .filter(l => l.items.some((i: any) => i !== c) && l.items.every((i: any) => i === c || i.h * 2 < c.h)
          && l.y > c.y - c.h * 0.8 && l.y <= c.y + c.h * 0.2 && starts(l) > -1 && starts(l) < c.h * 0.5)
        .sort((a, b) => a.y - b.y)[0];
      if (first && first !== home) {
        home.items.splice(home.items.indexOf(c), 1);
        first.items.push({ ...c, cap: true });
        if (!home.items.length) {
          lines.splice(lines.indexOf(home), 1);
        }
      } else if (first) {
        c.cap = true;
      }
    }
    for (const line of lines as any[]) {
      line.items.sort((a: any, b: any) => a.x - b.x);
      const own = line.items.filter((i: any) => !i.cap);
      line.text = line.items.map((i: any) => i.str).join(' ').replace(/\s+/g, ' ').trim();
      line.x0 = line.items[0].x;
      line.x1 = Math.max(...line.items.map((i: any) => i.x + i.w));
      line.size = Math.max(...own.map((i: any) => i.h));
      // The baseline is the largest text's; the line reaches from the highest top to the lowest foot.
      line.y = own.find((i: any) => i.h === line.size).y;
      line.top = Math.min(...own.map((i: any) => i.y - i.h * 0.8));
      line.bottom = Math.max(...own.map((i: any) => i.y + i.h * 0.2));
      line.gaps = line.items.slice(1).map((i: any, k: number) => i.x - (line.items[k].x + line.items[k].w));
      line.segments = [''];
      line.items.forEach((i: any, k: number) => {
        if (k > 0 && line.gaps[k - 1] > 1.2 * line.size) {
          line.segments.push('');
        }
        line.segments[line.segments.length - 1] += ' ' + i.str;
      });
      line.segments = line.segments.map((t: string) => t.replace(/\s+/g, ' ').trim());
      delete line.items;
    }
    lines.sort((a, b) => a.y - b.y);
    pages.push({ width: view.width, height: view.height, lines });
  }
  return pages;
}
