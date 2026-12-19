import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import { paginate } from '../src/index.ts';
import { readPdf } from '../src/pdftext.ts';

const pdf = { format: 'A5', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } } as const;
const para = (n: number) => `<p>${'Section text that runs for a while to take some room on the page. '.repeat(8)}(${n})</p>`;
const outer = (page: Page) => page.evaluate(() => document.documentElement.outerHTML);

async function withPage(html: string, fn: (page: Page) => Promise<void>) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    await fn(page);
  } finally {
    await browser.close();
  }
}

test('contents: ids with Polish letters, spaces and percent signs get page numbers; a missing target is not counted', async () => {
  const ids = ['rozdział-1', 'my chapter', 'fifty%'];
  const links = [
    '<a href="#rozdział-1">Raw Polish</a>',
    `<a href="#${encodeURIComponent('rozdział-1')}">Encoded Polish</a>`,
    '<a href="#my%20chapter">Space</a>',
    '<a href="#fifty%25">Percent</a>',
    '<a href="#nowhere">Missing</a>',
  ].join('<br>');
  const sections = ids.map((id, i) => `<h2 id="${id}" style="break-before: page">Chapter ${i}</h2>${para(i)}`).join('');
  await withPage(`<!doctype html><html lang="en"><body><nav class="toc">${links}<br><span data-page><b>?</b></span></nav>${sections}</body></html>`, async page => {
    const before = await outer(page);
    const r = await paginate(page, { pdf, toc: { links: 'nav.toc a' } });
    assert.equal(r.toc, 4, 'four entries have a target in the PDF');
    const text = (await readPdf(r.pdf))[0].lines.map(l => l.text).join('\n');
    assert.match(text, /Raw Polish 2/);
    assert.match(text, /Encoded Polish 2/);
    assert.match(text, /Space 3/);
    assert.match(text, /Percent 4/);
    assert.equal(await outer(page), before);
  });
});

test('contents: a number slot with markup is restored with its markup', async () => {
  await withPage(`<!doctype html><html lang="en"><body><nav class="toc"><a href="#a">A <span data-page><b>?</b></span></a></nav><h2 id="a">A</h2>${para(1)}</body></html>`, async page => {
    const before = await outer(page);
    await paginate(page, { pdf, toc: { links: 'nav.toc a' } });
    assert.equal(await outer(page), before);
  });
});

test('contents: when the step is given up, no placeholder is left in the PDF and a document\'s own slot keeps its text', async () => {
  // An empty slot made by breakwise changes the layout by a lot, so filling in the numbers cannot hold.
  const style = '.bw-toc-page:empty::after { content: ""; display: block; height: 520px; }';
  const body = `<nav class="toc"><a href="#s0">One</a><br><a href="#nope">Broken</a><br><a href="#s1">Own <span data-page>p.</span></a></nav>` +
    [0, 1, 2].map(i => `<h2 id="s${i}">Section ${i}</h2>${para(i)}${para(i + 10)}`).join('');
  await withPage(`<!doctype html><html lang="en"><head><style>${style}</style></head><body>${body}</body></html>`, async page => {
    const before = await outer(page);
    const r = await paginate(page, { pdf, toc: { links: 'nav.toc a' } });
    const text = (await readPdf(r.pdf)).flatMap(p => p.lines.map(l => l.text)).join('\n');
    assert.doesNotMatch(text, /\b00\b/, 'no placeholder in the returned PDF');
    assert.match(text, /Own p\./, 'the own slot has its text back');
    assert.equal(await outer(page), before);
  });
});
