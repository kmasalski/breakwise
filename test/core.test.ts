import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve, greedy, solveFloats, splitColumns, DEFAULT_PENALTIES, type Unit } from '../src/core.ts';

const line = (h = 20, brk = 50): Unit => ({ h, hb: h, brk });

test('fewest pages wins over every other penalty', () => {
  const units = Array.from({ length: 10 }, () => line(20, 1e5));
  assert.equal(solve(units, 200)!.length, 1);
});

test('a heading never ends a page when another break exists', () => {
  const units = [...Array.from({ length: 8 }, () => line()), { h: 30, hb: 24, brk: 0 }, line(20, 1e5), line(), line()];
  const pages = solve(units, 200)!;
  assert.ok(pages.every(p => p.end === units.length || p.end !== 9), 'no page ends right after the heading');
});

test('the last page is not left with a lone block when content can move', () => {
  const units = [...Array.from({ length: 10 }, () => line(19, 30)), { h: 6, hb: 6, brk: 1e5 }];
  const runt = greedy(units, 192);
  assert.equal(runt.at(-1)!.end - runt.at(-1)!.start, 1, 'greedy strands the closing block');
  const pages = solve(units, 192)!;
  assert.ok(pages.at(-1)!.end - pages.at(-1)!.start > 1);
});

test('forced breaks are kept', () => {
  const units = [line(), line(), { ...line(), forced: true }, line()];
  assert.deepEqual(solve(units, 1000)!.map(p => p.start), [0, 2]);
});

test('repeated table headers count on continuation pages', () => {
  const units = Array.from({ length: 10 }, (_, i) => ({ ...line(20, 30), repeat: i ? 25 : 0 }));
  for (const p of solve(units, 120)!) {
    assert.ok(p.used <= 120);
  }
});

test('a band of two columns holds twice the height and its columns are balanced', () => {
  const units = Array.from({ length: 10 }, () => ({ ...line(20, 50), band: 1, cols: 2 }));
  const pages = solve(units, 120)!;
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].columns, [5]);
  assert.equal(pages[0].used, 100);
});

test('a full-width unit between bands takes the whole width', () => {
  const units = [
    ...Array.from({ length: 4 }, () => ({ ...line(20, 50), band: 1, cols: 2 })),
    line(30, 50),
    ...Array.from({ length: 4 }, () => ({ ...line(20, 50), band: 2, cols: 2 })),
  ];
  const pages = solve(units, 200)!;
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].columns, [2, 7]);
  assert.equal(pages[0].used, 40 + 30 + 40);
});

test('a band does not leave one unit alone on the next page', () => {
  const units = [
    ...Array.from({ length: 9 }, () => ({ ...line(20, 50), band: 1, cols: 2 })),
    { ...line(150, 50) },
  ];
  const pages = solve(units, 160)!;
  const lone = pages.some((p, k) => k > 0 && units[p.start].band === 1 && (p.end === units.length ? units.length - 1 : p.end) - p.start === 1);
  assert.ok(!lone, JSON.stringify(pages.map(p => [p.start, p.end])));
});

test('a figure that does not fit after its anchor floats to the top of the next page instead of leaving a gap', () => {
  const flow = Array.from({ length: 12 }, () => line(20, 50));
  const figure = { unit: { h: 150, hb: 150, brk: 0 }, anchor: 2 };
  const pages = solveFloats(flow, [figure], 200)!;
  assert.equal(pages.length, 2);
  assert.ok(pages[0].used > 180, `page 1 is filled (${pages[0].used})`);
  assert.deepEqual(pages[1].floats, [{ k: 0, here: false }]);
  // In the flow it would leave the bottom of page 1 empty or need a third page.
  const inFlow = solve([...flow.slice(0, 3), figure.unit, ...flow.slice(3)], 200)!;
  assert.ok(inFlow.length === 3 || inFlow[0].used < 150);
});

test('a figure never comes before its anchor and figures keep their order', () => {
  const flow = Array.from({ length: 20 }, () => line(20, 50));
  const floats = [{ unit: { h: 60, hb: 60, brk: 0 }, anchor: 5 }, { unit: { h: 60, hb: 60, brk: 0 }, anchor: 6 }];
  const pages = solveFloats(flow, floats, 220)!;
  const order = pages.flatMap((p, n) => p.floats.map(f => ({ ...f, n, start: p.start })));
  assert.deepEqual(order.map(f => f.k), [0, 1]);
  for (const f of order) {
    assert.ok(f.here ? floats[f.k].anchor >= f.start : floats[f.k].anchor < f.start);
  }
});

test('solve finds the cheapest plan: random instances against exhaustive search', async () => {
  const { pageHeight, pageCost, DEFAULT_PENALTIES } = await import('../src/core.ts');
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  // Every split, with no pruning: a page may overflow only when it holds a single unit.
  const exhaustive = (units: Unit[], cap: { first: number; rest: number }) => {
    const prefix = [0];
    for (const u of units) {
      prefix.push(prefix[prefix.length - 1] + u.h);
    }
    let best = Infinity;
    const rec = (i: number, acc: number) => {
      if (i === units.length) {
        best = Math.min(best, acc);
        return;
      }
      const capacity = i === 0 ? cap.first : cap.rest;
      for (let j = i + 1; j <= units.length; j++) {
        if (j - 1 > i && units[j - 1].forced) {
          break;
        }
        if (j < units.length && units[j].brk === Infinity) {
          continue;
        }
        const used = pageHeight(units, prefix, i, j);
        if (used > capacity && j > i + 1) {
          continue;
        }
        rec(j, acc + pageCost(units, used, i, j, capacity, DEFAULT_PENALTIES));
      }
    };
    rec(0, 0);
    return best;
  };
  for (let t = 0; t < 1500; t++) {
    const tables = t % 2 === 1;
    const units: Unit[] = Array.from({ length: ri(2, 10) }, (_, i) => {
      const hb = ri(5, 60);
      return { h: hb + (rnd() < 0.5 ? 0 : ri(0, 10)), hb, brk: i === 0 ? 0 : rnd() < 0.15 ? Infinity : ri(0, 200), forced: i > 0 && rnd() < 0.1,
        repeat: tables && rnd() < 0.5 ? 20 : 0, tail: tables && rnd() < 0.5 ? ri(5, 25) : 0 };
    });
    const cap = { first: ri(60, 160), rest: ri(60, 160) };
    const want = exhaustive(units, cap);
    const got = solve(units, cap);
    const cost = got ? got.reduce((s, p) => s + p.cost, 0) : Infinity;
    assert.ok(Math.abs(want - cost) < 1e-6 || (want === Infinity && got === null), `instance ${t}: ${want} vs ${cost}: ${JSON.stringify({ units, cap })}`);
  }
});

test('two columns: the shortcut from the balance point finds what the general search finds, ties included', () => {
  let seed = 99;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  for (let t = 0; t < 20000; t++) {
    // Heights and penalties in coarse steps, so ties are common.
    const units = Array.from({ length: ri(2, 14) }, () => {
      const hb = ri(0, 6) * 5;
      return { h: hb + ri(0, 2) * 5, hb, brk: rnd() < 0.1 ? Infinity : ri(0, 3) * 100 };
    });
    const prefix = [0];
    for (const u of units) {
      prefix.push(prefix[prefix.length - 1] + u.h);
    }
    const a = ri(0, units.length - 2);
    const b = ri(a + 2, units.length);
    assert.deepEqual(splitColumns(units, prefix, a, b, 2), splitColumns(units, prefix, a, b, 2, undefined, true), JSON.stringify({ units, a, b }));
    // With the page cost: the same choice from the balance point as from every start.
    const page = { capacity: ri(40, 120), p: { ...DEFAULT_PENALTIES } };
    assert.deepEqual(splitColumns(units, prefix, a, b, 2, page), splitColumns(units, prefix, a, b, 2, page, true), JSON.stringify({ units, a, b, page: page.capacity }));
  }
});

test('two columns keep a heading with its first line when a taller split still fits the page', () => {
  // The heading (unit 2; a break after it costs 1000) ends the first column at the balance point. Starting the second
  // column at the heading instead costs only a gap under the first column.
  const units = [line(100, 0), line(100, 0), line(20, 0), line(60, 1000), line(100, 0), line(100, 0)].map(u => ({ ...u, band: 1, cols: 2 }));
  const pages = solve(units, 400)!;
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].columns, [2], 'the second column starts at the heading');
});

test('between two columns a heading may stand above its first block alone, as a page foot may not', () => {
  // A break after the heading's first block (unit 4) costs 1000, all of it lead: two balanced columns of 400 then
  // win over starting the second column at the heading (290 and 510).
  const units = [line(150, 0), line(140, 0), line(30, 0), line(80, 1e5), { ...line(80, 1000), lead: 1000 }, line(80, 0), line(80, 0), line(80, 0), line(80, 0)].map(u => ({ ...u, band: 1, cols: 2 }));
  const pages = solve(units, 600)!;
  assert.equal(pages.length, 1);
  assert.deepEqual(pages[0].columns, [4], 'the columns balance with the heading and its first block at the foot of the first');
  const old = solve(units.map(u => ({ ...u, lead: undefined })), 600)!;
  assert.deepEqual(old[0].columns, [5], 'without lead the full break penalty keeps two blocks under the heading');
});

test('a block that fits under the shorter column of a page stays on that page', () => {
  // Page 1 has columns of 180 (units 0-2) and 100 (unit 3); unit 4 (80) fits under the second. The taller column
  // is 180 either way, so counting a page by it alone sends unit 4 to page 2 to fill that one instead.
  const units = [40, 40, 100, 100, 80, 60, 80, 90, 40, 90].map(h => ({ ...line(h, 0), band: 1, cols: 2 }));
  const pages = solve(units, 200)!;
  assert.equal(pages.length, 3);
  assert.equal(pages[0].end, 5, 'unit 4 ends page 1');
  assert.deepEqual(pages[0].columns, [3]);
});
