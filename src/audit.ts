// Layout metrics read from a finished PDF, so any tool's output can be scored the same way.
import { readPdf, type PdfLine, type PdfPage } from './pdftext.ts';

export interface Audit {
  pages: number;
  lastPageFill: number;
  largestHole: number;
  loneLines: number;
  strandedHeadings: number;
  hyphenatedLines: number;
  looseLines: number;
  softHyphensInText: number;
}

export interface AuditBox {
  top: number;
  bottom: number;
  left: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export async function audit(pdf: Uint8Array, box: AuditBox): Promise<Audit> {
  const pages = await readPdf(pdf);
  const content = (p: PdfPage) => p.lines.filter(l => l.top >= box.top - 2 && l.bottom <= p.height - box.bottom + 2);
  const all = pages.map(content);
  const pitches = all.flatMap(ls => ls.slice(1).map((l, i) => l.y - ls[i].y)).filter(d => d > 0);
  const pitch = median(pitches);
  const bodySize = median(all.flat().map(l => l.size));
  const isHeading = (l: PdfLine) => l.size > bodySize * 1.15;
  const indent = (l: PdfLine) => l.x0 > box.left + 4;
  const startsPara = (ls: PdfLine[], i: number) => i === 0 || ls[i].y - ls[i - 1].y > pitch * 1.3 || indent(ls[i]) || isHeading(ls[i - 1]);
  const endsPara = (ls: PdfLine[], i: number) => i === ls.length - 1 || ls[i + 1].y - ls[i].y > pitch * 1.3 || indent(ls[i + 1]) || isHeading(ls[i + 1]);

  let loneLines = 0;
  let strandedHeadings = 0;
  let largestHole = 0;
  pages.forEach((page, k) => {
    const ls = all[k];
    if (!ls.length) {
      return;
    }
    const height = page.height - box.top - box.bottom;
    const last = ls[ls.length - 1];
    if (k < pages.length - 1) {
      largestHole = Math.max(largestHole, (page.height - box.bottom - last.bottom) / height);
      const next = all[k + 1];
      const continues = next.length > 0 && !startsPara(next, 0) && !isHeading(next[0]);
      if (isHeading(last)) {
        strandedHeadings++;
      } else if (continues && ls.length > 1 && startsPara(ls, ls.length - 1)) {
        loneLines++;
      }
      if (continues && endsPara(next, 0)) {
        loneLines++;
      }
    }
  });
  const lastPage = pages[pages.length - 1];
  const lastLines = all[all.length - 1];
  const lastPageFill = lastLines.length
    ? (lastLines[lastLines.length - 1].bottom - box.top) / (lastPage.height - box.top - box.bottom)
    : 0;
  const lines = all.flat();
  return {
    pages: pages.length,
    lastPageFill,
    largestHole,
    loneLines,
    strandedHeadings,
    hyphenatedLines: lines.filter(l => /\p{L}\s?[-­‐]$/u.test(l.text)).length,
    looseLines: lines.filter(l => !isHeading(l) && l.gaps.some(g => g > l.size * 0.6)).length,
    softHyphensInText: lines.reduce((n, l) => n + (l.text.slice(0, -1).match(/­/g)?.length ?? 0), 0),
  };
}
