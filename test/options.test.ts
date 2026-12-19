import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { paginate, hyphenator } from '../src/index.ts';
import { article } from '../demo/docs.ts';

const pdf = { format: 'A5', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } } as const;
const para = (n: number) => `<p>${'Text that runs on for a while so that it takes several lines on the page. '.repeat(6)}(${n})</p>`;

async function withBrowser(fn: (b: Browser) => Promise<void>) {
  const browser = await chromium.launch();
  try {
    await fn(browser);
  } finally {
    await browser.close();
  }
}

test('options are checked before anything runs', async () => {
  await withBrowser(async b => {
    const page = await b.newPage();
    await page.setContent('<p>x</p>');
    const fails = async (options: object, message: RegExp) => assert.rejects(paginate(page, options as any), message);
    await fails({ denisties: [1] }, /unknown option "denisties"/);
    await fails({ densities: [1, 0] }, /densities must lie in/);
    await fails({ scales: [1, 5] }, /scales must lie between/);
    await fails({ scales: [0.95, 1] }, /decreasing order/);
    await fails({ floats: { selector: 'figure', anchor: '#{data-ref' } }, /floats.anchor/);
    await fails({ hyphenate: { languages: ['xx'] } }, /no hyphenation patterns "xx"/);
    await fails({ apply: 'sometimes' }, /apply must be/);
    await fails({ minGain: NaN }, /minGain must be a number/);
    await fails({ penalties: { pagee: 1 } }, /unknown option "penalties.pagee"/);
    await fails({ hyphenate: { languages: ['en-us'], selectr: 'p' } }, /unknown option "hyphenate.selectr"/);
    await fails({ fill: { max: -5 } }, /fill.max must be a number/);
    await fails({ toc: {} }, /toc.links .* is required/);
    await fails({ running: { box: 'middle' } }, /running.box must be one of/);
    await fails({ pdf: { pageRanges: '0' } }, /pageRanges "0" is not a list/);
    await fails({ pdf: { path: 'no/such/folder/out.pdf' } }, /no folder for pdf.path/);
    await fails({ root: '#missing' }, /root "#missing" matches nothing/);
    await fails({ root: '#[' }, /root "#\[" is not a valid selector/);
    await fails({ toc: { links: 'a[' } }, /toc.links "a\[" is not a valid selector/);
    await fails({ hyphenate: { languages: 'pl' } }, /hyphenate.languages must be a list/);
    await fails({ ties: { languages: ['de'] } }, /ties.languages must be 'auto' or a list of pl, cs, sk/);
    await fails({ ties: 'pl' }, /ties must be false or an object/);
    await fails({ preset: 'de' }, /preset must be one of pl/);
    await fails({ ties: { languages: ['pl'], exclud: 'pre' } }, /unknown option "ties.exclud"/);
    await fails({ pdf: { scale: 5 } }, /pdf.scale must be a number from 0.1 to 2/);
    await fails({ pdf: null }, /pdf must be an object/);
    await fails({ pdf: [] }, /pdf must be an object/);
    await fails({ hyphenate: true }, /hyphenate must be false or an object/);
    for (const name of ['toc', 'running', 'floats', 'penalties', 'fill']) {
      await fails({ [name]: null }, new RegExp(`${name} must be an object`));
    }
    await fails({ spacing: 'x' }, /spacing must be a function/);
    await fails({ pdf: { path: '.' } }, /is a folder, not a file/);
  });
});

test('pageRanges past the last page is refused', async () => {
  await withBrowser(async b => {
    const page = await b.newPage();
    await page.setContent(para(1));
    await assert.rejects(paginate(page, { pdf: { ...pdf, pageRanges: '99' } }), /selects none of the 1 pages/);
  });
});

test('the caller\'s print emulation comes back, and nothing is left on the window', async () => {
  await withBrowser(async b => {
    const page = await b.newPage();
    await page.setContent(para(1));
    await page.emulateMedia({ media: 'print' });
    await paginate(page, { pdf });
    assert.equal(await page.evaluate(() => matchMedia('print').matches), true);
    assert.equal(await page.evaluate(() => '__bw' in window), false);
  });
});

test('a second paginate() on the same page while one runs is refused, and the page is restored', async () => {
  await withBrowser(async b => {
    const page = await b.newPage();
    await page.setContent(Array.from({ length: 20 }, (_, i) => para(i)).join(''));
    const before = await page.evaluate(() => document.documentElement.outerHTML);
    const first = paginate(page, { pdf });
    await assert.rejects(paginate(page, { pdf }), /already running/);
    await first;
    assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before);
  });
});

test('an empty page has nothing to plan, and breaks to a left or right page are not planned', async () => {
  await withBrowser(async b => {
    const empty = await b.newPage();
    await empty.setContent('<html><body></body></html>');
    const r = await paginate(empty, { pdf });
    assert.equal(r.applied, false);
    assert.equal(r.reason, 'no-plan');

    const sided = await b.newPage();
    await sided.setContent(Array.from({ length: 12 }, (_, i) => `${i % 4 === 0 ? '<h2 style="break-before: right">Part</h2>' : ''}${para(i)}`).join(''));
    const s = await paginate(sided, { pdf, apply: 'always' });
    assert.equal(s.planned, undefined, 'no plan for left/right breaks');
    assert.equal(s.reason, 'no-plan');
    assert.ok(s.pages <= s.chromiumPages);
  });
});

test('one language given and no lang attribute: that language is used', async () => {
  await withBrowser(async b => {
    const page = await b.newPage();
    await page.setContent(article('pl').replace(/<html lang="pl">/, '<html>'));
    const r = await paginate(page, { pdf, hyphenate: { languages: ['pl'] } });
    assert.ok(r.hyphens.kept + r.hyphens.dropped > 0);
  });
});

test('hyphenation leaves addresses whole and treats a capital after a quote as the first letter', () => {
  const h = hyphenator({ languages: ['pl'] });
  const out = h('Przedstawiciele „Przedstawiciele” https://example.com/przedsiebiorstwo kontakt@przedsiebiorstwo.pl', 'pl');
  const words = out.split(' ');
  assert.ok(words[0].includes('­'), 'a plain word is hyphenated');
  assert.ok(words[1].includes('­'), 'a word after an opening quote is hyphenated');
  assert.ok(!words[2].includes('­'), 'a URL stays whole');
  assert.ok(!words[3].includes('­'), 'an e-mail stays whole');
});

test('every pattern hyphenate \'auto\' may choose loads', () => {
  assert.doesNotThrow(() => hyphenator({ languages: 'auto' }));
});
