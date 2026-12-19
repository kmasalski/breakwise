#!/usr/bin/env node
// Command line: paginate a saved HTML document and write the PDF, for builds that do not run Node themselves.
//   breakwise --html card.html --out card.pdf --root site/ [--options options.json]
//     [--mount /pdf-fonts/=fonts/] [--base http://doc.test/] [--viewport 748x1062] [--no-js]
//   breakwise --jobs jobs.json --root site/ ...   (jobs.json: [{ "html": ..., "out": ... }], one browser for all)
// The document is served at --base with its file name; every other request under --base is a file under --root (or a
// --mount), and requests elsewhere are refused, so the render needs no network. The options file holds paginate()
// options as JSON; spacing (a function) is given as a CSS template with {k}, e.g. "@media print { :root { --gap: {k}; } }".
// The result (pages, density, scale, ...) is written to stdout as JSON.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { resolve, extname, basename, relative, isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { paginate, type PaginateOptions } from './index.ts';

const USAGE = 'usage: breakwise [--help] (--html <file> --out <pdf> | --jobs <json>) --root <dir> [--options <json>] [--mount /path/=dir/] [--base <url>] [--viewport WxH] [--no-js]';
// A mistake in the arguments ends the run with a message and status 2, before the browser starts.
const usage = (why?: string): never => {
  console.error(why ? `breakwise: ${why}
${USAGE}` : USAGE);
  process.exit(2);
};
const json = (file: string, what: string) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return usage(`cannot read ${what} ${file}: ${(e as Error).message}`);
  }
};

let parsed;
try {
  parsed = parseArgs({
  options: {
    html: { type: 'string' },
    jobs: { type: 'string' },
    root: { type: 'string' },
    out: { type: 'string' },
    options: { type: 'string' },
    mount: { type: 'string', multiple: true },
    base: { type: 'string', default: 'http://doc.test/' },
    viewport: { type: 'string', default: '1280x900' },
    'no-js': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
  });
} catch (e) {
  usage((e as Error).message);
}
const { values } = parsed!;
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
const jobs: { html: string; out: string }[] = values.jobs ? json(values.jobs, 'jobs') : values.html && values.out ? [{ html: values.html, out: values.out }] : [];
if (!Array.isArray(jobs) || !jobs.length || !values.root) {
  usage();
}
if (!/^[1-9]\d*x[1-9]\d*$/.test(values.viewport!)) {
  usage(`--viewport must be WIDTHxHEIGHT in pixels, e.g. 1280x900, got "${values.viewport}"`);
}
for (const m of values.mount ?? []) {
  if (!/^\/[^=]*=./.test(m)) {
    usage(`--mount must be /path/=folder, got "${m}"`);
  }
}
let base: URL;
try {
  base = new URL(values.base!);
} catch {
  usage(`--base must be an address like http://doc.test/, got "${values.base}"`);
}

const TYPES: Record<string, string> = {
  '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.json': 'application/json',
};
const root = resolve(values.root!);
// A mount prefix always ends with a slash, so /fonts/ never matches /fontsX/.
const mounts = (values.mount ?? []).map(m => {
  const at = m.indexOf('=');
  const prefix = m.slice(0, at);
  return [prefix.endsWith('/') ? prefix : prefix + '/', resolve(m.slice(at + 1))] as const;
});
// The file a request path names under dir, or null: a path that leaves dir (also through an encoded separator or a
// link), a directory or a missing file are all refused.
const inside = (dir: string, path: string): string | null => {
  const within = (d: string, f: string) => {
    const r = relative(d, f);
    return r !== '' && !r.startsWith('..') && !isAbsolute(r);
  };
  const file = resolve(dir, '.' + path.replace(/\\/g, '/').replace(/^\/*/, '/'));
  if (!within(dir, file)) {
    return null;
  }
  try {
    const real = realpathSync(file);
    return within(realpathSync(dir), real) && statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
};
let job = jobs[0];
// The document's address path, decoded; it goes to the browser encoded, so #, % and ? in a file name stay part of it.
const docPath = () => '/' + basename(job.html);
const raw = values.options ? json(values.options, 'options') : {};
const options: PaginateOptions = { ...raw, ...(typeof raw.spacing === 'string' ? { spacing: (k: number) => raw.spacing.replaceAll('{k}', String(k)) } : {}) };
const [width, height] = values.viewport!.split('x').map(Number);

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ javaScriptEnabled: !values['no-js'], serviceWorkers: 'block', viewport: { width, height } });
  // A bad request (a malformed address, a directory, a missing or unreadable file) gets an error status; it never stops
  // the run.
  await context.route('**/*', async route => {
    try {
      const url = new URL(route.request().url());
      if (url.origin !== base!.origin) {
        return await route.abort();
      }
      let path: string;
      try {
        path = decodeURIComponent(url.pathname);
      } catch {
        return await route.fulfill({ status: 400, body: '' });
      }
      if (path === docPath()) {
        return await route.fulfill({ body: readFileSync(job.html), contentType: 'text/html; charset=utf-8' });
      }
      const mount = mounts.find(([prefix]) => path.startsWith(prefix));
      const file = mount ? inside(mount[1], path.slice(mount[0].length)) : inside(root, path);
      if (!file) {
        return await route.fulfill({ status: 404, body: '' });
      }
      return await route.fulfill({ body: readFileSync(file), contentType: TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
    } catch {
      await route.fulfill({ status: 500, body: '' }).catch(() => undefined);
    }
  });
  for (job of jobs) {
    if (!job || typeof job.html !== 'string' || typeof job.out !== 'string' || !existsSync(job.html)) {
      console.log(JSON.stringify({ html: job?.html ?? null, error: 'no such document' }));
      process.exitCode = 1;
      continue;
    }
    const page = await context.newPage();
    const started = performance.now();
    try {
      const response = await page.goto(new URL('/' + encodeURIComponent(basename(job.html)), base!).href);
      if (!response?.ok()) {
        throw new Error(`the document was not served (status ${response?.status() ?? 'none'})`);
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const result = await paginate(page, options);
      writeFileSync(job.out, result.pdf);
      const { pdf, planned, ...summary } = result;
      console.log(JSON.stringify({ html: job.html, out: job.out, ms: Math.round(performance.now() - started), ...summary }));
    } catch (e) {
      console.log(JSON.stringify({ html: job.html, error: String(e).slice(0, 300) }));
      process.exitCode = 1;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
