import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate, autoPattern } from '../src/index.ts';
import { article } from '../demo/docs.ts';

test('auto picks a pattern with a permissive licence for a lang attribute, never Russian', () => {
  assert.equal(autoPattern('pl'), 'pl');
  assert.equal(autoPattern('pl-PL'), 'pl');
  assert.equal(autoPattern('en'), 'en-us');
  assert.equal(autoPattern('en-GB'), 'en-gb');
  assert.equal(autoPattern('de-AT'), 'de-1996');
  assert.equal(autoPattern('uk'), 'uk');
  assert.equal(autoPattern('ru'), null);
  assert.equal(autoPattern('cs'), null, 'GPL patterns are left out');
  assert.equal(autoPattern(''), null);
});

test('auto hyphenates Polish, which Chromium does not, and leaves English to Chromium', async () => {
  const browser = await chromium.launch();
  try {
    const pdf = { format: 'A5', margin: { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' } } as const;
    const run = async (html: string, hyphenate: { languages: string[] | 'auto' }) => {
      const page = await browser.newPage();
      await page.setContent(html);
      const r = await paginate(page, { pdf, hyphenate });
      await page.close();
      return r.hyphens;
    };
    assert.deepEqual(await run(article('pl'), { languages: 'auto' }), await run(article('pl'), { languages: ['pl'] }));
    assert.deepEqual(await run(article('en'), { languages: 'auto' }), { kept: 0, dropped: 0 });
  } finally {
    await browser.close();
  }
});

test('the probe of what Chromium hyphenates by itself agrees with the printed PDF', async () => {
  const { install } = await import('../src/browser.ts');
  const { readPdf } = await import('../src/pdftext.ts');
  const texts: Record<string, string> = {
    en: 'Internationalization considerations notwithstanding, comprehensive documentation characteristically accompanies implementations.',
    pl: 'Przedsiębiorstwo budowlane przygotowało szczegółowe sprawozdanie dotyczące rozbudowy infrastruktury komunikacyjnej.',
    sq: 'Biblioteka universitare përgatiti një katalog të zgjeruar të botimeve shkencore për laboratorët kërkimorë.',
    fi: 'Yliopistokirjasto laati laajennetun luettelon tieteellisistä julkaisuista tutkimuslaboratorioille.',
  };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<html><body></body></html>');
    await page.evaluate(install);
    const probe: string[] = await page.evaluate(s => (window as any).__bw.nativeHyphens(s), Object.entries(texts));
    for (const [lang, t] of Object.entries(texts)) {
      const p = await browser.newPage();
      await p.setContent(`<html lang="${lang}"><body style="margin:0"><p style="width:120px;font:14px serif;hyphens:auto">${(t + ' ').repeat(3)}</p></body></html>`);
      const printed = (await readPdf(await p.pdf({ width: '300px', height: '3000px' })))[0].lines.some(l => /[-‐]$/.test(l.text));
      assert.equal(probe.includes(lang), printed, lang);
      await p.close();
    }
  } finally {
    await browser.close();
  }
});

test('auto maps Finnish to the school patterns', () => {
  assert.equal(autoPattern('fi'), 'fi-x-school');
});
