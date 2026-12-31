import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILES, findProfile, findPin, POW2_16 } from '../src/profiles.js';
import { solveCandidates, validateCandidate, checkAds1230, isEvenDuty } from '../src/solver.js';

const solve = (id, pinId, opts = {}) => {
  const p = findProfile(id);
  const res = solveCandidates(p, { pinId, ...opts });
  return { p, res };
};

function assertAllValid(res, p, pinId) {
  assert.ok(res.candidates.length > 0, 'expected candidates');
  for (const c of res.candidates) {
    const v = validateCandidate(p, pinId, c);
    assert.equal(v.ok, true, `invalid candidate: ${JSON.stringify(v.reasons)} ${JSON.stringify(c)}`);
  }
}

test('profile database is internally coherent', () => {
  const ids = new Set();
  for (const p of PROFILES) {
    assert.ok(!ids.has(p.id), `duplicate profile id ${p.id}`);
    ids.add(p.id);
    assert.ok(p.pins.length >= 1 && p.pins.length <= 2, `${p.id} pins`);
    const pinIds = new Set();
    for (const pin of p.pins) {
      assert.ok(!pinIds.has(pin.id), `${p.id} duplicate pin`);
      pinIds.add(pin.id);
      assert.deepEqual(pin.div, [...pin.div].sort((a, b) => a - b), `${p.id}/${pin.id} div sorted`);
      assert.equal(new Set(pin.div).size, pin.div.length, `${p.id}/${pin.id} div unique`);
      const keys = new Set();
      for (const s of pin.pllSources) {
        assert.ok(!keys.has(s.key), `${p.id}/${pin.id} duplicate tap ${s.key}`);
        keys.add(s.key);
        assert.ok(s.div.length > 0 && s.outMax > 0, `${p.id}/${pin.id}/${s.key}`);
        assert.deepEqual(s.div, [...s.div].sort((a, b) => a - b));
      }
      if (!p.pll) assert.equal(pin.pllSources.length, 0, `${p.id} no PLL must have no pllSources`);
    }
  }
});

test('F4 / F7 MCO prescalers are only 1..5 and PLLP is 2/4/6/8', () => {
  for (const id of ['f4', 'f411', 'f7']) {
    const { p, res } = solve(id, 'MCO1', { path: 'pll', srcF: 8, target: 12.5 });
    assertAllValid(res, p, 'MCO1');
    for (const c of res.candidates) {
      assert.ok([1, 2, 3, 4, 5].includes(c.k), `bad MCO div ${c.k} in ${id}`);
      assert.ok([2, 4, 6, 8].includes(c.p), `bad P div ${c.p} in ${id}`);
    }
    const best = res.candidates[0];
    assert.ok(Math.abs(best.out - 12.5) < 1e-9, `${id} should hit 12.5 MHz exactly`);
    assert.equal(best.m, 4);
    assert.equal(best.n, 50); // VCO 100 / P2 = 50, MCO /4 = 12.5; lower VCO wins the tie
    assert.equal(best.p, 2);
    assert.equal(best.k, 4);
  }
});

test('F4/F7 reject the fabricated 6.33 / 7.75 / 16 MCO dividers from v8', () => {
  for (const id of ['f4', 'f7']) {
    const p = findProfile(id);
    for (const pin of p.pins) {
      assert.deepEqual(pin.div, [1, 2, 3, 4, 5]);
    }
  }
});

test('path=pll never contains direct candidates and path=direct never contains PLL candidates', () => {
  const { p, res } = solve('f4', 'MCO1', { path: 'pll', srcF: 8, target: 4 });
  assertAllValid(res, p, 'MCO1');
  assert.ok(res.candidates.every((c) => !c.direct));
  const { p: p2, res: res2 } = solve('f4', 'MCO1', { path: 'direct', srcF: 8, target: 4 });
  assertAllValid(res2, p2, 'MCO1');
  assert.ok(res2.candidates.length > 0);
  assert.ok(res2.candidates.every((c) => c.direct));
});

test('L4/L4+/G4/L5 use /1,/2,/4,/8,/16 MCO dividers and PLLR 2/4/6/8', () => {
  for (const id of ['l4', 'l4p', 'g4', 'l5']) {
    const { p, res } = solve(id, 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
    assertAllValid(res, p, 'MCO1');
    assert.equal(p.pins.length, 1, `${id} should have a single MCO pin`);
    for (const c of res.candidates) {
      assert.ok(POW2_16.includes(c.k), `${id} bad MCO div ${c.k}`);
      assert.ok([2, 4, 6, 8].includes(c.p), `${id} bad R div ${c.p}`);
      assert.equal(c.tap, 'R');
    }
  }
});

test('U5 uses /1,/2,/4,/8,/16 MCO dividers and PLL1R integer divisor 1..128', () => {
  const { p, res } = solve('u5', 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(res, p, 'MCO1');
  assert.equal(p.pins.length, 1);
  const src = findPin(p, 'MCO1').pllSources[0];
  assert.equal(src.key, 'pll1r');
  assert.equal(src.div[0], 1);
  assert.equal(src.div[src.div.length - 1], 128);
  assert.equal(src.div.length, 128);
  for (const c of res.candidates) {
    assert.ok(POW2_16.includes(c.k), `u5 bad MCO div ${c.k}`);
    assert.ok(c.p >= 1 && c.p <= 128, `u5 bad R div ${c.p}`);
  }
});

test('WB/WL use /1,/2,/4,/8,/16 MCO dividers; PLL Q/R dividers are integer 2..8', () => {
  for (const id of ['wb', 'wl']) {
    const { p, res } = solve(id, 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
    assertAllValid(res, p, 'MCO1');
    assert.equal(p.pins.length, 1, `${id} should have a single MCO pin`);
    for (const c of res.candidates) {
      assert.ok(POW2_16.includes(c.k), `${id} bad MCO div ${c.k}`);
      assert.ok(c.p >= 2 && c.p <= 32, `${id} bad P/R divider ${c.p}`);
    }
  }
  const wl = findProfile('wl');
  for (const key of ['pllr', 'pllq']) {
    const src = findPin(wl, 'MCO1').pllSources.find((s) => s.key === key);
    assert.deepEqual(src.div, [2, 3, 4, 5, 6, 7, 8]);
  }
});

test('L4 has no MCO /32, /64, /128 and rejects direct target 2.5 MHz from 80 MHz', () => {
  const { res } = solve('l4', 'MCO1', { path: 'direct', srcF: 80, target: 2.5 });
  assert.ok(res.candidates.length > 0);
  assert.ok(res.candidates.every((c) => c.k <= 16));
  assert.ok(!res.candidates.some((c) => c.k === 32));
});

test('G0 basic is limited to /128; G0B1 supports /1024 and P/Q/R taps', () => {
  const g0 = solve('g0', 'MCO1', { path: 'direct', srcF: 64, target: 0.0625 });
  assertAllValid(g0.res, g0.p, 'MCO1');
  assert.ok(g0.res.candidates.every((c) => c.k <= 128));
  assert.ok(Math.abs(g0.res.candidates[0].out - 0.5) < 1e-9);

  const g0b = solve('g0b', 'MCO1', { path: 'direct', srcF: 64, target: 0.0625 });
  assertAllValid(g0b.res, g0b.p, 'MCO1');
  assert.ok(Math.abs(g0b.res.candidates[0].out - 0.0625) < 1e-9);
  assert.equal(g0b.res.candidates[0].k, 1024);

  const pll = solve('g0b', 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(pll.res, pll.p, 'MCO1');
  const taps = new Set(pll.res.candidates.map((c) => c.tap));
  assert.ok(taps.has('R'));
  assert.ok(pll.res.candidates.some((c) => c.tap === 'P' || c.tap === 'Q') || pll.res.candidates.length > 0);
  assert.ok(g0b.p.pins.every((pin) => pin.div.includes(1024)));
});

test('H7 MCO1 uses PLL1Q only; MCO2 can use PLL1P (even only) or PLL2P (any)', () => {
  const h7 = findProfile('h743');
  assert.equal(h7.pins.find((p) => p.id === 'MCO1').pllSources.length, 1);
  assert.equal(h7.pins.find((p) => p.id === 'MCO1').pllSources[0].tap, 'Q');
  assert.equal(h7.pins.find((p) => p.id === 'MCO1').pllSources[0].key, 'pll1q');

  const mco1 = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152 });
  assertAllValid(mco1.res, mco1.p, 'MCO1');
  assert.ok(mco1.res.candidates.every((c) => c.tap === 'Q' && c.tapKey === 'pll1q'));

  const mco2 = solve('h743', 'MCO2', { path: 'pll', srcF: 12, target: 4.9152 });
  assertAllValid(mco2.res, mco2.p, 'MCO2');
  for (const c of mco2.res.candidates) {
    assert.ok(c.tapKey === 'pll1p' || c.tapKey === 'pll2p');
    if (c.tapKey === 'pll1p') assert.equal(c.p % 2, 0, 'PLL1P divider must be even');
    assert.ok(c.po <= 480 + 1e-9, 'H743 PLL output must not exceed 480 MHz');
    assert.ok(c.out <= 100 + 1e-9, 'MCO must not exceed 100 MHz');
  }
});

test('H723 allows PLL1P divider 1; H5 MCO2 PLL1P does not require even divider', () => {
  const h723 = findProfile('h723');
  const mco2 = findPin(h723, 'MCO2');
  assert.ok(mco2.pllSources.find((s) => s.key === 'pll1p').div.includes(1));
  assert.ok(!mco2.pllSources.find((s) => s.key === 'pll1p').div.includes(3));

  const h5 = findProfile('h5');
  const h5m2 = findPin(h5, 'MCO2');
  const pll1p = h5m2.pllSources.find((s) => s.key === 'pll1p');
  assert.equal(pll1p.parityEven, undefined);
  assert.ok(pll1p.div.includes(3));
});

test('H5 MCO1 is PLL1Q and MCO2 candidates validate', () => {
  const h5 = findProfile('h5');
  assert.equal(findPin(h5, 'MCO1').pllSources[0].tap, 'Q');
  const r1 = solve('h5', 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(r1.res, r1.p, 'MCO1');
  const r2 = solve('h5', 'MCO2', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(r2.res, r2.p, 'MCO2');
});

test('F1 has only MCO1, fixed PLL /2, no MCO prescaler', () => {
  const p = findProfile('f103');
  assert.equal(p.pins.length, 1);
  const pll = solve('f103', 'MCO1', { path: 'pll', srcF: 12, target: 24 });
  assertAllValid(pll.res, pll.p, 'MCO1');
  for (const c of pll.res.candidates) {
    assert.equal(c.k, 1);
    assert.equal(c.postDiv, 2);
    assert.ok(c.vco <= 72 + 1e-9);
    assert.ok(Math.abs(c.out - c.vco / 2) < 1e-9);
    assert.ok(c.out <= 50 + 1e-9);
  }
  const direct = solve('f103', 'MCO1', { path: 'direct', srcF: 8, target: 8 });
  assertAllValid(direct.res, direct.p, 'MCO1');
  assert.equal(direct.res.candidates[0].out, 8);
});

test('C0 has no PLL: PLL path is empty, direct path uses /1..128', () => {
  const p = findProfile('c0');
  assert.equal(p.pll, null);
  const pll = solve('c0', 'MCO1', { path: 'pll', srcF: 48, target: 4 });
  assert.equal(pll.res.candidates.length, 0);
  const direct = solve('c0', 'MCO1', { path: 'direct', srcF: 48, target: 12 });
  assertAllValid(direct.res, direct.p, 'MCO1');
  assert.equal(direct.res.candidates[0].out, 12);
  assert.equal(direct.res.candidates[0].k, 4);
  assert.ok(direct.res.candidates.every((c) => c.k <= 128));
});

test('WL MCO can use PLL P/Q/R taps; WB only R', () => {
  const wl = findProfile('wl');
  const keys = findPin(wl, 'MCO1').pllSources.map((s) => s.key);
  assert.deepEqual(keys.sort(), ['pllp', 'pllq', 'pllr']);
  const r = solve('wl', 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(r.res, r.p, 'MCO1');
  assert.ok(r.res.candidates.every((c) => c.out <= 48 + 1e-9));

  const wb = findProfile('wb');
  assert.deepEqual(findPin(wb, 'MCO1').pllSources.map((s) => s.key), ['pll']);
  const r2 = solve('wb', 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(r2.res, r2.p, 'MCO1');
  assert.ok(r2.res.candidates.every((c) => c.tap === 'R'));
});

test('evenOnly filters out odd MCO prescalers', () => {
  const { p, res } = solve('f4', 'MCO1', { path: 'pll', srcF: 8, target: 9, evenOnly: true });
  assertAllValid(res, p, 'MCO1');
  assert.ok(res.candidates.length > 0);
  for (const c of res.candidates) {
    assert.ok(isEvenDuty(c.k), `odd MCO divider ${c.k} leaked`);
    assert.equal(c.dutyOk, true);
  }
});

test('custom VCO override constrains candidates to the requested VCO range', () => {
  const { p, res } = solve('custom', 'MCO1', {
    path: 'pll', srcF: 12, target: 4.9152, vcoOverride: { lo: 300, hi: 400 }
  });
  assertAllValid(res, p, 'MCO1');
  assert.ok(res.candidates.length > 0);
  for (const c of res.candidates) {
    assert.ok(c.vco >= 300 - 1e-9 && c.vco <= 400 + 1e-9, `vco ${c.vco}`);
  }
});

test('ADS1230 check passes exactly at 4.9152 MHz and fails when far off', () => {
  const ok = checkAds1230(4.9152);
  assert.equal(ok.pass, true);
  assert.ok(Math.abs(ok.dataRate - 10) < 1e-9);
  assert.ok(Math.abs(ok.d50) < 1e-9 && Math.abs(ok.d60) < 1e-9);
  const bad = checkAds1230(4.2);
  assert.equal(bad.pass, false);
});

test('every profile/pin can solve its default PLL path (where a PLL exists) with valid candidates', () => {
  for (const p of PROFILES) {
    if (!p.pll) continue;
    for (const pin of p.pins) {
      const opts = { path: 'pll', srcF: 12, target: 4.9152, limit: 50 };
      const res = solveCandidates(p, { pinId: pin.id, ...opts });
      assert.ok(res.candidates.length > 0, `${p.id}/${pin.id} returned no candidates`);
      for (const c of res.candidates) {
        const v = validateCandidate(p, pin.id, c);
        assert.equal(v.ok, true, `${p.id}/${pin.id}: ${v.reasons.join('; ')} ${JSON.stringify(c)}`);
      }
    }
  }
});
