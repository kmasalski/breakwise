// Builds the before/after demo: the same HTML printed by Chromium alone and through paginate().
// Writes PDFs to out/, page sheets to docs/img/ and all metrics to docs/results.json.
import { chromium, type Browser } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { article, contract, invoice, report, reportWithToc } from './docs.ts';
import { paginate, printBox, type PaginateOptions } from '../src/index.ts';
import { install } from '../src/browser.ts';
import { audit, type Audit } from '../src/audit.ts';
import { renderPages, compare, crop, SANS, SANS_BOLD, type Side } from './render.ts';
import { readPdf } from '../src/pdftext.ts';

type PdfOptions = NonNullable<PaginateOptions['pdf']>;

const A4 = (m: number): PdfOptions => ({ format: 'A4', printBackground: true, margin: { top: `${m}mm`, bottom: `${m}mm`, left: `${m}mm`, right: `${m}mm` } });
const A5: PdfOptions = { format: 'A5', printBackground: true, margin: { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' } };

interface Doc {
  id: string;
  title: string;
  html: string;
  pdf: PdfOptions;
  options?: PaginateOptions;
}

const docs: Doc[] = [
  { id: 'invoice', title: 'Invoice, 25 line items', html: invoice(25), pdf: A4(15) },
  { id: 'report', title: 'Quarterly report with tables and charts', html: report(), pdf: A4(18) },
  { id: 'contract', title: 'Services agreement with a signature block', html: contract(), pdf: A4(20) },
  { id: 'article-pl', title: 'Article in Polish, justified, A5', html: article('pl'), pdf: A5, options: { hyphenate: { languages: ['pl'] } } },
  { id: 'article-de', title: 'Article in German, justified, A5', html: article('de'), pdf: A5 },
  { id: 'article-en', title: 'Article in English, justified, A5', html: article('en'), pdf: A5 },
  {
    id: 'report-toc', title: 'Report with a table of contents and chapter headers', html: reportWithToc(), pdf: A4(18),
    options: { toc: { links: 'nav.toc a' }, running: { level: 2, style: "font: 8.5pt 'Source Sans 3', sans-serif; color: #57606a;" } },
  },
];

mkdirSync('out/docs', { recursive: true });
mkdirSync('docs/img', { recursive: true });

const auditBox = async (browser: Browser, pdf: PdfOptions) => {
  const page = await browser.newPage();
  const box = await printBox(page, pdf);
  await page.close();
  const pt = (px: number) => (px * 72) / 96;
  return { top: pt(box.top), bottom: pt(box.bottom), left: pt(box.left) };
};

async function print(browser: Browser, doc: Doc, after: boolean) {
  const file = resolve(`out/docs/${doc.id}.html`);
  writeFileSync(file, doc.html);
  const page = await browser.newPage();
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const started = performance.now();
  if (!after) {
    const pdf = await page.pdf(doc.pdf);
    await page.close();
    return { pdf, ms: 0, info: null };
  }
  const r = await paginate(page, { ...doc.options, pdf: doc.pdf });
  const ms = performance.now() - started;
  await page.close();
  return { pdf: r.pdf, ms, info: { applied: r.applied, density: r.density, reason: r.reason ?? null, hyphens: r.hyphens, toc: r.toc ?? null, running: r.running ?? null } };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmt = (a: Audit) => `${a.pages} ${a.pages === 1 ? 'page' : 'pages'} · last page ${pct(a.lastPageFill)} full`;

// The two sides of a document's comparison: a nearly empty last page is marked on either side, a page saved or a
// fuller last page is marked on breakwise's.
function sides(a: Audit, b: Audit, before: Side['pages'], after: Side['pages']): [Side, Side] {
  const runt = (x: Audit) => x.pages > 1 && x.lastPageFill < 0.25;
  const left: Side = { label: 'Chromium', note: fmt(a), pages: before, marks: runt(a) ? [{ page: a.pages - 1, tone: 'bad', text: `last page ${pct(a.lastPageFill)} full` }] : [] };
  const saved = a.pages - b.pages;
  // A nearly empty last page that got clearly fuller counts as fixed.
  const fuller = runt(a) && b.lastPageFill > a.lastPageFill + 0.1;
  const right: Side = {
    label: 'breakwise', note: fmt(b), pages: after,
    badge: saved > 0 ? { text: `${a.pages} → ${b.pages} pages`, tone: 'good' }
      : fuller ? { text: `last page ${pct(a.lastPageFill)} → ${pct(b.lastPageFill)}`, tone: 'good' } : { text: 'unchanged', tone: 'neutral' },
    marks: saved > 0 || fuller ? [{ page: b.pages - 1, tone: 'good', text: `last page ${pct(b.lastPageFill)} full` }]
      : runt(b) ? [{ page: b.pages - 1, tone: 'bad', text: `last page ${pct(b.lastPageFill)} full` }] : [],
  };
  return [left, right];
}
const sheets = new Map<string, [Side, Side]>();

const browser = await chromium.launch();
const results: Record<string, unknown> = { chromium: browser.version(), documents: {} };
for (const doc of docs) {
  const before = await print(browser, doc, false);
  const after = await print(browser, doc, true);
  writeFileSync(`out/${doc.id}-before.pdf`, before.pdf);
  writeFileSync(`out/${doc.id}-after.pdf`, after.pdf);
  const box = await auditBox(browser, doc.pdf);
  const a = await audit(before.pdf, box);
  const b = await audit(after.pdf, box);
  (results.documents as Record<string, unknown>)[doc.id] = { title: doc.title, before: a, after: b, ms: Math.round(after.ms), ...after.info };
  // Twice the earlier size: sharp when the PNG is opened at full size.
  const scale = doc.pdf.format === 'A5' ? 1.24 : 0.88;
  const pair = sides(a, b, await renderPages(before.pdf, scale), await renderPages(after.pdf, scale));
  sheets.set(doc.id, pair);
  writeFileSync(`docs/img/${doc.id}.png`, compare(...pair));
  console.log(doc.id, JSON.stringify({ before: a, after: b, ...after.info, ms: Math.round(after.ms) }));
}

// Close-up of the report with contents: the filled-in contents on page 1 and the chapter header on page 2.
{
  const doc = docs.find(d => d.id === 'report-toc')!;
  const pages = await renderPages((await print(browser, doc, true)).pdf, 1.6);
  const k = 1.6 * (72 / 25.4);
  const w = pages[0].width;
  const parts = [crop(pages[0], 0, 18 * k, w, 72 * k), crop(pages[1], 0, 0, w, 34 * k)];
  const gap = 24;
  const pair = createCanvas(w + 2 * gap, parts.reduce((t, p) => t + p.height + gap, gap));
  const ctx = pair.getContext('2d');
  ctx.fillStyle = '#eef1f4';
  ctx.fillRect(0, 0, pair.width, pair.height);
  let y = gap;
  for (const p of parts) {
    ctx.fillStyle = '#c4ccd4';
    ctx.fillRect(gap - 1, y - 1, p.width + 2, p.height + 2);
    ctx.drawImage(p, gap, y);
    y += p.height + gap;
  }
  writeFileSync('docs/img/report-toc-closeup.png', pair.toBuffer('image/png'));
}

// Close-up of the Polish article: word spacing without and with hyphenation, both cut from the same paragraph, with
// the lines whose word gaps run wider than 0.6 of the font size shaded.
{
  const k = 2;
  const pdfs = [(await print(browser, docs[3], false)).pdf, (await print(browser, docs[3], true)).pdf];
  const cuts = [];
  for (const pdf of pdfs) {
    const text = await readPdf(new Uint8Array(pdf));
    const n = text.findIndex(p => p.lines.some(l => l.text.startsWith('Drugim')));
    const lines = text[n].lines;
    const from = lines.findIndex(l => l.text.startsWith('Drugim'));
    const page = (await renderPages(pdf, k))[n];
    const shown = lines.slice(from, from + 11);
    // Halfway between the line above and the first line shown, so nothing of the line above shows.
    const top = from > 0 ? (lines[from - 1].bottom + shown[0].top) / 2 : shown[0].top - 4;
    const bottom = shown[shown.length - 1].bottom + 6;
    const x = 16 * (72 / 25.4) - 8;
    const cut = crop(page, x * k, top * k, page.width - 2 * x * k, (bottom - top) * k);
    const ctx = cut.getContext('2d');
    let loose = 0;
    for (const l of shown) {
      if (l.gaps.some(g => g > l.size * 0.6)) {
        loose++;
        ctx.fillStyle = 'rgba(207, 34, 46, 0.13)';
        ctx.fillRect(0, (l.top - top - 1) * k, cut.width, (l.bottom - l.top + 2) * k);
      }
    }
    cuts.push({ cut, loose, of: shown.length });
  }
  const gap = 40;
  const head = 76;
  const w = cuts[0].cut.width;
  const h = Math.max(...cuts.map(c => c.cut.height));
  const pair = createCanvas(w * 2 + gap * 3, h + head + gap);
  const ctx = pair.getContext('2d');
  ctx.fillStyle = '#f6f8fa';
  ctx.fillRect(0, 0, pair.width, pair.height);
  const labels = [['Chromium', 'no hyphenation'], ['breakwise', 'Polish patterns']];
  cuts.forEach((c, i) => {
    const x = gap + i * (w + gap);
    ctx.fillStyle = '#1f2328';
    ctx.font = `40px ${SANS_BOLD}`;
    ctx.fillText(labels[i][0], x, 44);
    ctx.fillStyle = '#57606a';
    ctx.font = `26px ${SANS}`;
    ctx.fillText(`${labels[i][1]}: ${c.loose} of ${c.of} lines with wide gaps`, x, 80 - 8);
    ctx.fillStyle = '#d0d7de';
    ctx.fillRect(x - 2, head + 6, w + 4, c.cut.height + 4);
    ctx.drawImage(c.cut, x, head + 8);
  });
  writeFileSync('docs/img/article-pl-closeup.png', pair.toBuffer('image/png'));
}

// The picture at the top of the README: the contract, three pages to two.
writeFileSync('docs/img/hero.png', compare(...sheets.get('contract')!, 2, 'Same HTML, same Chromium: a services agreement'));

// Soft hyphens left in the PDF text when unused ones are not removed.
{
  const page = await browser.newPage();
  await page.goto(pathToFileURL(resolve('out/docs/article-pl.html')).href);
  const box = await printBox(page, A5);
  await page.emulateMedia({ media: 'print' });
  await page.setViewportSize({ width: Math.ceil(box.width), height: Math.round(box.height) });
  await page.evaluate(install);
  const { hyphenator } = await import('../src/index.ts');
  const hyph = hyphenator({ languages: ['pl'] });
  const texts: string[] = await page.evaluate(() => (window as any).__bw.hyphenTargets('p', 'a'));
  await page.evaluate(t => (window as any).__bw.setHyphenated(t), texts.map(t => hyph(t, 'pl')));
  const raw = await page.pdf(A5);
  writeFileSync('out/article-pl-no-cleanup.pdf', raw);
  await page.close();
  (results as any).softHyphensWithoutCleanup = (await audit(raw, await auditBox(browser, A5))).softHyphensInText;
  console.log('soft hyphens without cleanup', (results as any).softHyphensWithoutCleanup);
}

// Invoice sweep: every line-item count from 10 to 90.
{
  const sweep: { n: number; before: Audit; after: Audit; applied: boolean }[] = [];
  for (let n = 10; n <= 90; n++) {
    const doc = { id: `sweep`, title: '', html: invoice(n), pdf: A4(15) };
    const before = await print(browser, doc, false);
    const after = await print(browser, doc, true);
    const box = await auditBox(browser, doc.pdf);
    sweep.push({ n, before: await audit(before.pdf, box), after: await audit(after.pdf, box), applied: after.info!.applied });
  }
  (results as any).invoiceSweep = sweep;
  const runt = (a: Audit) => a.pages > 1 && a.lastPageFill < 0.15;
  console.log('sweep runt before', sweep.filter(s => runt(s.before)).length, 'after', sweep.filter(s => runt(s.after)).length,
    'applied', sweep.filter(s => s.applied).length, 'of', sweep.length,
    'pages before', sweep.reduce((t, s) => t + s.before.pages, 0), 'after', sweep.reduce((t, s) => t + s.after.pages, 0));
}

writeFileSync('docs/results.json', JSON.stringify(results, null, 2));
await browser.close();
