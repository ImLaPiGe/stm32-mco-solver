import { PROFILES, findProfile, findPin } from './profiles.js';
import {
  solveCandidates,
  checkAds1230,
  isEvenDuty,
  dutyText,
  divText,
  errClass,
  formatFreq,
  ACCURACY_TIERS,
  accuracyTier,
  accuracyTierInfo,
  similarGroupKey
} from './solver.js';

const $ = (id) => document.getElementById(id);

const state = {
  profileId: 'h743',
  pinId: 'auto',
  path: 'pll',
  tapKey: 'auto',
  result: null,
  selectedIndex: 0,
  profile: null,
  pin: null,
  target: 0,
  srcF: 0,
  tierFilter: 'all',
  preset: 'ads1230',
  step: 1,
  maxStep: 1,
  choiceConfirmed: false,
  cpuMode: 'auto',
  cpuTarget: 0
};

const STEP_TOTAL = 5;

const PRESETS = {
  ads1230: {
    label: 'ADS1230 称重传感器',
    target: 4.9152,
    ads: true,
    note: 'ADS1230 用 4.9152 MHz 主时钟时，10 SPS 采样率与 50/60 Hz 陷波最准确。'
  },
  audio: {
    label: '音频 / 采样时钟',
    target: 12.288,
    ads: false,
    note: '12.288 MHz 是音频采样常用主时钟（48 kHz 的整数倍），按这个目标来找即可。'
  },
  std8: {
    label: '普通外设 8 MHz',
    target: 8,
    ads: false,
    note: '8 MHz 适合普通 MCU 外设 / 调试时钟；如果只是要一个稳妥的方波，用这个最简单。'
  },
  custom: {
    label: '自己填频率',
    target: null,
    ads: false,
    note: '下一步确认板子，再到“你的要求”页直接填目标频率即可。'
  }
};

let solveTimer = 0;

function signed(x, d) {
  return (x >= 0 ? '+' : '') + x.toFixed(d);
}

function divSummary(divs) {
  if (!divs || !divs.length) return '—';
  const arr = [...divs].sort((a, b) => a - b);
  if (arr.length <= 8) return arr.map(divText).join('/');
  const contiguous = arr.every((v, i) => i === 0 || Math.abs(v - arr[i - 1] - 1) < 1e-9);
  if (contiguous) return `${divText(arr[0])}–${divText(arr[arr.length - 1])}`;
  const even = arr.length > 2 && arr.every((v) => v % 2 === 0);
  if (even && arr.length >= 6 && Math.abs(arr[1] - arr[0] - 2) < 1e-9) {
    return `${divText(arr[0])}/${divText(arr[1])}/…/${divText(arr[arr.length - 1])}（偶）`;
  }
  return `${arr.slice(0, 6).map(divText).join('/')}…（${arr.length} 项）`;
}

function badgeHtml(confidence) {
  if (confidence === 'verified') return '<span class="v-ok">已核实</span>';
  if (confidence === 'custom') return '<span class="badge">自定义</span>';
  return '<span class="v-chk">需复核</span>';
}

function init() {
  const mcuSel = $('mcu');
  const groups = [...new Set(PROFILES.map((p) => p.group))];
  for (const g of groups) {
    const og = document.createElement('optgroup');
    og.label = g;
    for (const p of PROFILES.filter((x) => x.group === g)) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      og.appendChild(opt);
    }
    mcuSel.appendChild(og);
  }
  mcuSel.value = state.profileId;

  fillPins('auto');
  renderLibrary();
  bindWizard();
  bindEvents();
  bindPresets();
  syncUi();
  solve();
  updatePickedSummary();
  updateRequirementSummary();
  setStep(1, { scroll: false });
}

/* ---------- guided wizard ---------- */
function updateProgress() {
  const nav = $('wizProgress');
  if (!nav) return;
  for (const btn of nav.querySelectorAll('.wiz-tab')) {
    const n = Number(btn.dataset.step);
    const done = n < state.step || (n === state.step && n === STEP_TOTAL);
    btn.classList.toggle('current', n === state.step);
    btn.classList.toggle('done', done);
    btn.disabled = n > state.maxStep;
    const num = btn.querySelector('.num');
    if (num) num.textContent = done ? '✓' : String(n);
    if (n === state.step) btn.setAttribute('aria-current', 'step');
    else btn.removeAttribute('aria-current');
  }
  for (const sec of document.querySelectorAll('.wizard-step')) {
    sec.classList.toggle('active', Number(sec.dataset.step) === state.step);
  }
}

function setStep(step, opts = {}) {
  const n = Math.max(1, Math.min(STEP_TOTAL, step));
  state.step = n;
  state.maxStep = Math.max(state.maxStep, n);
  updateProgress();
  if (opts.scroll !== false) window.scrollTo(0, 0);
}

function updatePickedSummary() {
  const el = $('pickedSummary');
  if (!el) return;
  const pr = PRESETS[state.preset];
  const target = Number($('ftarget').value);
  const targetText = target > 0 ? ` · 目标 ${formatFreq(target, 6)} MHz` : '';
  el.textContent = `你选的用途：${pr ? pr.label : '自定义'}${targetText}`;
}

function updateRequirementSummary() {
  const el = $('reqSummary');
  if (!el) return;
  const t = Number($('ftarget').value);
  const mco = t > 0 ? `MCO 输出 ${formatFreq(t, 6)} MHz` : 'MCO 输出待填写';
  let cpu;
  if (state.cpuMode === 'target') {
    const c = Number($('cpuTarget').value);
    cpu = c > 0 ? `CPU 主频指定 ${formatFreq(c, 3)} MHz` : 'CPU 主频指定（待填写）';
  } else {
    cpu = 'CPU 主频不指定，尽量高';
  }
  el.textContent = `你的要求：${mco} · ${cpu}`;
}

function updateCpuLimitHint() {
  const el = $('cpuLimitHint');
  if (!el) return;
  const p = findProfile($('mcu').value);
  el.textContent = p.cpuMax
    ? `这块芯片 CPU 最高 ${p.cpuMax} MHz；不指定时会自动尽量拉高，指定后优先找接近该主频的方案。`
    : '自定义档没有内置 CPU 上限；指定主频前请先按手册确认上限。';
}

function setCpuMode(mode) {
  state.cpuMode = mode === 'target' ? 'target' : 'auto';
  for (const btn of document.querySelectorAll('#cpuModeRow .req-choice')) {
    btn.classList.toggle('active', btn.dataset.cpuMode === state.cpuMode);
  }
  const input = $('cpuTarget');
  if (input) {
    input.disabled = state.cpuMode !== 'target';
    if (state.cpuMode === 'target') {
      if (!(Number(input.value) > 0)) {
        const p = findProfile($('mcu').value);
        if (p.cpuMax) input.value = String(p.cpuMax);
      }
      input.focus();
      if (input.select) input.select();
    }
  }
  updateRequirementSummary();
  invalidateChoice();
  clearTimeout(solveTimer);
  solveTimer = setTimeout(solve, 80);
}

function invalidateChoice() {
  state.choiceConfirmed = false;
  state.maxStep = state.step;
  updateProgress();
}

function bindWizard() {
  for (const btn of document.querySelectorAll('#wizProgress .wiz-tab')) {
    btn.addEventListener('click', () => {
      const n = Number(btn.dataset.step);
      if (!btn.disabled && n <= state.maxStep) setStep(n);
    });
  }
}

function setActivePreset(id) {
  state.preset = id;
  for (const btn of document.querySelectorAll('#presetRow .preset')) {
    btn.classList.toggle('active', btn.dataset.preset === id);
  }
  const pr = PRESETS[id];
  if ($('presetNote') && pr) $('presetNote').textContent = pr.note;
  if ($('targetHelp')) {
    $('targetHelp').textContent = id === 'custom'
      ? '在这里填你想要的 MCO 输出频率，然后点下一步。'
      : '已经按前面的用途填好；要微调也可以直接改。';
  }
  updatePickedSummary();
  updateRequirementSummary();
}

function bindPresets() {
  for (const btn of document.querySelectorAll('#presetRow .preset')) {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  }
}

function applyPreset(id) {
  const pr = PRESETS[id];
  if (!pr) return;
  state.choiceConfirmed = false;
  state.maxStep = 1;
  setActivePreset(id);
  if (pr.target != null) $('ftarget').value = pr.target;
  $('adsCheck').checked = !!pr.ads;
  solve();
  updatePickedSummary();
  updateRequirementSummary();
  setStep(2);
}

function markCustomPresetIfNeeded() {
  const pr = PRESETS[state.preset];
  if (!pr || pr.target == null) {
    updatePickedSummary();
    return;
  }
  if (Math.abs(Number($('ftarget').value) - pr.target) > 1e-9) {
    setActivePreset('custom');
    if ($('adsCheck').checked) $('adsCheck').checked = false;
    updatePickedSummary();
  }
}

function pinAutoMode(p = findProfile($('mcu').value)) {
  return !!(p && p.pins && p.pins.length > 1 && $('pin') && $('pin').value === 'auto');
}

function pinOfCandidate(p, cand, fallback) {
  if (p && cand && cand.pinId) {
    const found = p.pins.find((x) => x.id === cand.pinId);
    if (found) return found;
  }
  return fallback || (p ? p.pins[0] : null);
}

function fillPins(preferredId) {
  const p = findProfile($('mcu').value);
  const pinSel = $('pin');
  pinSel.textContent = '';
  const multi = p.pins.length > 1;
  if (multi) {
    const opt = document.createElement('option');
    opt.value = 'auto';
    opt.textContent = '自动（在所有 MCO 引脚 / PLL 抽头中选最优）';
    pinSel.appendChild(opt);
  }
  for (const pin of p.pins) {
    const opt = document.createElement('option');
    opt.value = pin.id;
    opt.textContent = pin.label;
    pinSel.appendChild(opt);
  }
  if (preferredId === 'auto' && multi) pinSel.value = 'auto';
  else if (preferredId && p.pins.some((x) => x.id === preferredId)) pinSel.value = preferredId;
  else pinSel.value = multi ? 'auto' : p.pins[0].id;
  state.pinId = pinSel.value;
}

function currentPath() {
  return $('path').value;
}

function syncUi() {
  const p = findProfile($('mcu').value);
  state.profile = p;

  /* path availability */
  const pllOpt = $('path').querySelector('option[value="pll"]');
  if (!p.pll) {
    pllOpt.disabled = true;
    if ($('path').value === 'pll') $('path').value = 'direct';
  } else {
    pllOpt.disabled = false;
  }
  const path = currentPath();
  $('srcLabel').textContent = path === 'pll' ? '板上时钟源是多少 MHz？' : '直通到 MCO 的时钟频率（MHz）';
  $('inputHint').textContent = path === 'pll'
    ? '填进入 PLL 前的源频率（HSE / HSI / CSI 等标称值）；求解器会自动选好前置分频、PLLM/PLLN/PLL 抽头和 MCO 分频。'
    : '填直接送入 MCO 的时钟频率（如 SYSCLK / HSE / HSI / MSI）；求解器只枚举当前引脚的 MCO 预分频。';
  if ($('mcuHelp')) {
    $('mcuHelp').textContent = `${p.group} · 已内置 ${p.pins.length} 个 MCO 引脚` +
      (p.cpuMax ? `，CPU 最高 ${p.cpuMax} MHz` : '') + '；不确定就保留默认。';
  }

  $('customVcoWrap').hidden = p.id !== 'custom';
  updateCpuLimitHint();
  updateRequirementSummary();
  updateTapOptions();
  renderCons();
  renderChain(null, p, state.pin, readInputs());
}

function updateTapOptions() {
  const p = findProfile($('mcu').value);
  const tapField = $('tapField');
  const tapSel = $('pllTap');
  if (pinAutoMode(p)) {
    state.pin = p.pins[0];
    state.tapKey = 'auto';
    tapField.hidden = true;
    tapSel.textContent = '';
    return;
  }
  const pin = findPin(p, $('pin').value);
  state.pin = pin;
  const sources = pin && pin.pllSources ? pin.pllSources : [];
  const show = p.pll && currentPath() === 'pll' && sources.length > 1;
  tapField.hidden = !show;
  if (!show) {
    state.tapKey = 'auto';
    tapSel.textContent = '';
    return;
  }
  const prev = state.tapKey || tapSel.value || 'auto';
  tapSel.textContent = '';
  const auto = document.createElement('option');
  auto.value = 'auto';
  auto.textContent = '自动（在全部合法抽头中选最优）';
  tapSel.appendChild(auto);
  for (const s of sources) {
    const opt = document.createElement('option');
    opt.value = s.key;
    opt.textContent = `${s.label}（÷${divSummary(s.div)}，≤${s.outMax} MHz）`;
    tapSel.appendChild(opt);
  }
  tapSel.value = sources.some((s) => s.key === prev) ? prev : 'auto';
  state.tapKey = tapSel.value;
}

function renderCons() {
  const p = findProfile($('mcu').value);
  const autoPin = pinAutoMode(p);
  const pin = autoPin ? p.pins[0] : findPin(p, $('pin').value);
  const box = $('consBox');
  box.textContent = '';
  const items = [];
  items.push(['MCO', p.pins.map((x) => x.id).join(' / ') + (autoPin ? '（自动选择）' : '')]);
  if (p.pll) {
    const pre = p.pll.preDiv && p.pll.preDiv.length > 1 ? `÷${p.pll.preDiv.join('/')}` : '无';
    items.push(['前置分频', pre]);
    items.push(['PLL Ref', `${p.pll.refMin}–${p.pll.refMax} MHz`]);
    items.push(['PLLM', p.pll.mMin === p.pll.mMax ? String(p.pll.mMin) : `${p.pll.mMin}–${p.pll.mMax}`]);
    items.push(['PLLN', `${p.pll.nMin}–${p.pll.nMax}`]);
    items.push(['VCO', p.pll.bands.map((b) => `${b.name} ${b.lo}–${b.hi}`).join(' / ')]);
    items.push([autoPin ? 'PLL 抽头（自动）' : '本引脚 PLL 抽头', autoPin
      ? '在所有引脚的全部合法 PLL 抽头中选最优'
      : pin.pllSources.map((s) => {
        const par = s.parityEven ? ' 偶' : '';
        return `${s.label} ÷${divSummary(s.div)}${par} ≤${s.outMax}`;
      }).join('；')]);
  } else {
    items.push(['PLL', '无（仅直通）']);
  }
  items.push([autoPin ? 'MCO 分频' : `${pin.id} 分频`, autoPin
    ? p.pins.map((x) => `${x.id}: ${divSummary(x.div)}`).join('；')
    : divSummary(pin.div)]);
  items.push(['MCO ≤', `${[...new Set(p.pins.map((x) => x.maxOut))].join(' / ')} MHz`]);
  if (p.cpuMax) items.push(['CPU 主频上限', `${p.cpuMax} MHz`]);
  for (const [k, v] of items) {
    const span = document.createElement('span');
    const a = document.createElement('span');
    a.textContent = k;
    const b = document.createElement('b');
    b.textContent = v;
    span.appendChild(a);
    span.appendChild(b);
    box.appendChild(span);
  }
  $('profileNote').innerHTML = `<b>${p.group} · ${p.label}</b> — ${p.note}<br><b>依据：</b>${p.sources.join('；')}`;
  $('profileConf').innerHTML = badgeHtml(p.confidence);
}

function collectProfileSummary(p) {
  const pinRows = p.pins.map((pin) => pin.id).join(' / ');
  const maxOut = [...new Set(p.pins.map((pin) => pin.maxOut))].join(' / ');
  const divs = [];
  for (const pin of p.pins) {
    for (const d of pin.div) if (!divs.includes(d)) divs.push(d);
  }
  divs.sort((a, b) => a - b);
  return { pinRows, maxOut, divs };
}

function renderLibrary() {
  const tbody = $('libRows');
  tbody.textContent = '';
  for (const p of PROFILES) {
    const tr = document.createElement('tr');
    const summary = collectProfileSummary(p);
    const cells = [];
    cells.push(`${p.group}\n${p.label}`);
    cells.push(summary.pinRows);
    cells.push(p.pll ? `${p.pll.refMin}–${p.pll.refMax}` : '无 PLL');
    cells.push(p.pll ? p.pll.bands.map((b) => `${b.name}: ${b.lo}–${b.hi}`).join(' / ') : '—');
    cells.push(p.pll ? `${p.pll.mMin === p.pll.mMax ? p.pll.mMin : p.pll.mMin + '–' + p.pll.mMax} / ${p.pll.nMin}–${p.pll.nMax}` : '—');

    const tapMap = new Map();
    for (const pin of p.pins) {
      for (const s of pin.pllSources) {
        const key = `${s.key}|${s.label}`;
        if (!tapMap.has(key)) tapMap.set(key, { s, pins: new Set() });
        tapMap.get(key).pins.add(pin.id);
      }
    }
    const tapText = tapMap.size
      ? [...tapMap.values()].map(({ s, pins }) => {
        const par = s.parityEven ? '偶 ' : '';
        return `${s.label}（${[...pins].join('/')}）：${par}÷${divSummary(s.div)}，≤${s.outMax} MHz${s.postDiv && s.postDiv > 1 ? `，后置 ÷${s.postDiv}` : ''}`;
      }).join('；')
      : '—';
    cells.push(tapText);
    cells.push(divSummary(summary.divs));
    cells.push(`${summary.maxOut} MHz`);
    cells.push(p.sources.join('；'));
    cells.push('');

    cells.forEach((text, idx) => {
      const td = document.createElement('td');
      if (idx === cells.length - 1) td.innerHTML = badgeHtml(p.confidence);
      else td.textContent = text;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }
}

function readInputs() {
  const num = (id) => {
    const v = parseFloat($(id).value);
    return Number.isFinite(v) ? v : NaN;
  };
  return {
    srcF: num('src'),
    target: num('ftarget'),
    evenOnly: $('evenOnly').checked,
    sysclk: num('sysclk'),
    ahb: Math.max(1, num('ahbdiv') || 1),
    apb: Math.max(1, num('apbdiv') || 1),
    cvcoMin: num('cvcoMin'),
    cvcoMax: num('cvcoMax'),
    cpuTarget: state.cpuMode === 'target' && Number.isFinite(num('cpuTarget')) && num('cpuTarget') > 0
      ? num('cpuTarget')
      : 0
  };
}

function solve() {
  const p = findProfile($('mcu').value);
  const autoPin = pinAutoMode(p);
  const pin = autoPin ? p.pins[0] : findPin(p, $('pin').value);
  state.profile = p;
  state.pin = pin;
  state.choiceConfirmed = false;
  const inp = readInputs();
  state.target = inp.target;
  state.srcF = inp.srcF;
  state.cpuTarget = inp.cpuTarget;

  if (!(inp.srcF > 0) || !(inp.target > 0)) {
    showEmpty('源频率或目标频率不合法。', p, pin);
    return false;
  }
  if (currentPath() === 'pll' && !p.pll) {
    showEmpty('该系列没有 PLL，请选择“源直通”。', p, pin);
    return false;
  }
  if (state.cpuMode === 'target' && !(inp.cpuTarget > 0)) {
    showEmpty('请填写想指定的 CPU 主频（MHz），或切回“不指定，尽量高”。', p, pin);
    return false;
  }
  if (inp.cpuTarget > 0) {
    if (!p.cpuMax) {
      showEmpty('自定义档没有内置 CPU 上限，没法校验主频要求；请选“不指定”或先按手册确认。', p, pin);
      return false;
    }
    if (inp.cpuTarget > p.cpuMax + 1e-9) {
      showEmpty(`指定主频 ${formatFreq(inp.cpuTarget, 3)} MHz 超过了 ${p.group} 的 CPU 上限 ${p.cpuMax} MHz，请改小一点。`, p, pin);
      return false;
    }
  }

  const vcoOverride = p.id === 'custom' && inp.cvcoMin > 0 && inp.cvcoMax > inp.cvcoMin
    ? { lo: inp.cvcoMin, hi: inp.cvcoMax }
    : null;
  const tapKey = autoPin || $('tapField').hidden ? 'auto' : ($('pllTap').value || 'auto');

  const res = solveCandidates(p, {
    pinId: pin.id,
    allPins: autoPin,
    path: currentPath(),
    srcF: inp.srcF,
    target: inp.target,
    evenOnly: inp.evenOnly,
    tapKey,
    vcoOverride,
    cpuTarget: inp.cpuTarget,
    limit: 200
  });
  state.result = res;
  state.selectedIndex = 0;
  state.tierFilter = 'all';

  const keptForUi = 50;
  if ($('cost')) {
    $('cost').textContent = `耗时 ${res.stats.ms.toFixed(0)} ms · 生成 ${res.stats.generated} 组` +
      (res.stats.excluded ? ` · 过滤越界 ${res.stats.excluded} 组` : '') +
      (res.stats.generated > keptForUi ? ` · 保留前 ${Math.min(keptForUi, res.candidates.length)} 条` : '');
  }

  if (!res.candidates.length) {
    showEmpty('没有满足该档全部约束的组合：请检查源频率 / 目标频率、切换“经 PLL / 源直通”，或改选其他系列 / 自定义 VCO 范围。', p, pin);
    return false;
  }

  if ($('step2Error')) { $('step2Error').hidden = true; $('step2Error').textContent = ''; }
  if ($('step3Error')) { $('step3Error').hidden = true; $('step3Error').textContent = ''; }
  if ($('step3Empty')) { $('step3Empty').hidden = true; $('step3Empty').textContent = ''; }

  renderBest(p, pin, res.candidates[0], inp.target);
  renderTable(p, pin, res.candidates, inp.target, keptForUi);
  renderNudgeCards(p, pin, res.candidates);
  renderChain(res.candidates[state.selectedIndex], p, pin, inp);
  updateProgress();
  return true;
}

function cpuTargetActive() {
  return state.cpuMode === 'target' && state.cpuTarget > 0;
}

function cpuDeltaText(c) {
  if (c == null || c.cpuTargetFreq == null) return '';
  const diff = c.cpuTargetFreq - state.cpuTarget;
  if (Math.abs(diff) < 0.0005) return '命中目标';
  const a = Math.abs(c.cpuTargetPpm);
  if (a <= 16000) return `差 ${signed(c.cpuTargetPpm, 1)} ppm`;
  const abs = Math.abs(diff).toFixed(3).replace(/\.?0+$/, '');
  return `差 ${diff > 0 ? '+' : '−'}${abs} MHz（${signed(c.cpuTargetPpm / 1e4, 2)}%）`;
}

function cpuTargetStatus(c) {
  if (!cpuTargetActive()) return '';
  if (c == null || c.cpuTargetFreq == null) return `该配置下达不到要求的 CPU 主频 ${formatFreq(state.cpuTarget, 3)} MHz`;
  const ppm = c.cpuTargetPpm;
  if (Math.abs(ppm) < 0.05) return `CPU 主频正好命中 ${formatFreq(c.cpuTargetFreq, 3)} MHz`;
  return `最接近的 CPU 主频是 ${formatFreq(c.cpuTargetFreq, 3)} MHz（要求 ${formatFreq(state.cpuTarget, 3)} MHz，${cpuDeltaText(c)}）`;
}

function accuracyPlain(ppm) {
  const a = Math.abs(ppm);
  if (a < 0.05) return '频率刚刚好命中目标';
  if (a <= 100) return `频率误差只有 ${a.toFixed(1)} ppm（约 ${(a / 1e4).toFixed(4)}%），几乎可以当成命中`;
  if (a <= 1000) return `频率误差 ${a.toFixed(1)} ppm（约 ${(a / 1e4).toFixed(3)}%），通常够用`;
  if (a <= 16000) return `频率误差约 ${(a / 1e4).toFixed(2)}%，在 ±1.6% 内，精度要求不高时可用`;
  return `频率偏差约 ${(a / 1e4).toFixed(2)}%，超出了 ±1.6%，建议换输入源或放宽目标`;
}

function plainWhy(b, p) {
  if (b.direct) {
    const extra = cpuTargetActive() ? ' 源直通模式没有计算 CPU 主频，指定主频时建议改用“经 PLL”。' : '';
    return `${accuracyPlain(b.ppm)}：不经过 PLL，把输入时钟直接 ÷${divText(b.k)}，从 ${b.pinId || 'MCO'} 得到 ${formatFreq(b.out, 6)} MHz。${extra}`;
  }
  const pre = b.preDiv !== 1 ? `先把输入 ÷${b.preDiv}，再` : '';
  let cpu;
  if (cpuTargetActive()) {
    cpu = b.cpuTargetFreq != null
      ? `${cpuTargetStatus(b)}${p && p.cpuMax ? `（芯片上限 ${p.cpuMax} MHz，不会超频）` : ''}。`
      : `${cpuTargetStatus(b)}。`;
  } else {
    cpu = b.cpuFreq != null
      ? `同时 CPU 主频可以做到 ${formatFreq(b.cpuFreq, 3)} MHz` +
        (p && p.cpuMax ? `（芯片上限 ${p.cpuMax} MHz，不会超频）` : '') + '。'
      : 'CPU 主频潜力暂无可用的估算上限。';
  }
  const outPin = b.pinId ? `从 ${b.pinId} 输出 ` : '输出 ';
  return `${accuracyPlain(b.ppm)}：${pre}把 PLL 调到 VCO ${formatFreq(b.vco, 3)} MHz，经 ${b.tapLabel} ÷${divText(b.p)} 得到 ${formatFreq(b.po, 4)} MHz，再 ÷${divText(b.k)} ${outPin}${formatFreq(b.out, 6)} MHz。${cpu}`;
}

const NUDGE_ROLES = {
  exact: ['最稳', '完全命中目标频率'],
  near: ['高精度替代', '误差 ≤ ±0.01%，精度几乎不损失'],
  usable: ['CPU 更高', '误差 ≤ ±0.1%，换取更高 CPU 主频'],
  coarse: ['更宽松', '误差 ≤ ±1.6%，只对精度要求低时选'],
  far: ['偏差较大', '建议回上一步换芯片或输入源，或放宽目标']
};

function renderNudgeCards(p, pin, candidates) {
  const box = $('nudgeCards');
  if (!box) return;
  box.textContent = '';
  if (!candidates || !candidates.length) {
    if ($('step3Meta')) $('step3Meta').textContent = '没有找到可用方案';
    if ($('step3Empty')) {
      $('step3Empty').hidden = false;
      $('step3Empty').textContent = '按当前条件没有算出方案。请回上一步改源频率、目标频率或芯片。';
    }
    return;
  }
  if ($('step3Empty')) $('step3Empty').hidden = true;

  const targetOn = cpuTargetActive();
  const picks = [];
  const roleByIdx = new Map();
  const seen = new Set();

  if (!targetOn) {
    for (let i = 0; i < candidates.length && picks.length < 3; i++) {
      const t = accuracyTierInfo(candidates[i].ppm).id;
      if (t === 'far' || seen.has(t)) continue;
      seen.add(t);
      picks.push(i);
    }
    if (!picks.length && candidates.length) picks.push(0);
  } else {
    const tradeKey = (c) => `${c.out.toFixed(6)}|${c.cpuTargetFreq == null ? '' : c.cpuTargetFreq.toFixed(3)}`;
    const usedKeys = new Set();
    const addPick = (idx, role) => {
      if (idx < 0 || idx >= candidates.length) return false;
      const k = tradeKey(candidates[idx]);
      if (usedKeys.has(k)) return false;
      usedKeys.add(k);
      picks.push(idx);
      if (role) roleByIdx.set(idx, role);
      return true;
    };
    addPick(0, ['最平衡', '优先贴近你指定的 CPU 主频，同时避免 MCO 偏差失控']);
    // 备选 1：全部枚举里 MCO 输出最准的方案（由求解器标记，不受平衡排序截断影响）。
    let bestMco = -1;
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].isBestMco && !usedKeys.has(tradeKey(candidates[i]))) { bestMco = i; break; }
    }
    addPick(bestMco, ['MCO 更准', '优先保证 MCO 输出精度，CPU 主频可能明显偏离要求']);
    // 备选 2：全部枚举里 CPU 主频最贴近指定值的方案（由求解器标记）。
    let bestCpu = -1;
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].isBestCpu && !usedKeys.has(tradeKey(candidates[i]))) { bestCpu = i; break; }
    }
    addPick(bestCpu, ['CPU 更准', '优先贴近你指定的 CPU 主频，MCO 误差可能变大']);
    // 自动选了另一个引脚时，给出“固定用其他 MCO 引脚”的最优方案作对比。
    const defaultPin = candidates[0].pinId;
    let altPin = -1;
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].isPinBest && candidates[i].pinId && candidates[i].pinId !== defaultPin &&
        !usedKeys.has(tradeKey(candidates[i]))) { altPin = i; break; }
    }
    if (altPin >= 0) {
      const alt = candidates[altPin];
      addPick(altPin, [`换 ${alt.pinId}`, `自动选择下固定 ${alt.pinId}（${alt.direct ? '源直通' : alt.tapLabel}）时的最优取舍`]);
    }
    // 不足 3 张时按平衡排序补齐不同取舍。
    for (let i = 0; i < candidates.length && picks.length < 3; i++) {
      const tier = accuracyTierInfo(candidates[i].ppm);
      addPick(i, [tier.label, tier.desc]);
    }
  }

  if ($('step3Meta')) {
    const onlyFar = picks.every((i) => accuracyTierInfo(candidates[i].ppm).id === 'far');
    $('step3Meta').textContent = onlyFar
      ? `只找到 ${picks.length} 个偏差较大的组合，建议回去改芯片或输入源`
      : (targetOn
        ? `按你的要求算出 ${candidates.length} 个可行组合，归纳成 ${picks.length} 种取舍（推荐最平衡的方案）`
        : `按你的板子算出 ${candidates.length} 个可行组合，归纳成 ${picks.length} 种取舍`);
  }

  for (const idx of picks) {
    const c = candidates[idx];
    const tier = accuracyTierInfo(c.ppm);
    let role = (targetOn ? roleByIdx.get(idx) : NUDGE_ROLES[tier.id]) || [tier.label, tier.desc];
    if (!targetOn && tier.id === 'usable') {
      const baseCpu = candidates[0] && candidates[0].cpuFreq != null ? candidates[0].cpuFreq : -1;
      if (c.cpuFreq == null || c.cpuFreq <= baseCpu + 1e-6) {
        role = ['可用近似', '误差 ≤ ±0.1%，CPU 主频与默认方案相同'];
      }
    }
    const isFar = tier.id === 'far';
    const isDefault = idx === 0 && !isFar;
    const active = idx === state.selectedIndex && state.choiceConfirmed;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'nudge-card' + (isDefault ? ' default-card' : '') + (active ? ' active' : '');
    card.dataset.idx = String(idx);
    card.dataset.far = isFar ? '1' : '0';
    const cpuText = targetOn
      ? (c.cpuTargetFreq != null
        ? (Math.abs(c.cpuTargetPpm) < 0.05
          ? `CPU ${formatFreq(c.cpuTargetFreq, 3)} MHz ✓ 命中目标`
          : `CPU ${formatFreq(c.cpuTargetFreq, 3)} MHz（目标 ${formatFreq(state.cpuTarget, 3)}，${cpuDeltaText(c)}）`)
        : `CPU 目标 ${formatFreq(state.cpuTarget, 3)} MHz 达不到`)
      : (c.cpuFreq != null
        ? `CPU ${formatFreq(c.cpuFreq, 1)} MHz${p && p.cpuMax ? ` / 上限 ${p.cpuMax} MHz` : ''}`
        : 'CPU 潜力 —');
    const pinPart = c.pinId ? `${c.pinId} · ${c.direct ? '源直通' : c.tapLabel} · ` : '';
    let extra = `${pinPart}占空比 ${dutyText(c.k)}`;
    if ($('adsCheck') && $('adsCheck').checked) {
      const a = checkAds1230(c.out);
      extra += a.pass ? ' · ADS1230 ✓' : ' · ADS1230 超 ±1Hz';
    }
    card.innerHTML =
      `<span class="nc-role">${isDefault ? '推荐默认 · ' : ''}${esc(role[0])}</span>` +
      `<span class="nc-freq">${esc(formatFreq(c.out, 6))}<small>MHz</small></span>` +
      `<span class="nc-acc">${esc(tier.label)} · ${esc(tier.id === 'exact' ? '0 ppm（刚刚好）' : signed(c.ppm, 1) + ' ppm')}</span>` +
      `<span class="nc-cpu">${esc(cpuText)}</span>` +
      `<span class="nc-desc">${esc(role[1])} · ${esc(extra)}</span>` +
      `<span class="nc-cta">${active ? '当前选择 ✓ · 继续' : (isFar ? '仍要看这个' : '就选这个')}</span>`;
    card.addEventListener('click', () => {
      state.choiceConfirmed = true;
      state.maxStep = 4;
      selectRow(idx);
      setStep(5);
    });
    box.appendChild(card);
  }
  updateNudgeSelection();
}

function updateNudgeSelection() {
  for (const card of document.querySelectorAll('#nudgeCards .nudge-card')) {
    const idx = Number(card.dataset.idx);
    const active = idx === state.selectedIndex && state.choiceConfirmed;
    card.classList.toggle('active', active);
    const cta = card.querySelector('.nc-cta');
    const base = card.dataset.far === '1' ? '仍要看这个' : '就选这个';
    if (cta) cta.textContent = active ? '当前选择 ✓ · 继续' : base;
  }
}

function renderBest(p, pin, b, target) {
  const cpin = pinOfCandidate(p, b, pin);
  const tier = accuracyTierInfo(b.ppm);
  const isDefault = state.selectedIndex === 0;
  if ($('step5Meta')) {
    const cpuReq = cpuTargetActive()
      ? ` · CPU 要求 ${formatFreq(state.cpuTarget, 3)} MHz`
      : '';
    $('step5Meta').textContent = `${p.group}${b.pinId ? ` · ${b.pinId}` : ''} · 输入 ${formatFreq(state.srcF, 4)} MHz · MCO 目标 ${formatFreq(state.target, 4)} MHz${cpuReq}`;
  }
  if ($('defaultPill')) {
    $('defaultPill').textContent = isDefault
      ? (cpuTargetActive() ? `已帮你选好最平衡方案 · ${tier.label}` : `已帮你选好默认方案 · ${tier.label}`)
      : `你选择了替代方案 · ${tier.label}`;
  }
  if ($('plainWhy')) $('plainWhy').textContent = plainWhy(b, p);
  if ($('copyMainBtn')) $('copyMainBtn').textContent = isDefault ? '采用推荐配置 · 复制' : '采用当前方案 · 复制';
  if ($('actionNote')) {
    const autoNote = pinAutoMode(p) && b.pinId
      ? `已自动在所有 MCO 引脚 / PLL 抽头中选最优，当前用 ${b.pinId}${b.direct ? ' 源直通' : ` 的 ${b.tapLabel}`}；`
      : '';
    $('actionNote').textContent = isDefault
      ? autoNote + (cpuTargetActive()
        ? '默认按 CPU 主频更高权重挑选两边最平衡的方案；想更保 MCO 或更贴近 CPU，可回上一步换卡。'
        : '默认推荐已选好；复制后可直接按参数配置 RCC / MCO 寄存器。')
      : autoNote
        ? autoNote + '当前选的是替代方案；复制按钮会复制这一组参数。'
        : '当前选的是替代方案；复制按钮会复制这一组参数。';
  }
  $('bestOut').innerHTML = `${formatFreq(b.out, 6)}<span class="u">MHz</span>`;
  if (b.direct) {
    $('bestSub').textContent = `源直通：${formatFreq(state.srcF, 4)} MHz ÷ ${divText(b.k)} = ${formatFreq(b.out, 6)} MHz`;
  } else {
    const pre = b.preDiv !== 1 ? `÷${b.preDiv} → ` : '';
    $('bestSub').textContent = `${pre}ref ${formatFreq(b.ref, 4)} × ${b.n} = VCO ${formatFreq(b.vco, 3)} MHz ÷ ${divText(b.p)}${b.postDiv > 1 ? ' ÷ ' + b.postDiv : ''} ÷ ${divText(b.k)} MCO`;
  }

  const ppm = b.ppm;
  const eCell = $('bestErr');
  eCell.textContent = `${signed(ppm, 1)} ppm（${signed(ppm / 1e4, 4)}%）`;
  eCell.className = errClass(ppm);
  $('bestRef').textContent = b.direct ? '不经 PLL' : `${formatFreq(b.ref, 4)} MHz`;
  $('bestVco').textContent = b.direct ? '—' : `${formatFreq(b.vco, 3)} MHz / ${b.band}`;
  $('bestDuty').textContent = dutyText(b.k);
  if ($('bestCpuLabel')) {
    $('bestCpuLabel').textContent = cpuTargetActive()
      ? `CPU 主频（要求 ${formatFreq(state.cpuTarget, 3)} MHz）`
      : 'CPU 主频潜力';
  }
  if ($('bestCpu')) {
    $('bestCpu').textContent = cpuTargetActive()
      ? (b.cpuTargetFreq != null ? `${formatFreq(b.cpuTargetFreq, 3)} MHz` : '达不到')
      : (!b.direct && b.cpuFreq != null ? `${formatFreq(b.cpuFreq, 3)} MHz` : '—');
  }

  const box = $('bestChips');
  box.textContent = '';
    const cpuChip = cpuTargetActive()
    ? [`CPU 主频（要求 ${formatFreq(state.cpuTarget, 3)}）`,
      b.cpuTargetFreq != null ? `${formatFreq(b.cpuTargetFreq, 3)} MHz${Math.abs(b.cpuTargetPpm) < 0.05 ? ' ✓' : `（${cpuDeltaText(b)}）`}` : '达不到']
    : [`CPU 主频潜力${p.cpuMax ? `（≤${p.cpuMax}）` : ''}`,
      b.cpuFreq != null ? `${formatFreq(b.cpuFreq, 3)} MHz` : '—'];
  const chips = b.direct
    ? [['匹配档位', accuracyTierInfo(b.ppm).label], ['MCO 引脚', b.pinId || cpin.id], ['路径', '源直通'], ['输入源', `${formatFreq(state.srcF, 4)} MHz`], ['MCO 分频', `÷${divText(b.k)}`], ['输出', `${formatFreq(b.out, 6)} MHz`], ...(cpuTargetActive() ? [cpuChip] : [])]
    : [
      ['匹配档位', accuracyTierInfo(b.ppm).label],
      ['MCO 引脚', b.pinId || cpin.id],
      ['路径', '经 PLL'],
      ['PLL 抽头', b.tapLabel],
      ['前置分频', b.preDiv === 1 ? '无' : `÷${b.preDiv}`],
      ['PLLM', String(b.m)],
      ['PLLN', String(b.n)],
      ['PLL 分频', `÷${divText(b.p)}`],
      ...(b.postDiv > 1 ? [['后置分频', `÷${b.postDiv}`]] : []),
      ['MCO 分频', `÷${divText(b.k)}`],
      ['VCO', `${formatFreq(b.vco, 3)} MHz`],
      ['PLL 输出', `${formatFreq(b.po, 4)} MHz`],
      ...(!b.direct ? [cpuChip] : [])
    ];
  for (const [k, v] of chips) {
    const c = document.createElement('span');
    c.className = 'chip';
    const l = document.createElement('span');
    l.textContent = k;
    const val = document.createElement('b');
    val.textContent = v;
    c.appendChild(l);
    c.appendChild(val);
    box.appendChild(c);
  }

  const vd = $('verdict');
  vd.className = 'verdict';
  const msgs = [];
  let cpuTargetMiss = false;
  if (Math.abs(ppm) < 100) msgs.push(`误差 ${signed(ppm, 1)} ppm，优于 ±0.01%`);
  else if (Math.abs(ppm) < 1000) msgs.push(`误差 ${signed(ppm, 1)} ppm，满足 ±0.1% 口径`);
  else if (Math.abs(ppm) < 16000) msgs.push(`误差 ${signed(ppm, 1)} ppm，在 ±1.6% 可用范围内`);
  else msgs.push(`误差 ${signed(ppm, 1)} ppm，超出 ±1.6%，该系列约束下无法逼近目标`);

  if ($('adsCheck').checked) {
    const ads = checkAds1230(b.out);
    if (ads.pass) {
      msgs.push(`ADS1230 数据率 ${formatFreq(ads.dataRate, 4)} SPS，50/60 Hz 陷波偏移 ${signed(ads.d50, 3)} / ${signed(ads.d60, 3)} Hz 在 ±1 Hz 内`);
    } else {
      msgs.push(`ADS1230 陷波偏移 50 Hz ${signed(ads.d50, 2)} Hz、60 Hz ${signed(ads.d60, 2)} Hz，超出 ±1 Hz`);
    }
  }
  if (cpuTargetActive()) {
    if (b.cpuTargetFreq == null) {
      msgs.push(`要求的 CPU 主频 ${formatFreq(state.cpuTarget, 3)} MHz 在该配置下达不到`);
      cpuTargetMiss = true;
    } else if (Math.abs(b.cpuTargetPpm) < 0.05) {
      msgs.push(`CPU 主频正好命中要求的 ${formatFreq(b.cpuTargetFreq, 3)} MHz`);
    } else {
      msgs.push(`CPU 主频最接近 ${formatFreq(b.cpuTargetFreq, 3)} MHz（要求 ${formatFreq(state.cpuTarget, 3)} MHz，${cpuDeltaText(b)}）`);
      if (Math.abs(b.cpuTargetPpm) > 100) cpuTargetMiss = true;
    }
  }
  if (!isEvenDuty(b.k)) {
    msgs.push(`注意占空比：MCO ÷${divText(b.k)} 为奇数分频，并非 50%`);
    vd.classList.add('warn');
  } else if (Math.abs(ppm) < 16000) {
    vd.classList.add('ok');
  } else {
    vd.classList.add('bad');
  }
  if (cpuTargetMiss && !vd.classList.contains('bad')) vd.className = 'verdict warn';
  if (p.confidence !== 'verified') {
    msgs.push('该系列部分参数需按具体型号 RM/DS 复核');
    if (!vd.classList.contains('bad')) vd.className = 'verdict warn';
  }
  vd.textContent = msgs.join('；') + '。';
}

function makeRow(cand, idx, target) {
  const tr = document.createElement('tr');
  tr.dataset.index = String(idx);
  const ppm = cand.ppm;
  const cpuShown = cpuTargetActive() ? cand.cpuTargetFreq : cand.cpuFreq;
  const cells = [
    String(idx + 1),
    '',
    cand.direct ? '—' : String(cand.preDiv),
    cand.direct ? '—' : String(cand.m),
    cand.direct ? '—' : formatFreq(cand.ref, 4),
    cand.direct ? '—' : cand.band,
    cand.direct ? '—' : String(cand.n),
    cand.direct ? '—' : formatFreq(cand.vco, 3),
    cand.direct || cpuShown == null ? '—' : formatFreq(cpuShown, 3),
    cand.direct ? '—' : divText(cand.p),
    cand.direct || cand.postDiv <= 1 ? '—' : `÷${cand.postDiv}`,
    cand.direct ? '—' : formatFreq(cand.po, 4),
    `÷${divText(cand.k)}`,
    formatFreq(cand.out, 6),
    signed(ppm, 1),
    ''
  ];
  cells.forEach((text, ci) => {
    const td = document.createElement('td');
    if (ci === 1) {
      const b = document.createElement('span');
      b.className = 'badge ' + (cand.direct ? 'direct' : 'pll');
      b.textContent = cand.direct ? '源直通' : `${cand.pinId ? cand.pinId + ' · ' : ''}${cand.tapLabel}`;
      td.appendChild(b);
    } else if (ci === 14) {
      td.textContent = text;
      td.className = 'num ' + errClass(ppm);
    } else {
      td.textContent = text;
      if ([2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13].includes(ci)) td.className = 'num';
    }
    tr.appendChild(td);
  });
  const dutyTd = tr.lastElementChild;
  dutyTd.textContent = isEvenDuty(cand.k) ? '50% / 偶数' : dutyText(cand.k);
  if (!isEvenDuty(cand.k)) dutyTd.className = 't-flag';
  return tr;
}

function renderTierBar(candidates) {
  const bar = $('tierBar');
  if (!bar) return;
  const counts = new Array(ACCURACY_TIERS.length).fill(0);
  const bestCpu = new Array(ACCURACY_TIERS.length).fill(null);
  for (const c of candidates) {
    const ti = accuracyTier(c.ppm);
    counts[ti]++;
    if (c.cpuFreq != null && (bestCpu[ti] == null || c.cpuFreq > bestCpu[ti])) bestCpu[ti] = c.cpuFreq;
  }
  bar.textContent = '';
  const addBtn = (id, label, count, desc, disabled) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tier-btn' + (state.tierFilter === id ? ' active' : '');
    btn.textContent = label;
    btn.title = desc;
    btn.disabled = !!disabled;
    btn.addEventListener('click', () => {
      state.tierFilter = id;
      renderTable(state.profile, state.pin, state.result ? state.result.candidates : [], state.target, 50);
    });
    bar.appendChild(btn);
  };
  addBtn('all', `全部 ${candidates.length}`, candidates.length, '显示所有精度档');
  ACCURACY_TIERS.forEach((t, i) => {
    const cpu = bestCpu[i] != null ? ` · 最高CPU ${formatFreq(bestCpu[i], 1)} MHz` : '';
    addBtn(t.id, `${t.label} ${counts[i]}${cpu}`, counts[i], `${t.desc}；档内按 CPU 主频潜力降序`, counts[i] === 0);
  });
}

function renderTable(p, pin, candidates, target, limit) {
  const tbody = $('rows');
  tbody.textContent = '';
  $('emptyState').hidden = true;
  renderTierBar(candidates);
  const indexed = candidates.map((cand, idx) => ({ cand, idx }));
  const filtered = indexed.filter(({ cand }) => state.tierFilter === 'all' || accuracyTierInfo(cand.ppm).id === state.tierFilter);
  const shown = filtered.slice(0, limit);

  // Fold similar register combinations (same accuracy class, output, tap, duty, CPU) into one category.
  const groups = [];
  for (const item of shown) {
    const key = similarGroupKey(item.cand);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) {
      g = { key, seq: groups.length, items: [] };
      groups.push(g);
    }
    g.items.push(item);
  }

  for (const g of groups) {
    const rep = g.items[0].cand;
    const tier = accuracyTierInfo(rep.ppm);
    const head = document.createElement('tr');
    head.className = 'group-row';
    const td = document.createElement('td');
    td.colSpan = 16;
    const title = document.createElement('span');
    title.className = 'group-title';
    const cpuText = rep.direct || rep.cpuFreq == null ? 'CPU —' : `CPU ${formatFreq(rep.cpuFreq, 3)} MHz`;
    title.textContent = `${tier.label}（${tier.desc}）· ${formatFreq(rep.out, 6)} MHz（${signed(rep.ppm, 1)} ppm）· ${cpuText} · ${rep.pinId ? rep.pinId + ' · ' : ''}${rep.direct ? '源直通' : rep.tapLabel} · ${g.items.length} 个类似方案`;
    td.appendChild(title);
    if (g.items.length > 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'group-toggle';
      btn.textContent = `展开其余 ${g.items.length - 1} 个`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const open = btn.dataset.open === '1';
        btn.dataset.open = open ? '0' : '1';
        btn.textContent = open ? `展开其余 ${g.items.length - 1} 个` : '收起';
        for (const row of tbody.querySelectorAll(`tr[data-group="${g.seq}"]`)) {
          row.classList.toggle('group-hidden', open);
        }
      });
      td.appendChild(btn);
    }
    head.appendChild(td);
    tbody.appendChild(head);

    g.items.forEach(({ cand, idx }, gi) => {
      const tr = makeRow(cand, idx, target);
      if (gi > 0) {
        tr.classList.add('group-child', 'group-hidden');
        tr.dataset.group = String(g.seq);
      }
      if (idx === 0) tr.classList.add('top');
      if (idx === state.selectedIndex) tr.classList.add('selected');
      tr.addEventListener('click', () => selectRow(idx));
      tbody.appendChild(tr);
    });
  }

  const tierText = state.tierFilter === 'all'
    ? '全部分类'
    : `${ACCURACY_TIERS.find((t) => t.id === state.tierFilter)?.label || state.tierFilter}`;
  const folded = shown.length - groups.length;
  $('countText').textContent =
    `${tierText}：本档 ${filtered.length} 条，显示前 ${shown.length} 条（折叠为 ${groups.length} 个代表` +
    (folded ? `，${folded} 个同类组合可展开` : '') +
    `；总候选 ${candidates.length} 条，CSV 最多导出 200 条）`;
}

function selectRow(idx) {
  const res = state.result;
  if (!res || !res.candidates[idx]) return;
  state.selectedIndex = idx;
  for (const tr of $('rows').children) {
    tr.classList.toggle('selected', Number(tr.dataset.index) === idx);
  }
  const inp = readInputs();
  const cand = res.candidates[idx];
  const cpin = pinOfCandidate(state.profile, cand, state.pin);
  if (state.profile && cpin) renderBest(state.profile, cpin, cand, inp.target);
  renderChain(cand, state.profile, cpin, inp);
  updateNudgeSelection();
}

function showEmpty(msg, p, pin) {
  state.result = null;
  state.profile = p || state.profile;
  state.pin = pin || state.pin;
  $('rows').textContent = '';
  const e = $('emptyState');
  e.hidden = false;
  e.textContent = msg;
  $('bestOut').innerHTML = '—<span class="u">MHz</span>';
  $('bestSub').textContent = '未找到可用组合';
  $('bestErr').textContent = '—'; $('bestErr').className = '';
  $('bestRef').textContent = '—'; $('bestVco').textContent = '—'; $('bestDuty').textContent = '—';
  if ($('bestCpu')) $('bestCpu').textContent = '—';
  $('bestChips').textContent = '';
  if ($('tierBar')) $('tierBar').textContent = '';
  if ($('nudgeCards')) $('nudgeCards').textContent = '';
  const errEl = $(state.step >= 3 ? 'step3Error' : 'step2Error');
  if (errEl) {
    errEl.hidden = false;
    errEl.textContent = msg;
  }
  if (state.step >= 3 && $('step2Error')) $('step2Error').hidden = true;
  if (state.step < 3 && $('step3Error')) $('step3Error').hidden = true;
  if ($('step3Meta')) $('step3Meta').textContent = '没有找到可用方案';
  if ($('step3Empty')) {
    $('step3Empty').hidden = false;
    $('step3Empty').textContent = msg;
  }
  if ($('step5Meta')) $('step5Meta').textContent = '';
  if ($('plainWhy')) $('plainWhy').textContent = msg;
  if ($('defaultPill')) $('defaultPill').textContent = '暂无方案';
  if ($('copyMainBtn')) $('copyMainBtn').textContent = '暂无可用方案 · 复制';
  if ($('actionNote')) $('actionNote').textContent = '请先调整源频率 / 目标频率，或换一个芯片系列。';
  const v = $('verdict');
  v.className = 'verdict warn';
  v.textContent = msg;
  $('countText').textContent = '';
  if ($('cost')) $('cost').textContent = '';
  renderChain(null, p || state.profile, pin || state.pin, readInputs());
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function treeLoadBox(cand) {
  if (!cand) return { label: '目标负载', value: '—', sub: '等待求解' };
  if ($('adsCheck') && $('adsCheck').checked) {
    const a = checkAds1230(cand.out);
    return {
      label: 'ADS1230',
      value: `${formatFreq(a.dataRate, 4)} SPS`,
      sub: a.pass ? '✓ ±1 Hz 内' : '✗ 超 ±1 Hz',
      cls: a.pass ? 'load-pass' : 'load-warn'
    };
  }
  return { label: '目标负载', value: '外设', sub: '按需配置' };
}

function cpuChainValue(cand, p, inp) {
  const sys = Number.isFinite(inp.sysclk) && inp.sysclk > 0 ? inp.sysclk : 0;
  const cpu = cand
    ? (cpuTargetActive() && cand.cpuTargetFreq != null ? cand.cpuTargetFreq : cand.cpuFreq)
    : null;
  return cpu != null ? `${formatFreq(cpu, 3)} MHz` : (sys > 0 ? `${formatFreq(sys, 3)} MHz` : '—');
}

function cpuChainSub(cand, p) {
  if (!cand) return '系统时钟（展示用）';
  if (cand.direct) return '源直通：不经过 PLL';
  if (p.cpuFromVco) return 'F1 系列：CPU 直接取 VCO';
  if (cand.cpuFreq == null && cand.cpuTargetFreq == null) return '该芯片未提供 CPU 估算';
  if (p.cpuTapKey && cand.tapKey && cand.tapKey !== p.cpuTapKey) {
    const family = p.cpuTapKey.slice(0, 4);
    if (!cand.tapKey.startsWith(family)) return 'CPU 走独立 PLL1 配置';
    return `CPU 用同一 VCO 的 ${p.cpuTapKey.toUpperCase()} 抽头`;
  }
  return 'CPU 与 MCO 共用同一 VCO';
}

function cmTapDivName(key) {
  const k = String(key || '').toLowerCase();
  if (k === 'pll1q') return 'DIVQ1';
  if (k === 'pll1p') return 'DIVP1';
  if (k === 'pll1r') return 'DIVR1';
  if (k === 'pll2p') return 'DIVP2';
  if (k.startsWith('pll') && k.length === 4) return 'DIV' + k.slice(3).toUpperCase();
  return 'DIV';
}

function cxText(x, y, text, cls, anchor) {
  return `<text class="${cls}" x="${x}" y="${y}"${anchor ? ` text-anchor="${anchor}"` : ''}>${esc(text)}</text>`;
}

function cxBox(x, y, w, h, value, opts = {}) {
  const gCls = ['cxg', opts.active ? 'active' : '', opts.off ? 'off' : ''].filter(Boolean).join(' ');
  const rCls = ['cx-box', opts.kind || 'out'].filter(Boolean).join(' ');
  const midY = y + h / 2 + 4;
  let s = `<g class="${gCls}">`;
  if (opts.above) s += cxText(x + w / 2, y - 5, opts.above, 'cx-cap', 'middle');
  s += `<rect class="${rCls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>`;
  s += cxText(x + w / 2, midY, value, 'cx-val', 'middle');
  if (opts.chev) {
    s += `<path class="cx-chev" d="M ${x + w - 14} ${y + h / 2 - 2} l 3 4 l 3 -4"/>`;
  }
  if (opts.below) s += cxText(x + w / 2, y + h + 11, opts.below, 'cx-cap-sub', 'middle');
  return s + '</g>';
}

function cxMux(x, y, w, h, title, labels, activeIdx, off) {
  const n = labels.length;
  const cy0 = y + 24;
  const cy1 = y + h - 24;
  const circles = [];
  for (let i = 0; i < n; i++) {
    const cy = n === 1 ? y + h / 2 : cy0 + (cy1 - cy0) * (i / (n - 1));
    const cls = ['cx-mux-row', i === activeIdx ? 'active' : '', i !== activeIdx ? 'muted' : ''].filter(Boolean).join(' ');
    circles.push(cxText(x - 7, cy + 3.5, labels[i], 'cx-mux-label ' + cls, 'end'));
    circles.push(`<circle class="cx-mux-dot ${i === activeIdx ? 'active' : ''}" cx="${x + w - 12}" cy="${cy}" r="4.2"/>`);
  }
  return `<g class="cxg ${off ? 'off' : ''}">` +
    cxText(x + w / 2, y - 8, title, 'cx-mux-title', 'middle') +
    `<polygon class="cx-mux" points="${x},${y} ${x},${y + h} ${x + w},${y + h - 18} ${x + w},${y + 18}"/>` +
    circles.join('') + '</g>';
}

function cxWire(pts, active) {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0]} ${p[1]}`).join(' ');
  return `<path class="cx-wire ${active ? 'active' : ''}" d="${d}"/>`;
}

function cxArrow(x, y, dir, active) {
  const s = 6, w = 4;
  let pts;
  if (dir === 'r') pts = `${x},${y} ${x - s},${y - w} ${x - s},${y + w}`;
  else if (dir === 'l') pts = `${x},${y} ${x + s},${y - w} ${x + s},${y + w}`;
  else if (dir === 'd') pts = `${x},${y} ${x - w},${y - s} ${x + w},${y - s}`;
  else pts = `${x},${y} ${x - w},${y + s} ${x + w},${y + s}`;
  return `<polygon class="cx-arrow ${active ? 'active' : ''}" points="${pts}"/>`;
}

function renderChain(cand, p, pin, inp) {
  p = p || state.profile || findProfile($('mcu').value);
  pin = pin || state.pin || findPin(p, $('pin').value);
  if (cand && cand.pinId) pin = pinOfCandidate(p, cand, pin);
  inp = inp || readInputs();
  const svg = $('clockTree');
  if (!svg) return;

  const sys = Number.isFinite(inp.sysclk) && inp.sysclk > 0 ? inp.sysclk : 0;
  const ahb = inp.ahb >= 1 ? inp.ahb : 1;
  const apb = inp.apb >= 1 ? inp.apb : 1;
  const srcF = inp.srcF > 0 ? inp.srcF : state.srcF;
  const cpuVal = cpuChainValue(cand, p, inp);
  const cpuNum = cpuVal.replace(/\s*MHz/i, '');
  const sysBase = cand && Number.isFinite(parseFloat(cpuVal)) && parseFloat(cpuVal) > 0 ? parseFloat(cpuVal) : sys;
  const hasPll2 = (p.pins || []).some((pn) => (pn.pllSources || []).some((s) => s.key === 'pll2p'));
  const mcoY = hasPll2 ? 414 : 336;
  const H = hasPll2 ? 542 : 454;
  const W = 1240;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const parts = [];
  parts.push(`<rect class="cx-bg" x="0" y="0" width="${W}" height="${H}"/>`);

  const activePll = !!(cand && !cand.direct);
  const isPll2 = !!(cand && cand.tapKey === 'pll2p');
  const cpuIndependent = !!(cand && !cand.direct && p.cpuTapKey && cand.tapKey &&
    p.cpuTapKey.startsWith('pll1') && !cand.tapKey.startsWith('pll1'));
  const cpuTapLabel = (p.cpuTapKey || cand?.tapKey || 'pll1p').toUpperCase();
  const offAll = !cand || !!cand.direct;

  /* ---------- 左侧时钟源 ---------- */
  parts.push(cxText(24, 54, '输入时钟源', 'cx-cap', 'start'));
  parts.push(cxBox(24, 60, 86, 34, srcF > 0 ? formatFreq(srcF, 4) : '—', { kind: 'blue', active: srcF > 0 }));
  parts.push(cxText(24, 108, srcF > 0 ? `${formatFreq(srcF, 4)} MHz` : '—', 'cx-sub-blue', 'start'));
  parts.push(cxText(24, 140, 'LSE', 'cx-cap', 'start'));
  parts.push(cxBox(24, 146, 86, 24, '32.768 kHz', { kind: 'ctrl', off: true }));
  if (srcF > 0) {
    parts.push(cxWire([[110, 77], [154, 77], [154, 86], [196, 86]], true));
    parts.push(cxArrow(196, 86, 'r', true));
  }

  /* ---------- PLL Source Mux ---------- */
  parts.push(cxMux(196, 62, 40, 106, 'PLL Source Mux', ['输入源', 'HSI', 'HSE'], 0, !cand));
  parts.push(cxWire([[236, 115], [278, 115]], activePll));
  parts.push(cxArrow(278, 115, 'r', activePll));

  /* ---------- DIVM1 ---------- */
  const preMul = cand && !cand.direct ? cand.preDiv * cand.m : 0;
  parts.push(cxBox(278, 100, 76, 30, preMul ? `/ ${divText(preMul)}` : '/ 1', {
    kind: 'ctrl', above: 'DIVM1', chev: true, off: offAll,
    below: cand && !cand.direct && cand.preDiv > 1 ? `preDiv ${cand.preDiv} × M ${cand.m}` : ''
  }));

  /* ---------- PLL1 模块 ---------- */
  const p1x = 380, p1y = 58, p1w = 330, p1h = 148;
  parts.push(cxWire([[354, 115], [372, 115]], activePll));
  const rows1 = [];
  if (cand && !cand.direct) {
    const mcoTapName = cmTapDivName(cand.tapKey);
    if (cpuIndependent) {
      rows1.push({ div: '自动', tap: 'DIVP1', freq: cpuVal, kind: 'cpu' });
    } else if (p.cpuFromVco) {
      rows1.push({ div: 'VCO', tap: 'PLL 输出', freq: cpuVal, kind: 'cpu' });
      rows1.push({ div: divText(cand.postDiv || 1), tap: '→ MCO', freq: `${formatFreq(cand.po, 4)} MHz`, kind: 'mco' });
    } else {
      const cpuTapSame = !p.cpuTapKey || cand.tapKey === p.cpuTapKey;
      if (!cpuTapSame && cpuVal !== '—') {
        const calc = cand.vco / parseFloat(cpuVal);
        const d = Number.isFinite(calc) && Math.abs(calc - Math.round(calc)) < 0.02 ? String(Math.round(calc)) : '自动';
        rows1.push({ div: d, tap: cmTapDivName(p.cpuTapKey), freq: cpuVal, kind: 'cpu' });
        rows1.push({ div: divText(cand.p), tap: mcoTapName, freq: `${formatFreq(cand.po, 4)} MHz`, kind: 'mco' });
      } else {
        rows1.push({ div: divText(cand.p), tap: mcoTapName, freq: `${formatFreq(cand.po, 4)} MHz`, kind: 'both' });
      }
    }
  } else if (cand && cand.direct) {
    rows1.push({ div: '—', tap: 'DIVP1', freq: '—', off: true });
  } else {
    rows1.push({ div: '—', tap: 'DIVP1', freq: '—', off: true });
  }
  const rowYs1 = rows1.length > 1 ? [94, 136] : [110];
  let sysOutX = null, sysOutY = null, mcoOutX = null, mcoOutY = null;
  let p1 = `<g class="cxg ${!offAll ? 'active' : ''} ${offAll ? 'off' : ''}">`;
  p1 += `<rect class="cx-pll" x="${p1x}" y="${p1y}" width="${p1w}" height="${p1h}" rx="2"/>`;
  p1 += cxText(p1x + 10, p1y + p1h - 9, 'PLL1', 'cx-pll-label', 'start');
  if (cand && !cand.direct) p1 += cxText(p1x + 12, p1y + p1h - 23, `VCO ${formatFreq(cand.vco, 3)} MHz`, 'cx-mini', 'start');
  rows1.forEach((r, i) => {
    const ry = rowYs1[i];
    if (i === 0) {
      const inRy = ry;
      p1 += cxWire([[372, 115], [372, inRy], [392, inRy]], !r.off);
      p1 += cxArrow(392, inRy, 'r', !r.off);
      p1 += cxBox(392, ry - 15, 76, 30, r.off ? '—' : `× ${cand.n}`, { kind: 'ctrl', chev: true, off: !!r.off });
      p1 += cxText(430, ry + 27, 'DIVN1', 'cx-mini', 'middle');
      p1 += cxWire([[468, ry], [486, ry]], !r.off);
      p1 += cxArrow(486, ry, 'r', !r.off);
    }
    p1 += cxBox(486, ry - 14, 64, 28, r.off ? '—' : `/ ${r.div}`, { kind: 'ctrl', chev: true, off: !!r.off });
    p1 += cxText(518, ry + 28, r.tap, 'cx-mini', 'middle');
    p1 += cxWire([[550, ry], [560, ry]], !r.off);
    p1 += cxArrow(560, ry, 'r', !r.off);
    p1 += cxBox(560, ry - 16, 94, 32, r.freq, { kind: 'out', active: !r.off });
    if (r.kind === 'cpu' || r.kind === 'both') { sysOutX = 654; sysOutY = ry; }
    if (r.kind === 'mco' || r.kind === 'both') { mcoOutX = 654; mcoOutY = ry; }
  });
  p1 += '</g>';
  parts.push(p1);

  /* ---------- PLL2 模块（H5 / H7 等） ---------- */
  if (hasPll2) {
    const p2x = 380, p2y = 234, p2w = 330, p2h = 128;
    const p2inY = 278;
    const pll2On = !!isPll2;
    parts.push(cxWire([[260, 115], [260, p2inY], [278, p2inY]], pll2On));
    parts.push(cxArrow(278, p2inY, 'r', pll2On));
    parts.push(cxBox(278, p2inY - 15, 76, 30, pll2On ? `/ ${divText(cand.preDiv * cand.m)}` : '—', {
      kind: 'ctrl', above: 'DIVM2', chev: true, off: !pll2On
    }));
    parts.push(cxWire([[354, p2inY], [372, p2inY], [372, p2inY], [392, p2inY]], pll2On));
    parts.push(cxArrow(392, p2inY, 'r', pll2On));
    let p2 = `<g class="cxg ${pll2On ? 'active' : ''} ${pll2On ? '' : 'off'}">`;
    p2 += `<rect class="cx-pll" x="${p2x}" y="${p2y}" width="${p2w}" height="${p2h}" rx="2"/>`;
    p2 += cxText(p2x + 10, p2y + p2h - 9, 'PLL2', 'cx-pll-label', 'start');
    if (pll2On) {
      p2 += cxBox(392, p2inY - 15, 76, 30, `× ${cand.n}`, { kind: 'ctrl', chev: true });
      p2 += cxText(430, p2inY + 27, 'DIVN2', 'cx-mini', 'middle');
      p2 += cxWire([[468, p2inY], [486, p2inY]], true);
      p2 += cxArrow(486, p2inY, 'r', true);
      p2 += cxBox(486, p2inY - 14, 64, 28, `/ ${divText(cand.p)}`, { kind: 'ctrl', chev: true });
      p2 += cxText(518, p2inY + 28, 'DIVP2', 'cx-mini', 'middle');
      p2 += cxWire([[550, p2inY], [560, p2inY]], true);
      p2 += cxArrow(560, p2inY, 'r', true);
      p2 += cxBox(560, p2inY - 16, 94, 32, `${formatFreq(cand.po, 4)} MHz`, { kind: 'out', active: true });
      p2 += cxText(p2x + 12, p2y + p2h - 23, `VCO ${formatFreq(cand.vco, 3)} MHz`, 'cx-mini', 'start');
      mcoOutX = 654; mcoOutY = p2inY;
    } else {
      p2 += cxBox(392, p2inY - 15, 76, 30, '—', { kind: 'ctrl', chev: true, off: true });
      p2 += cxText(430, p2inY + 27, 'DIVN2', 'cx-mini', 'middle');
      p2 += cxBox(486, p2inY - 14, 64, 28, '—', { kind: 'ctrl', chev: true, off: true });
      p2 += cxText(518, p2inY + 28, 'DIVP2', 'cx-mini', 'middle');
      p2 += cxBox(560, p2inY - 16, 94, 32, '—', { kind: 'out', off: true });
    }
    p2 += '</g>';
    parts.push(p2);
  }

  /* ---------- System Clock Mux ---------- */
  const sysMuxX = 748, sysMuxY = 64, sysMuxW = 40, sysMuxH = 110;
  const sysActive = !!(cand && !cand.direct);
  const sysSrcLabel = cand?.direct ? '输入源' : cpuTapLabel;
  parts.push(cxMux(sysMuxX, sysMuxY, sysMuxW, sysMuxH, 'System Clock Mux', [sysSrcLabel, 'HSI', 'HSE'], 0, !cand));
  if (sysOutX != null) {
    const cy0 = sysMuxY + 24;
    parts.push(cxWire([[sysOutX, sysOutY], [712, sysOutY], [712, cy0], [sysMuxX, cy0]], true));
    parts.push(cxArrow(sysMuxX, cy0, 'r', true));
  }

  /* ---------- SYSCLK → HPRE → CPU / HCLK / PPRE / PCLK ---------- */
  const sysBoxX = 834, sysBoxY = 104;
  parts.push(cxWire([[788, 119], [sysBoxX, 119]], !!cand));
  parts.push(cxArrow(sysBoxX, 119, 'r', !!cand));
  parts.push(cxBox(sysBoxX, sysBoxY, 68, 32, cpuNum, { kind: 'blue', above: 'SYSCLK (MHz)', active: !!cand }));
  parts.push(cxText(sysBoxX, sysBoxY + 47, cpuVal, 'cx-sub-blue', 'start'));
  parts.push(cxWire([[902, 119], [934, 119]], !!cand));
  parts.push(cxArrow(934, 119, 'r', !!cand));
  parts.push(cxBox(934, 105, 66, 28, `/ ${formatFreq(ahb, 3)}`, { kind: 'ctrl', above: 'HPRE 分频', chev: true }));

  const colX = 1112, colW = 112;
  const cpuBoxY = 64, hclkY = 124, ppreY = 182, pclkY = 236;
  parts.push(cxWire([[870, sysBoxY], [870, cpuBoxY + 16], [colX, cpuBoxY + 16]], !!cand));
  parts.push(cxArrow(colX, cpuBoxY + 16, 'r', !!cand));
  parts.push(cxBox(colX, cpuBoxY, colW, 32, cpuNum, { kind: 'blue', above: 'CPU 时钟 (MHz)', active: !!cand }));
  parts.push(cxWire([[1000, 119], [1054, 119], [1054, hclkY + 16], [colX, hclkY + 16]], !!cand));
  parts.push(cxArrow(colX, hclkY + 16, 'r', !!cand));
  parts.push(cxBox(colX, hclkY, colW, 32, sysBase > 0 ? formatFreq(sysBase / ahb, 3) : '—', { kind: 'out', above: 'HCLK (MHz)', active: !!cand }));
  parts.push(cxWire([[colX + colW / 2, hclkY + 32], [colX + colW / 2, ppreY]], !!cand));
  parts.push(cxArrow(colX + colW / 2, ppreY, 'd', !!cand));
  parts.push(cxBox(colX, ppreY, colW, 28, `/ ${formatFreq(apb, 3)}`, { kind: 'ctrl', above: 'PPRE 分频', chev: true }));
  parts.push(cxWire([[colX + colW / 2, ppreY + 28], [colX + colW / 2, pclkY]], !!cand));
  parts.push(cxArrow(colX + colW / 2, pclkY, 'd', !!cand));
  parts.push(cxBox(colX, pclkY, colW, 32, sysBase > 0 ? formatFreq(sysBase / ahb / apb, 3) : '—', { kind: 'out', above: 'PCLK (MHz)', active: !!cand }));

  /* ---------- MCO 输出支路 ---------- */
  const mcoX = 772, mcoW = 40, mcoH = 110;
  const mcoTapShort = cand && !cand.direct ? cand.tapLabel.split('（')[0].trim() : '';
  let mcoLabels = ['PLL 抽头', '输入源', 'SYSCLK'];
  let mcoActiveIdx = -1;
  if (cand && cand.direct) { mcoLabels = ['PLL 抽头', '输入源', 'SYSCLK']; mcoActiveIdx = 1; }
  else if (cand) { mcoLabels = [mcoTapShort, '输入源', 'SYSCLK']; mcoActiveIdx = 0; }
  parts.push(cxMux(mcoX, mcoY, mcoW, mcoH, 'MCO Clock Mux', mcoLabels, mcoActiveIdx, !cand));
  parts.push(cxText(20, mcoY + mcoH - 36, 'MCO 输出路径', 'cx-cap', 'start'));
  parts.push(cxText(20, mcoY + mcoH - 22, '高亮 = 当前方案', 'cx-mini', 'start'));

  const muxOutY = mcoY + 55;
  if (cand && cand.direct) {
    if (srcF > 0) {
      const cy = mcoY + (24 + 86) / 2;
      parts.push(cxWire([[110, 77], [154, 77], [154, cy], [mcoX, cy]], true));
      parts.push(cxArrow(mcoX, cy, 'r', true));
    }
  } else if (cand && mcoOutX != null) {
    const cy = mcoY + 24;
    parts.push(cxWire([[mcoOutX, mcoOutY], [682, mcoOutY], [682, cy], [mcoX, cy]], true));
    parts.push(cxArrow(mcoX, cy, 'r', true));
  }

  const muxR = mcoX + mcoW; // 812
  parts.push(cxWire([[muxR, muxOutY], [854, muxOutY]], !!cand));
  parts.push(cxArrow(854, muxOutY, 'r', !!cand));
  parts.push(cxBox(854, mcoY + 40, 78, 30, cand ? `/ ${divText(cand.k)}` : '—', {
    kind: 'ctrl', above: 'MCO Divider', chev: true, off: !cand
  }));
  parts.push(cxWire([[932, muxOutY], [964, muxOutY]], !!cand));
  parts.push(cxArrow(964, muxOutY, 'r', !!cand));
  parts.push(cxBox(964, mcoY + 38, 118, 34, cand ? `${formatFreq(cand.out, 6)} MHz` : '—', {
    kind: 'blue', above: `${pin.id} (MHz)`, below: `≤ ${pin.maxOut} MHz`, active: !!cand
  }));
  const load = treeLoadBox(cand);
  parts.push(cxWire([[1082, muxOutY], [1106, muxOutY]], !!cand));
  parts.push(cxArrow(1106, muxOutY, 'r', !!cand));
  parts.push(cxBox(1106, mcoY + 38, 118, 34, load.value, {
    kind: 'out', above: load.label, below: load.sub, active: !!cand, off: !cand
  }));

  svg.innerHTML = parts.join('');

  const meta = $('chainMeta');
  const note = $('chainNote');
  if (meta) {
    if (!cand) meta.textContent = '等待求解';
    else {
      let cpuInfo = '';
      if (cand.direct) cpuInfo = ' · 源直通';
      else if (cand.cpuTargetFreq != null) {
        cpuInfo = ` · CPU 要求 ${formatFreq(state.cpuTarget, 3)} MHz → 实际 ${formatFreq(cand.cpuTargetFreq, 3)} MHz` +
          (Math.abs(cand.cpuTargetPpm) < 0.05 ? ' ✓' : `（${signed(cand.cpuTargetPpm, 1)} ppm）`);
      } else if (cand.cpuFreq != null) cpuInfo = ` · CPU 主频潜力 ${formatFreq(cand.cpuFreq, 3)} MHz`;
      meta.textContent = `${cand.direct ? '源直通' : '经 PLL'} · ${pin.id}${cpuInfo}`;
    }
  }
  if (note) {
    if (!cand) note.textContent = '尚无方案：调整输入后点击“下一步：看看方案”。';
    else if (cand.direct) {
      note.textContent = `源直通：${formatFreq(srcF, 6)} MHz ÷ ${divText(cand.k)} = ${formatFreq(cand.out, 6)} MHz（MCO 引脚 ≤ ${pin.maxOut} MHz；蓝色高亮 = 当前选中方案）。`;
    } else {
      note.textContent = `公式：${formatFreq(srcF, 4)} MHz${cand.preDiv > 1 ? ' ÷ ' + cand.preDiv : ''} ÷ M ${cand.m} = ref ${formatFreq(cand.ref, 4)} MHz × N ${cand.n} = VCO ${formatFreq(cand.vco, 3)} MHz ÷ ${divText(cand.p)}${cand.postDiv > 1 ? ' ÷ ' + cand.postDiv : ''} = ${formatFreq(cand.po, 4)} MHz（${cand.tapLabel}）÷ MCO ${divText(cand.k)} = ${formatFreq(cand.out, 6)} MHz。`;
    }
  }
}

function selectedCandidate() {
  const res = state.result;
  if (!res || !res.candidates.length) return null;
  return res.candidates[state.selectedIndex] || res.candidates[0];
}

function configText() {
  const p = state.profile || findProfile($('mcu').value);
  const c = selectedCandidate();
  if (!c) return '';
  const pin = pinOfCandidate(p, c, state.pin || findPin(p, $('pin').value));
  const lines = [
    'STM32 MCO Solver 配置',
    `系列: ${p.group} / ${p.label}`,
    `MCO 引脚: ${pin.id}${pinAutoMode(p) ? '（自动优化选择）' : ''}`,
    `路径: ${c.direct ? '源直通' : '经 PLL'}`,
    `输入源频率: ${formatFreq(state.srcF, 6)} MHz`,
    `目标频率: ${formatFreq(state.target, 6)} MHz`,
    ...(cpuTargetActive() ? [`CPU 主频要求: ${formatFreq(state.cpuTarget, 6)} MHz`] : []),
    `约束: ${$('evenOnly').checked ? '仅 50% 占空比' : '不限制占空比'}`,
    `频率档位: ${accuracyTierInfo(c.ppm).label}（${accuracyTierInfo(c.ppm).desc}）`
  ];
  if (c.direct) {
    lines.push(`MCO 预分频: ÷${divText(c.k)}`, `MCO 输出: ${formatFreq(c.out, 6)} MHz`);
  } else {
    const cpuLine = cpuTargetActive()
      ? `CPU 主频（要求 ${formatFreq(state.cpuTarget, 6)} MHz）: ${c.cpuTargetFreq != null ? `${formatFreq(c.cpuTargetFreq, 6)} MHz（偏差 ${signed(c.cpuTargetPpm, 1)} ppm）` : '该配置下达不到'}${p.cpuMax ? `；芯片上限 ${p.cpuMax} MHz` : ''}`
      : `CPU 主频潜力: ${c.cpuFreq != null ? formatFreq(c.cpuFreq, 6) + ' MHz' : '—'}${p.cpuMax ? `（上限 ${p.cpuMax} MHz）` : ''}`;
    lines.push(
      `PLL 前置分频: ÷${c.preDiv}`,
      `PLLM: ${c.m}`,
      `PLL 参考输入 (ref): ${formatFreq(c.ref, 6)} MHz`,
      `PLLN: ${c.n}`,
      `VCO: ${formatFreq(c.vco, 6)} MHz (${c.band})`,
      `PLL 抽头: ${c.tapLabel}，PLL 分频 ÷${divText(c.p)}${c.postDiv > 1 ? `，固定后置 ÷${c.postDiv}` : ''}`,
      `PLL 输出: ${formatFreq(c.po, 6)} MHz`,
      `MCO 预分频: ÷${divText(c.k)}`,
      `MCO 输出: ${formatFreq(c.out, 6)} MHz`,
      cpuLine
    );
  }
  lines.push(`相对误差: ${signed(c.ppm, 2)} ppm`);
  lines.push(`占空比: ${dutyText(c.k)}`);
  if ($('adsCheck').checked) {
    const a = checkAds1230(c.out);
    lines.push(`ADS1230: ${formatFreq(a.dataRate, 4)} SPS，50Hz 偏移 ${signed(a.d50, 3)} Hz，60Hz 偏移 ${signed(a.d60, 3)} Hz，${a.pass ? '通过 ±1Hz' : '超出 ±1Hz'}`);
  }
  lines.push('注意: 仅 MCO 路径参数；落地前按对应型号 RM/DS 核对 AF 映射、GPIO 速度与完整时钟树。');
  return lines.join('\n');
}

async function copyConfig() {
  const txt = configText();
  if (!txt) return;
  const btns = [$('copyBtn'), $('copyMainBtn')].filter(Boolean);
  const olds = btns.map((b) => b.textContent);
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(txt);
    else {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    btns.forEach((b) => { b.textContent = '已复制 ✓'; });
    setTimeout(() => { btns.forEach((b, i) => { b.textContent = olds[i]; }); }, 1400);
  } catch (e) {
    btns.forEach((b) => { b.textContent = '复制失败'; });
    setTimeout(() => { btns.forEach((b, i) => { b.textContent = olds[i]; }); }, 1400);
  }
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCsv() {
  const res = state.result;
  if (!res || !res.candidates.length) return;
  const p = state.profile;
  const pin = state.pin;
  const header = [
    'profile', 'pin', 'path', 'preDiv', 'M', 'ref_MHz', 'band', 'N', 'VCO_MHz', 'cpuFreq_MHz',
    'cpuTarget_MHz', 'cpuTargetFreq_MHz', 'cpuTargetErr_ppm', 'tapKey', 'tapLabel',
    'pllDiv', 'postDiv', 'pllOut_MHz', 'mcoDiv', 'out_MHz', 'error_ppm', 'accuracy_tier', 'duty_ok', 'duty_note'
  ];
  const lines = [header.join(',')];
  for (const c of res.candidates) {
    lines.push([
      p.id, c.pinId || pin.id, c.direct ? 'direct' : 'pll', c.direct ? '' : c.preDiv, c.direct ? '' : c.m,
      c.direct ? '' : c.ref.toFixed(6), c.direct ? '' : c.band, c.direct ? '' : c.n,
      c.direct ? '' : c.vco.toFixed(6),
      c.direct || c.cpuFreq == null ? '' : c.cpuFreq.toFixed(6),
      cpuTargetActive() ? state.cpuTarget.toFixed(3) : '',
      c.cpuTargetFreq == null ? '' : c.cpuTargetFreq.toFixed(6),
      c.cpuTargetPpm == null ? '' : c.cpuTargetPpm.toFixed(3),
      c.tapKey, c.tapLabel, c.direct ? '' : c.p, c.direct ? '' : c.postDiv,
      c.direct ? '' : c.po.toFixed(6), c.k, c.out.toFixed(8), c.ppm.toFixed(3),
      accuracyTierInfo(c.ppm).label,
      c.dutyOk ? '1' : '0', dutyText(c.k)
    ].map(csvEscape).join(','));
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mco-${p.id}-${pinAutoMode(p) ? 'auto' : pin.id}-${formatFreq(state.target, 4)}MHz.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function bindEvents() {
  $('mcu').addEventListener('change', () => {
    state.profileId = $('mcu').value;
    state.tapKey = 'auto';
    fillPins($('pin').value);
    invalidateChoice();
    syncUi();
    solve();
  });
  $('pin').addEventListener('change', () => {
    state.pinId = $('pin').value;
    state.tapKey = 'auto';
    invalidateChoice();
    syncUi();
    solve();
  });
  $('path').addEventListener('change', () => {
    state.path = $('path').value;
    state.tapKey = 'auto';
    invalidateChoice();
    syncUi();
    solve();
  });
  $('pllTap').addEventListener('change', () => {
    state.tapKey = $('pllTap').value;
    invalidateChoice();
    solve();
  });
  $('evenOnly').addEventListener('change', () => {
    invalidateChoice();
    solve();
  });
  $('adsCheck').addEventListener('change', () => {
    invalidateChoice();
    solve();
  });

  for (const id of ['src', 'ftarget', 'sysclk', 'ahbdiv', 'apbdiv', 'cvcoMin', 'cvcoMax']) {
    $(id).addEventListener('input', () => {
      if (id === 'ftarget') markCustomPresetIfNeeded();
      updatePickedSummary();
      invalidateChoice();
      clearTimeout(solveTimer);
      solveTimer = setTimeout(solve, 120);
    });
  }

  if ($('cpuTarget')) {
    $('cpuTarget').addEventListener('input', () => {
      updateRequirementSummary();
      invalidateChoice();
      clearTimeout(solveTimer);
      solveTimer = setTimeout(solve, 220);
    });
  }
  for (const btn of document.querySelectorAll('#cpuModeRow .req-choice')) {
    btn.addEventListener('click', () => setCpuMode(btn.dataset.cpuMode));
  }

  if ($('boardNextBtn')) {
    $('boardNextBtn').addEventListener('click', () => {
      const p = findProfile($('mcu').value);
      const pin = findPin(p, $('pin').value);
      const srcF = parseFloat($('src').value);
      const err = $('step2Error');
      const fail = (msg) => {
        if (err) { err.hidden = false; err.textContent = msg; }
      };
      if (!(srcF > 0)) return fail('请先填写大于 0 的时钟源频率。');
      if (currentPath() === 'pll' && !p.pll) return fail('该系列没有 PLL，请选择“源直通”。');
      if (err) { err.hidden = true; err.textContent = ''; }
      state.profile = p;
      state.pin = pin;
      state.srcF = srcF;
      state.choiceConfirmed = false;
      state.maxStep = 2;
      updateRequirementSummary();
      setStep(3);
      if (state.preset === 'custom' && $('ftarget')) {
        $('ftarget').focus();
        if ($('ftarget').select) $('ftarget').select();
      }
    });
  }

  $('solveBtn').addEventListener('click', () => {
    state.maxStep = Math.max(state.maxStep, 3);
    clearTimeout(solveTimer);
    const ok = solve();
    if (ok) {
      setStep(4);
    }
  });
  if ($('backToPurposeBtn')) $('backToPurposeBtn').addEventListener('click', () => setStep(1));
  if ($('backToBoardBtn')) $('backToBoardBtn').addEventListener('click', () => setStep(2));
  if ($('backToReqBtn')) $('backToReqBtn').addEventListener('click', () => setStep(3));
  if ($('backToChoicesBtn')) $('backToChoicesBtn').addEventListener('click', () => setStep(4));
  if ($('copyBtn')) $('copyBtn').addEventListener('click', copyConfig);
  if ($('copyMainBtn')) $('copyMainBtn').addEventListener('click', copyConfig);
  $('csvBtn').addEventListener('click', exportCsv);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
