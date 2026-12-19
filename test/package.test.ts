import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { contract } from '../demo/docs.ts';

// npm's own script run by this node, without a shell (a path with spaces stays one argument): the one npm test
// runs under, or the one installed beside node.
const npmCli = process.env.npm_execpath?.endsWith('.js') ? process.env.npm_execpath : join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

// The published package is the compiled dist/ (npm test builds it first): the in-page code is sent to the browser as
// the text of a function, so the compiled output has to work there as well as the source does.
test('the built package paginates like the source', async () => {
  const built = await import('../dist/index.js');
  const source = await import('../src/index.ts');
  const browser = await chromium.launch();
  try {
    const results = [];
    for (const lib of [built, source]) {
      const page = await browser.newPage();
      await page.setContent(contract());
      const r = await lib.paginate(page, { pdf: { format: 'A5', margin: { top: '15mm', bottom: '18mm', left: '16mm', right: '16mm' } } });
      results.push({ pages: r.pages, applied: r.applied, density: r.density });
      await page.close();
    }
    assert.deepEqual(results[0], results[1]);
  } finally {
    await browser.close();
  }
});

// The tarball as npm publishes it, unpacked where a project would install it: the import goes through "exports",
// the command through "bin", and only the files listed in "files" are there. The dependencies come from this
// repository's node_modules, one folder up.
test('the packed tarball installs: import by name, types, the breakwise command, and its files', async () => {
  const repo = resolve(import.meta.dirname, '..');
  const dir = mkdtempSync(join(repo, '.pack-'));
  try {
    const packed = JSON.parse(execFileSync(process.execPath, [npmCli, 'pack', '--json', '--pack-destination', dir], { cwd: repo, encoding: 'utf8' }))[0];
    const files = packed.files.map((f: { path: string }) => f.path).sort();
    assert.ok(files.includes('dist/index.js') && files.includes('dist/index.d.ts') && files.includes('dist/cli.js'), files.join(' '));
    assert.ok(files.includes('LICENSE') && files.includes('README.md'));
    assert.ok(!files.some((f: string) => /^(src|test|demo|scratch|bench-real)\//.test(f)), 'nothing but the build, README and LICENSE');
    const target = join(dir, 'node_modules', 'breakwise');
    mkdirSync(target, { recursive: true });
    // Relative paths: GNU tar reads "C:" in an absolute Windows path as a remote host.
    execFileSync('tar', ['-xzf', packed.filename, '-C', 'node_modules/breakwise', '--strip-components=1'], { cwd: dir });
    writeFileSync(join(dir, 'use.mjs'), `import { paginate } from 'breakwise';
import { chromium } from 'playwright';
const b = await chromium.launch();
const page = await b.newPage();
await page.setContent('<p>Hello from the tarball</p>');
const r = await paginate(page, { pdf: { format: 'A5' } });
console.log(JSON.stringify({ pages: r.pages }));
await b.close();`);
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, ['use.mjs'], { cwd: dir, encoding: 'utf8' })), { pages: 1 });
    const types = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
    assert.ok(existsSync(join(target, types.exports['.'].types)), 'the types named in exports are in the package');
    const bin = join(target, types.bin.breakwise);
    assert.match(readFileSync(bin, 'utf8'), /^#!\/usr\/bin\/env node/);
    writeFileSync(join(dir, 'doc.html'), '<!doctype html><html><body><p>From the command</p></body></html>');
    const run = spawnSync(process.execPath, [bin, '--html', join(dir, 'doc.html'), '--out', join(dir, 'doc.pdf'), '--root', dir], { cwd: dir, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(existsSync(join(dir, 'doc.pdf')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
