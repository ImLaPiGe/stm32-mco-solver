/*
 * Pure STM32 MCO clock solver.
 * No DOM / browser dependencies, so it can be imported by Node tests directly.
 */
import { findPin } from './profiles.js';

export function isEvenDuty(d) {
  return d === 1 || (Number.isInteger(d) && d % 2 === 0);
}

export function dutyText(d) {
  if (d === 1) return '50%';
  if (!Number.isInteger(d)) return '非整数分频，占空比不等于 50%';
  if (d % 2 === 0) return '≈50%';
  return '奇数分频，非 50%';
}

export function divText(d) {
  if (Number.isInteger(d)) return String(d);
  return String(Number(d.toFixed(3)));
}

export function errClass(ppm) {
  const a = Math.abs(ppm);
  if (a < 100) return 't-good';
  if (a < 1000) return 't-warn';
  return 't-bad';
}

/** Accuracy tiers: similar MCO accuracy classes are grouped, not treated as one strict exact-match list. */
export const ACCURACY_TIERS = [
  { id: 'exact', label: '精确匹配', desc: '0 ppm', short: '0 ppm', maxPpm: 0.05 },
  { id: 'near', label: '高精度近似', desc: '≤ ±100 ppm（±0.01%）', short: '±100 ppm', maxPpm: 100 },
  { id: 'usable', label: '可用近似', desc: '≤ ±1000 ppm（±0.1%）', short: '±0.1%', maxPpm: 1000 },
  { id: 'coarse', label: '较宽近似', desc: '≤ ±16000 ppm（±1.6%）', short: '±1.6%', maxPpm: 16000 },
  { id: 'far', label: '偏差较大', desc: '> ±16000 ppm', short: '> ±1.6%', maxPpm: Infinity }
];

export function accuracyTier(ppm) {
  const a = Math.abs(Number(ppm) || 0);
  for (let i = 0; i < ACCURACY_TIERS.length; i++) {
    if (a <= ACCURACY_TIERS[i].maxPpm) return i;
  }
  return ACCURACY_TIERS.length - 1;
}

export function accuracyTierInfo(ppm) {
  return ACCURACY_TIERS[accuracyTier(ppm)];
}

/** Key for folding equivalent/similar MCO register combinations into one category. */
export function similarGroupKey(cand) {
  const ppmKey = Math.round((Number(cand.ppm) || 0) * 100);
  const cpuKey = cand.cpuFreq == null ? 'na' : Math.round(cand.cpuFreq * 1000);
  return [
    cand.pinId || '',
    accuracyTier(cand.ppm),
    cand.direct ? 'direct' : 'pll',
    cand.tapKey,
    isEvenDuty(cand.k) ? 'even' : 'odd',
    ppmKey,
    cpuKey,
    Math.round((Number(cand.out) || 0) * 1e6)
  ].join('|');
}

export function formatFreq(x, digits = 6) {
  if (!Number.isFinite(x)) return '—';
  return x.toFixed(digits).replace(/\.?0+$/, '') || '0';
}

export function nearestDivs(divs, ideal) {
  let lo = 0;
  let hi = divs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (divs[mid] < ideal) lo = mid + 1;
    else hi = mid;
  }
  const out = [];
  for (let i = Math.max(0, lo - 2); i < Math.min(divs.length, lo + 2); i++) out.push(divs[i]);
  return out;
}

function pickBand(pll, ref, vco) {
  for (const band of pll.bands) {
    if (band.refLo !== undefined && (ref < band.refLo - 1e-12 || ref > band.refHi + 1e-12)) continue;
    if (vco < band.lo - 1e-9 || vco > band.hi + 1e-9) continue;
    return band;
  }
  return null;
}

const independentCpuCache = new Map();
const independentCpuTargetCache = new Map();

/** Highest CPU (SYSCLK) frequency reachable on PLL1 from srcF, independent of MCO PLL2 config. */
function maxIndependentCpu(profile, srcF) {
  if (!profile || !profile.pll || !profile.cpuTapKey || !Number.isFinite(srcF) || srcF <= 0) return null;
  if (!Number.isFinite(profile.cpuMax) || profile.cpuMax <= 0) return null;
  const key = `${profile.id}|${srcF}`;
  if (independentCpuCache.has(key)) return independentCpuCache.get(key);
  const src = (profile.pins || []).flatMap((pn) => pn.pllSources || []).find((s) => s.key === profile.cpuTapKey);
  let best = null;
  if (src) {
    const cap = Math.min(profile.cpuMax, src.outMax || profile.cpuMax);
    const pll = profile.pll;
    const preDivs = Array.isArray(pll.preDiv) && pll.preDiv.length ? pll.preDiv : [1];
    const postDiv = src.postDiv || 1;
    for (const preDiv of preDivs) {
      const preOut = srcF / preDiv;
      for (let m = pll.mMin; m <= pll.mMax; m++) {
        const ref = preOut / m;
        if (ref < pll.refMin - 1e-9 || ref > pll.refMax + 1e-9) continue;
        for (let n = pll.nMin; n <= pll.nMax; n++) {
          const vco = ref * n;
          if (!pickBand(pll, ref, vco)) continue;
          for (const pv of src.div || []) {
            if (src.parityEven && pv % 2 === 1) continue;
            const f = vco / pv / postDiv;
            if (f <= cap + 1e-9 && (best == null || f > best)) best = f;
          }
        }
      }
    }
  }
  independentCpuCache.set(key, best);
  return best;
}

/** CPU frequency closest to targetCpu reachable on the independent PLL1 (H5/H7 MCO2 on PLL2). */
function nearestIndependentCpu(profile, srcF, targetCpu) {
  if (!profile || !profile.pll || !profile.cpuTapKey || !Number.isFinite(srcF) || srcF <= 0) return null;
  if (!Number.isFinite(profile.cpuMax) || profile.cpuMax <= 0 || !(targetCpu > 0)) return null;
  const key = `${profile.id}|${srcF}|${targetCpu}`;
  if (independentCpuTargetCache.has(key)) return independentCpuTargetCache.get(key);
  const src = (profile.pins || []).flatMap((pn) => pn.pllSources || []).find((s) => s.key === profile.cpuTapKey);
  let best = null;
  if (src) {
    const cap = Math.min(profile.cpuMax, src.outMax || profile.cpuMax);
    const pll = profile.pll;
    const preDivs = Array.isArray(pll.preDiv) && pll.preDiv.length ? pll.preDiv : [1];
    const postDiv = src.postDiv || 1;
    for (const preDiv of preDivs) {
      const preOut = srcF / preDiv;
      for (let m = pll.mMin; m <= pll.mMax; m++) {
        const ref = preOut / m;
        if (ref < pll.refMin - 1e-9 || ref > pll.refMax + 1e-9) continue;
        for (let n = pll.nMin; n <= pll.nMax; n++) {
          const vco = ref * n;
          if (!pickBand(pll, ref, vco)) continue;
          for (const pv of src.div || []) {
            if (src.parityEven && pv % 2 === 1) continue;
            const f = vco / pv / postDiv;
            if (f > cap + 1e-9) continue;
            if (best == null || Math.abs(f - targetCpu) < Math.abs(best.freq - targetCpu) - 1e-12) {
              best = { freq: f, ppm: (f - targetCpu) / targetCpu * 1e6 };
            }
          }
        }
      }
    }
  }
  independentCpuTargetCache.set(key, best);
  return best;
}

/**
 * Given a specific MCO candidate, find the CPU (SYSCLK) frequency closest to targetCpu
 * that can be reached on the same PLL (or on independent PLL1 for H5/H7 MCO2 on PLL2).
 * Returns { freq, ppm } or null when no legal CPU frequency is reachable.
 */
export function estimateCpuForTarget(profile, pin, cand, srcF, targetCpu) {
  if (!profile || !cand || cand.direct) return null;
  if (!Number.isFinite(profile.cpuMax) || profile.cpuMax <= 0 || !(targetCpu > 0)) return null;
  const max = profile.cpuMax;
  if (profile.cpuFromVco) {
    if (cand.vco <= max + 1e-9) {
      return { freq: cand.vco, ppm: (cand.vco - targetCpu) / targetCpu * 1e6 };
    }
    return null;
  }
  const cpuKey = profile.cpuTapKey || cand.tapKey;
  if (profile.cpuTapKey && profile.cpuTapKey.startsWith('pll1') && !cand.tapKey.startsWith('pll1')) {
    return nearestIndependentCpu(profile, Number(srcF), targetCpu);
  }
  if (cpuKey === cand.tapKey) {
    if (cand.po <= max + 1e-9) {
      return { freq: cand.po, ppm: (cand.po - targetCpu) / targetCpu * 1e6 };
    }
    return null;
  }
  // Another tap of the same PLL: keep the MCO VCO, pick the closest legal CPU divider on the CPU tap.
  const allSources = (profile.pins || []).flatMap((pn) => pn.pllSources || []);
  const src = allSources.find((s) => s.key === cpuKey);
  if (!src) return null;
  const postDiv = src.postDiv || 1;
  let best = null;
  for (const pv of src.div || []) {
    if (src.parityEven && pv % 2 === 1) continue;
    const f = cand.vco / pv / postDiv;
    if (f > max + 1e-9) continue;
    if (best == null || Math.abs(f - targetCpu) < Math.abs(best.freq - targetCpu) - 1e-12) {
      best = { freq: f, ppm: (f - targetCpu) / targetCpu * 1e6 };
    }
  }
  return best;
}

/**
 * Estimate the highest CPU (SYSCLK) frequency that can be reached together with
 * a candidate MCO configuration, without exceeding the profile's CPU limit.
 * Returns null when the profile has no reliable CPU limit (e.g. custom).
 *
 * - Shared PLL (same tap as CPU, or another tap of PLL1): same VCO, choose a legal CPU divider.
 * - H5/H7 MCO2 on PLL2P: CPU is on independent PLL1, so return PLL1's max for srcF.
 */
export function estimateCpuFreq(profile, pin, cand, srcF) {
  if (!profile || !cand || cand.direct) return null;
  if (!Number.isFinite(profile.cpuMax) || profile.cpuMax <= 0) return null;
  const max = profile.cpuMax;
  if (profile.cpuFromVco) {
    return cand.vco <= max + 1e-9 ? cand.vco : null;
  }
  const cpuKey = profile.cpuTapKey || cand.tapKey;
  // H5/H7: candidate on PLL2 => CPU PLL1 is independent of the MCO PLL2 configuration.
  if (profile.cpuTapKey && profile.cpuTapKey.startsWith('pll1') && !cand.tapKey.startsWith('pll1')) {
    return maxIndependentCpu(profile, Number(srcF));
  }
  if (cpuKey === cand.tapKey) {
    return cand.po <= max + 1e-9 ? cand.po : null;
  }
  // Candidate uses another tap of the same PLL: CPU tap can pick its own legal divider on this VCO.
  const allSources = (profile.pins || []).flatMap((pn) => pn.pllSources || []);
  const src = allSources.find((s) => s.key === cpuKey);
  if (!src) return null;
  const postDiv = src.postDiv || 1;
  let best = null;
  for (const pv of src.div || []) {
    if (src.parityEven && pv % 2 === 1) continue;
    const f = cand.vco / pv / postDiv;
    if (f <= max + 1e-9 && (best == null || f > best)) best = f;
  }
  return best;
}

function compareCandidates(target, cpuTarget = 0) {
  const tol = Math.max(1e-12, Math.abs(target) * 1e-12);
  const wantCpu = Number.isFinite(cpuTarget) && cpuTarget > 0;
  const cpuTierOf = (c) => (c.cpuTargetPpm == null ? ACCURACY_TIERS.length - 1 : accuracyTier(c.cpuTargetPpm));
  // 指定 CPU 主频时：CPU 是系统主频，权重高于 MCO（2 倍），但用平方误差计分，
  // 避免线性加权时小的 CPU 改善把 MCO 误差一下推到极端；同时 MCO 偏差超过 ±1.6%
  //（accuracyTiers 的“偏差较大”）的候选不参与平衡，避免为追一个不可达的 CPU 目标毁掉 MCO。
  const CPU_TARGET_WEIGHT = 2;
  const MCO_BALANCE_CAP_PPM = 16000;
  const balanceScore = (c) => {
    if (c.cpuTargetPpm == null) return Infinity;
    const pm = Math.abs(c.ppm);
    if (pm > MCO_BALANCE_CAP_PPM) return Infinity;
    return pm * pm + CPU_TARGET_WEIGHT * c.cpuTargetPpm * c.cpuTargetPpm;
  };
  return (a, b) => {
    const ta = accuracyTier(a.ppm);
    const tb = accuracyTier(b.ppm);
    if (wantCpu) {
      // 用户指定了 CPU 主频：不一定非要把 CPU 刚好卡到目标，
      // 而是在 MCO 仍处于近似范围内的候选中，让 CPU 权重更高的平方误差最小。
      const sa = balanceScore(a);
      const sb = balanceScore(b);
      if (sa !== sb) return sa < sb ? -1 : 1;
      // 平衡分相同或 CPU 目标不可达时，退回精度档 → CPU 档 → 各自误差的稳定排序。
      if (ta !== tb) return ta - tb;
      const ca = cpuTierOf(a);
      const cb = cpuTierOf(b);
      if (ca !== cb) return ca - cb;
      const mpa = Math.abs(a.ppm);
      const mpb = Math.abs(b.ppm);
      if (Math.abs(mpa - mpb) > 1e-12) return mpa - mpb;
      const cpa = a.cpuTargetPpm == null ? Infinity : Math.abs(a.cpuTargetPpm);
      const cpb = b.cpuTargetPpm == null ? Infinity : Math.abs(b.cpuTargetPpm);
      if (cpa !== cpb && Math.abs(cpa - cpb) > 1e-9) return cpa < cpb ? -1 : 1;
    } else if (ta !== tb) {
      return ta - tb;
    }
    // 同一精度档内不要求接近得更完美：CPU 主频潜力更高的方案优先（null 排最后）。
    const ca0 = a.cpuFreq == null ? -1 : a.cpuFreq;
    const cb0 = b.cpuFreq == null ? -1 : b.cpuFreq;
    if (Math.abs(ca0 - cb0) > 1e-9) return cb0 - ca0;
    // CPU 相同再按误差更小、占空比、路径、参考输入、VCO、分频排序。
    if (Math.abs(a.err - b.err) > tol) return a.err - b.err;
    if (a.dutyOk !== b.dutyOk) return a.dutyOk ? -1 : 1;
    if (a.direct !== b.direct) return a.direct ? -1 : 1;
    if (!a.direct && !b.direct) {
      const ra = Math.abs(a.ref - (a.idealRef || 0));
      const rb = Math.abs(b.ref - (b.idealRef || 0));
      if (Math.abs(ra - rb) > 1e-9) return ra - rb;
    }
    if (a.vco !== b.vco) return a.vco - b.vco;
    if (a.p !== b.p) return a.p - b.p;
    return a.k - b.k;
  };
}

/**
 * 自动模式：在所有 MCO 引脚及其全部合法 PLL 抽头中枚举，合并后按同一排序规则选出最优，
 * 并把“MCO 最准 / CPU 最准”两个全局极端取舍保留进候选列表。
 */
function solveCandidatesAllPins(profile, options = {}) {
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  const limit = Math.max(1, Number(options.limit) || 200);
  const target = Number(options.target);
  const cpuTarget = Number(options.cpuTarget) > 0 ? Number(options.cpuTarget) : 0;
  const merged = [];
  const pinBests = [];
  let generated = 0;
  let excluded = 0;
  for (const pn of profile.pins) {
    const r = solveCandidates(profile, { ...options, allPins: false, pinId: pn.id, limit });
    generated += r.stats.generated;
    excluded += r.stats.excluded;
    if (r.candidates[0]) pinBests.push(r.candidates[0]);
    for (const c of r.candidates) merged.push(c);
  }
  const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  if (!merged.length) {
    return { candidates: [], stats: { excluded, generated, ms: t1 - t0 } };
  }
  const cmp = compareCandidates(target, cpuTarget);
  for (const c of merged) {
    delete c.isBestMco;
    delete c.isBestCpu;
    delete c.isPinBest;
  }
  for (const c of pinBests) c.isPinBest = true;
  let bestMcoCand = null;
  let bestCpuCand = null;
  if (cpuTarget > 0) {
    for (const cand of merged) {
      const ac = cand.cpuTargetPpm == null ? Infinity : Math.abs(cand.cpuTargetPpm);
      if (bestMcoCand == null) {
        bestMcoCand = cand;
      } else {
        const bm = Math.abs(bestMcoCand.ppm);
        const bc = bestMcoCand.cpuTargetPpm == null ? Infinity : Math.abs(bestMcoCand.cpuTargetPpm);
        if (Math.abs(cand.ppm) < bm - 1e-12 || (Math.abs(Math.abs(cand.ppm) - bm) <= 1e-12 && ac < bc - 1e-9)) {
          bestMcoCand = cand;
        }
      }
      if (bestCpuCand == null) {
        bestCpuCand = cand;
      } else {
        const bc = bestCpuCand.cpuTargetPpm == null ? Infinity : Math.abs(bestCpuCand.cpuTargetPpm);
        const bm = Math.abs(bestCpuCand.ppm);
        if (ac < bc - 1e-9 || (Math.abs(ac - bc) <= 1e-9 && Math.abs(cand.ppm) < bm - 1e-12)) {
          bestCpuCand = cand;
        }
      }
    }
  }
  merged.sort(cmp);
  const list = merged.slice(0, limit);
  // 自动模式下每个引脚的最优方案都保留进列表（即使全局前 200 条被另一个引脚占满），
  // 方便界面给出“固定用另一个 MCO 引脚”的备选卡，也方便专家表格查看。
  for (const c of pinBests) {
    if (!list.includes(c)) list.push(c);
  }
  if (cpuTarget > 0) {
    if (bestMcoCand) {
      bestMcoCand.isBestMco = true;
      if (!list.includes(bestMcoCand)) list.push(bestMcoCand);
    }
    if (bestCpuCand) {
      bestCpuCand.isBestCpu = true;
      if (!list.includes(bestCpuCand)) list.push(bestCpuCand);
    }
  }
  list.sort(cmp);
  return {
    candidates: list,
    stats: { excluded, generated, ms: t1 - t0 },
    autoPins: profile.pins.map((pn) => pn.id)
  };
}

/**
 * Enumerate all valid MCO configurations for a profile/pin.
 *
 * options:
 *   pinId       'MCO1' | 'MCO2' (default profile's first pin)
 *   path        'pll' | 'direct'
 *   srcF        input frequency before PLL pre-divider, or direct clock frequency (MHz)
 *   target      desired MCO output (MHz)
 *   evenOnly    only allow 50% duty MCO prescalers (1 or even)
 *   tapKey      optional restrict to one pllSource key; 'auto' / undefined = all
 *   vcoOverride { lo, hi } optional custom VCO range (used by custom profile)
 *   cpuTarget   optional desired CPU/SYSCLK frequency (MHz); 0/undefined = no requirement
 *   allPins     true = 自动在所有 MCO 引脚间枚举并合并排序（自动选择 MCO1/MCO2 与最优 PLL）
 *   limit       max kept candidates (default 200)
 */
export function solveCandidates(profile, options = {}) {
  if (options.allPins && profile && Array.isArray(profile.pins) && profile.pins.length > 1) {
    return solveCandidatesAllPins(profile, options);
  }
  const pin = findPin(profile, options.pinId);
  if (!profile || !pin) return { candidates: [], stats: { excluded: 0, generated: 0, ms: 0 } };

  const srcF = Number(options.srcF);
  const target = Number(options.target);
  const limit = Math.max(1, Number(options.limit) || 200);
  const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();

  const empty = () => ({
    candidates: [],
    stats: { excluded: 0, generated: 0, ms: 0 }
  });

  if (!Number.isFinite(srcF) || srcF <= 0 || !Number.isFinite(target) || target <= 0) return empty();

  const evenOnly = !!options.evenOnly;
  const wantPll = options.path === 'pll';
  const wantDirect = options.path === 'direct';
  const pll = profile.pll;
  if (wantPll && (!pll || !pin.pllSources || !pin.pllSources.length)) {
    return empty();
  }

  const list = [];
  let excluded = 0;
  let generated = 0;
  const cpuTarget = Number(options.cpuTarget) > 0 ? Number(options.cpuTarget) : 0;
  const cmp = compareCandidates(target, cpuTarget);
  let bestMcoCand = null;
  let bestCpuCand = null;

  function pushCand(cand) {
    cand.pinId = pin.id;
    cand.pinLabel = pin.label || pin.id;
    cand.err = Math.abs(cand.out - target);
    cand.ppm = (cand.out - target) / target * 1e6;
    cand.dutyOk = isEvenDuty(cand.k);
    cand.cpuFreq = estimateCpuFreq(profile, pin, cand, srcF);
    if (cpuTarget > 0) {
      const hit = estimateCpuForTarget(profile, pin, cand, srcF, cpuTarget);
      cand.cpuTargetFreq = hit ? hit.freq : null;
      cand.cpuTargetPpm = hit ? hit.ppm : null;
      // 在截断前记录“MCO 最准”和“CPU 最准”两个极端取舍，保证它们不会因平衡分靠后而丢失。
      const ac = cand.cpuTargetPpm == null ? Infinity : Math.abs(cand.cpuTargetPpm);
      if (bestMcoCand == null) {
        bestMcoCand = cand;
      } else {
        const bm = Math.abs(bestMcoCand.ppm);
        const bc = bestMcoCand.cpuTargetPpm == null ? Infinity : Math.abs(bestMcoCand.cpuTargetPpm);
        if (Math.abs(cand.ppm) < bm - 1e-12 || (Math.abs(Math.abs(cand.ppm) - bm) <= 1e-12 && ac < bc - 1e-9)) {
          bestMcoCand = cand;
        }
      }
      if (bestCpuCand == null) {
        bestCpuCand = cand;
      } else {
        const bc = bestCpuCand.cpuTargetPpm == null ? Infinity : Math.abs(bestCpuCand.cpuTargetPpm);
        const bm = Math.abs(bestCpuCand.ppm);
        if (ac < bc - 1e-9 || (Math.abs(ac - bc) <= 1e-9 && Math.abs(cand.ppm) < bm - 1e-12)) {
          bestCpuCand = cand;
        }
      }
    }
    generated++;
    if (list.length >= limit && cmp(cand, list[list.length - 1]) >= 0) return;
    let i = list.length;
    while (i > 0 && cmp(list[i - 1], cand) > 0) {
      if (i < limit) list[i] = list[i - 1];
      i--;
    }
    if (i < limit) list[i] = cand;
    if (list.length > limit) list.length = limit;
  }

  /* Direct path: source / MCO prescaler only */
  if (wantDirect) {
    for (const k of pin.div) {
      if (evenOnly && !isEvenDuty(k)) continue;
      const out = srcF / k;
      if (out > pin.maxOut + 1e-9) {
        excluded++;
        continue;
      }
      pushCand({
        direct: true,
        m: 1,
        preDiv: 1,
        ref: srcF,
        idealRef: srcF,
        band: '—',
        n: 0,
        vco: 0,
        tap: '—',
        tapKey: 'direct',
        tapLabel: '源直通',
        p: 1,
        postDiv: 1,
        po: srcF,
        k,
        out
      });
    }
  }

  /* PLL path */
  if (wantPll && pll) {
    const bands = options.vcoOverride && options.vcoOverride.hi > options.vcoOverride.lo
      ? [{ name: '自定义 VCO', lo: options.vcoOverride.lo, hi: options.vcoOverride.hi }]
      : pll.bands;
    const effectivePll = { ...pll, bands };
    const preDivs = Array.isArray(pll.preDiv) && pll.preDiv.length ? pll.preDiv : [1];
    const idealRef = Number(pll.preferRef) || 0;

    const sources = pin.pllSources.filter((s) => !options.tapKey || options.tapKey === 'auto' || s.key === options.tapKey);

    for (const preDiv of preDivs) {
      const preOut = srcF / preDiv;
      for (let m = pll.mMin; m <= pll.mMax; m++) {
        const ref = preOut / m;
        if (ref < pll.refMin - 1e-9 || ref > pll.refMax + 1e-9) continue;
        for (let n = pll.nMin; n <= pll.nMax; n++) {
          const vco = ref * n;
          const band = pickBand(effectivePll, ref, vco);
          if (!band) continue;
          for (const src of sources) {
            const divs = src.div || [];
            for (const pv of divs) {
              if (src.parityEven && pv % 2 === 1) continue;
              const rawOut = vco / pv;
              if (rawOut > src.outMax + 1e-9) {
                excluded++;
                continue;
              }
              const postDiv = src.postDiv || 1;
              const po = rawOut / postDiv;
              if (!(po > 0)) continue;
              const idealK = po / target;
              const ks = nearestDivs(pin.div, idealK);
              for (const k of ks) {
                if (evenOnly && !isEvenDuty(k)) continue;
                const out = po / k;
                if (out > pin.maxOut + 1e-9) {
                  excluded++;
                  continue;
                }
                pushCand({
                  direct: false,
                  m,
                  preDiv,
                  ref,
                  idealRef,
                  band: band.name,
                  n,
                  vco,
                  tap: src.tap,
                  tapKey: src.key,
                  tapLabel: src.label,
                  p: pv,
                  postDiv,
                  po,
                  k,
                  out
                });
              }
            }
          }
        }
      }
    }
  }

  if (cpuTarget > 0) {
    if (bestMcoCand) {
      bestMcoCand.isBestMco = true;
      if (!list.includes(bestMcoCand)) list.push(bestMcoCand);
    }
    if (bestCpuCand) {
      bestCpuCand.isBestCpu = true;
      if (!list.includes(bestCpuCand)) list.push(bestCpuCand);
    }
  }
  list.sort(cmp);
  const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  return {
    candidates: list,
    pin,
    stats: { excluded, generated, ms: t1 - t0 }
  };
}

/** Validate a candidate against a profile/pin; useful for regression tests. */
export function validateCandidate(profile, pinId, cand) {
  const pin = findPin(profile, pinId);
  if (!profile || !pin || !cand) return { ok: false, reasons: ['missing profile/pin/candidate'] };
  const reasons = [];
  if (cand.out > pin.maxOut + 1e-9) reasons.push(`out ${cand.out} > MCO max ${pin.maxOut}`);
  if (!pin.div.includes(cand.k)) reasons.push(`MCO div ${cand.k} not in pin divisor set`);
  if (cand.dutyOk !== isEvenDuty(cand.k)) reasons.push('dutyOk mismatch');
  if (Math.abs(cand.out - cand.po / cand.k) > 1e-9) reasons.push('out != po / k');
  if (cand.direct) {
    if (cand.tapKey !== 'direct') reasons.push('direct candidate has wrong tapKey');
    return { ok: reasons.length === 0, reasons };
  }
  const pll = profile.pll;
  if (!pll) {
    reasons.push('profile has no PLL');
    return { ok: false, reasons };
  }
  const preDivs = pll.preDiv || [1];
  if (!preDivs.includes(cand.preDiv)) reasons.push(`preDiv ${cand.preDiv} invalid`);
  if (cand.m < pll.mMin || cand.m > pll.mMax) reasons.push('M out of range');
  if (cand.n < pll.nMin || cand.n > pll.nMax) reasons.push('N out of range');
  if (cand.ref < pll.refMin - 1e-9 || cand.ref > pll.refMax + 1e-9) reasons.push('ref out of range');
  if (Math.abs(cand.vco - cand.ref * cand.n) > 1e-7) reasons.push('vco != ref*n');
  const band = pickBand(pll, cand.ref, cand.vco);
  if (!band) reasons.push('VCO not in any band');
  const src = (pin.pllSources || []).find((s) => s.key === cand.tapKey);
  if (!src) reasons.push(`tap ${cand.tapKey} not available on ${pin.id}`);
  else {
    if (!src.div.includes(cand.p)) reasons.push(`PLL divider ${cand.p} invalid for ${src.key}`);
    if (src.parityEven && cand.p % 2 === 1) reasons.push('PLL divider parity violation');
    if (cand.po > src.outMax + 1e-9) reasons.push('PLL output exceeds tap outMax');
    if (Math.abs(cand.postDiv - (src.postDiv || 1)) > 1e-9) reasons.push('postDiv mismatch');
  }
  if (Math.abs(cand.po - cand.vco / cand.p / cand.postDiv) > 1e-9) reasons.push('po != vco/p/postDiv');
  return { ok: reasons.length === 0, reasons };
}

export function checkAds1230(outMhz) {
  const ratio = outMhz / 4.9152;
  const d50 = 50 * (ratio - 1);
  const d60 = 60 * (ratio - 1);
  return {
    dataRate: 10 * ratio,
    d50,
    d60,
    pass: Math.abs(d50) <= 1 && Math.abs(d60) <= 1
  };
}
