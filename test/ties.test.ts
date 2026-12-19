import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate, TIE_RULES } from '../src/index.ts';
import { install } from '../src/browser.ts';
import { readPdf } from '../src/pdftext.ts';

const pdf = { format: 'A5', margin: { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' } } as const;
// Narrow columns of short words, so that many lines would end with a single-letter word.
const text = 'Kot siedzi w oknie i patrzy, a pies śpi u progu z kością o smaku wołowiny. '.repeat(12);
const html = `<html lang="pl"><body><p style="width: 30mm">${text}</p></body></html>`;
const single = /(^|\s)[aiouwz]$/i;

test('ties keep Polish single-letter words off the line end; without them some lines end with one', async () => {
  const browser = await chromium.launch();
  try {
    const run = async (ties: { languages: string[] | 'auto' } | false) => {
      const page = await browser.newPage();
      await page.setContent(html);
      const r = await paginate(page, { pdf, ties });
      await page.close();
      const ends = (await readPdf(r.pdf)).flatMap(p => p.lines.map(l => l.text.trim())).filter(t => single.test(t));
      return { ties: r.ties, ends };
    };
    const without = await run(false);
    assert.ok(without.ends.length > 0, 'the text does end lines with single letters when nothing ties them');
    assert.equal(without.ties, 0);
    for (const languages of [['pl'], 'auto'] as const) {
      const tied = await run({ languages: languages as string[] | 'auto' });
      assert.deepEqual(tied.ends, [], `no line ends with a single-letter word (${languages})`);
      assert.equal(tied.ties, 12 * 6, 'w, i, a, u, z and o in each sentence');
    }
  } finally {
    await browser.close();
  }
});

test('ties follow the lang of each element and leave code, words split across elements and other languages alone', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<html lang="pl"><body>
      <p id="a">„A kot” i <b>w</b> domu (z ogrodem)</p>
      <p id="b">ann<b>a</b> ma</p>
      <p id="c" lang="en">I am a cat</p>
      <p id="d" lang="cs-CZ">k domu a v lese</p>
      <pre id="e">a b</pre>
      <p id="f">kot i</p><p id="g">a pies</p>
    </body></html>`);
    await page.evaluate(install);
    const count = await page.evaluate(l => (window as any).__bw.tie('body', 'code, pre', l), TIE_RULES);
    const texts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[id]')].map(e => [e.id, e.textContent!.trim()])));
    await page.close();
    const nb = '\u00a0';
    assert.equal(texts.a, `„A${nb}kot” i${nb}w${nb}domu (z${nb}ogrodem)`);
    assert.equal(texts.b, 'anna ma', 'the a ends a word that starts in another element');
    assert.equal(texts.c, 'I am a cat', 'English has no ties');
    assert.equal(texts.d, `k${nb}domu a${nb}v${nb}lese`);
    assert.equal(texts.e, 'a b');
    assert.equal(texts.f, 'kot i', 'nothing follows the i in its paragraph');
    assert.equal(texts.g, `a${nb}pies`, 'a new paragraph starts a word');
    assert.equal(count, 8, "A, i, w, z; k, a, v; a");
  } finally {
    await browser.close();
  }
});

test('Polish ties also keep titles, initials, enumeration marks and numbers with what follows them', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<html lang="pl"><body>
      <p id="a">Prof. J.M. Nowacki, 1995 r., s. 12: a) 5 kg, b) 10 000 zł itp.</p>
      <p id="b">1. Pierwszy punkt, w roku 2026.</p>
      <p id="c" lang="cs">Prof. J. Novák, 5 kg</p>
    </body></html>`);
    await page.evaluate(install);
    const count = await page.evaluate(l => (window as any).__bw.tie('body', 'code, pre', l), TIE_RULES);
    const texts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[id]')].map(e => [e.id, e.textContent!.trim()])));
    await page.close();
    const nb = '\u00a0';
    assert.equal(texts.a, `Prof.${nb}J.M.${nb}Nowacki, 1995${nb}r., s.${nb}12: a)${nb}5${nb}kg, b)${nb}10${nb}000${nb}zł${nb}itp.`);
    assert.equal(texts.b, `1.${nb}Pierwszy punkt, w${nb}roku 2026.`, 'an enumeration number opens its block; 2026. ends a sentence');
    assert.equal(texts.c, 'Prof. J. Novák, 5 kg', 'Czech has only single-letter words');
    assert.equal(count, 12);
  } finally {
    await browser.close();
  }
});

test('preset pl ties and hyphenates Polish; an option given with it wins', async () => {
  const browser = await chromium.launch();
  try {
    const run = async (options: object) => {
      const page = await browser.newPage();
      await page.setContent(html);
      const r = await paginate(page, { pdf, ...options });
      await page.close();
      return r;
    };
    const pl = await run({ preset: 'pl' });
    assert.equal(pl.ties, 12 * 6);
    assert.ok(pl.hyphens.kept + pl.hyphens.dropped > 0, 'Polish hyphenation is on');
    const own = await run({ preset: 'pl', ties: false });
    assert.equal(own.ties, 0);
  } finally {
    await browser.close();
  }
});
