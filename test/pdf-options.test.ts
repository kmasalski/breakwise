import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PDFDocument } from 'pdf-lib';
import { paginate } from '../src/index.ts';
import { contract } from '../demo/docs.ts';

const margin = { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' };

test('pdf.path holds the returned PDF, pdf.scale is planned for, and pdf.pageRanges selects from the finished PDF', async () => {
  const browser = await chromium.launch();
  try {
    const run = async (pdf: object, apply: 'always' | 'when-better' = 'when-better') => {
      const page = await browser.newPage();
      await page.setContent(contract());
      const r = await paginate(page, { pdf: { format: 'A5', margin, ...pdf }, apply });
      await page.close();
      return r;
    };
    const file = join(mkdtempSync(join(tmpdir(), 'bw-pdf-')), 'out.pdf');
    const saved = await run({ path: file });
    assert.ok(readFileSync(file).equals(saved.pdf), 'the file is the returned PDF');
    assert.ok(saved.pages <= saved.chromiumPages);

    // At 80% the contract fits on fewer pages in Chromium too; the plan has to be measured at that scale and hold.
    const small = await run({ scale: 0.8 }, 'always');
    assert.equal(small.applied, true, `the plan at 80% holds (${small.reason})`);
    assert.ok(small.pages <= small.chromiumPages);

    const first = await run({ pageRanges: '1' });
    assert.equal((await PDFDocument.load(first.pdf)).getPageCount(), 1);
    assert.equal(first.pages, saved.pages, 'pages counts the whole document');
  } finally {
    await browser.close();
  }
});
