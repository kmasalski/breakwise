import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readPdf } from '../src/pdftext.ts';

// A document that asks for files outside --root and its mount and prints what came back.
const probe = `<!doctype html><html><body><pre id="out">pending</pre><script>
  const paths = ['/ok.txt', '/..%2fsite-private%2fsecret.txt', '/..%5csite-private%5csecret.txt', '/../site-private/secret.txt',
    '/fontsX/f.txt', '/fonts/f.txt', '/', '/%E0%A4%A'];
  // Synchronous requests: the answers are on the page before it finishes loading.
  document.getElementById('out').textContent = paths.map(p => {
    const x = new XMLHttpRequest();
    try { x.open('GET', p, false); x.send(); return p + ' ' + x.status + ' ' + x.responseText.trim(); } catch { return p + ' failed'; }
  }).join('\\n');
</script></body></html>`;

test('the CLI serves only files under --root and its mounts, and a bad request or job does not stop the run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bw-cli-'));
  for (const d of ['site', 'site-private', 'fonts', 'fontsX']) {
    mkdirSync(join(dir, d));
  }
  writeFileSync(join(dir, 'site', 'ok.txt'), 'OK-FILE');
  writeFileSync(join(dir, 'site-private', 'secret.txt'), 'SECRET-FILE');
  writeFileSync(join(dir, 'fonts', 'f.txt'), 'FONT-FILE');
  writeFileSync(join(dir, 'fontsX', 'f.txt'), 'WRONG-MOUNT');
  writeFileSync(join(dir, 'doc.html'), probe);
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([
    { html: join(dir, 'missing.html'), out: join(dir, 'missing.pdf') },
    { html: join(dir, 'doc.html'), out: join(dir, 'doc.pdf') },
  ]));
  // The missing document makes the exit code 1; the output still has one line per job.
  const run = spawnSync(process.execPath, ['src/cli.ts', '--jobs', join(dir, 'jobs.json'), '--root', join(dir, 'site'),
    '--mount', `/fonts=${join(dir, 'fonts')}`], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  const stdout = run.stdout.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(stdout[0].error, 'no such document');
  assert.ok(existsSync(join(dir, 'doc.pdf')), 'the job after a missing document still ran');
  const text = (await readPdf(new Uint8Array(readFileSync(join(dir, 'doc.pdf'))))).flatMap(p => p.lines.map(l => l.text)).join('\n');
  assert.match(text, /\/ok\.txt 200 OK-FILE/);
  assert.match(text, /\/fonts\/f\.txt 200 FONT-FILE/);
  assert.doesNotMatch(text, /SECRET-FILE/);
  assert.doesNotMatch(text, /WRONG-MOUNT/);
  assert.match(text, /\/ 404/);
});

test('the CLI serves a document whose file name has # or %, and refuses bad arguments with a message', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bw-cli-'));
  for (const name of ['a#b', 'c%41d']) {
    writeFileSync(join(dir, `${name}.html`), `<!doctype html><html><body><p>Served ${name}</p></body></html>`);
    const run = spawnSync(process.execPath, ['src/cli.ts', '--html', join(dir, `${name}.html`), '--out', join(dir, `${name}.pdf`), '--root', dir], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const text = (await readPdf(new Uint8Array(readFileSync(join(dir, `${name}.pdf`))))).flatMap(p => p.lines.map(l => l.text)).join('\n');
    assert.ok(text.includes(`Served ${name}`), text);
  }
  writeFileSync(join(dir, 'bad.json'), '{ nope');
  const doc = join(dir, 'a#b.html');
  for (const [args, message] of [
    [['--viewport', 'abc'], /--viewport must be WIDTHxHEIGHT/],
    [['--viewport', '0x0'], /--viewport must be WIDTHxHEIGHT/],
    [['--options', join(dir, 'bad.json')], /cannot read options/],
    [['--mount', '/x'], /--mount must be/],
  ] as const) {
    const run = spawnSync(process.execPath, ['src/cli.ts', '--html', doc, '--out', join(dir, 'x.pdf'), '--root', dir, ...args], { encoding: 'utf8' });
    assert.equal(run.status, 2);
    assert.match(run.stderr, message);
    assert.doesNotMatch(run.stderr, /\n\s+at /, 'no stack trace');
  }
});

test('breakwise --help prints the usage and exits 0', () => {
  const run = spawnSync(process.execPath, ['src/cli.ts', '--help'], { encoding: 'utf8' });
  assert.equal(run.status, 0);
  assert.match(run.stdout, /^usage: breakwise/);
});
