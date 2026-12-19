// Page breaking as a shortest path: units (lines, table rows, unbreakable blocks) with heights and break
// penalties; every page is an edge; the plan with the lowest total cost wins. Pure TypeScript, no DOM.

export interface Unit {
  h: number;
  hb: number;
  brk: number;
  forced?: boolean;
  repeat?: number;
  tail?: number;
  // Units inside a multi-column box: the run of units between two column-spanning elements (a band) shares an id,
  // and cols is the band's column count.
  band?: number;
  cols?: number;
  // A floating figure cannot stand right before this unit (a line in the middle of a paragraph).
  noFloatBefore?: boolean;
  // Spans all columns of its multi-column box, so as a figure it fits next to any band of it.
  spans?: boolean;
  // The part of brk for leaving a heading with less than three lines of text above the break. It counts at the foot
  // of a page, where the reader turns over, but not between two columns of a page, where the section goes on beside it.
  lead?: number;
}

export interface Penalties {
  page: number;
  hole: number;
  runtFill: number;
  runt: number;
  overflow: number;
  // One unit of a column band alone on its side of a page break.
  lone: number;
  // A floating figure placed on the page after the one its anchor is on.
  float: number;
  // Room left on a page, linear and weighted towards the start of the document: with the same page count, full
  // early pages and a short last one (as a greedy fill) rather than pages evenly part full. 0: off.
  front: number;
}

export const DEFAULT_PENALTIES: Penalties = {
  page: 1e6,
  hole: 2000,
  runtFill: 0.2,
  runt: 1000,
  overflow: 1e5,
  lone: 1000,
  float: 400,
  front: 0,
};

export interface Page {
  start: number;
  end: number;
  used: number;
  cost: number;
  // Units that begin a new column on this page (not the page start itself).
  columns?: number[];
}

export function pageHeight(units: Unit[], prefix: number[], i: number, j: number): number {
  const tail = j < units.length ? units[j].tail ?? 0 : 0;
  return (units[i].repeat ?? 0) + prefix[j - 1] - prefix[i] + units[j - 1].hb + tail;
}

// full: how much of the page its content fills, where a band of columns counts the mean of its columns (default
// used, the height of the taller column): a block added to the shorter column of a page fills it more.
export function pageCost(units: Unit[], used: number, i: number, j: number, capacity: number, p: Penalties, full = used): number {
  const n = units.length;
  let cost = p.page;
  if (j < n) {
    cost += units[j].brk;
    const free = Math.max(0, capacity - full) / capacity;
    cost += p.hole * free * free + (p.front * free * (n - i)) / n;
  } else if (i > 0 && full / capacity < p.runtFill) {
    cost += p.runt * (1 - full / capacity / p.runtFill);
  }
  if (used > capacity) {
    cost += p.overflow;
  }
  return cost;
}

// A band's run [a, b) split into at most n columns in reading order: the lowest column set, with the break penalties
// of the column starts (1/100 px each) as the tie-breaker. Every column ends with its last unit's own height.
// With page (the page's capacity and penalties), two columns are split as the page cost counts them: the column
// start's break penalty and the gap under the shorter column, within the page; a balanced split that starts a column
// right after a heading's first line costs more than a taller one that keeps them together.
type Split = { height: number; starts: number[]; score: number };
export type SplitPage = { capacity: number; p: Penalties };

// The page cost of two columns [a, m) and [m, b), the taller one's height, for the choice above.
function twoCost(units: Unit[], col: (x: number, y: number) => number, a: number, m: number, b: number, page: SplitPage) {
  const c1 = col(a, m);
  const c2 = col(m, b);
  const height = Math.max(c1, c2);
  const free = Math.abs(c1 - c2) / page.capacity;
  // A split taller than the page loses to every one that fits, and among those the lowest wins (as without page).
  if (height > page.capacity) {
    return { cost: 1e15 + height, bound: 1e15 + height, height };
  }
  // bound: the cost without the break penalty, which only grows away from the balance point.
  const bound = (page.p.hole * free * free) / 2;
  return { cost: units[m].brk - (units[m].lead ?? 0) + bound, bound, height };
}

// Whether a column grows with every unit added to it (no negative heights or penalties), which lets two columns be
// split by searching out from the point where they balance.
const growing = new WeakMap<Unit[], boolean>();
const grows = (units: Unit[]) => {
  let g = growing.get(units);
  if (g === undefined) {
    g = units.every(u => u.h >= 0 && u.hb >= 0 && u.hb <= u.h && u.brk >= 0);
    growing.set(units, g);
  }
  return g;
};

// general: always the general search (the tests compare the two-column shortcut with it).
export function splitColumns(units: Unit[], prefix: number[], a: number, b: number, n: number, page?: SplitPage, general = false): Split {
  const col = (x: number, y: number) => prefix[y - 1] - prefix[x] + units[y - 1].hb;
  if (page && n === 2 && b - a >= 2 && (general || !grows(units))) {
    let pick = -1;
    let best = { cost: Infinity, height: Infinity };
    for (let m = a + 1; m < b; m++) {
      if (units[m].brk === Infinity) {
        continue;
      }
      const c = twoCost(units, col, a, m, b, page);
      if (c.cost < best.cost || (c.cost === best.cost && c.height < best.height)) {
        [pick, best] = [m, c];
      }
    }
    return pick < 0 ? { height: col(a, b), starts: [], score: 0 } : { height: best.height, starts: [pick], score: units[pick].brk };
  }
  if (Math.min(n, b - a) === 2 && !general && grows(units)) {
    return page && n === 2 ? splitTwoPage(units, col, a, b, page) : splitTwo(units, col, a, b);
  }
  // best[c][k]: [a, k) in c columns; from is the last column's start and prev the split before it, so no candidate
  // copies its column starts.
  type Cell = { height: number; brk: number; from: number; prev: Cell | null };
  const best: Cell[][] = [[], []];
  for (let k = a + 1; k <= b; k++) {
    best[1][k] = { height: col(a, k), brk: 0, from: a, prev: null };
  }
  const score = (x: { height: number; brk: number }) => x.height + x.brk / 100;
  let out = best[1][b];
  const most = Math.min(n, b - a);
  for (let c = 2; c <= most; c++) {
    best[c] = [];
    // The last column count is only needed for the whole run.
    for (let k = c === most ? b : a + c; k <= b; k++) {
      let pick: Cell | null = null;
      let pickScore = Infinity;
      for (let m = a + c - 1; m < k; m++) {
        const prev = best[c - 1][m];
        if (!prev || units[m].brk === Infinity) {
          continue;
        }
        const height = Math.max(prev.height, col(m, k));
        const brk = prev.brk + units[m].brk;
        const s = height + brk / 100;
        if (!pick || s < pickScore) {
          pick = { height, brk, from: m, prev };
          pickScore = s;
        }
      }
      if (pick) {
        best[c][k] = pick;
      }
    }
    const full = best[c][b];
    if (full && score(full) < score(out)) {
      out = full;
    }
  }
  const starts: number[] = [];
  for (let x: Cell | null = out; x?.prev; x = x.prev) {
    starts.unshift(x.from);
  }
  return { height: out.height, starts, score: out.brk };
}

// Two columns: the first one [a, m) grows with m and the second [m, b) shrinks, so a split's height, a lower bound
// of its score, only grows away from the point where they balance; the search goes both ways from there and stops
// where that bound passes the best score. Ties go to the earliest start, as in the general search.
function splitTwo(units: Unit[], col: (x: number, y: number) => number, a: number, b: number): Split {
  const one = col(a, b);
  let lo = a + 1;
  let hi = b - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (col(a, mid) >= col(mid, b)) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  let pick = -1;
  let pickScore = Infinity;
  let pickHeight = 0;
  const consider = (m: number) => {
    const height = Math.max(col(a, m), col(m, b));
    if (units[m].brk === Infinity || height > pickScore) {
      return height;
    }
    const s = height + units[m].brk / 100;
    if (s < pickScore || (s === pickScore && m < pick)) {
      [pick, pickScore, pickHeight] = [m, s, height];
    }
    return height;
  };
  for (let m = lo; m <= b - 1 && consider(m) <= pickScore; m++) {
    // Up from the balance point.
  }
  for (let m = lo - 1; m >= a + 1 && consider(m) <= pickScore; m--) {
    // Down from it.
  }
  // One column wins ties, as in the general search.
  if (pick < 0 || !(pickScore < one)) {
    return { height: one, starts: [], score: 0 };
  }
  return { height: pickHeight, starts: [pick], score: units[pick].brk };
}

// The same search for the page cost: the gap under the shorter column, and an overflow, only grow away from the
// balance point, so they bound the cost there. Ties go to the lower split, then the earlier start.
function splitTwoPage(units: Unit[], col: (x: number, y: number) => number, a: number, b: number, page: SplitPage): Split {
  let lo = a + 1;
  let hi = b - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (col(a, mid) >= col(mid, b)) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  let pick = -1;
  let best = { cost: Infinity, height: Infinity };
  // The cost of m, and its lower bound (without the break penalty).
  const consider = (m: number) => {
    const c = twoCost(units, col, a, m, b, page);
    const bound = c.bound;
    if (units[m].brk !== Infinity && (c.cost < best.cost || (c.cost === best.cost && (c.height < best.height || (c.height === best.height && m < pick))))) {
      [pick, best] = [m, c];
    }
    return bound;
  };
  for (let m = lo; m <= b - 1 && consider(m) <= best.cost; m++) {
    // Up from the balance point.
  }
  for (let m = lo - 1; m >= a + 1 && consider(m) <= best.cost; m--) {
    // Down from it.
  }
  return pick < 0 ? { height: col(a, b), starts: [], score: 0 } : { height: best.height, starts: [pick], score: units[pick].brk };
}

// Height of a page holding [i, j) when some of it sits in columns, the column starts, and the penalties of the
// column breaks and of the gaps under short columns.
// splits: the column splits already worked out for these units, by run (the same run recurs for every page end).
function layoutPage(units: Unit[], prefix: number[], i: number, j: number, capacity: number, p: Penalties, splits?: Map<number, Split>) {
  // The page's runs: full-width ones and column bands.
  const runs: { a: number; b: number; band: boolean }[] = [];
  for (let a = i; a < j; ) {
    const band = units[a].band;
    let b = a + 1;
    while (b < j && (band === undefined ? units[b].band === undefined : units[b].band === band)) {
      b++;
    }
    runs.push({ a, b, band: band !== undefined });
    a = b;
  }
  // Each band's lowest split first; a band may then take a taller split that the page cost prefers (a heading kept
  // with its first line), but only within the room the page has left.
  const lowest = (a: number, b: number) => {
    const key = a * (units.length + 1) + b;
    let split = splits?.get(key);
    if (!split) {
      split = splitColumns(units, prefix, a, b, units[a].cols ?? 1);
      splits?.set(key, split);
    }
    return split;
  };
  const gap = (b: number) => (b === j ? 0 : units[b - 1].h - units[b - 1].hb);
  let slack = capacity - (units[i].repeat ?? 0) - (j < units.length ? units[j].tail ?? 0 : 0);
  for (const r of runs) {
    slack -= r.band ? lowest(r.a, r.b).height + gap(r.b) : r.b === j ? prefix[r.b - 1] - prefix[r.a] + units[r.b - 1].hb : prefix[r.b] - prefix[r.a];
  }
  let used = units[i].repeat ?? 0;
  let full = used;
  const columns: number[] = [];
  let cost = 0;
  for (const { a, b, band } of runs) {
    if (!band) {
      const h = b === j ? prefix[b - 1] - prefix[a] + units[b - 1].hb : prefix[b] - prefix[a];
      used += h;
      full += h;
      continue;
    }
    let split = lowest(a, b);
    if (slack > 0 && (units[a].cols ?? 1) === 2) {
      const better = splitColumns(units, prefix, a, b, 2, { capacity: split.height + slack, p });
      if (better.height <= split.height + slack) {
        slack -= better.height - split.height;
        split = better;
      }
    }
    used += split.height + gap(b);
    full += gap(b);
    // A band cut by the page boundary leaving one unit on this side (a note alone above a spanning table).
    const cut = (a === i && i > 0 && units[i - 1].band === units[a].band) || (b === j && j < units.length && units[j].band === units[a].band);
    if (cut && b - a === 1) {
      cost += p.lone;
    }
    columns.push(...split.starts);
    cost += split.score - split.starts.reduce((sum, m) => sum + (units[m].lead ?? 0), 0);
    const ends = [...split.starts, b];
    let from = a;
    for (const end of ends) {
      const height = prefix[end - 1] - prefix[from] + units[end - 1].hb;
      full += height / (units[a].cols ?? 1);
      const free = (split.height - height) / capacity;
      cost += (p.hole * free * free) / (units[a].cols ?? 1);
      from = end;
    }
  }
  const tail = j < units.length ? units[j].tail ?? 0 : 0;
  return { used: used + tail, full: full + tail, columns, cost };
}

// capacity: one height for every page, or the first page's and the others' (@page :first can differ).
export type Capacity = number | { first: number; rest: number };

const capacityOf = (c: Capacity, i: number) => (typeof c === 'number' ? c : i === 0 ? c.first : c.rest);

export function solve(units: Unit[], capacities: Capacity, penalties: Partial<Penalties> = {}): Page[] | null {
  const p = { ...DEFAULT_PENALTIES, ...penalties };
  const n = units.length;
  if (!n) {
    return [];
  }
  const prefix = [0];
  for (const u of units) {
    prefix.push(prefix[prefix.length - 1] + u.h);
  }
  const best = new Array<number>(n + 1).fill(Infinity);
  const back = new Array<Page | null>(n + 1).fill(null);
  const banded = units.some(u => u.band !== undefined && (u.cols ?? 1) > 1);
  const splits = new Map<number, Split>();
  best[0] = 0;
  for (let i = 0; i < n; i++) {
    if (best[i] === Infinity) {
      continue;
    }
    const capacity = capacityOf(capacities, i);
    for (let j = i + 1; j <= n; j++) {
      if (j - 1 > i && units[j - 1].forced) {
        break;
      }
      const cols = banded ? layoutPage(units, prefix, i, j, capacity, p, splits) : null;
      const used = cols ? cols.used : pageHeight(units, prefix, i, j);
      // The page grows with j, but a table footer counted at the break (tail) can make a longer page shorter: only
      // the height without it ends the search.
      if (used - (j < n ? units[j].tail ?? 0 : 0) > capacity && j > i + 1) {
        break;
      }
      if (used > capacity && j > i + 1) {
        continue;
      }
      if (j < n && units[j].brk === Infinity) {
        continue;
      }
      const cost = best[i] + pageCost(units, used, i, j, capacity, p, cols?.full) + (cols?.cost ?? 0);
      if (cost < best[j]) {
        best[j] = cost;
        back[j] = { start: i, end: j, used, cost: cost - best[i], ...(cols?.columns.length ? { columns: cols.columns } : {}) };
      }
    }
  }
  if (best[n] === Infinity) {
    return null;
  }
  const pages: Page[] = [];
  for (let j = n; j > 0; j = back[j]!.start) {
    pages.push(back[j]!);
  }
  return pages.reverse();
}

export function greedy(units: Unit[], capacities: Capacity): Page[] {
  const prefix = [0];
  for (const u of units) {
    prefix.push(prefix[prefix.length - 1] + u.h);
  }
  const pages: Page[] = [];
  let i = 0;
  while (i < units.length) {
    let j = i + 1;
    while (j < units.length && !units[j].forced && pageHeight(units, prefix, i, j + 1) <= capacityOf(capacities, i)) {
      j++;
    }
    pages.push({ start: i, end: j, used: pageHeight(units, prefix, i, j), cost: 0 });
    i = j;
  }
  return pages;
}

// Floating figures: each may stand right after its anchor (a unit of the flow) or at the top of the next page, never
// before its anchor, and the figures keep their order, as in LaTeX. The flow is laid out with the figures inserted
// where a page puts them: those whose anchor is on an earlier page first, the others right after their anchor. A
// figure goes only where the flow around it is in the same band, so it keeps its width.
export interface Float {
  unit: Unit;
  // Index of the flow unit the figure follows; -1 before the first one.
  anchor: number;
}

export interface FloatPage extends Page {
  // The figures on this page by index, in page order, and whether each stands at its anchor.
  floats: { k: number; here: boolean }[];
  // Column starts and the page's first unit, as positions in the page's own sequence of units (see pageUnits).
  first: number;
}

// The units of a page holding flow [i, j) and figures [q, r): figures anchored before the page come first.
export function pageUnits(flow: Unit[], floats: Float[], i: number, j: number, q: number, r: number) {
  const out: { unit: Unit; flow?: number; float?: number }[] = [];
  for (let k = q; k < r; k++) {
    if (floats[k].anchor < i) {
      out.push({ unit: floats[k].unit, float: k });
    }
  }
  let k = q;
  while (k < r && floats[k].anchor < i) {
    k++;
  }
  for (let u = i; u < j; u++) {
    out.push({ unit: flow[u], flow: u });
    for (; k < r && floats[k].anchor === u; k++) {
      out.push({ unit: floats[k].unit, float: k });
    }
  }
  return out;
}

export function solveFloats(flow: Unit[], floats: Float[], capacities: Capacity, penalties: Partial<Penalties> = {}): FloatPage[] | null {
  const p = { ...DEFAULT_PENALTIES, ...penalties };
  const n = flow.length;
  const m = floats.length;
  const state = (i: number, q: number) => i * (m + 1) + q;
  const best = new Array<number>((n + 1) * (m + 1)).fill(Infinity);
  const back = new Array<{ i: number; q: number; page: FloatPage } | null>((n + 1) * (m + 1)).fill(null);
  best[state(0, 0)] = 0;
  // Figures anchored before flow unit j.
  const before = (j: number) => {
    let r = 0;
    while (r < m && floats[r].anchor < j) {
      r++;
    }
    return r;
  };
  const fits = (k: number, i: number) => {
    const f = floats[k];
    // Same band as the flow it joins: its anchor's when it stands there, the page's first unit's at the top.
    if (f.anchor < i && flow[i].noFloatBefore) {
      return false;
    }
    const near = f.anchor >= i ? flow[f.anchor] : flow[i];
    return !near || near.band === f.unit.band || !!f.unit.spans;
  };
  for (let i = 0; i < n; i++) {
    for (let q = 0; q <= m; q++) {
      const from = best[state(i, q)];
      if (from === Infinity) {
        continue;
      }
      const capacity = capacityOf(capacities, i);
      // Figures whose anchor was on an earlier page have to go on this one.
      const due = before(i);
      for (let j = i + 1; j <= n; j++) {
        if (j - 1 > i && flow[j - 1].forced) {
          break;
        }
        if (j < n && flow[j].brk === Infinity) {
          continue;
        }
        const most = j === n ? m : before(j);
        let fitted = false;
        for (let r = Math.max(q, due); r <= most; r++) {
          if (j === n && r < m) {
            continue;
          }
          let ok = true;
          for (let k = q; k < r && ok; k++) {
            ok = fits(k, i);
          }
          if (!ok) {
            break;
          }
          const seq = pageUnits(flow, floats, i, j, q, r).map(x => x.unit);
          const prefix = [0];
          for (const u of seq) {
            prefix.push(prefix[prefix.length - 1] + u.h);
          }
          const lay = layoutPage(seq, prefix, 0, seq.length, capacity, p);
          const used = lay.used + (j < n ? flow[j].tail ?? 0 : 0);
          if (used > capacity && seq.length > 1) {
            break;
          }
          fitted = true;
          let late = 0;
          for (let k = q; k < r; k++) {
            late += floats[k].anchor < i ? 1 : 0;
          }
          const cost = from + pageCost(flow, used, i, j, capacity, p, lay.full + (j < n ? flow[j].tail ?? 0 : 0)) + lay.cost + late * p.float;
          const to = state(j, r);
          if (cost < best[to]) {
            best[to] = cost;
            const placed = pageUnits(flow, floats, i, j, q, r);
            back[to] = {
              i,
              q,
              page: {
                start: i,
                end: j,
                used,
                cost: cost - from,
                first: 0,
                floats: placed.filter(x => x.float !== undefined).map(x => ({ k: x.float!, here: floats[x.float!].anchor >= i })),
                ...(lay.columns.length ? { columns: lay.columns } : {}),
              },
            };
          }
        }
        if (!fitted && j > i + 1) {
          break;
        }
      }
    }
  }
  if (best[state(n, m)] === Infinity) {
    return null;
  }
  const pages: FloatPage[] = [];
  for (let s = state(n, m); s !== state(0, 0); ) {
    const b = back[s]!;
    pages.push(b.page);
    s = state(b.i, b.q);
  }
  return pages.reverse();
}

// The columns of one page's units, in page order: for each run of a band its columns ([from, to) positions) and the
// run's height, the tallest column; a full-width run is one column. Column heights end with the last unit's own height.
// starts: the column starts the plan chose (positions in units); without them each band gets its lowest split.
export function pageColumns(units: Unit[], starts?: number[]): { cols: [number, number, number][]; height: number; band: boolean }[] {
  const prefix = [0];
  for (const u of units) {
    prefix.push(prefix[prefix.length - 1] + u.h);
  }
  const height = (a: number, b: number) => prefix[b - 1] - prefix[a] + units[b - 1].hb;
  const out: { cols: [number, number, number][]; height: number; band: boolean }[] = [];
  for (let a = 0; a < units.length; ) {
    const band = units[a].band;
    let b = a + 1;
    while (b < units.length && (band === undefined ? units[b].band === undefined : units[b].band === band)) {
      b++;
    }
    if (band === undefined) {
      out.push({ cols: [[a, b, height(a, b)]], height: height(a, b), band: false });
    } else {
      const inBand = starts?.filter(s => s > a && s < b);
      const ends = [...(inBand ?? splitColumns(units, prefix, a, b, units[a].cols ?? 1).starts), b];
      let from = a;
      const cols: [number, number, number][] = [];
      for (const end of ends) {
        cols.push([from, end, height(from, end)]);
        from = end;
      }
      out.push({ cols, height: Math.max(...cols.map(c => c[2])), band: true });
    }
    a = b;
  }
  return out;
}
