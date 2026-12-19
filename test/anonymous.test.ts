import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { paginate } from '../src/index.ts';
import { readPdf } from '../src/pdftext.ts';
import { invoice } from '../demo/docs.ts';

// Text beside blocks: items with text and a nested list, divs with text before a paragraph. Before this text was
// measured, the plan left it out and the render always disagreed.
const sentence = 'The measured text runs on for a while so that every paragraph takes several lines on the page, and then some more words follow. ';
const S = (n: number) => sentence.repeat(n);
const docs = {
  list: `<ul>${Array.from({ length: 6 }, () => `<li>${S(3)}<ul><li>${S(2)}</li></ul></li>`).join('')}</ul>`,
  div: Array.from({ length: 6 }, () => `<div style="margin-bottom: 8pt">${S(3)}<p>${S(2)}</p></div>`).join(''),
};
const css = '@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif } p { margin: 0 0 8pt } li { margin: 0 0 4pt }';

test('text beside blocks is measured, so the plan holds', async () => {
  const browser = await chromium.launch();
  try {
    for (const [name, content] of Object.entries(docs)) {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="en"><head><style>${css}</style></head><body><p>${S(3)}</p>${content}<p>${S(9)}</p></body></html>`);
      const before = await page.evaluate(() => document.documentElement.outerHTML);
      const r = await paginate(page, { pdf: { format: 'A5', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } }, apply: 'always' });
      assert.equal(r.applied, true, `${name}: ${r.reason}`);
      assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before, `${name}: DOM restored`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

// Layouts in which a page starts right after an empty anchor, and right at a first line with a superscript. Each of
// them once made the render disagree with the plan: the anchor was left on a page of its own, and the superscript
// prints as a line of its own above the line it belongs to.
test('an empty anchor before a heading and a superscript in a first line do not stop the plan', async () => {
  const style = '@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif } p { margin: 0 0 8pt } h2 { margin: 14pt 0 6pt; break-after: avoid }';
  const para = (n: number) => `<p>Paragraph ${n}. ${sentence.repeat(2)}</p>`;
  const cases = {
    anchor: Array.from({ length: 7 }, (_, i) => `<a name="s${i}"></a><h2>Head ${i}</h2>${para(i)}`).join(''),
    'anchor in a section': Array.from({ length: 7 }, (_, i) => `<section><a name="s${i}"></a><h2>Head ${i}</h2>${para(i)}</section>`).join(''),
    'anchor, comment, empty paragraph': Array.from({ length: 7 }, (_, i) => `<a name="s${i}"></a><!-- s${i} --><p></p><h2>Head ${i}</h2>${para(i)}`).join(''),
    sup: Array.from({ length: 12 }, () => `<p>text<sup>2</sup> ${'more '.repeat(60)}</p>`).join(''),
  };
  const browser = await chromium.launch();
  try {
    for (const [name, content] of Object.entries(cases)) {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="en"><head><style>${style}</style></head><body>${content}</body></html>`);
      const before = await page.evaluate(() => document.documentElement.outerHTML);
      const r = await paginate(page, { pdf: { format: 'A5', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } }, apply: 'always' });
      assert.equal(r.applied, true, `${name}: ${r.reason}`);
      assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before, `${name}: DOM restored`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

// An empty block moved to the start of a page leaves its margins behind, and a page divider stays where it is.
test('empty blocks before a page start: no gap at the top of the page, and a divider still ends its page', async () => {
  const style = '@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif } p { margin: 1em 0 } h3 { margin: 0 0 4pt; break-after: avoid }';
  const para = (n: number) => `<p>Paragraph ${n}. ${sentence.repeat(2)}</p>`;
  const browser = await chromium.launch();
  try {
    const run = async (content: string) => {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="en"><head><style>${style}</style></head><body>${content}</body></html>`);
      const r = await paginate(page, { pdf: { preferCSSPageSize: true }, apply: 'always' });
      await page.close();
      return r;
    };
    const gap = await run(Array.from({ length: 10 }, (_, i) => `<p></p><h3>Head ${i}</h3>${para(i)}${para(i + 1)}${para(i + 2)}`).join(''));
    assert.equal(gap.applied, true, String(gap.reason));
    // A page that starts at a heading with nothing before it: where the later pages should start.
    const plain = await run(Array.from({ length: 10 }, (_, i) => `<h3 style="break-before: page">Head ${i}</h3>${para(i)}`).join(''));
    const want = Math.round((await readPdf(plain.pdf))[1].lines[0].top);
    const tops = (await readPdf(gap.pdf)).slice(1).map(p => Math.round(p.lines[0].top));
    assert.ok(tops.every(t => t === want), `every later page starts at ${want}: ${tops}`);
    const divided = await run(Array.from({ length: 8 }, (_, i) => `<div style="break-after: page"></div><h2>Head ${i}</h2>${para(i)}`).join(''));
    assert.equal(divided.applied, true, String(divided.reason));
  } finally {
    await browser.close();
  }
});

// The first page also holds the top margin of the first paragraph: planned without it, the last lines of the page
// ran over to the next one.
test('the space above the first block counts on the first page', async () => {
  const style = '@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif } p { margin: 20px 0 }';
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html lang="en"><head><style>${style}</style></head><body>${Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i}. ${sentence.repeat(2)}</p>`).join('')}</body></html>`);
    const r = await paginate(page, { pdf: { format: 'A5', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } }, apply: 'always' });
    assert.equal(r.applied, true, String(r.reason));
  } finally {
    await browser.close();
  }
});

// The last page also holds the body's bottom padding; an empty block before a table at a page start stays out of
// the table; a 0x0 image before a heading prints nothing.
test('room below the last block, empty blocks before tables, and images of no size', async () => {
  const para = (n: number) => `<p>Paragraph ${n}. ${sentence.repeat(2)}</p>`;
  const base = '@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif } p { margin: 0 0 8pt } h2 { margin: 14pt 0 6pt; break-after: avoid }';
  const browser = await chromium.launch();
  try {
    const run = async (css: string, content: string) => {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="en"><head><style>${base}${css}</style></head><body>${content}</body></html>`);
      const before = await page.evaluate(() => document.documentElement.outerHTML);
      const r = await paginate(page, { pdf: { preferCSSPageSize: true }, apply: 'always' });
      assert.equal(await page.evaluate(() => document.documentElement.outerHTML), before, 'DOM restored');
      await page.close();
      return r;
    };
    for (const n of [14, 22]) {
      const r = await run('body { padding-bottom: 80px }', Array.from({ length: n }, (_, i) => para(i)).join(''));
      assert.equal(r.applied, true, `bottom padding, ${n} paragraphs: ${r.reason}`);
    }
    const table = (i: number) => `<table style="border-collapse: collapse; margin-bottom: 10px"><tbody>${[1, 2, 3, 4].map(k => `<tr><td style="border: 1px solid; padding: 4px">T${i} r${k}</td><td>value value value</td></tr>`).join('')}</tbody></table>`;
    const tables = await run('', Array.from({ length: 10 }, (_, i) => `${para(i)}<div style="margin: 30px 0"></div>${table(i)}`).join(''));
    assert.equal(tables.applied, true, `empty block before a table: ${tables.reason}`);
    const images = await run('', Array.from({ length: 7 }, (_, i) => `<img width="0" height="0" alt=""><h2>Head ${i}</h2>${para(i)}`).join(''));
    assert.equal(images.applied, true, `0x0 image before a heading: ${images.reason}`);
  } finally {
    await browser.close();
  }
});

// A document that fits one page once planned: the room below the last block is measured from the document, not from
// the measuring frame, which is a page tall.
test('a short document still saves its page: the room below the last block is the document\'s', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(invoice(24));
    const r = await paginate(page, { pdf: { format: 'A4', printBackground: true, margin: { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' } } });
    assert.equal(r.chromiumPages, 2);
    assert.equal(r.pages, 1);
  } finally {
    await browser.close();
  }
});

// The branches above, each in a layout where getting it wrong shows: a bordered heading reveals a 0x0 image moved
// into it as an inline line, an empty block moved into a spaced table adds a row of spacing, and a last paragraph's
// bottom margin, which the print drops at the end of the document, must not be counted.
test('a 0x0 image before a bordered heading, an empty block before a spaced table, a dropped last margin', async () => {
  const para = (n: number) => `<p>Paragraph ${n}. ${sentence.repeat(2)}</p>`;
  const base = '@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif } p { margin: 0 0 8pt }';
  const browser = await chromium.launch();
  try {
    const run = async (css: string, content: string) => {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="en"><head><style>${base}${css}</style></head><body>${content}</body></html>`);
      const r = await paginate(page, { pdf: { preferCSSPageSize: true }, apply: 'always' });
      await page.close();
      return r;
    };
    const h3 = 'h3 { margin: 10pt 0 4pt; padding: 6pt; border: 1px solid #888; background: #eee; break-after: avoid }';
    const images = await run(h3, Array.from({ length: 14 }, (_, i) => `<img width="0" height="0" alt=""><h3>Head ${i}</h3>${para(i)}`).join(''));
    assert.equal(images.applied, true, `0x0 image: ${images.reason}`);

    const table = (i: number) => `<table style="border-spacing: 20px; break-inside: avoid"><tbody>${[1, 2, 3, 4].map(k => `<tr><td>T${i} row ${k}</td><td>value</td></tr>`).join('')}</tbody></table>`;
    const tops = async (empty: string) => {
      const r = await run('', Array.from({ length: 8 }, (_, i) => `${empty}${table(i)}${para(i)}`).join(''));
      assert.equal(r.applied, true, String(r.reason));
      return (await readPdf(r.pdf)).map(p => p.lines.map(l => Math.round(l.top)).join(','));
    };
    assert.deepEqual(await tops('<div></div>'), await tops(''), 'an empty block before a table changes nothing');

    for (const n of [14, 15, 16]) {
      const r = await run('p:last-child { margin-bottom: 40px }', Array.from({ length: n }, (_, i) => para(i)).join(''));
      assert.ok(r.applied || r.reason === 'no-gain', `last margin, ${n} paragraphs: ${r.reason}`);
      assert.ok(r.pages <= r.chromiumPages);
    }
  } finally {
    await browser.close();
  }
});

// A page-tall body (min-height: 100vh) with a bottom padding: the stretch is the measuring frame's, not content.
test('a short document stretched to the page height still fits its page', async () => {
  const browser = await chromium.launch();
  try {
    for (const n of [1, 6]) {
      const page = await browser.newPage();
      await page.setContent(`<!doctype html><html lang="en"><head><style>@page { size: A5; margin: 12mm } body { margin: 0; font: 11pt/1.4 serif; min-height: 100vh; padding-bottom: 30px; box-sizing: border-box } p { margin: 0 0 8pt }</style></head><body>${Array.from({ length: n }, (_, i) => `<p>Paragraph ${i}. ${sentence.repeat(2)}</p>`).join('')}</body></html>`);
      const r = await paginate(page, { pdf: { preferCSSPageSize: true }, apply: 'always' });
      assert.equal(r.applied, true, `${n} paragraphs: ${r.reason}`);
      assert.equal(r.pages, 1);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
