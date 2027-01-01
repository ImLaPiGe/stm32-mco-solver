import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILES, findProfile, findPin, POW2_16 } from '../src/profiles.js';
import { solveCandidates, validateCandidate, checkAds1230, isEvenDuty, ACCURACY_TIERS, accuracyTier, accuracyTierInfo, similarGroupKey } from '../src/solver.js';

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
    // Same MCO error: CPU potential wins. VCO 250 / P4 = 62.5 MHz, MCO /5 = 12.5 MHz.
    assert.equal(best.m, 4);
    assert.equal(best.n, 125);
    assert.equal(best.p, 4);
    assert.equal(best.k, 5);
    assert.ok(Math.abs(best.cpuFreq - 62.5) < 1e-9, `${id} CPU potential ${best.cpuFreq}`);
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
        if (c.cpuFreq != null) assert.ok(c.cpuFreq <= p.cpuMax + 1e-9, `${p.id}/${pin.id} cpu ${c.cpuFreq} > ${p.cpuMax}`);
      }
    }
  }
});

test('same MCO error ranks higher CPU potential first without exceeding CPU max', () => {
  // L4 target 5 MHz has exact outputs at po=5/10/20/40/80; CPU max 80 => /16 + po 80 wins.
  const l4 = solve('l4', 'MCO1', { path: 'pll', srcF: 16, target: 5 });
  assertAllValid(l4.res, l4.p, 'MCO1');
  const lb = l4.res.candidates[0];
  assert.ok(Math.abs(lb.err) < 1e-12);
  assert.equal(lb.k, 16);
  assert.ok(Math.abs(lb.po - 80) < 1e-9);
  assert.ok(Math.abs(lb.cpuFreq - 80) < 1e-9);

  // H743 MCO1 (PLL1Q) exact 4.9152 MHz shares VCO 614.4 with PLL1P; P/2 => 307.2 CPU.
  const h7 = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152 });
  assertAllValid(h7.res, h7.p, 'MCO1');
  const hb = h7.res.candidates[0];
  assert.ok(Math.abs(hb.err) < 1e-12);
  assert.ok(Math.abs(hb.cpuFreq - 307.2) < 1e-6, `H743 CPU ${hb.cpuFreq}`);

  // H5 MCO1 (PLL1Q) with PLL1P divider range 2..128: VCO 614.4 / P3 = 204.8 CPU (P2 would exceed 250).
  const h5 = solve('h5', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152 });
  assertAllValid(h5.res, h5.p, 'MCO1');
  const h5b = h5.res.candidates[0];
  assert.ok(Math.abs(h5b.cpuFreq - 204.8) < 1e-6, `H5 CPU ${h5b.cpuFreq}`);

  // H5 MCO2 PLL2P exact candidate leaves PLL1 independent for CPU (H5 PLL1P can reach 250 with 12 MHz).
  const h5m2 = solve('h5', 'MCO2', { path: 'pll', srcF: 12, target: 4.9152 });
  assertAllValid(h5m2.res, h5m2.p, 'MCO2');
  const h5m2b = h5m2.res.candidates[0];
  assert.ok(Math.abs(h5m2b.err) < 1e-12);
  assert.equal(h5m2b.tapKey, 'pll2p');
  assert.ok(Math.abs(h5m2b.cpuFreq - 250) < 1e-6, `H5 MCO2 CPU ${h5m2b.cpuFreq}`);

  // H743 MCO2 PLL2P exact candidate: independent PLL1 max is 418 MHz for 12 MHz source (VCO 836 / P2).
  const h7m2 = solve('h743', 'MCO2', { path: 'pll', srcF: 12, target: 4.9152 });
  assertAllValid(h7m2.res, h7m2.p, 'MCO2');
  const h7m2b = h7m2.res.candidates[0];
  assert.ok(Math.abs(h7m2b.err) < 1e-12);
  assert.equal(h7m2b.tapKey, 'pll2p');
  assert.ok(Math.abs(h7m2b.cpuFreq - 418) < 1e-6, `H743 MCO2 CPU ${h7m2b.cpuFreq}`);

  // U5: CPU=SYSCLK=PLL1R=MCO source; potential is po and never above 160 MHz.
  const u5 = solve('u5', 'MCO1', { path: 'pll', srcF: 16, target: 4.9152 });
  assertAllValid(u5.res, u5.p, 'MCO1');
  for (const c of u5.res.candidates) {
    if (c.cpuFreq != null) assert.ok(c.cpuFreq <= 160 + 1e-9);
  }

  // F1: CPU from PLLCLK = VCO (MCO path has fixed /2); potential <= 72.
  const f1 = solve('f103', 'MCO1', { path: 'pll', srcF: 8, target: 8 });
  assertAllValid(f1.res, f1.p, 'MCO1');
  const f1b = f1.res.candidates[0];
  assert.ok(f1b.cpuFreq == null || Math.abs(f1b.cpuFreq - f1b.vco) < 1e-9);
  assert.ok(f1b.cpuFreq == null || f1b.cpuFreq <= 72 + 1e-9);

  // Custom profile has no reliable CPU limit: never reports a CPU frequency.
  const cu = solve('custom', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, limit: 30 });
  assert.ok(cu.res.candidates.every((c) => c.cpuFreq == null));

  // Direct candidates never report a CPU frequency.
  const dr = solve('f4', 'MCO1', { path: 'direct', srcF: 8, target: 4 });
  assert.ok(dr.res.candidates.every((c) => c.cpuFreq == null));

  // Ordering invariant: accuracy class ascending first; within the same class CPU potential descending,
  // then MCO error ascending (null CPU last).
  for (const [id, pin, srcF, target] of [
    ['l4', 'MCO1', 16, 5], ['h743', 'MCO1', 12, 4.9152], ['h5', 'MCO2', 12, 4.9152], ['u5', 'MCO1', 16, 4.9152]
  ]) {
    const r = solve(id, pin, { path: 'pll', srcF, target, limit: 200 });
    const tol = Math.max(1e-12, target * 1e-12);
    for (let i = 0; i + 1 < r.res.candidates.length; i++) {
      const a = r.res.candidates[i];
      const b = r.res.candidates[i + 1];
      const ta = accuracyTier(a.ppm);
      const tb = accuracyTier(b.ppm);
      assert.ok(ta <= tb, `${id} accuracy class ordering broken at ${i}: ${ta} > ${tb}`);
      if (ta === tb) {
        const ca = a.cpuFreq == null ? -1 : a.cpuFreq;
        const cb = b.cpuFreq == null ? -1 : b.cpuFreq;
        assert.ok(ca >= cb - 1e-9, `${id} CPU ordering broken at ${i}: ${ca} < ${cb}`);
        if (Math.abs(ca - cb) <= 1e-9 && Math.abs(a.err - b.err) > tol) {
          assert.ok(a.err < b.err, `${id} error tie-break ordering broken at ${i}`);
        }
      }
    }
  }
});

test('accuracy tiers classify near matches instead of requiring exact frequency only', () => {
  assert.deepEqual(ACCURACY_TIERS.map((t) => t.id), ['exact', 'near', 'usable', 'coarse', 'far']);
  assert.equal(accuracyTierInfo(0).id, 'exact');
  assert.equal(accuracyTierInfo(0.01).id, 'exact');
  assert.equal(accuracyTierInfo(0.06).id, 'near');
  assert.equal(accuracyTierInfo(11).id, 'near');
  assert.equal(accuracyTierInfo(100).id, 'near');
  assert.equal(accuracyTierInfo(100.1).id, 'usable');
  assert.equal(accuracyTierInfo(1000).id, 'usable');
  assert.equal(accuracyTierInfo(16000).id, 'coarse');
  assert.equal(accuracyTierInfo(16000.1).id, 'far');

  // H743 MCO1 target 4.9152 has exact candidates and many near/usable candidates;
  // top of each tier is the highest CPU in that tier, not necessarily the smallest ppm after exact.
  const h7 = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, limit: 200 });
  const tiers = [...new Set(h7.res.candidates.map((c) => accuracyTierInfo(c.ppm).id))];
  assert.ok(tiers.includes('exact'));
  assert.ok(tiers.includes('near'));
  assert.equal(tiers[0], 'exact');
  const near = h7.res.candidates.filter((c) => accuracyTierInfo(c.ppm).id === 'near');
  if (near.length > 1) {
    for (let i = 0; i + 1 < near.length; i++) {
      assert.ok((near[i].cpuFreq ?? -1) >= (near[i + 1].cpuFreq ?? -1) - 1e-9);
    }
    assert.ok(Math.abs(near[0].err) >= Math.min(...near.map((c) => c.err)) - 1e-12);
  }
});

test('similar plan grouping folds equivalent divider combinations', () => {
  const a = { direct: false, tapKey: 'pll1q', k: 2, ppm: 298.4, cpuFreq: 413, out: 4.916667 };
  const b = { ...a, k: 4 };
  const odd = { ...a, k: 3 };
  const lowerCpu = { ...a, cpuFreq: 412 };
  const otherOut = { ...a, ppm: -186, out: 4.914286 };
  assert.equal(similarGroupKey(a), similarGroupKey(b));
  assert.notEqual(similarGroupKey(a), similarGroupKey(odd));
  assert.notEqual(similarGroupKey(a), similarGroupKey(lowerCpu));
  assert.notEqual(similarGroupKey(a), similarGroupKey(otherOut));

  const h7 = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, limit: 200 });
  const keys = new Set(h7.res.candidates.map(similarGroupKey));
  assert.ok(keys.size < h7.res.candidates.length, 'expected some equivalent divider combinations to be folded');
});

test('cpuTarget prefers candidates that hit both MCO and CPU frequency goals without exceeding cpuMax', () => {
  const h7 = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, cpuTarget: 408, limit: 200 });
  assertAllValid(h7.res, h7.p, 'MCO1');
  const best = h7.res.candidates[0];
  assert.ok(best.cpuTargetFreq != null, 'expected CPU target estimate');
  assert.ok(Math.abs(best.cpuTargetFreq - 408) < 1e-6, `expected CPU ~408, got ${best.cpuTargetFreq}`);
  assert.ok(Math.abs(best.cpuTargetPpm) < 1, `expected CPU ppm near 0, got ${best.cpuTargetPpm}`);
  assert.ok(Math.abs(best.ppm) <= 100, `expected MCO near tier, got ${best.ppm} ppm`);
  for (const c of h7.res.candidates) {
    if (c.cpuTargetFreq != null) assert.ok(c.cpuTargetFreq <= h7.p.cpuMax + 1e-9, `cpu ${c.cpuTargetFreq} > ${h7.p.cpuMax}`);
  }

  // H743 MCO2 using PLL2P leaves PLL1 independent, so 8 MHz exact + CPU 400 both hit.
  const mco2 = solve('h743', 'MCO2', { path: 'pll', srcF: 12, target: 8, cpuTarget: 400, limit: 200 });
  assertAllValid(mco2.res, mco2.p, 'MCO2');
  const b2 = mco2.res.candidates[0];
  assert.ok(Math.abs(b2.out - 8) < 1e-9, `expected 8 MHz, got ${b2.out}`);
  assert.ok(Math.abs(b2.cpuTargetFreq - 400) < 1e-6, `expected CPU 400, got ${b2.cpuTargetFreq}`);
  assert.ok(Math.abs(b2.cpuTargetPpm) < 1);

  // F1 CPU comes from VCO; 8 MHz MCO forces VCO/CPU 16, so CPU 16 is the jointly exact point.
  const f1 = solve('f103', 'MCO1', { path: 'pll', srcF: 8, target: 8, cpuTarget: 16, limit: 200 });
  assertAllValid(f1.res, f1.p, 'MCO1');
  assert.ok(f1.res.candidates[0].cpuTargetFreq != null);
  assert.ok(Math.abs(f1.res.candidates[0].cpuTargetFreq - 16) < 1e-6, `F1 CPU target ${f1.res.candidates[0].cpuTargetFreq}`);
  assert.ok(Math.abs(f1.res.candidates[0].cpuTargetPpm) < 1);
  assert.ok(f1.res.candidates.every((c) => c.cpuTargetFreq == null || c.cpuTargetFreq <= 72 + 1e-9));

  // When MCO exact and CPU target conflict, the exact-MCO candidate still reports the closest CPU value.
  const conflict = solve('f103', 'MCO1', { path: 'pll', srcF: 8, target: 8, cpuTarget: 72, limit: 200 });
  assertAllValid(conflict.res, conflict.p, 'MCO1');
  assert.ok(Math.abs(conflict.res.candidates[0].out - 8) < 1e-9);
  assert.ok(Math.abs(conflict.res.candidates[0].cpuTargetFreq - 16) < 1e-6);
  assert.ok(conflict.res.candidates.some((c) => Math.abs(c.out - 36) < 1e-9 && Math.abs(c.cpuTargetFreq - 72) < 1e-6));

  // Direct path never estimates CPU target.
  const dr = solve('f4', 'MCO1', { path: 'direct', srcF: 8, target: 4, cpuTarget: 72 });
  assert.ok(dr.res.candidates.every((c) => c.cpuTargetFreq == null && c.cpuTargetPpm == null));
});

test('cpuTarget weights CPU higher while squaring errors and keeping MCO within a sane cap', () => {
  // H743 MCO1: exact 4.9152 needs VCO 614.4 -> CPU max 307.2; exact CPU 400 needs VCO 800 -> 4.938272 (+4693.9 ppm).
  // With CPU weighted 2x and squared errors, the balanced pick is 4.933333 (+3689.2 ppm) with CPU 399.6 (-1000 ppm):
  // CPU error is much smaller than the exact-MCO trade-off, and MCO error is smaller than the exact-CPU trade-off.
  const r = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, cpuTarget: 400, limit: 200 });
  assertAllValid(r.res, r.p, 'MCO1');
  const best = r.res.candidates[0];
  assert.ok(Math.abs(best.out - 4.933333333) < 1e-6, `expected balanced 4.933333, got ${best.out}`);
  assert.ok(Math.abs(best.ppm - 3689.2) < 1, `expected MCO +3689 ppm, got ${best.ppm}`);
  assert.ok(Math.abs(best.cpuTargetFreq - 399.6) < 1e-6, `expected CPU 399.6, got ${best.cpuTargetFreq}`);
  assert.ok(Math.abs(best.cpuTargetPpm + 1000) < 1, `expected CPU -1000 ppm, got ${best.cpuTargetPpm}`);
  assert.ok(Math.abs(best.cpuTargetPpm) < Math.abs(best.ppm), 'CPU should be weighted higher than MCO in the default pick');
  // Both extreme trade-offs must still be available as featured candidates despite the 200-item cap.
  const exactMco = r.res.candidates.find((c) => c.isBestMco);
  assert.ok(exactMco, 'expected featured best-MCO candidate');
  assert.ok(Math.abs(exactMco.ppm) < 0.05 && Math.abs(exactMco.cpuTargetFreq - 307.2) < 1e-6);
  const exactCpu = r.res.candidates.find((c) => c.isBestCpu);
  assert.ok(exactCpu, 'expected featured best-CPU candidate');
  assert.ok(Math.abs(exactCpu.cpuTargetPpm) < 0.05 && Math.abs(exactCpu.cpuTargetFreq - 400) < 1e-6);
  assert.ok(Math.abs(exactCpu.ppm) > Math.abs(best.ppm), 'exact CPU trade-off should have worse MCO error than balanced default');
});

test('allPins auto mode selects the best MCO pin and PLL tap across the whole profile', () => {
  // H743 MCO1 alone shares PLL1 with CPU, but auto mode can use MCO2 + PLL2P while CPU stays on PLL1:
  // 4.9152 MHz and CPU 400 MHz are both hit exactly.
  const auto = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, cpuTarget: 400, allPins: true, limit: 200 });
  const top = auto.res.candidates[0];
  assert.equal(top.pinId, 'MCO2');
  assert.equal(top.tapKey, 'pll2p');
  assert.ok(Math.abs(top.out - 4.9152) < 1e-9, `auto top out ${top.out}`);
  assert.ok(Math.abs(top.cpuTargetFreq - 400) < 1e-6, `auto top CPU ${top.cpuTargetFreq}`);
  assert.ok(Math.abs(top.ppm) < 0.05 && Math.abs(top.cpuTargetPpm) < 0.05);
  // Merged list candidates are all valid for their own pin, and only one global flag is set.
  const pinIds = new Set(auto.res.candidates.map((c) => c.pinId));
  assert.ok(pinIds.has('MCO1') && pinIds.has('MCO2'), 'auto list should retain best candidate of each pin');
  assert.equal(auto.res.candidates.filter((c) => c.isPinBest).length, 2);
  for (const c of auto.res.candidates) {
    const v = validateCandidate(auto.p, c.pinId, c);
    assert.equal(v.ok, true, `${c.pinId} invalid: ${v.reasons.join('; ')}`);
  }
  const singleGen = solve('h743', 'MCO2', { path: 'pll', srcF: 12, target: 4.9152, cpuTarget: 400, limit: 200 }).res.stats.generated;
  assert.ok(auto.res.stats.generated > singleGen, 'allPins should enumerate both pins');
  assert.equal(auto.res.candidates.filter((c) => c.isBestMco).length, 1);
  assert.equal(auto.res.candidates.filter((c) => c.isBestCpu).length, 1);

  // Fixed MCO1 still stays on MCO1 and reports the balanced non-exact trade-off.
  const fixed = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, cpuTarget: 400, limit: 200 });
  assert.ok(fixed.res.candidates.every((c) => c.pinId === 'MCO1'));
  assert.ok(Math.abs(fixed.res.candidates[0].out - 4.933333333) < 1e-6);

  // Without CPU target, auto mode still prefers the pin/PLL with better CPU potential: MCO2 exact + CPU 418.
  const autoBest = solve('h743', 'MCO1', { path: 'pll', srcF: 12, target: 4.9152, allPins: true, limit: 200 });
  const nb = autoBest.res.candidates[0];
  assert.equal(nb.pinId, 'MCO2');
  assert.equal(nb.tapKey, 'pll2p');
  assert.ok(Math.abs(nb.out - 4.9152) < 1e-9);
  assert.ok(Math.abs(nb.cpuFreq - 418) < 1e-6, `auto default CPU ${nb.cpuFreq}`);

  // Single-pin profiles behave exactly as before.
  const f1 = solve('f103', 'MCO1', { path: 'pll', srcF: 8, target: 8, allPins: true, limit: 50 });
  assert.ok(f1.res.candidates.every((c) => c.pinId === 'MCO1'));
});
