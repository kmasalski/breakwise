import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate } from '../src/index.ts';
import { readPdf } from '../src/pdftext.ts';

// A tall figure referenced from paragraph 5 does not fit after it: in the flow it leaves the bottom of page 1 empty.
const para = (n: number) => `<p id="p${n}">Paragraph ${n}. ${'The measured text runs on for a while so that every paragraph takes several lines on the page. '.repeat(1)}</p>`;
const doc = `<!doctype html><html lang="en"><head><style>
  @page { size: A5; margin: 12mm; }
  body { margin: 0; font: 11pt/1.4 serif; }
  p { margin: 0 0 8pt; }
  figure { margin: 0 0 8pt; height: 500px; background: #dde; break-inside: avoid; }
</style></head><body>${[1, 2, 3, 4, 5].map(para).join('')}<figure data-ref="p5">FIGURE ONE</figure>${[6, 7, 8, 9, 10, 11, 12, 13, 14].map(para).join('')}</body></html>`;

test('a floating figure moves to the top of the next page and the text fills the gap', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(doc);
    const before = await page.evaluate(() => document.documentElement.outerHTML);
    const plain = await readPdf(await page.pdf({ preferCSSPageSize: true }));
    const r = await paginate(page, { pdf: { preferCSSPageSize: true }, floats: { selector: 'figure[data-ref]', anchor: '#{data-ref}' }, apply: 'always' });
    assert.equal(r.applied, true, `plan rejected: ${r.reason}`);
    const pages = await readPdf(r.pdf);
    const pageOf = (pp: typeof pages, text: string) => pp.findIndex(p => p.lines.some(l => l.text.includes(text)));
    assert.ok(pageOf(pages, 'FIGURE ONE') >= pageOf(pages, 'Paragraph 5.'), 'the figure comes after its anchor');
    assert.ok(pages[0].lines.length > plain[0].lines.length, 'page 1 holds more text than with the figure in the flow');
    assert.ok(r.pages <= r.chromiumPages);
    assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before);
  } finally {
    await browser.close();
  }
});

// Two figures referenced from one paragraph, the second referenced first: with the same anchor they keep their order.
const pair = `<!doctype html><html lang="en"><head><style>
  @page { size: A5; margin: 12mm; }
  body { margin: 0; font: 11pt/1.4 serif; }
  p { margin: 0 0 8pt; }
  figure { margin: 0 0 8pt; height: 200px; background: #dde; break-inside: avoid; }
</style></head><body><figure data-ref="p5">FIGURE ONE</figure><figure data-ref="p5">FIGURE TWO</figure>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(para).join('')}</body></html>`;

test('figures sharing an anchor keep their source order', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(pair);
    const r = await paginate(page, { pdf: { preferCSSPageSize: true }, floats: { selector: 'figure[data-ref]', anchor: '#{data-ref}' }, apply: 'always' });
    assert.equal(r.applied, true, `plan rejected: ${r.reason}`);
    const text = (await readPdf(r.pdf)).flatMap(p => p.lines.map(l => l.text)).join('\n');
    assert.ok(text.indexOf('Paragraph 5.') < text.indexOf('FIGURE ONE'), 'the figures come after their anchor');
    assert.ok(text.indexOf('FIGURE ONE') < text.indexOf('FIGURE TWO'), 'the first figure stays first');
  } finally {
    await browser.close();
  }
});
