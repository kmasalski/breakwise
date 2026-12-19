import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate } from '../src/index.ts';
import { article, contract } from '../demo/docs.ts';

const state = () => {
  const box = document.querySelector('#consent') as HTMLInputElement;
  return { html: document.documentElement.outerHTML, checked: box.checked, clicks: (window as any).clicks, scroll: window.scrollY };
};

test('paginate leaves the live page exactly as it found it', async () => {
  const browser = await chromium.launch();
  try {
    for (const [lang, html] of [['pl', article('pl')], ['en', contract()]] as const) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.setContent(html.replace('<body>', '<body><label><input type="checkbox" id="consent"> zgoda</label>'));
      await page.evaluate(() => {
        (window as any).clicks = 0;
        const box = document.querySelector('#consent') as HTMLInputElement;
        box.addEventListener('click', () => (window as any).clicks++);
        box.click();
        window.scrollTo(0, 120);
      });
      const before = await page.evaluate(state);
      const r = await paginate(page, { pdf: { format: 'A5', margin: { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' } }, hyphenate: lang === 'pl' ? { languages: ['pl'] } : false });
      assert.ok(r.pdf.length > 0);
      assert.deepEqual(page.viewportSize(), { width: 1280, height: 900 });
      await page.evaluate(() => (document.querySelector('#consent') as HTMLInputElement).click());
      const after = await page.evaluate(state);
      assert.equal(after.html, before.html, `${lang}: DOM changed`);
      assert.equal(after.checked, !before.checked, `${lang}: checkbox lost its live state`);
      assert.equal(after.clicks, 2, `${lang}: listener lost`);
      assert.equal(after.scroll, before.scroll, `${lang}: scroll position changed`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
