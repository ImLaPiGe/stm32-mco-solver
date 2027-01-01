/*
 * STM32 MCO clock profile database.
 *
 * Every profile models ONLY the clock path from the selected PLL input / direct
 * source to the MCO pin.  Parameters were checked against ST reference manuals,
 * datasheets, and ST's official CMSIS / HAL headers (see docs/VERIFICATION.md).
 *
 * Model:
 *   input      = src / preDiv                 (preDiv: legacy /2 or PREDIV when applicable)
 *   ref        = input / M                    (PLL reference, must be inside refMin..refMax)
 *   VCO        = ref * N                      (must be inside one of pll.bands)
 *   pllOut     = VCO / tapDiv / postDiv       (postDiv is a fixed post-PLL divider, e.g. F1 PLL/2)
 *   MCO output = pllOut / mcoDiv
 *
 * Each MCO pin owns its own mcoDiv set, maxOut, and the list of PLL taps that
 * can actually be selected by that pin's MCO mux.
 */

export const seq = (a, b) => {
  const out = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
};

export const POW2_128 = [1, 2, 4, 8, 16, 32, 64, 128];
export const POW2_1024 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];
export const POW2_16 = [1, 2, 4, 8, 16];
export const P2468 = [2, 4, 6, 8];
export const SEQ15 = seq(1, 15);
export const SEQ128 = seq(1, 128);

export const evenRange = (a, b) => {
  const out = [];
  const start = a % 2 === 0 ? a : a + 1;
  for (let i = start; i <= b; i += 2) out.push(i);
  return out;
};

const MCO1_PA8 = (div, pllSources, maxOut, directNote = 'HSI / HSE / LSE 等') => ({
  id: 'MCO1',
  label: 'MCO1',
  div,
  maxOut,
  directNote,
  pllSources
});

const onePin = (div, pllSources, maxOut, directNote) => [
  MCO1_PA8(div, pllSources, maxOut, directNote)
];

export const PROFILES = [
  {
    id: 'f103',
    group: 'STM32F1',
    label: 'F100 / F102 / F103 / F105 / F107',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 24,
      mMin: 1,
      mMax: 1,
      nMin: 2,
      nMax: 16,
      preDiv: [1, 2],
      bands: [{ name: 'PLL', lo: 16, hi: 72 }],
      preferRef: 1
    },
    pins: onePin(
      [1],
      [{ key: 'pll', label: 'PLLCLK ÷2（固定）', tap: 'P', div: [1], postDiv: 2, outMax: 72 }],
      50,
      'HSI / HSE / PLLCLK÷2（无 MCO 预分频）'
    ),
    note: '经 PLL 无 DIVM/DIVN/DIVP：PLL 输入可选 HSE 或 HSE÷2（HSI÷2 同样落到 4 MHz），倍频 ×2…×16；PLL 输出 ≤72 MHz，MCO 选 PLL 时固定再 ÷2，MCO 无预分频。',
    sources: ['RM0008 §7.3 RCC / Clock tree', 'RM0008 §7.3.2 RCC_CFGR MCO']
  },

  {
    id: 'f4',
    group: 'STM32F4',
    label: 'F405 / F407 / F415 / F417 / F427 / F437 / F439',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 2,
      mMin: 2,
      mMax: 63,
      nMin: 50,
      nMax: 432,
      bands: [{ name: 'VCO', lo: 100, hi: 432 }],
      preferRef: 2
    },
    pins: [
      MCO1_PA8([1, 2, 3, 4, 5],
        [{ key: 'pll', label: 'PLLCLK（PLLP）', tap: 'P', div: P2468, outMax: 180 }],
        100, 'HSI / LSE / HSE'),
      {
        id: 'MCO2', label: 'MCO2', div: [1, 2, 3, 4, 5], maxOut: 100,
        directNote: 'SYSCLK / HSE（PLLI2S 未建模）',
        pllSources: [{ key: 'pll', label: 'PLLCLK（PLLP）', tap: 'P', div: P2468, outMax: 180 }]
      }
    ],
    note: 'MCO1/MCO2 预分频都只有 /1…/5（不是 6.33/7.75/16）；PLLP 只能为 2/4/6/8；VCO 输入推荐 2 MHz（1–2 MHz 合法）；VCO 100–432 MHz。',
    sources: ['RM0090 §7.3.2 PLLCFGR / RCC_CFGR', 'STM32F4 HAL stm32f4xx_hal_rcc.h']
  },

  {
    id: 'f411',
    group: 'STM32F4',
    label: 'F401 / F411 / F412 / F413 / F423',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 2,
      mMin: 2,
      mMax: 63,
      nMin: 50,
      nMax: 432,
      bands: [{ name: 'VCO', lo: 100, hi: 432 }],
      preferRef: 2
    },
    pins: [
      MCO1_PA8([1, 2, 3, 4, 5],
        [{ key: 'pll', label: 'PLLCLK（PLLP）', tap: 'P', div: P2468, outMax: 100 }],
        100, 'HSI / LSE / HSE'),
      {
        id: 'MCO2', label: 'MCO2', div: [1, 2, 3, 4, 5], maxOut: 100,
        directNote: 'SYSCLK / HSE',
        pllSources: [{ key: 'pll', label: 'PLLCLK（PLLP）', tap: 'P', div: P2468, outMax: 100 }]
      }
    ],
    note: '结构与 F4 相同，PLL 输出上限按 100 MHz 档处理（F401/F411 等具体子型号频率上限不同，详见对应 DS）。',
    sources: ['RM0383 / RM0402', 'STM32F4 HAL stm32f4xx_hal_rcc.h']
  },

  {
    id: 'f7',
    group: 'STM32F7',
    label: 'F746 / F767 / F750 / F756 / F769 / F779',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 2,
      mMin: 2,
      mMax: 63,
      nMin: 50,
      nMax: 432,
      bands: [{ name: 'VCO', lo: 100, hi: 432 }],
      preferRef: 2
    },
    pins: [
      MCO1_PA8([1, 2, 3, 4, 5],
        [{ key: 'pll', label: 'PLLCLK（PLLP）', tap: 'P', div: P2468, outMax: 216 }],
        100, 'HSI / LSE / HSE'),
      {
        id: 'MCO2', label: 'MCO2', div: [1, 2, 3, 4, 5], maxOut: 100,
        directNote: 'SYSCLK / HSE',
        pllSources: [{ key: 'pll', label: 'PLLCLK（PLLP）', tap: 'P', div: P2468, outMax: 216 }]
      }
    ],
    note: 'PLL 结构与 F4 相同；MCO1/MCO2 分频只有 /1…/5；PLL 输出 ≤216 MHz，MCO ≤100 MHz。',
    sources: ['RM0385 §8.3.2 PLLCFGR / RCC_CFGR', 'STM32F7 HAL stm32f7xx_hal_rcc.h']
  },

  {
    id: 'l4',
    group: 'STM32L4',
    label: 'L41x / L42x / L43x / L44x / L45x / L46x / L47x / L48x',
    confidence: 'verified',
    pll: {
      refMin: 4,
      refMax: 16,
      mMin: 1,
      mMax: 8,
      nMin: 8,
      nMax: 86,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [{ key: 'pll', label: 'PLLCLK（PLLR）', tap: 'R', div: P2468, outMax: 80 }],
      80,
      'MSI / HSI16 / HSE / SYSCLK 等'
    ),
    note: 'MCO 只有 MCO1；MCO 源 “Main PLL clock” 是主 PLL 的 R 输出（PLLRCLK），PLLR 只有 /2,/4,/6,/8；MCO 预分频只有 /1,/2,/4,/8,/16（没有 /32…/128）。',
    sources: ['RM0351 §6.3.2 PLLCFGR / RCC_CFGR', 'STM32L4 HAL stm32l4xx_hal_rcc.h']
  },

  {
    id: 'l4p',
    group: 'STM32L4+',
    label: 'L4R / L4S / L496 / L497 / L4A6 等 L4+',
    confidence: 'verified',
    pll: {
      refMin: 4,
      refMax: 16,
      mMin: 1,
      mMax: 8,
      nMin: 8,
      nMax: 86,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [{ key: 'pll', label: 'PLLCLK（PLLR）', tap: 'R', div: P2468, outMax: 120 }],
      120,
      'MSI / HSI16 / HSE / HSI48 / SYSCLK 等'
    ),
    note: 'L4+ 主频上限 120 MHz；MCO 仍只有 MCO1，MCO 分频只有 /1,/2,/4,/8,/16；PLLR 为 /2,/4,/6,/8。',
    sources: ['RM0432 / RM0351', 'STM32L4 HAL stm32l4xx_hal_rcc.h']
  },

  {
    id: 'l5',
    group: 'STM32L5',
    label: 'L552 / L562',
    confidence: 'verified',
    pll: {
      refMin: 4,
      refMax: 16,
      mMin: 1,
      mMax: 16,
      nMin: 8,
      nMax: 86,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [{ key: 'pll', label: 'PLLCLK（PLLR）', tap: 'R', div: P2468, outMax: 110 }],
      110,
      'MSI / HSI16 / HSE / SYSCLK 等'
    ),
    note: 'L5 有单个 MCO1；PLLM 为 4 bit（1–16）；PLLR 2 bit（/2,/4,/6,/8）；MCO 分频 1/2/4/8/16；输出上限按 110 MHz。',
    sources: ['RM0438 §7.3.2 PLLCFGR', 'STM32L5 HAL stm32l5xx_hal_rcc.h']
  },

  {
    id: 'g0',
    group: 'STM32G0',
    label: 'G030 / G031 / G041 / G051 / G061 / G070 / G071 / G081',
    confidence: 'verified',
    pll: {
      refMin: 2.66,
      refMax: 16,
      mMin: 1,
      mMax: 8,
      nMin: 8,
      nMax: 86,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      POW2_128,
      [{ key: 'pll', label: 'PLLRCLK', tap: 'R', div: seq(2, 8), outMax: 64 }],
      64,
      'SYSCLK / HSI16 / HSI48 / HSE 等'
    ),
    note: 'G0x0/G0x1 等单 MCO 型号：MCO 源 PLL 只有 PLLRCLK；MCOPRE 为 3 bit（/1…/128）；PLLR 只有 /2,/4,/6,/8；SYSCLK 上限 64 MHz。',
    sources: ['RM0444 §5.2.4 PLL / §5.2.15 Clock-out', 'STM32G0 HAL stm32g0xx_hal_rcc.h']
  },

  {
    id: 'g0b',
    group: 'STM32G0',
    label: 'G0B1 / G0B0 / G0C1',
    confidence: 'verified',
    pll: {
      refMin: 2.66,
      refMax: 16,
      mMin: 1,
      mMax: 8,
      nMin: 8,
      nMax: 86,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(POW2_1024, [
        { key: 'pllr', label: 'PLLRCLK', tap: 'R', div: seq(2, 8), outMax: 64 },
        { key: 'pllp', label: 'PLLPCLK', tap: 'P', div: seq(2, 32), outMax: 122 },
        { key: 'pllq', label: 'PLLQCLK', tap: 'Q', div: seq(2, 8), outMax: 128 }
      ], 64, 'SYSCLK / HSI16 / HSI48 / HSE 等'),
      {
        id: 'MCO2', label: 'MCO2', div: POW2_1024, maxOut: 64,
        directNote: 'SYSCLK / HSI16 / HSI48 / HSE 等',
        pllSources: [
          { key: 'pllr', label: 'PLLRCLK', tap: 'R', div: seq(2, 8), outMax: 64 },
          { key: 'pllp', label: 'PLLPCLK', tap: 'P', div: seq(2, 32), outMax: 122 },
          { key: 'pllq', label: 'PLLQCLK', tap: 'Q', div: seq(2, 8), outMax: 128 }
        ]
      }
    ],
    note: 'G0B1/G0C1 有 MCO1 与 MCO2，MCO 源可选 PLLRCLK / PLLPCLK / PLLQCLK；MCOPRE/MCO2PRE 为 4 bit（/1…/1024）；PLLP 2–32、Q/R 2–8。MCO 引脚最终输出受 IO 上限约束，本表保守取 64 MHz。',
    sources: ['RM0444 §5.4.3 RCC_CFGR', 'STM32G0B1 CMSIS stm32g0b1xx.h', 'STM32G0 HAL stm32g0xx_hal_rcc.h']
  },

  {
    id: 'g4',
    group: 'STM32G4',
    label: 'G431 / G441 / G471 / G474 / G484 / G491 / G4A1',
    confidence: 'verified',
    pll: {
      refMin: 2.66,
      refMax: 16,
      mMin: 1,
      mMax: 16,
      nMin: 8,
      nMax: 127,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [{ key: 'pll', label: 'PLLCLK（PLLR）', tap: 'R', div: P2468, outMax: 170 }],
      170,
      'SYSCLK / HSI16 / HSI48 / HSE 等'
    ),
    note: 'G4 只有单个 MCO；MCO 源 Main PLL clock 即 PLLRCLK，PLLR 只有 /2,/4,/6,/8；MCO 预分频只有 /1,/2,/4,/8,/16；M 1–16、N 8–127、VCO 64–344 MHz。',
    sources: ['RM0440 §7.2.15 Clock-out / RCC_CFGR', 'STM32G4 CMSIS stm32g474xx.h']
  },

  {
    id: 'wb',
    group: 'STM32WB',
    label: 'WB55 / WB35 / WB15 / WB5x',
    confidence: 'verified',
    pll: {
      refMin: 2.66,
      refMax: 16,
      mMin: 1,
      mMax: 8,
      nMin: 6,
      nMax: 127,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [{ key: 'pll', label: 'PLLCLK（PLLR）', tap: 'R', div: seq(2, 8), outMax: 64 }],
      64,
      'SYSCLK / MSI / HSI / HSE / HSI48 等'
    ),
    note: 'WB 只有单个 MCO；MCO 源 Main PLL 是 PLLRCLK；PLLR 只有 /2,/4,/6,/8；MCO 分频只有 /1,/2,/4,/8,/16；SYSCLK 上限 64 MHz。',
    sources: ['RM0434 RCC / Clock-out', 'STM32WB HAL stm32wbxx_hal_rcc.h']
  },

  {
    id: 'wl',
    group: 'STM32WL',
    label: 'WL55 / WL54 / WLE5 / WL5x',
    confidence: 'verified',
    pll: {
      refMin: 2.66,
      refMax: 16,
      mMin: 1,
      mMax: 8,
      nMin: 6,
      nMax: 127,
      bands: [{ name: 'VCO', lo: 64, hi: 344 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [
        { key: 'pllr', label: 'PLLRCLK（Main PLL）', tap: 'R', div: seq(2, 8), outMax: 48 },
        { key: 'pllp', label: 'PLLPCLK', tap: 'P', div: seq(2, 32), outMax: 48 },
        { key: 'pllq', label: 'PLLQCLK', tap: 'Q', div: seq(2, 8), outMax: 48 }
      ],
      48,
      'SYSCLK / MSI / HSI / HSE 等'
    ),
    note: 'WL 只有单个 MCO，但 MCO 多路器可选 PLLRCLK / PLLPCLK / PLLQCLK；MCO 分频只有 /1,/2,/4,/8,/16；最高工作频率 48 MHz。',
    sources: ['RM0453 RCC / Clock-out', 'STM32WL HAL stm32wlxx_hal_rcc.h', 'STM32WL CMSIS stm32wl55xx.h']
  },

  {
    id: 'h5',
    group: 'STM32H5',
    label: 'H503 / H523 / H533 / H562 / H563 / H573',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 16,
      mMin: 1,
      mMax: 63,
      nMin: 4,
      nMax: 512,
      bands: [
        { name: 'VCOL', lo: 150, hi: 420, refLo: 1, refHi: 2 },
        { name: 'VCOH', lo: 192, hi: 836, refLo: 2, refHi: 16 }
      ],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(SEQ15, [
        { key: 'pll1q', label: 'PLL1Q', tap: 'Q', div: SEQ128, outMax: 250 }
      ], 100, 'HSI / LSE / HSE / HSI48 / CSI'),
      {
        id: 'MCO2', label: 'MCO2', div: SEQ15, maxOut: 100,
        directNote: 'SYSCLK / HSE / CSI / LSI',
        pllSources: [
          { key: 'pll1p', label: 'PLL1P', tap: 'P', div: seq(2, 128), outMax: 250 },
          { key: 'pll2p', label: 'PLL2P', tap: 'P', div: seq(1, 128), outMax: 250 }
        ]
      }
    ],
    note: 'MCO1 的 PLL 源是 PLL1Q（任意 1–128），不是 PLLP；MCO2 可选 PLL1P（2–128，不要求偶数）或 PLL2P；MCO 预分频 1–15；PLL 输出上限按 250 MHz，VCO 双档 150–420 / 192–836。',
    sources: ['RM0481 §9.3 RCC / Clock-out', 'STM32H5 HAL stm32h5xx_hal_rcc.h']
  },

  {
    id: 'h743',
    group: 'STM32H7',
    label: 'H742 / H743 / H753 / H750（RM0433 VCOH 836）',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 16,
      mMin: 1,
      mMax: 63,
      nMin: 4,
      nMax: 512,
      bands: [
        { name: 'VCOL', lo: 150, hi: 420, refLo: 1, refHi: 2 },
        { name: 'VCOH', lo: 192, hi: 836, refLo: 2, refHi: 16 }
      ],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(SEQ15, [
        { key: 'pll1q', label: 'PLL1Q', tap: 'Q', div: SEQ128, outMax: 480 }
      ], 100, 'HSI / LSE / HSE / HSI48'),
      {
        id: 'MCO2', label: 'MCO2', div: SEQ15, maxOut: 100,
        directNote: 'SYSCLK / HSE',
        pllSources: [
          { key: 'pll1p', label: 'PLL1P', tap: 'P', div: evenRange(2, 128), outMax: 480 },
          { key: 'pll2p', label: 'PLL2P', tap: 'P', div: seq(1, 128), outMax: 480 }
        ]
      }
    ],
    note: 'H7 的 MCO1 PLL 源是 PLL1Q（1–128），不是 PLL1P；MCO2 可选 PLL1P（PLL1 的 P 必须偶数 2–128）或 PLL2P（PLL2 的 P 不要求偶数）；MCO 预分频 1–15；PLL 输出按 480 MHz 档，MCO ≤100 MHz。',
    sources: ['RM0433 §8.5.5 PLL1/PLL2/PLL3 / RCC_CFGR', 'DS12110 Rev 10', 'STM32H7 HAL stm32h7xx_hal_rcc.h']
  },

  {
    id: 'h743_960',
    group: 'STM32H7',
    label: 'H743 / H750（DS12110 VCOH 960）',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 16,
      mMin: 1,
      mMax: 63,
      nMin: 4,
      nMax: 512,
      bands: [
        { name: 'VCOL', lo: 150, hi: 420, refLo: 1, refHi: 2 },
        { name: 'VCOH', lo: 192, hi: 960, refLo: 2, refHi: 16 }
      ],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(SEQ15, [
        { key: 'pll1q', label: 'PLL1Q', tap: 'Q', div: SEQ128, outMax: 480 }
      ], 100, 'HSI / LSE / HSE / HSI48'),
      {
        id: 'MCO2', label: 'MCO2', div: SEQ15, maxOut: 100,
        directNote: 'SYSCLK / HSE',
        pllSources: [
          { key: 'pll1p', label: 'PLL1P', tap: 'P', div: evenRange(2, 128), outMax: 480 },
          { key: 'pll2p', label: 'PLL2P', tap: 'P', div: seq(1, 128), outMax: 480 }
        ]
      }
    ],
    note: '与 h743 的唯一差别：VCOH 上限按 DS12110 Rev 10 的 192–960 MHz（480 MHz SYSCLK 需要 VCO 960，RM0433 旧版写 836，ST 社区确认文档冲突）；仍受 PLL 输出 480 MHz 与 MCO ≤100 MHz 约束。',
    sources: ['DS12110 Rev 10 Table 147 (fvco_out 192–960 MHz)', 'RM0433 §8.5.5', 'ST Community: H743 VCO 836/960 discrepancy']
  },

  {
    id: 'h723',
    group: 'STM32H7',
    label: 'H723 / H725 / H730 / H733 / H735',
    confidence: 'verified',
    pll: {
      refMin: 1,
      refMax: 16,
      mMin: 1,
      mMax: 63,
      nMin: 4,
      nMax: 512,
      bands: [
        { name: 'VCOL', lo: 150, hi: 420, refLo: 1, refHi: 2 },
        { name: 'VCOH', lo: 192, hi: 836, refLo: 2, refHi: 16 }
      ],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(SEQ15, [
        { key: 'pll1q', label: 'PLL1Q', tap: 'Q', div: SEQ128, outMax: 550 }
      ], 100, 'HSI / LSE / HSE / HSI48'),
      {
        id: 'MCO2', label: 'MCO2', div: SEQ15, maxOut: 100,
        directNote: 'SYSCLK / HSE',
        pllSources: [
          { key: 'pll1p', label: 'PLL1P', tap: 'P', div: [1, ...evenRange(2, 128)], outMax: 550 },
          { key: 'pll2p', label: 'PLL2P', tap: 'P', div: seq(1, 128), outMax: 550 }
        ]
      }
    ],
    note: 'RM0460 允许 PLL1 DIVP = 1（以及 2–128 的偶数）；MCO1 用 PLL1Q，MCO2 可用 PLL1P / PLL2P；MCO 预分频 1–15；PLL 输出上限 550 MHz。',
    sources: ['RM0460 §9.3 RCC / PLL', 'STM32H7 HAL stm32h7xx_hal_rcc.h']
  },

  {
    id: 'h7rs',
    group: 'STM32H7',
    label: 'H7R / H7S（RM0477）',
    confidence: 'check',
    pll: {
      refMin: 1,
      refMax: 16,
      mMin: 1,
      mMax: 63,
      nMin: 4,
      nMax: 512,
      bands: [
        { name: 'VCOL', lo: 150, hi: 420, refLo: 1, refHi: 2 },
        { name: 'VCOH', lo: 192, hi: 836, refLo: 2, refHi: 16 }
      ],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(SEQ15, [
        { key: 'pll1q', label: 'PLL1Q', tap: 'Q', div: SEQ128, outMax: 550 }
      ], 100, 'HSI / LSE / HSE / HSI48'),
      {
        id: 'MCO2', label: 'MCO2', div: SEQ15, maxOut: 100,
        directNote: 'SYSCLK / HSE',
        pllSources: [
          { key: 'pll1p', label: 'PLL1P', tap: 'P', div: evenRange(2, 128), outMax: 550 },
          { key: 'pll2p', label: 'PLL2P', tap: 'P', div: seq(1, 128), outMax: 550 }
        ]
      }
    ],
    note: 'RM0477 的 H7R/S 沿用 MCO1=PLL1Q、MCO2=PLL1P/PLL2P 结构；MCO 预分频 1–15。部分 PLL 频率上限需按具体 H7R/S 数据手册与电压等级复核。',
    sources: ['RM0477 §7.5.5 RCC / MCO', 'RM0477 Clock-out capability']
  },

  {
    id: 'u5',
    group: 'STM32U5',
    label: 'U535 / U545 / U575 / U585 / U59x / U5Fx',
    confidence: 'verified',
    pll: {
      refMin: 4,
      refMax: 16,
      mMin: 1,
      mMax: 16,
      nMin: 4,
      nMax: 512,
      bands: [{ name: 'VCO', lo: 128, hi: 544 }],
      preferRef: 4
    },
    pins: onePin(
      [1, 2, 4, 8, 16],
      [{ key: 'pll1r', label: 'PLL1CLK（PLL1R）', tap: 'R', div: SEQ128, outMax: 208 }],
      100,
      'SYSCLK / MSIS / HSI16 / HSE / HSI48 / MSIK / LSE / LSI'
    ),
    note: 'U5 只有单个 MCO；MCO 预分频仅 /1,/2,/4,/8,/16；PLL 输入 4–16 MHz、VCO 128–544 MHz、M 1–16、N 4–512、P/Q/R 1–128。PLL 输出上限按电压范围 1 的 208 MHz；MCO 上限按 100 MHz 保守处理。',
    sources: ['RM0456 §11.4.6 PLL / RCC_CFGR1 MCO', 'ST training: STM32U5 Reset and clock controller (PLL outputs 208 MHz in range 1)', 'STM32U5 HAL stm32u5xx_hal_rcc.h']
  },

  {
    id: 'c0',
    group: 'STM32C0',
    label: 'C011 / C031 / C051 / C071 / C091',
    confidence: 'verified',
    pll: null,
    pins: [
      MCO1_PA8(POW2_128, [], 48, 'SYSCLK / HSI48 / HSI / HSE / LSI / LSE'),
      {
        id: 'MCO2', label: 'MCO2', div: POW2_128, maxOut: 48,
        directNote: 'SYSCLK / HSI48 / HSI / HSE / LSI / LSE',
        pllSources: []
      }
    ],
    note: 'STM32C0 没有 PLL，MCO1/MCO2 只能直通时钟源后经 MCOPRE 分频；MCOPRE/MCO2PRE 为 3 bit（/1…/128）；最高 48 MHz。',
    sources: ['STM32C0 HAL stm32c0xx_hal_rcc.h', 'STM32C031 CMSIS stm32c031xx.h']
  },

  {
    id: 'custom',
    group: '自定义',
    label: '自定义（按手册填写）',
    confidence: 'custom',
    pll: {
      refMin: 1,
      refMax: 16,
      mMin: 1,
      mMax: 63,
      nMin: 4,
      nMax: 512,
      bands: [{ name: 'VCO', lo: 192, hi: 836 }],
      preferRef: 4
    },
    pins: [
      MCO1_PA8(SEQ15, [
        { key: 'pll', label: '自定义 PLL tap', tap: 'P', div: seq(2, 128), parityEven: true, outMax: 1000 }
      ], 100, '用户自定义'),
      {
        id: 'MCO2', label: 'MCO2', div: SEQ15, maxOut: 100,
        directNote: '用户自定义',
        pllSources: [
          { key: 'pll', label: '自定义 PLL tap', tap: 'P', div: seq(2, 128), parityEven: true, outMax: 1000 }
        ]
      }
    ],
    note: '自定义档：仅 MCO1/MCO2 各一路；页面上的 VCO 上下限会覆盖 bands；M/N/MCO 分频取通用上限，具体按 RM 手动调整。',
    sources: ['用户输入']
  }
];

// 各系列最高 CPU 主频（SYSCLK）上限与 CPU 时钟抽头说明：用于在 MCO 误差相同的方案中优先展示 CPU 主频潜力更高的方案。
// 未列出的自定义档没有可靠上限，保持 null 不参与 CPU 排序。
const CPU_INFO = {
  f103: { max: 72, fromVco: true }, // F1 SYSCLK=PLLCLK；MCO 输出为 PLLCLK/2，故 CPU 主频取 VCO
  f4: { max: 168 }, // 保守取组内 F405/407 等的 168 MHz；F427/437/439 等 180 MHz 料号请按具体数据手册核对
  f411: { max: 100 },
  f7: { max: 216 },
  l4: { max: 80 },
  l4p: { max: 120 },
  l5: { max: 110 },
  g0: { max: 64 },
  g0b: { max: 64, tapKey: 'pllr' }, // PLLR 独立抽头提供 CPU 时钟
  g4: { max: 170 },
  wb: { max: 64 },
  wl: { max: 48, tapKey: 'pllr' },
  h5: { max: 250, tapKey: 'pll1p' }, // H5 SYSCLK 取 PLL1P
  h743: { max: 480, tapKey: 'pll1p' }, // H7 SYSCLK 取 PLL1P
  h743_960: { max: 480, tapKey: 'pll1p' },
  h723: { max: 550, tapKey: 'pll1p' },
  h7rs: { max: 550, tapKey: 'pll1p' },
  u5: { max: 160 }, // U5 SYSCLK 取 PLL1R，MCO1 同源 PLL1R
  c0: { max: 48 }
};
for (const p of PROFILES) {
  const c = CPU_INFO[p.id];
  if (c) {
    p.cpuMax = c.max;
    if (c.tapKey) p.cpuTapKey = c.tapKey;
    if (c.fromVco) p.cpuFromVco = true;
  }
}

export function findProfile(id) {
  return PROFILES.find((p) => p.id === id) || PROFILES[0];
}

export function findPin(profile, pinId) {
  if (!profile || !profile.pins || !profile.pins.length) return null;
  return profile.pins.find((p) => p.id === pinId) || profile.pins[0];
}
