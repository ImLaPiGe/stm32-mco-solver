# 资料核对记录（VERIFICATION）

本项目把芯片约束集中到 `src/profiles.js`，本文件记录每类参数的依据与尚未完全确认的边界。核对方法：

1. 对照 ST 官方 **HAL RCC 头文件** 与 **CMSIS device 头文件**：解析 PLL 分频合法值、MCO 预分频宏（`RCC_MCODIV_*` / `RCC_MCOPRE_*`）、MCO 时钟源选择宏。
2. 对照 ST **参考手册（RM）** 与 **数据手册（DS）**：PLL 参考输入范围、VCO 频段、PLL 输出与 MCO 引脚的频率上限、MCO 抽头选择。
3. 把整理结果写成 `profiles` 静态数据，并用 `tests/solver.test.mjs` 固化关键回归（尤其是 v8 犯过的错误）。

ST 官方 HAL 头文件仓库（均为 `STMicroelectronics/stm32<family>xx-hal-driver` 的 `Inc/stm32<family>xx_hal_rcc.h`）：

- `stm32f1xx-hal-driver`、`stm32f4xx-hal-driver`、`stm32f7xx-hal-driver`
- `stm32l4xx-hal-driver`、`stm32l5xx-hal-driver`
- `stm32g0xx-hal-driver`、`stm32g4xx-hal-driver`
- `stm32wbxx-hal-driver`、`stm32wlxx-hal-driver`
- `stm32h5xx-hal-driver`、`stm32h7xx-hal-driver`
- `stm32u5xx-hal-driver`、`stm32c0xx-hal-driver`

CMSIS 头文件示例：`STMicroelectronics/cmsis-device-g0` 的 `Include/stm32g0b1xx.h`（用于确认 G0B1 的 MCOPRE 字段宽度）。

## 1. 关键修正（相对旧版 v8）

| 项目 | v8 的做法 | 核对后做法 | 依据 |
| --- | --- | --- | --- |
| F4/F7 MCO 分频 | 含 `/6.33`、`/7.75`、`/16` | 仅 `/1…/5` | STM32F4/F7 HAL 的 `RCC_MCODIV_*` 定义；RM0090 / RM0385 |
| L4/L4+/G4 MCO 源 | 用 PLLP | 主 PLL 的 **R 输出**（PLLR 仅 `/2,/4,/6,/8`） | RM0351 / RM0432 / RM0440；HAL `__HAL_RCC_MCO` 源配置 |
| L4/L4+/G4/WB/L5 MCO 分频 | 含 `/32,/64,/128` | 仅 `/1,/2,/4,/8,/16` | 对应系列 HAL `RCC_MCODIV_*` |
| L4/L4+ PLLM 范围 | 范围偏宽 | M 1–8，N 8–86，VCO 64–344 | RM0351 / RM0432 |
| G0 基础型 | MCOPRE 含 256/512/1024 | `/1…/128`（3 bit） | RM0444；G0 基础型 CMSIS |
| G0B1/G0C1 | 未区分 / MCOPRE 位宽不确定 | 双 MCO，MCOPRE 4 bit 到 `/1024`，PLL 抽头可选 PLLRCLK/PLLPCLK/PLLQCLK | CMSIS `stm32g0b1xx.h` 的 `RCC_CFGR_MCOPRE` 4 bit；RM0444 |
| G0 PLLR/Q 分频 | 误当作离散集合 | 整数连续 2–8 | RM0444；HAL / CMSIS 宏 |
| H5 MCO1 源 | 用 PLLP | **PLL1Q**（Q 可为 1–128） | RM0481；H5 HAL RCC MCO 源选择 |
| H5 MCO2 的 PLL1P | 误加偶数约束 | 1–128 连续（无偶数限制）；PLL2P 1–128 | RM0481；H5 HAL |
| H7 MCO1 / MCO2 | 用 DIVP | MCO1 仅 **PLL1Q**（1–128）；MCO2 可选 PLL1P 或 PLL2P | RM0433 / RM0460；H7 HAL `__HAL_RCC_MCO1_CONFIG` 等 |
| H7 PLL1P | 未约束偶数 | 必须偶数 2–128；H723/H733 允许 1；PLL2P 不要求偶数 | RM0433 / RM0460；H7 HAL |
| H7 PLL 输出上限 | 误用 VCO 上限（836/960） | 480 MHz（H743 等）；H723/H7RS 按 550 MHz 档 | RM0433 / RM0460 / RM0477 |
| U5 MCO 源 | 未建模 / 误用 PLLP | 按 PLL1R 建模；P/Q/R 1–128 连续；MCO 分频仅 `/1,/2,/4,/8,/16` | RM0456；U5 HAL `RCC_MCODIV_*`；ST 培训资料（range1 208 MHz） |
| U5 VCO | 范围不一致 | 128–544 MHz，PLL 输入 4–16，M 1–16，N 4–512 | RM0456 |
| C0 | 沿用 HAL 的 256/512/1024 | 无 PLL；MCOPRE 3 bit 仅 `/1…/128` | CMSIS `stm32c031xx.h`（3 bit） |
| F1 | 直通与 PLL 混排 / 把 PLL 分频当寄存器分频 | 无 DIVM/DIVN/DIVP；PLL 输入 `/1` 或 `/2`，倍频 2–16，PLL 输出 ≤72；MCO 选 PLL 固定再 `/2`，MCO 本身无预分频 | RM0008；F1 HAL `RCC_MCO1Config` |
| 路径 | 直通混入 PLL 结果 | `path=pll` 与 `path=direct` 严格分离 | 工具语义修正（`tests/solver.test.mjs` 覆盖） |

## 2. 逐系列核对表

| Profile | 参考输入 (MHz) | M | N | VCO 频段 (MHz) | MCO 抽头与分频 | MCO 上限 | 文档号 | 置信 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `f103` | 1–24（输入 `/1,/2`） | 1 | 2–16 | 16–72 | 仅 `MCO1`，无预分频，PLL 后固定 `/2` | 50 MHz | RM0008 | 已核实 |
| `f4` | 1–2 | 2–63 | 50–432 | 100–432 | `MCO1`/`MCO2`，`/1…/5`，PLLP `/2,/4,/6,/8` | 100 MHz | RM0090 | 已核实 |
| `f411` | 1–2 | 2–63 | 50–432 | 100–432 | 同上 | 100 MHz | RM0383 | 已核实 |
| `f7` | 1–2 | 2–63 | 50–432 | 100–432 | 同上 | 100 MHz | RM0385 | 已核实 |
| `l4` | 4–16 | 1–8 | 8–86 | 64–344 | 仅 `MCO1`，PLLR `/2,/4,/6,/8`，MCO `/1,/2,/4,/8,/16` | 80 MHz | RM0351 | 已核实 |
| `l4p` | 4–16 | 1–8 | 8–86 | 64–344 | 同上 | 120 MHz | RM0432 | 已核实 |
| `l5` | 4–16 | 1–16 | 8–86 | 64–344 | 仅 `MCO1`，PLLR `/2,/4,/6,/8`，MCO `/1,/2,/4,/8,/16` | 110 MHz | RM0438 | 已核实 |
| `g0` | 2.66–16 | 1–8 | 8–86 | 64–344 | 仅 `MCO1`，PLLR 整数 2–8，MCOPRE `/1…/128` | 64 MHz | RM0444 | 已核实 |
| `g0b` | 2.66–16 | 1–8 | 8–86 | 64–344 | `MCO1`/`MCO2`，PLLR/PLLP/PLLQ（2–32/2–8/2–8），MCOPRE `/1…/1024` | 64 MHz | RM0444；CMSIS G0B1 | 已核实 |
| `g4` | 2.66–16 | 1–16 | 8–127 | 64–344 | 仅 `MCO1`，PLLR `/2,/4,/6,/8`，MCO `/1,/2,/4,/8,/16` | 170 MHz | RM0440 | 已核实 |
| `wb` | 2.66–16 | 1–8 | 6–127 | 64–344 | 仅 `MCO1`，PLLR 2–8，MCO `/1,/2,/4,/8,/16` | 64 MHz | RM0434 | 已核实 |
| `wl` | 2.66–16 | 1–8 | 6–127 | 64–344 | 仅 `MCO1`，PLLR/PLLP/PLLQ（2–8/2–32/2–8），MCO `/1,/2,/4,/8,/16` | 48 MHz | RM0453 | 已核实 |
| `h5` | 1–16 | 1–63 | 4–512 | 150–420 / 192–836 | `MCO1`：PLL1Q（1–128）；`MCO2`：PLL1P（2–128，无偶数限制）或 PLL2P（1–128）；MCO 预分频 1–15 | 100 MHz | RM0481 | 已核实 |
| `h743` | 1–16 | 1–63 | 4–512 | 150–420 / 192–836 | `MCO1`：PLL1Q（1–128）；`MCO2`：PLL1P（偶数 2–128）或 PLL2P（1–128）；MCO 1–15；PLL 输出 ≤480 | 100 MHz | RM0433 / RM0460 | 已核实 |
| `h743_960` | 1–16 | 1–63 | 4–512 | 150–420 / 192–960 | 同上，仅 VCOH 上限不同 | 100 MHz | DS12110 Rev10（与 RM0433 的 836 并存） | 已核实（版本差异） |
| `h723` | 1–16 | 1–63 | 4–512 | 150–420 / 192–836 | 同上，但 PLL1P 允许 `/1`；PLL 输出 ≤550 | 100 MHz | RM0460 | 已核实 |
| `h7rs` | 1–16 | 1–63 | 4–512 | 150–420 / 192–836 | 同上（MCO1=PLL1Q，MCO2=PLL1P/PLL2P） | 100 MHz | RM0477 | **需复核** |
| `u5` | 4–16 | 1–16 | 4–512 | 128–544 | 仅 `MCO1`，按 PLL1R（1–128 连续），MCO `/1,/2,/4,/8,/16` | 100 MHz（保守；range1 PLL 可达 208） | RM0456；ST 培训资料 | 已核实（保守上限） |
| `c0` | 无 PLL | — | — | — | `MCO1`/`MCO2`，无 PLL，MCOPRE `/1…/128` | 48 MHz | RM0490；CMSIS C031 | 已核实 |
| `custom` | 1–16 | 1–63 | 4–512 | 页面输入（覆盖 192–836） | `/1…/15`，PLL 抽头为偶数 `/2…/128`；VCO 上下限取自页面 | 100 MHz | 用户输入 | 自定义 |

> 表中“MCO 上限”是 profile 中的 `pin.maxOut` 与抽头 `outMax` 的概括值；具体值以 `src/profiles.js` 为准。

## 3. 已知边界与待复核项

1. **H7RS**：`h7rs` 的 RM0477 与 H7 其他子系列在 PLL 输出/MCO 上限上可能存在差异；目前沿用 550 MHz 档的 PLL 输出上限和 100 MHz MCO 上限，标记为 `check`，正式画板前需对照具体型号 DS 与 RM0477。
2. **H743 VCOH 836 vs 960**：RM0433 给的是 836 MHz，DS12110 Rev10 给到 960 MHz。工具保留 `h743`（836）与 `h743_960`（960）两个 profile，按实际所用文档/器件版本选择。
3. **子型号近似**：F4、F7、G0、G4、H5、H7 等同组内不同 Flash/封装型号可能对 PLL 输入范围、MCO 源或上限有细微差别。profile 采用组内通用值，并以置信列标出“已核实/需复核”。
4. **U5 上限**：U5 Range1 的 PLL 输出可达 208 MHz，但 MCO 引脚/分频后的完整限制随电压档变化；本工具对 MCO 上限取保守 100 MHz，不模拟 VOS 切换。
5. **F1 的参考输入**：F1 的 `refMin..refMax` 按 PLL 输入 1–24 MHz 建模（HSI/2、HSE/2 或 HSE 直入后的一半等），实际还受 HSE 频率与 PREDIV 限制。
6. **自定义档**：M/N/MCO 分频为通用上限，仅用于没有内置 profile 的型号；VCO 上下限由页面覆盖，未内置子型号专属抽头。
7. **未建模系统时钟树**：页面主时钟链（SYSCLK→HCLK→PCLK）只做展示；不模拟 PLLI2S/PLLSAI/PLL2/PLL3、总线分频约束、Flash latency、GPIO AF 映射与引脚速度。MCO 引脚复用和 GPIO 速度请按对应型号数据手册另行确认。

## 4. 测试覆盖

`tests/solver.test.mjs`（`npm test`）固化了以下回归点：

- F4/F7 的 MCO 分频仅 `/1…/5`，PLLP 仅 `/2,/4,/6,/8`，且不包含 v8 的 `6.33/7.75/16`。
- L4/L4+/G4/L5 的 MCO 分频仅 `/1,/2,/4,/8,/16`，PLLR 仅 `/2,/4,/6,/8`。
- G0 基础型 `/1…/128` 与 G0B1 `/1…/1024`、双 MCO、P/Q/R 抽头。
- H7 MCO1 仅 PLL1Q；MCO2 的 PLL1P 偶数约束与 PLL2P 无偶数约束；H723 的 PLL1P 允许 `/1`。
- H5 MCO1 为 PLL1Q，MCO2 的 PLL1P 不要求偶数。
- F1 仅 MCO1、固定 PLL `/2`、无 MCO 分频。
- C0 无 PLL，PLL 路径返回空，直通分频 `/1…/128`。
- U5 PLL1R 1–128 连续与 MCO 分频 `/1,/2,/4,/8,/16`。
- 直通与 PLL 路径不混排；`evenOnly` 过滤奇数 MCO 分频；自定义 VCO 范围生效；ADS1230 4.9152 MHz 校验。
- 所有内置 profile 在每个引脚、PLL 路径下返回的候选均通过 `validateCandidate`。
- CPU 主频潜力排序：同一精度档内按 CPU 潜力降序、同 CPU 再按误差升序；各 profile 结果不超过 `cpuMax`；H743/H5 的 MCO1（PLL1Q）共享 VCO 的 CPU 抽头计算、H5/H7 的 MCO2（PLL2P）独立 PLL1 上限、L4 多档 MCO 分频选最高 CPU、U5/F1/自定义/直通边界。
- 自动跨引脚优化：`solveCandidatesAllPins` 在 H743 自动模式下对 4.9152 MHz / CPU 400 MHz 选中 `MCO2 + PLL2P` 且双精确命中，列表同时保留 MCO1 最优；手动固定 MCO1 时仍按同一平衡公式返回 4.933333 MHz + CPU 399.6 MHz；单引脚 F103 不受影响。
- 精度档边界与相似方案折叠：`ACCURACY_TIERS` 边界（0.01/0.06/100/1000/16000 ppm）；H743 MCO1 同时存在精确/高精度近似/可用近似档；同档内 CPU 优先于更小 ppm；等价 P/K 分频组合生成相同 `similarGroupKey`，奇数占空比/不同 CPU/不同输出/不同引脚不会误合并。

## 5. CPU 主频排序与频率精度分类（2027-01-01 新增）

排序键顺序：**频率精度档（精确匹配 → 高精度近似 → 可用近似 → 较宽近似 → 偏差较大）** → **档内 CPU 主频潜力降序（null 最后）** → MCO 绝对误差升序 → 占空比 50% → 直通优先 → ref 更接近 preferRef → VCO 更低 → PLL 分频更小 → MCO 分频更小。

> 不要求方案一定完美命中目标频率：同一精度档内优先 CPU 主频潜力更高的方案，而不是把 ppm 最小的方案强行排在前面；各档数量与该档最高 CPU 显示在候选方案上方的分类按钮中，可切换筛选。

精度档定义（`src/solver.js` 的 `ACCURACY_TIERS` / `accuracyTier`）：

| 档位 | 判定（|ppm|） | 说明 |
| --- | --- | --- |
| 精确匹配 | ≤ 0.05 ppm | 浮点意义上的精确命中，显示 +0.0 ppm |
| 高精度近似 | ≤ 100 ppm | 误差 ≤ ±0.01% |
| 可用近似 | ≤ 1000 ppm | 误差 ≤ ±0.1% |
| 较宽近似 | ≤ 16000 ppm | 误差 ≤ ±1.6%，ADS1230 校验可容忍范围附近 |
| 偏差较大 | > 16000 ppm | 超出 ±1.6% |

同类方案折叠（`similarGroupKey`）：同一精度档内，满足“相同 tapKey + 相同输出频率（按 ppm×100 取整）+ 相同占空比奇偶 + 相同 CPU 主频（0.001 MHz 取整）+ 相同路径”的等价分频组合折叠为一类，只显示首行，其余通过“展开其余 N 个”查看；例如 H743 MCO1 目标 4.9152 MHz 时 P/K 成比例缩放的多个组合（12×14、24×7、14×12 等）会归入同一类。该折叠只影响 UI 展示，不删除候选数据，CSV 仍导出前 200 条原始候选并新增 `accuracy_tier` 列。

CPU 主频潜力 `cpuFreq` 的取值规则（`src/profiles.js` 的 `CPU_INFO` + `src/solver.js` 的 `estimateCpuFreq`）：

| Profile | `cpuMax` (MHz) | CPU 时钟来源与潜力算法 |
| --- | --- | --- |
| `f103` | 72 | SYSCLK = PLLCLK = VCO；潜力取 `vco`（MCO 输出固定 /2） |
| `f4` | 168 | SYSCLK = PLLP 输出 `po`；保守取组内 168 MHz 料号，不超过 168 才有效 |
| `f411` | 100 | 同上，上限 100 |
| `f7` | 216 | 同上，上限 216 |
| `l4` / `l4p` / `l5` / `g4` / `g0` / `wb` | 80 / 120 / 110 / 170 / 64 / 64 | PLLR 输出 `po`（`po ≤ cpuMax` 才有效） |
| `g0b` / `wl` | 64 / 48 | CPU 取 PLLR（独立于 MCO 的 PLLP/PLLQ）；候选用 PLLR 时取 `po`，用其他抽头时在同一 VCO 下枚举 PLLR 合法分频取最高 ≤ 上限 |
| `h5` | 250 | SYSCLK = PLL1P（HAL 头确认）；MCO1（PLL1Q）与 PLL1P 共享 VCO，枚举 PLL1P 分频 2–128 取最高 ≤250；MCO2 用 PLL1P 时潜力 = `po`；用 PLL2P 时 PLL1 独立，按输入源求 PLL1 可达最高 |
| `h743` / `h743_960` | 480 | 同上，PLL1P 偶数 2–128，上限 480 |
| `h723` / `h7rs` | 550 | 同上，PLL1P 允许 1，上限 550 |
| `u5` | 160 | SYSCLK = PLL1R（HAL 头确认 PLL1R 用于 system clock），与 MCO1 同源；潜力 = `po`（≤160 才有效） |
| `c0` | 48 | 无 PLL；直通候选潜力为 null |
| `custom` | — | 无可靠 CPU 上限，潜力为 null（不参与 CPU 排序） |

展示位置：最佳方案指标卡 `CPU 主频潜力` 与 chips、时钟树标题 `chainMeta`、候选表独立列 `CPU 主频 MHz`、复制配置文本、CSV 的 `cpuFreq_MHz` 列。主时钟链顶部的 SYSCLK 输入仍是独立展示项，不自动改写。

## 6. 人用界面与助推式交互（2027-01-01 更新为五步向导 + CubeMX 风格时钟树）

参考《助推》（Nudge）的选择架构思想，把技术型求解器改造成“一步一个选择、选完自动进下一步”的五步向导，但底层求解与全部参数能力不变：

1. **第 1 步 · 选用途（明智默认值）**：常见用途预设（ADS1230 4.9152 MHz、音频 12.288 MHz、通用 8 MHz、自定义）做成大卡片，点一下填好目标频率和校验条件并自动进入第 2 步；ADS1230 标记为默认推荐。
2. **第 2 步 · 确认板子（合理默认）**：只保留芯片与输入源频率，默认 H743 / 12 MHz 已填好，通常直接点“下一步：说说你的要求”；高级选项（引脚 / 路径 / PLL 抽头 / 50% 占空比 / 时钟树参数 / 自定义 VCO）折叠在本步。输入不合法时留在本步并显示原因。
3. **第 3 步 · 你的要求（新增需求页）**：填写 MCO 目标频率；CPU 主频选择“不指定，尽量高”（默认）或“指定主频”，指定时输入 MHz 并校验不超过 `cpuMax`、自定义档无内置上限时给出提示。顶部摘要实时显示“MCO 输出 X MHz · CPU 主频指定 Y MHz / 不指定”。求解器支持 `cpuTarget`：给每个候选用 `estimateCpuForTarget` 估算同 VCO 其他抽头或独立 PLL1 下最接近目标的 CPU 主频，按 `MCO_ppm² + 2 × CPU_ppm²` 排序（CPU 权重更高、平方误差平衡，且 MCO 偏差超过 ±1.6% 的候选不参与平衡）；H743 MCO1 4.9152 MHz / CPU 400 MHz 默认选 4.933333 MHz（+3689.2 ppm）+ CPU 399.6 MHz（-1000 ppm），而不是精确 MCO 但 CPU 仅 307.2 MHz，或精确 CPU 但 MCO +4693.9 ppm；枚举时额外记录全量候选里 MCO 最准与 CPU 最准的两个极端取舍并保留进候选列表，方案页默认展示最平衡方案，另给“MCO 更准 / CPU 更准”两张备选卡。
4. **第 4 步 · 选一个方案（结构化取舍与映射反馈）**：不先展示原始表格，只摆最多 3 张取舍卡（推荐默认 / 各精度档代表 / 指定主频时 MCO 更准与 CPU 更准 / 自动模式下的换引脚备选），每张卡写清输出频率、误差档位、CPU 主频（指定主频时显示命中/偏差）、占空比、ADS1230 校验以及所用引脚 · PLL 源；**点任意一张卡就进入第 5 步**。若只有偏差较大的方案，会提示回去改要求。自动模式下默认执行跨引脚全局优化：H743 预设 ADS1230 + CPU 400 MHz 时默认卡为 `MCO2 · PLL2P` 的 4.9152 MHz 精确匹配与 CPU 400 MHz 命中，另给“换 MCO1”卡展示固定 MCO1 时的最优取舍（4.933333 MHz / CPU 399.6 MHz）。
5. **第 5 步 · 照这个配置（渐进披露与自由退出）**：集中展示通俗解释、关键指标（CPU 指标在指定主频时切换为“要求 X MHz → 实际 Y MHz”）、CubeMX 风格 SVG 时钟树、复制配置与 CSV 导出（新增 `cpuTarget_MHz / cpuTargetFreq_MHz / cpuTargetErr_ppm` 列）；全部候选表（精度档筛选、相似组合折叠展开，CPU 列在指定主频时显示实际可达目标值）、各系列约束依据、建模说明折叠在本步末尾，随时可展开；点击任意候选行会同步回上方方案。
6. **CubeMX 风格时钟树**：白底画布（桌面 `viewBox 1240×542` 对应 H5/H7 双 PLL，`1240×454` 对应单 PLL，手机端横向滑动），仿 STM32CubeMX Clock Configuration 的视觉：左侧蓝色输入频率块（未用 LSE 灰色）→ 带圆点的纵向 PLL Source Mux → DIVM1 下拉框 → 浅蓝 PLL1 / PLL2 面板（内部 DIVN/DIVP/DIVQ 下拉框 + 白底蓝框频率输出）→ 纵向 System Clock Mux（PLL1P / HSI / HSE 圆点）→ SYSCLK 蓝色频率块 → HPRE / PPRE 分频下拉框 → 右侧 CPU 时钟 / HCLK / PCLK 输出列；底部为 MCO Clock Mux（圆点选择 PLL 抽头 / 输入源 / SYSCLK）→ MCO Divider → MCO 引脚蓝色频率块 → ADS1230 负载。细灰线正交走线加小箭头，当前路径用蓝线和蓝块高亮，未使用 PLL2 和未选输入用浅灰虚线；CPU 独立走 PLL1 时 PLL1 面板标注“CPU 独立配置”，HCLK/PCLK 由显示的 SYSCLK 主频按 HPRE/PPRE 推导，保持整棵树数值自洽；源直通时 PLL 模块变灰，输入源直接连到底部 MCO mux。
7. **顶部步骤条**：始终显示 5 个步骤与已完成步骤，可直接点击已完成的步骤回退修改；重新选择用途或修改参数后会重置后续选择，避免沿用过期方案。
8. **自动选择 MCO 引脚 / PLL 抽头（2027-01-01 新增）**：`state.pinId` 默认 `auto`；多引脚 profile 在 `#pin` 首项提供“自动（在所有 MCO 引脚 / PLL 抽头中选最优）”，自动模式下 `updateTapOptions` 隐藏抽头下拉并把 `tapKey` 设为 `auto`，`solve()` 调用 `solveCandidatesAllPins(profile, { ...options, allPins: true })`。`solveCandidatesAllPins` 对每个引脚分别求解后清除旧标记、重算全局 `isBestMco / isBestCpu`，按同一 `compareCandidates` 排序取前 `limit`，并把每个引脚的最优候选标记 `isPinBest` 补回列表（MCO2 的 200 条精确候选不会再把 MCO1 最优挤出列表）；相似折叠 key 加入 `pinId`，避免不同引脚合并。候选项统一带 `pinId / pinLabel`，结果页标题、指标 chips、第 5 步元信息、时钟树、复制配置与 CSV 均按候选自身引脚展示。
