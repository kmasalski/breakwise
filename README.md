<img src="docs/logo.svg" alt="" width="64" height="64">

# breakwise

Better page breaks for HTML to PDF in Chromium. Same browser, same HTML, same CSS: the library measures the
document, chooses all page breaks at once (boxes, penalties, dynamic programming) and checks the plan against the
real PDF. If the render disagrees with the plan, you get Chromium's own layout of the page.

![The same services agreement printed by Chromium on three pages and by breakwise on two](docs/img/hero.png)

> Status: working prototype, not published on npm yet. Tested with Playwright 1.60 (Chromium 148.0.7778.96) on
> Windows 11. The numbers below come from `node demo/build.ts`, `python demo/mupdf_search.py` and
> `node demo/hyphenation_languages.ts` (see Reproduce).

## Before and after

Each pair is the same HTML file: on the left `page.pdf()`, on the right `paginate(page)`. A red outline marks a nearly
empty last page, a green one the page that replaced it. Open an image for the full-size pages. The print CSS is
what a careful developer writes anyway: repeated table headers, `break-inside: avoid` on rows and blocks,
`break-after: avoid` on headings, `orphans`/`widows`, `hyphens: auto`. The baseline is Chromium at its best, not a
strawman.

### Invoice: the signature line alone on page 2

![Invoice, 25 line items](docs/img/invoice.png)

Chromium fills page 1 and sends only the signature lines to page 2 (2% of the page). The optimizer moves two rows
over, so the totals, the payment details and the signatures share the last page with the end of the table. The
cost is visible too: page 1 ends 18% short.

### Contract: three pages, the third one holding one sentence

![Services agreement](docs/img/contract.png)

Chromium needs a third page for the last sentence and the signature block. The optimizer tries tighter vertical
spacing (margins only; a smaller font only if you allow it with `scales`) and keeps the loosest setting that saves a
page: here 85% of the original spacing fits the agreement on two pages.

### Polish article: hyphenation that Chromium does not do

![Polish article, the same paragraph of page 2, lines with wide word gaps shaded](docs/img/article-pl-closeup.png)

The same paragraph on both sides; shaded lines have a word gap wider than 0.6 of the font size.

Headless Chromium hyphenates most languages with `hyphens: auto`, but not all: of 31 languages tried on Chromium
148 for Windows, it left Polish, Occitan, Romanian and Finnish unhyphenated. The library inserts soft hyphens from
Liang's TeX patterns (for Polish with the rule that every part keeps a vowel), lets Chromium compose, then removes
every soft hyphen that did not end up at a line end, so the PDF's text keeps only the hyphenation that was used.

| Polish article, 2 pages A5 | Chromium | breakwise |
|---|---|---|
| hyphenated line ends | 0 | 12 |
| lines with a word gap wider than 0.6 em | 17 | 2 |
| long words (7+ letters) found by text search in the PDF, MuPDF 1.29 | 168 of 168 | 158 of 168 |

The ten words text search misses are the ones split at a line end, as with any hyphenation.

### Where nothing changes

The report, the German article and the English article come out the same as Chromium's own output. Chromium
already keeps headings with the next paragraph, honours `orphans` and `widows`, and hyphenates German and English.
The library does not touch a layout it cannot improve, and the render check guarantees that it does not make one
worse.

| Document | Pages | Last page filled | Largest gap at a page bottom |
|---|---|---|---|
| Invoice, 25 items | 2 / 2 | 2% / 24% | 3% / 18% |
| Contract | 3 / **2** | 11% / 93% | 9% / 0% |
| Report with tables and charts | 3 / 3 | 98% / 98% | 20% / 20% |
| Article PL, A5 | 2 / 2 | 87% / 84% | 1% / 1% |
| Article DE, A5 | 2 / 2 | 96% / 96% | 2% / 2% |
| Article EN, A5 | 2 / 2 | 73% / 73% | 1% / 1% |

Values are Chromium / breakwise. Full page sheets for every document are in [docs/img](docs/img), raw metrics in
[docs/results.json](docs/results.json).

## Table of contents and chapter headers

![Report with contents and chapter headers, close-up](docs/img/report-toc-closeup.png)

Chromium prints `counter(page)` and `counter(pages)` in `@page` margin boxes, but not `target-counter()` (a page
number in a table of contents) and not `string()` (the current chapter in a running header). Both work here:

- **Contents.** Every link matched by `toc.links` (`<a href="#id">`) gets the page number of its target, read from
  the named destinations Chromium writes into the PDF (ids with letters such as `ł`, spaces or `%` included).
  Placeholders as wide as the page numbers hold the space from the first measurement, the numbers are filled in and
  the document is printed again until they no longer change. A number goes into a `[data-page]` element inside the
  link, or into a `span.bw-toc-page` appended to it.
- **Chapter headers.** Each page shows the first heading (up to `running.level`) that starts on it, or the last one
  before it, as Prince does by default; none on the first page unless `firstPage: true`. Heading pages come from
  the PDF outline. Chromium prints the headers on their own, in empty pages with the document's `@page` rules and
  fonts, and they are laid over the finished PDF, so they work with or without an applied plan and cannot move
  anything on the page.

The contents step is checked like the page breaks: if the page count or a page start changes, it is undone, the
placeholders are taken out again, and the PDF is printed without them.

![Report with contents and chapter headers](docs/img/report-toc.png)

## Benchmark: one invoice, 81 lengths

A single example can be picked to flatter a tool, so the demo also prints the same invoice with every line-item
count from 10 to 90.

| Invoice with 10 to 90 items (81 documents) | Chromium | breakwise |
|---|---|---|
| last page less than 15% full | 13 | 0 |
| last page holding only the signature lines | 5 | 0 |
| total pages | 180 | 178 |
| plan applied (elsewhere Chromium's layout is kept as is) | | 13 of 81 |

Wall time of `paginate()` per document of the demo, including hyphenation, the measurements and the extra renders:
243 to 505 ms on a Lenovo Legion Go; 578 ms for the report with contents and chapter headers. Times depend on the
machine and its load and are not part of what `node demo/build.ts` reproduces; the pages and metrics are.

## Install

```
npm install breakwise playwright
npx playwright install chromium
```

Playwright is a peer dependency; breakwise works on its `Page` (Chromium only). The package runs on Node 22.13 or
later (the version its PDF reader, pdfjs-dist, needs).

## Usage

```ts
import { chromium } from 'playwright';
import { paginate } from 'breakwise';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('file:///path/to/invoice.html');

const result = await paginate(page, {
  pdf: { format: 'A4', margin: { top: '15mm', bottom: '15mm', left: '15mm', right: '15mm' } },
  hyphenate: { languages: 'auto' },   // optional; or patterns of the `hyphen` package, e.g. ['pl']
  preset: 'pl',                      // optional; Polish rules: ties, hyphenation, last page at least 1/6 full
  toc: { links: 'nav.toc a' },        // optional; page numbers for links to headings
  running: { level: 2, box: 'top-center', style: 'font: 9pt serif; color: #555' },  // optional; chapter headers
});

result.pdf;           // Buffer, ready to write (also written to pdf.path if you give one)
result.pages;         // pages of the result; chromiumPages: pages of Chromium's own layout
result.applied;       // true: the layout differs from Chromium's own (see below)
result.planned;       // the plan's pages when one was applied (for debugging)
result.density;       // 1 = original spacing; < 1 = spacing tightened to save a page
result.scale;         // 1 = original font size; < 1 = Chromium's scale option, used to save a page
result.filled;        // with fill: whether the columns were filled
result.reason;        // why no plan was used: 'no-gain', 'over-limit', 'render-mismatch', 'no-plan'
result.hyphens;       // soft hyphens kept at line ends and dropped
result.ties;          // spaces after single-letter words made no-break
result.toc;           // contents entries that got a page number (undefined if the step was undone)
result.running;       // true if the chapter headers are in the PDF
```

`applied` is true when the result is a plan that passed the render check (`planned` holds it), or Chromium's own
layout with tighter spacing or a smaller font that saves a page; then `planned` is absent and `reason` says why no
plan held. `applied` is false when the result is Chromium's own layout; `reason` says why. Hyphenation, ties, contents
numbers and chapter headers are applied either way.

Call `paginate()` once per page at a time. The page is returned as it was: same markup, form state, listeners,
viewport, scroll position and print emulation.

### Options

| Option | Default | |
|---|---|---|
| `pdf` | `{ format: 'A4', printBackground: true }` | `page.pdf()` options. `scale` is planned for (every font scale tried is multiplied by it); `pageRanges` and `path` apply to the finished PDF. |
| `root` | `'body'` | Selector of the element whose content is planned; it must exist. |
| `atomic` | `'figure, img, svg, pre, [data-keep]'` | Elements never split (unless taller than a page, which Chromium splits anyway, except replaced content). |
| `apply` | `'when-better'` | `'when-better'`: a plan replaces Chromium's layout only if it saves a page or reduces gaps at page bottoms and a nearly empty last page by `minGain` (default 100). `'always'`: any plan that passes the render check. |
| `densities` | `[1, 0.85, 0.7]` | Vertical margins scaled by each value, tighter ones only to save a page. |
| `spacing` | none | `k => css`: your own CSS for density `k < 1` (spacing kept in paddings or custom properties). Density 1 is the document as written. |
| `scales` | `[1]` | Font scales, largest first, tried only when the larger ones save no page, e.g. `[1, 0.975, 0.95]`. |
| `penalties` | | Costs of the plan: `line`, `orphan`, `widow`, `hyphen`, `row`, `fewRows`, `avoid` (breaks); `page`, `hole`, `runt`, `runtFill`, `overflow`, `lone`, `float`, `front` (pages). `front` (default 0) counts the room left on a page linearly and more at the start of the document: with the same page count, full early pages and a short last one instead of pages evenly part full (3000 suits formula cards). |
| `hyphenate` | off | `{ languages, selector?, exclude?, minLeft?, minRight?, minWord? }`. Defaults: `selector` `'p, li, dd, blockquote, figcaption'`, `exclude` `'code, pre, a, abbr, h1, h2, h3, h4, h5, h6, table, .no-hyphen'`, `minLeft` 2, `minRight` 3, `minWord` 7. Words with a capital inside, URLs and e-mail addresses are never split. With one language and no `lang` attribute in the document, that language is used. |
| `ties` | off | `{ languages, exclude? }`: spaces where a line must not break become no-break spaces (`~` in TeX). Polish: after a single-letter word (a, i, o, u, w, z), a title or reference abbreviation (prof., dr, mgr, inż., nr, s., art., § and others), an initial (J. or J.M.), an enumeration mark (`a)`, `1.` opening its block) and a number before a word, unit or group of three digits; before itp., itd. and etc. Czech and Slovak: after a, i, k, o, s, u, v, z (the list of the vlna program). `languages`: `['pl']`, `['cs']`, `['sk']` or `'auto'` (by the `lang` attributes). Default `exclude` `'code, pre, kbd, samp, script, style, textarea, math, svg, .katex, .no-ties'`. |
| `preset` | none | `'pl'`: `ties` and `hyphenate` for Polish and a last page at least 1/6 full (`runtFill`), after the Polish rules in Rules and where they come from. Options given with it win, penalties one by one. |
| `toc` | off | `{ links }`: selector of the contents links. |
| `running` | off | `{ level?, box?, style?, firstPage? }`: level 2, `'top-center'`, `font: 9pt sans-serif; color: #57606a;`, false. |
| `floats` | off | `{ selector, anchor? }`, see Floating figures. |
| `fill` | off | `true` or `{ max }`, see Columns. |

Unknown options, values out of range, invalid selectors, a `root` that matches nothing and a `pdf.path` without a
folder are refused with a message before anything runs; a `pdf.pageRanges` past the last page is refused once the
page count is known.

`hyphenate: { languages: 'auto' }` reads the languages from the document's `lang` attributes, tries the longest
words of each in Chromium and uses patterns only where Chromium does not hyphenate by itself. It chooses among
patterns whose own licence is permissive (MIT, BSD, the Unlicense or a plain permission to copy): Afrikaans,
Albanian, Belarusian, Bulgarian, Danish, English, Estonian, Finnish (school patterns), French,
Friulian, Galician, German, Irish, Italian, Latin, Lithuanian, Mongolian, Norwegian, Occitan, Piedmontese, Polish,
Portuguese, Romansh, Slovak, Slovenian, Spanish, Turkmen, Ukrainian and Welsh. Patterns under GPL, LGPL, MPL or the
LPPL alone, or without a licence (Romanian among them), and Russian, are not chosen automatically; any pattern of
the `hyphen` package can be named in `languages`. Church Slavonic is left out because its pattern file does not load.

### Online and offline

Every density and font scale tried costs a measurement, and every plan tried costs a print, so the options decide
the time:

- **Online**, a PDF made while a user waits (a download button, a print endpoint): keep the defaults. It changes the
  layout only when the render check passes, and returns Chromium's own layout otherwise, in about the time of two
  to four extra prints.
- **Offline**, PDFs built ahead of time (a release, a nightly job, a static site build): try more, it is slower but
  finds more. For example `densities: [1, 0.9, 0.8, 0.7, 0.6, 0.5]`, `spacing` for spacing your CSS keeps in custom
  properties or paddings, `scales: [1, 0.975, 0.95]`, `fill: true`. Each extra font scale repeats the whole
  measurement, so this can take several times as long as the defaults.

### Floating figures

Chromium keeps a figure where the source puts it: one that does not fit in the rest of the page moves to the next
page and leaves a gap behind it. With `floats`, figures float as in LaTeX:

```ts
floats: { selector: 'figure[data-ref]', anchor: '#{data-ref}' }
```

Each figure matched by `selector` stands right after its anchor or at the top of the next page or column, never
before its anchor, and the figures keep their order. `anchor` is a selector in which `{name}` stands for the
figure's attribute of that name; the figure follows the block that holds the anchor (a whole paragraph, a whole
table). Without `anchor`, a figure's anchor is its own place in the source, so it can only move down. Figures are
measured where they will stand, so CSS that sizes them by their place still applies. A figure on the page after its
anchor costs `penalties.float` (default 400); a large value, such as 100000, keeps every figure with its anchor
unless moving one saves a page.

### Columns

Content in a multi-column box (`columns`, `column-count`, `column-width`) is planned column by column: it is
measured in one column of the column width, the plan chooses where every column and page begins, and elements
with `column-span: all` divide it into bands. A column start becomes `break-before: column`. A page start inside
the columns becomes an empty spanning element with `break-before: page`, because Chromium ignores a forced page
break on content inside a column. A table whose single cell holds the whole document (the usual way to repeat a
header on every page) is broken inside that cell, under the repeated header.

`fill` makes the columns of each band end level and the last band of every page but the last reach the foot, as
LaTeX's `\flushbottom`: the room left is spread over the blocks of each column, half above and half below each
block's content, at most `max` px a block (default 22). Lines of a paragraph, headings and table rows are not
stretched. A plan that does not hold with filled columns is tried with half the room, then as it is.

## Command line

For builds that do not run Node themselves: a saved HTML document and its files in, a PDF out.

```
breakwise --html card.html --out card.pdf --root site/ [--options options.json] [--mount /fonts/=fonts/]
          [--base http://doc.test/] [--viewport 1280x900] [--no-js]
breakwise --jobs jobs.json --root site/ ...      # jobs.json: [{ "html": "...", "out": "..." }], one browser for all
```

The document is served at `--base` under its file name; every other request under `--base` is answered with a file
under `--root` (or a `--mount`), anything that leaves those directories gets 404, and requests to other hosts are
refused, so the render needs no network. `options.json` holds `paginate()` options; `spacing` is given as CSS with
`{k}`, e.g. `"@media print { :root { --gap: {k}; } }"`. Each job writes one line of JSON (the result without the
PDF and the plan, or `error`); a failed job does not stop the others, and the exit code is 1 if any failed.
`breakwise --help` prints the usage. A mistake in the arguments (an unknown flag, a `--viewport` that is not
`WIDTHxHEIGHT`, a `--mount` without `=`, an options or jobs file that is not JSON) ends the run with a message and
exit code 2 before the browser starts.

## How it works

1. **Measure.** The live page is never resized. A script-free copy of the document (DOM, CSSOM including rules
   added with `insertRule`, open shadow roots, form values) is laid out in a hidden iframe exactly as wide as the
   printed page, as Chromium prints it (paper size read from a probe PDF, margins in whole pixels, shrink-to-fit
   for content wider than the paper). Every text line (also text beside blocks, as in a list item with a nested
   list), table row and unbreakable block becomes a box with a height.
2. **Price every break.** Between two paragraphs: free. Inside a paragraph: a small cost, more if it leaves one line
   behind (orphan) or alone on the next page (widow), much more after a hyphenated line. Inside a table: small, more
   if fewer than two rows stay together. Right after a heading: practically forbidden; with less than three lines
   of text under a heading: as costly as an orphan at the foot of a page, free between two columns of one page. Every page costs more than any other penalty, a gap at the bottom of a page costs
   its square, a last page under 20% full costs extra.
3. **Solve.** Dynamic programming over all break positions finds the plan with the lowest total cost, the same
   idea as Knuth and Plass's line breaking, one level up (Plass 1981, Mittelbach 2016). A test checks it against
   exhaustive search on 1500 random instances.
4. **Apply.** On the live page, elements are split at the chosen lines (a paragraph becomes two paragraphs,
   justified to the last line) and a forced break is set where each page and column starts. Every change is logged
   with its inverse and undone after printing, so listeners, form state and framework-owned nodes survive.
5. **Verify.** The PDF is rendered and checked: the page count and the first line of every page must match the
   plan. Otherwise the next plan is tried, then Chromium's own layout with tighter settings, and in the end
   Chromium's own layout as it is.

## Rules and where they come from

Page breaking has a long tradition but no standard numbers: TeX and CSS name the rules, publishers set their own
house style. This table says which rule each penalty follows and which ones are this library's own choices, so they
can be tuned (`penalties`) instead of trusted.

| Rule | Tradition | In breakwise |
|---|---|---|
| A paragraph's first line alone at the foot of a page | TeX `\clubpenalty` (150); CSS `orphans` | `orphan` 1000; the CSS `orphans` count is honoured |
| A paragraph's last line alone at the top of a page | TeX `\widowpenalty` (150); CSS `widows`; Polish rules: allowed, but not advised (bękart) | `widow` 1000; the CSS `widows` count is honoured |
| A page ending in a hyphenated word | TeX `\brokenpenalty` (100) | `hyphen` 3000 |
| A heading at the foot of a page | LaTeX sectioning (`\nobreak` after a heading); CSS `break-after: avoid` | practically forbidden |
| A heading with too little under it | Polish rules: at least three lines of text under a heading at the foot of a page, else the heading moves on; LaTeX: no lone first line after a heading | less than three lines of text under a heading at the foot of a page cost as an orphan; between two columns of a page it is free |
| An unbreakable element | CSS `break-inside: avoid` | `avoid` 100000; `atomic` elements are never split |
| A gap at the foot of a page | TeX: badness of an underfull page | own: `hole` times the square of the room left |
| Fewer pages | the cost of paper; no typesetting rule | own: every page costs more (`page`) than all other penalties together |
| A short last page | Polish rules: the last page of a chapter at least 1/6 full | `runt` below `runtFill` (20%; 1/6 with `preset: 'pl'`) |
| Full pages first | none | own: `front`, off by default |
| A figure near its first mention | LaTeX float placement (`[htbp]`, figures in order) | `float` 400 per page between the figure and its anchor; order kept |
| Columns and pages filled to the foot | LaTeX `\flushbottom` (stretches the space between paragraphs) | `fill`: off by default; LaTeX uses `\flushbottom` by default in two-sided documents (books) and `\raggedbottom` in one-sided ones |
| Balanced columns | TeX/LaTeX `multicol`; CSS `column-fill: balance` | the lowest split of each band, then a taller one only when the page cost prefers it |
| Table rows kept together | none | own: `row` 30, `fewRows` 800 |
| No single-letter word, initial, title or unit cut off at a line end | Polish rules; TeX `~`; Czech vlna | `ties` (line breaking, done before the plan) |
| Hyphenation | Liang's patterns (TeX, 1983) | `hyphenate`, the patterns of the `hyphen` package |
| A paragraph's last line holding one short word | TeX: Knuth-Plass line breaking over the whole paragraph; CSS `text-wrap: pretty` | not done: Chromium breaks the lines; set `text-wrap: pretty` in your CSS |

The Polish rules are those J. M. Nowacki sets out in Zasady składania w języku polskim (Biuletyn GUST 6, 1995),
after the Polish standards PN-83/P-55366 and BN-65/7440-03 (rules for breaking book pages). The same source limits
hyphenated lines in a row (5, 4 or 3 by line length); Chromium breaks the lines, so that limit is not applied.

Line breaking inside a paragraph is Chromium's, and this library does not replace it. Against a last line that holds
one short word, use Chromium's own `text-wrap: pretty` (Chrome 117 and later), which reconsiders the last lines of a
paragraph. Because the plan measures the page as Chromium lays it out, the property is simply honoured:

```css
p, li { text-wrap: pretty; }
```

Optimal page breaking itself is old: Plass showed in his 1981 thesis that it is NP-hard for some cost functions, and
the LaTeX project published a framework for globally optimised pagination (Mittelbach, 2016). Browsers still break
pages greedily, one page at a time; that gap is what this library fills.

## Limitations

- Columns: one level of multi-column boxes; a multi-column box inside another one, and a table inside columns,
  stay whole. Two columns are planned quickly; three or more use a general search that grows with the cube of a
  page's length (a few seconds of planning for 150 paragraphs in three columns).
- Figures stay where they are in the source unless `floats` names them; a floating figure moves at most to the
  page after its anchor.
- Flex and grid containers whose children stand side by side are unbreakable; when one is taller than a page,
  Chromium splits it where the plan cannot follow and Chromium's layout is kept. Children one under another in
  source order (a column flex box, a one-column grid) are planned like blocks.
- Breaks to a left or right page (`break-before: left`, `right`, `recto`, `verso`) and named pages of another size
  are not planned; Chromium's own layout is kept (tighter spacing and `scales` still apply).
- Splitting an element clones it: CSS counters reset on the clone and duplicated `id`s are removed.
- Never worse by construction: a plan with more pages than Chromium's own layout is discarded, tighter spacing is
  used only when it saves a page, and every change to the DOM is undone afterwards.
- Closed shadow roots and cross-origin stylesheets that have not loaded cannot be copied into the measuring
  iframe; such pages usually end with `render-mismatch`, which means Chromium's own layout.
- Chapter headers: plain text in a margin box, styled by `running.style`; a margin box of the same name in your own
  `@page` rules prints underneath it. Headings are found through the PDF outline, so a document without `h1`-`h6`
  gets none (`result.running` is false).
- Tested on Windows only so far; Linux and macOS headless builds may hyphenate differently.

## Reproduce

```
npm install
npx playwright install chromium
npm test                              # builds dist/ and runs the tests (Node 23.6 or later runs them as .ts)
node demo/build.ts                    # writes out/*.pdf, docs/img/*.png, docs/results.json
python demo/mupdf_search.py           # the MuPDF row (needs PyMuPDF: pip install pymupdf)
node demo/hyphenation_languages.ts    # which of 31 languages Chromium hyphenates by itself
```

The demo documents are fictional (companies, people, numbers) and their text is original.

## Licences

Code: MIT (see [LICENSE](LICENSE)). Dependencies: pdf-lib (MIT), pdf.js (Apache-2.0), hyphen (ISC); Playwright
(Apache-2.0) as a peer dependency; @napi-rs/canvas (MIT) and the fonts Source Serif 4 and Source Sans 3 (SIL Open
Font License) for the demo only. The `hyphen` package ships the hyph-utf8 patterns from CTAN without their file
headers; the licences named above for `languages: 'auto'` were read from those headers in the hyph-utf8 repository
(github.com/hyphenation/tex-hyphen) on 11 December 2026. The Polish patterns offer MIT.
