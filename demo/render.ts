// PDF pages to PNG for the README: pdf.js on @napi-rs/canvas, both permissively licensed.
import { createCanvas, GlobalFonts, type Canvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const require = createRequire(import.meta.url);

// The canvas loads TrueType and OpenType only, and @fontsource ships WOFF: each table is unpacked (zlib) back into a
// plain font file. Without this the labels silently fall back to a serif.
function woffToSfnt(woff: Buffer): Buffer {
  const count = woff.readUInt16BE(12);
  const tables = Array.from({ length: count }, (_, k) => {
    const at = 44 + k * 20;
    const offset = woff.readUInt32BE(at + 4);
    const compLength = woff.readUInt32BE(at + 8);
    const origLength = woff.readUInt32BE(at + 12);
    const raw = woff.subarray(offset, offset + compLength);
    return { tag: woff.subarray(at, at + 4), checksum: woff.readUInt32BE(at + 16), data: compLength < origLength ? inflateSync(raw) : raw };
  });
  const pow = 2 ** Math.floor(Math.log2(count));
  const head = Buffer.alloc(12 + 16 * count);
  head.writeUInt32BE(woff.readUInt32BE(4), 0);
  head.writeUInt16BE(count, 4);
  head.writeUInt16BE(pow * 16, 6);
  head.writeUInt16BE(Math.log2(pow), 8);
  head.writeUInt16BE(count * 16 - pow * 16, 10);
  const parts: Buffer[] = [head];
  let offset = head.length;
  tables.forEach((t, k) => {
    t.tag.copy(head, 12 + k * 16);
    head.writeUInt32BE(t.checksum, 12 + k * 16 + 4);
    head.writeUInt32BE(offset, 12 + k * 16 + 8);
    head.writeUInt32BE(t.data.length, 12 + k * 16 + 12);
    const padded = Buffer.alloc((t.data.length + 3) & ~3);
    t.data.copy(padded);
    parts.push(padded);
    offset += padded.length;
  });
  return Buffer.concat(parts);
}

// The basic Latin letters and the extended ones (Polish, Czech, ...) are separate files, and the canvas keeps one
// face per family name: a family per weight and subset, the two subsets used together.
for (const [weight, name] of [[400, 'Sans'], [600, 'Sans Semibold']] as const) {
  for (const subset of ['latin', 'latin-ext']) {
    GlobalFonts.register(woffToSfnt(readFileSync(require.resolve(`@fontsource/source-sans-3/files/source-sans-3-${subset}-${weight}-normal.woff`))), `Source ${name} 3${subset === 'latin' ? '' : ' Ext'}`);
  }
}
export const SANS = "'Source Sans 3', 'Source Sans 3 Ext', sans-serif";
export const SANS_BOLD = "'Source Sans Semibold 3', 'Source Sans Semibold 3 Ext', sans-serif";

export async function renderPages(pdf: Uint8Array, scale: number): Promise<Canvas[]> {
  const doc = await getDocument({ data: new Uint8Array(pdf), verbosity: 0 }).promise;
  const out: Canvas[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx as any, viewport, canvas: canvas as any }).promise;
    out.push(canvas);
  }
  return out;
}

export function crop(page: Canvas, x: number, y: number, w: number, h: number): Canvas {
  const c = createCanvas(w, h);
  c.getContext('2d').drawImage(page, x, y, w, h, 0, 0, w, h);
  return c;
}

// A side of a before/after comparison: its pages in a row, an outline and a tag under pages worth pointing at, and an
// optional badge next to the label.
export interface Mark {
  page: number;
  tone: 'bad' | 'good';
  text: string;
}

export interface Side {
  label: string;
  note: string;
  pages: Canvas[];
  marks?: Mark[];
  badge?: { text: string; tone: 'good' | 'neutral' };
}

const TONE = { bad: '#cf222e', good: '#1a7f37', neutral: '#57606a' };

function pill(ctx: any, x: number, y: number, text: string, color: string, size: number, align: 'left' | 'center' = 'left') {
  ctx.font = `${size}px ${SANS_BOLD}`;
  const w = ctx.measureText(text).width + size * 1.2;
  const h = size * 1.7;
  const left = align === 'center' ? x - w / 2 : x;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(left, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, left + size * 0.6, y + size * 1.22);
  return w;
}

// Two sides next to each other at scale s (the pages are rendered at s times the usual size, so the PNG stays sharp
// when opened at full size). title: an optional line above both.
export function compare(left: Side, right: Side, s = 2, title?: string): Buffer {
  const pad = 20 * s;
  const gap = 12 * s;
  const head = 64 * s;
  const tagH = 34 * s;
  const pw = left.pages[0].width;
  const ph = left.pages[0].height;
  const sideW = (side: Side) => side.pages.length * pw + (side.pages.length - 1) * gap;
  const titleH = title ? 44 * s : 0;
  const width = pad * 3 + sideW(left) + sideW(right);
  const height = titleH + pad + head + ph + tagH + pad;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f6f8fa';
  ctx.fillRect(0, 0, width, height);
  if (title) {
    ctx.fillStyle = '#1f2328';
    ctx.font = `${24 * s}px ${SANS_BOLD}`;
    ctx.fillText(title, pad, pad + 20 * s);
  }
  let x0 = pad;
  for (const side of [left, right]) {
    const y0 = titleH + pad;
    ctx.fillStyle = '#1f2328';
    ctx.font = `${22 * s}px ${SANS_BOLD}`;
    ctx.fillText(side.label, x0, y0 + 24 * s);
    const lw = ctx.measureText(side.label).width;
    if (side.badge) {
      pill(ctx, x0 + lw + 12 * s, y0 + 6 * s, side.badge.text, TONE[side.badge.tone], 15 * s);
    }
    ctx.fillStyle = '#57606a';
    ctx.font = `${16 * s}px ${SANS}`;
    ctx.fillText(side.note, x0, y0 + 50 * s);
    side.pages.forEach((p, k) => {
      const x = x0 + k * (pw + gap);
      const y = y0 + head;
      const mark = side.marks?.find(m => m.page === k);
      ctx.fillStyle = mark ? TONE[mark.tone] : '#d0d7de';
      const b = mark ? 3 * s : 1;
      ctx.fillRect(x - b, y - b, pw + 2 * b, ph + 2 * b);
      ctx.drawImage(p, x, y);
      if (mark) {
        pill(ctx, x + pw / 2, y + ph + 8 * s, mark.text, TONE[mark.tone], 14 * s, 'center');
      }
    });
    x0 += sideW(side) + pad;
    if (side === left) {
      ctx.fillStyle = '#d0d7de';
      ctx.fillRect(x0 - pad / 2 - s / 2, titleH + pad, s, height - titleH - 2 * pad);
    }
  }
  return canvas.toBuffer('image/png');
}
