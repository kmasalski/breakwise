import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate } from '../src/index.ts';
import { readPdf } from '../src/pdftext.ts';

// A filler block, then a heading and a long paragraph. room: lines of the paragraph that fit under the heading at
// the foot of page 1. A dear gap at the foot (hole) makes moving the heading cost more than breaking the paragraph,
// so only the three-line rule moves it.
const pdf = { format: 'A5', margin: { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' } } as const;
const css = 'body { margin: 0; font: 16px/20px serif; orphans: 1; widows: 1; } h2 { margin: 0; font-size: 20px; line-height: 30px; } p { margin: 0; }';
const html = (filler: number) => `<style>${css}</style><div style="height: ${filler}px"></div><h2>Dział drugi</h2><p>${'Zdanie, które wypełnia kilka wierszy tekstu na stronie. '.repeat(30)}</p>`;

test('a heading at the foot of a page keeps at least three lines of text under it, or moves to the next page', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    // The page body in CSS px: A5 is 210 mm tall.
    const body = ((210 - 15 - 18) / 25.4) * 96;
    const firstOfPage2 = async (room: number) => {
      await page.setContent(html(Math.floor(body - 30 - room * 20 - 4)));
      const r = await paginate(page, { pdf, apply: 'always', penalties: { hole: 20000 } });
      const pages = await readPdf(r.pdf);
      return pages[1]?.lines[0]?.text ?? '';
    };
    assert.match(await firstOfPage2(2), /^Dział drugi/, 'two lines under the heading: it goes to page 2');
    assert.doesNotMatch(await firstOfPage2(4), /^Dział drugi/, 'four lines fit: the heading stays on page 1');
  } finally {
    await browser.close();
  }
});
