import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate } from '../src/index.ts';
import { readPdf } from '../src/pdftext.ts';
import { reportWithToc } from '../demo/docs.ts';

test('table of contents gets real page numbers, pages get chapter headers, the page is restored', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(reportWithToc());
    const before = await page.evaluate(() => document.documentElement.outerHTML);
    const margin = '18mm';
    const r = await paginate(page, {
      pdf: { format: 'A4', margin: { top: margin, bottom: margin, left: margin, right: margin } },
      toc: { links: 'nav.toc a' },
      running: { level: 2 },
    });
    assert.equal(r.toc, 7);
    assert.equal(r.running, true);
    const pages = await readPdf(r.pdf);
    const top = (18 * 72) / 25.4;
    // Section headings in the body (larger than the contents entries) and the page each one is on.
    const heads = new Map<string, number>();
    pages.forEach((p, k) => p.lines.filter(l => /^\d\. /.test(l.text) && l.size > 11).forEach(l => heads.set(l.text, k + 1)));
    const entries = pages[0].lines.filter(l => /^\d\. .* \d+$/.test(l.text) && l.size < 11);
    assert.equal(entries.length, 7);
    for (const e of entries) {
      const [, title, n] = /^(.*) (\d+)$/.exec(e.text)!;
      assert.equal(Number(n), heads.get(title), `contents entry "${title}"`);
    }
    // The header is the first section starting on the page, else the last one before it; none on page 1.
    const titles = [...heads.entries()];
    pages.forEach((p, k) => {
      const header = p.lines.find(l => l.bottom < top)?.text;
      if (k === 0) {
        assert.equal(header, undefined);
        return;
      }
      const expected = titles.find(([, n]) => n === k + 1)?.[0] ?? titles.filter(([, n]) => n < k + 1).at(-1)![0];
      assert.equal(header, expected, `header on page ${k + 1}`);
    });
    assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before);
  } finally {
    await browser.close();
  }
});
