import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readPdf } from '../src/pdftext.ts';
import { invoice } from '../demo/docs.ts';

// Lines as the render check reads them from the PDF: a superscript belongs to its line, a drop cap begins the first
// line of its paragraph, and small text beside large text keeps its own lines.
const L = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor ';
const cases: [string, string, (lines: string[]) => void][] = [
  ['superscript', '<p style="font: 12pt/1.4 serif; width: 30em">text<sup>2</sup> and more <sup>3</sup>words</p>', lines => {
    assert.deepEqual(lines, ['text 2 and more 3 words']);
  }],
  ['tight lines with superscripts', `<p style="font: 12pt/0.9 serif; width: 12em">${'x<sup>2</sup> word '.repeat(12)}</p>`, lines => {
    assert.equal(lines.length, 4, lines.join(' | '));
    assert.equal(lines.join(' ').match(/x 2 word/g)?.length, 12, 'every superscript beside its x');
  }],
  ['drop cap', `<style>p::first-letter { float: left; font-size: 44pt; line-height: 1 }</style><p style="font: 11pt/1.4 serif; width: 22em">L${L.slice(1)}${L}${L}</p>`, lines => {
    assert.match(lines[0], /^L orem ipsum/);
    // Five lines of text: the drop cap spans the first three, which stay apart.
    assert.equal(lines.length, 5, lines.join(' | '));
  }],
  ['a subscript after a superscript', '<p style="font: 12pt/1.4 serif">x<sup>2</sup><sub>i</sub> and y<sub>j</sub><sup>3</sup> end</p>', lines => {
    assert.deepEqual(lines, ['x 2 i and y j 3 end']);
  }],
  ['small text in a row beside larger text', '<style>.r { display: flex; gap: 2px; font: 12pt/1.2 serif } .r span { font-size: 8pt }</style><div class="r"><b>Left col text</b><span>right</span></div><div class="r"><b>Left2</b><span>right2</span></div>', lines => {
    assert.deepEqual(lines, ['Left col text right', 'Left2 right2']);
  }],
];

test('lines read from the PDF', async () => {
  // The demo invoice's header: two small lines beside a large title stay two lines.
  cases.push(['small lines beside a large heading', invoice(25), lines => {
    assert.ok(!lines.some(l => l.includes('Kestrel Print Works') && l.includes('Unit 4')), lines.join(' | '));
  }]);
  const browser = await chromium.launch();
  try {
    for (const [name, html, check] of cases) {
      const page = await browser.newPage();
      await page.setContent(/^<!doctype/i.test(html) ? html : `<!doctype html><html lang="en"><body style="margin: 0">${html}</body></html>`);
      const pages = await readPdf(await page.pdf({ format: 'A5', margin: { top: '15mm', bottom: '15mm', left: '12mm', right: '12mm' } }));
      await page.close();
      try {
        check(pages[0].lines.map(l => l.text));
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`);
      }
    }
  } finally {
    await browser.close();
  }
});
