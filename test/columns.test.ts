import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate } from '../src/index.ts';
import { readPdf } from '../src/pdftext.ts';

// Two columns of blocks of uneven height, a spanning block between two bands, all inside a layout table whose
// header repeats on every page.
const blocks = (p: string, n: number) =>
  Array.from({ length: n }, (_, i) => `<div class="b" style="height:${30 + ((i * 37) % 70)}px">${p}${i} entry</div>`).join('');
const doc = `<!doctype html><html><head><style>
  @page { size: A5; margin: 10mm; }
  body { margin: 0; font: 11px sans-serif; }
  .b { border: 1px solid #999; margin: 0 0 6px; break-inside: avoid; }
  .mc { columns: 2; column-gap: 12px; }
  .wide { column-span: all; height: 60px; background: #eee; margin: 0 0 6px; }
  table { width: 100%; border-collapse: collapse; }
</style></head><body><table><thead><tr><td><div style="height:40px">HEADER</div></td></tr></thead><tbody><tr><td>
<div class="mc">${blocks('A', 30)}<div class="wide">WIDE</div>${blocks('B', 40)}</div></td></tr></tbody></table></body></html>`;

test('columns: the plan holds in the render and the page is restored', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(doc);
    const before = await page.evaluate(() => document.documentElement.outerHTML);
    const r = await paginate(page, { pdf: { preferCSSPageSize: true }, apply: 'always' });
    assert.equal(r.applied, true, `plan rejected: ${r.reason}`);
    assert.ok(r.planned!.some(p => p.columns?.length), 'the plan has column breaks');
    assert.ok(r.pages <= r.chromiumPages);
    const pages = await readPdf(r.pdf);
    assert.ok(pages.every(p => p.lines[0].text.startsWith('HEADER')), 'the header repeats on every page');
    assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before);
  } finally {
    await browser.close();
  }
});
