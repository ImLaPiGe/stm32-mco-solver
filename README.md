# STM32 MCO 时钟求解器

**Open-source STM32 MCO clock output solver** — a zero-dependency, single-file web app that enumerates legal PLL + MCO prescaler combinations from official STM32 reference manuals, datasheets, and ST HAL/CMSIS headers.

一个零运行时依赖、可离线打开的单文件网页工具：根据 STM32 各系列真实的 **PLL 参考输入 / VCO 频段 / PLL 抽头分频 / MCO 预分频** 约束，枚举并推荐可落到寄存器的 MCO 输出频率与误差。它是旧版 `MCO时钟求解器-v8.html` 的开源重构版（v9），修正了旧版多处建模错误，并把芯片约束整理成了可测试的 profile 数据库。

> 界面语言为中文；核心求解器是纯函数 ES Module，可直接被 Node 测试或脚本复用。

## 特性

- **助推式（Nudge）分步向导**：参考《助推》的选择架构思路，每一步只做一个选择，**选完就自动进入下一步**：① 选常见用途（ADS1230 / 音频 / 8 MHz / 自定义）→ ② 确认芯片与时钟源（默认值已填好，通常直接下一步）→ ③ “你的要求”页填写 MCO 目标频率，并可选择“不指定 CPU 主频（尽量高）”或“指定 CPU 主频”→ ④ 在最多 3 张取舍卡里选一个 → ⑤ 看通俗解释、CubeMX 风格时钟树和复制参数。顶部有可点击的步骤条，可随时退回上一步；高级选项、全部候选表、芯片约束与建模说明折叠在最后，保留专家自由选择。
- **CPU 主频需求（可选）**：需求页可指定 CPU/SYSCLK 主频（不超过芯片上限）；求解器按 CPU 权重更高（2 倍）的平方误差 `MCO_ppm² + 2 × CPU_ppm²` 挑两边最平衡的方案，并限制参与平衡的候选 MCO 偏差不超过 ±1.6%，避免为了刚好命中 CPU 或追不可达目标把 MCO 误差拉爆；方案页默认给最平衡方案，并额外给“MCO 更准 / CPU 更准”备选卡，附实际可达 CPU 主频、与目标的差值或“达不到”。H5/H7 走 MCO2(PLL2P) 时 CPU 可用独立 PLL1 配置。
- **自动选择 MCO 引脚与 PLL 抽头（默认）**：多 MCO 引脚芯片的引脚选项默认选“自动（在所有 MCO 引脚 / PLL 抽头中选最优）”，高级选项里的抽头选择会自动隐藏；求解器会跨全部引脚求解，保留每个引脚的最优方案，再按同一套排序键选出全局最优，因此 H743 在 MCO1 无法同时命中 MCO 4.9152 MHz 与 CPU 400 MHz 时会自动改用 **MCO2 + PLL2P**（CPU 独立走 PLL1）实现双命中；第 4 步方案卡会给出“换 MCO1”备选让你对比另一种接线。仍可在第 2 步高级选项里手动固定到某个引脚/抽头。
- **20 个 profile**：F1 / F4（F405 系、F401 系）/ F7 / L4 / L4+ / L5 / G0（基础型、G0B1/G0C1）/ G4 / WB / WL / H5 / H7（H743、H743 960 MHz 档、H723、H7RS）/ U5 / C0 / 自定义。
- **路径严格分离**：`经 PLL` 只枚举 PLL 路径；`源直通` 只枚举 MCO 预分频，不会混入另一条路径。
- **按引脚建模**：每个 MCO 引脚独立的 MCO 预分频集合、输出上限和可选 PLL 抽头（如 H7 的 MCO1 仅 `PLL1Q`，MCO2 可选 `PLL1P`（偶数）/`PLL2P`）。
- **约束可视化**：显示当前档位的参考输入范围、PLLM/PLLN、VCO 档位、抽头分频与输出上限；枚举越界组合会被过滤。
- **时钟树可视化（SVG，STM32CubeMX 风格）**：上方一行是 CPU 主频 · SYSCLK → AHB 分频 → HCLK → APB 分频 → PCLK 主频链；下方 MCO 路径用浅蓝大框包住 PLLM → PLL 参考 → PLLN → VCO → PLL 抽头 → PLL 输出，再接 MCO 分频 → MCO 引脚 → ADS1230/负载，蓝色高亮对应当前选中方案；源直通与无方案状态也有对应布局。
- **按频率精度分类**：结果分为 `精确匹配 (0 ppm)`、`高精度近似 (≤±100 ppm)`、`可用近似 (≤±1000 ppm)`、`较宽近似 (≤±16000 ppm)`、`偏差较大 (>±16000 ppm)` 五档；不要求一定命中完美频率，分类按钮同时显示各档数量和该档最高 CPU 主频，可点击筛选。
- **同类方案折叠**：同一档内相同输出频率 / 相同抽头 / 相同占空比 / 相同 CPU 主频的等价分频组合（例如同一 VCO 用不同 P/K 得到相同输出）自动归为一类，只显示代表行，可展开查看其余组合。
- **CPU 主频优先排序**：同一频率精度档内，按“与当前方案兼容且不超过芯片上限的最高 CPU 主频潜力”降序排列；CPU 潜力相同时再按绝对误差、占空比、直通、VCO 等排序。最佳方案、候选表、复制配置和 CSV 都会显示 CPU 主频潜力与频率档位。
- **结果与导出**：最佳方案、误差 ppm、占空比提示、ADS1230（4.9152 MHz / 10 SPS / ±1 Hz 陷波）校验、可点击的候选表、复制配置文本、CSV 导出。
- **可测试**：`npm test` 覆盖各系列约束与回归点；`npm run build` 生成可 `file://` 直接打开的单文件 `dist/mco-solver.html`。

## 快速开始

### 直接使用（在线 / 离线）

- 在线：<https://imlapige.github.io/stm32-mco-solver/>
- 离线：打开 `dist/mco-solver.html` 即可（样式与脚本已全部内联，无需服务器）。

### 开发 / 源码运行

源码使用 ES Modules，直接双击根目录 `index.html` 在部分浏览器会因 `file://` 模块跨域限制失败，请用本地静态服务器：

```bash
npm run serve          # http://127.0.0.1:5173/
# 或任意静态服务器，例如 npx serve .
```

### 测试与构建

```bash
npm test               # node --test tests/solver.test.mjs
npm run build          # 生成 dist/mco-solver.html
```

要求 Node.js 18+（推荐 20+）。项目没有 npm 运行时依赖，无需 `npm install`。

## 目录结构

```text
index.html                 开发入口（ES Module）
src/
  profiles.js              芯片约束数据库（20 个 profile）
  solver.js                纯函数求解器 + 候选校验 + ADS1230 校验
  app.js                   UI 逻辑（输入、最佳方案、时钟链、候选表、导出）
  styles.css               页面样式
scripts/
  build.mjs                内联打包为 dist/mco-solver.html
  serve.mjs                本地预览服务器
tests/
  solver.test.mjs          求解器回归测试
dist/
  mco-solver.html          单文件发布产物（构建生成）
docs/
  VERIFICATION.md          官方资料核对记录与已知边界
.github/workflows/ci.yml   CI：测试 + 构建
```

## 相对 v8 的主要修正

- **F4 / F7**：MCO 预分频只有 `/1…/5`；旧版的 `/6.33`、`/7.75`、`/16` 并非 MCO 分频。PLLP 为 `/2,/4,/6,/8`。
- **L4 / L4+ / G4**：MCO 源是主 PLL 的 **R 输出**（不是 PLLP）；PLLR 仅 `/2,/4,/6,/8`；MCO 分频仅 `/1,/2,/4,/8,/16`（旧版的 `/32,/64,/128` 是错的）。
- **L5 / U5**：MCO 分频仅 `/1,/2,/4,/8,/16`；U5 的 MCO 源按 PLL1R 建模（PLL 输出分频 1–128 连续），PLL 输出上限按 208 MHz / range1 处理并保守限制 MCO。
- **G0 / G0B1**：G0 基础型仅单 MCO、MCOPRE `/1…/128`；G0B1/G0C1 双 MCO、MCOPRE 4 bit 可到 `/1024`，PLL 抽头可选 P/Q/R。
- **H5 / H7**：MCO1 的 PLL 源是 **PLL1Q**（不是 PLLP）；MCO2 可选 PLL1P 或 PLL2P；H7 的 PLL1P 必须偶数 2–128（H723/H733 允许 1），PLL2P 不要求偶数；PLL 输出上限不再误用 VCO 上限。
- **F1**：无 DIVM/DIVN/DIVP，仅 PLL 输入 `/1`、`/2`、倍频 2–16；选 PLL 时 MCO 固定再 `/2`，MCO 本身无预分频。
- **C0**：无 PLL，仅直通，MCOPRE 3 bit `/1…/128`（不支持 HAL 中的 256/512/1024）。
- **WB / WL 拆分**：WB 仅 PLLRCLK；WL 可选 PLLRCLK / PLLPCLK / PLLQCLK。
- **路径分离**：选择路径后不再把直通方案混进 PLL 结果。

完整逐项核对与已知限制见 [`docs/VERIFICATION.md`](docs/VERIFICATION.md)。

## 支持的系列

| 分组 | Profile | MCO | PLL 参考输入 | VCO (MHz) | 备注 |
| --- | --- | --- | --- | --- | --- |
| STM32F1 | F100/F102/F103/F105/F107 | MCO1 | 1–24 MHz | 16–72 | 预分频 `/1,/2`，MCO 固定 `/2` |
| STM32F4 | F405/407/415/417/427/437/439 | MCO1/MCO2 | 1–2 MHz | 100–432 | MCO `/1…/5` |
| STM32F4 | F401/411/412/413/423 | MCO1/MCO2 | 1–2 MHz | 100–432 | 同上 |
| STM32F7 | F746/767/750/756/769/779 | MCO1/MCO2 | 1–2 MHz | 100–432 | MCO `/1…/5` |
| STM32L4 | L41x–L48x | MCO1 | 4–16 MHz | 64–344 | MCO `/1,/2,/4,/8,/16` |
| STM32L4+ | L4R/S/L496/L497/L4A6 | MCO1 | 4–16 MHz | 64–344 | 同上 |
| STM32L5 | L552/L562 | MCO1 | 4–16 MHz | 64–344 | 同上 |
| STM32G0 | G030/031/041/051/061/070/071/081 | MCO1 | 2.66–16 MHz | 64–344 | MCOPRE `/1…/128` |
| STM32G0 | G0B1/G0B0/G0C1 | MCO1/MCO2 | 2.66–16 MHz | 64–344 | MCOPRE `/1…/1024` |
| STM32G4 | G431/441/471/474/484/491/G4A1 | MCO1 | 2.66–16 MHz | 64–344 | MCO `/1,/2,/4,/8,/16` |
| STM32WB | WB55/35/15/WB5x | MCO1 | 2.66–16 MHz | 64–344 | MCO 源 PLLRCLK |
| STM32WL | WL55/54/WLE5/WL5x | MCO1 | 2.66–16 MHz | 64–344 | 可选 P/Q/R |
| STM32H5 | H503/523/533/562/563/573 | MCO1/MCO2 | 1–16 MHz | 150–420 / 192–836 | MCO1=PLL1Q；MCO2=PLL1P/PLL2P |
| STM32H7 | H742/H743/H753/H750（RM0433 VCOH 836） | MCO1/MCO2 | 1–16 MHz | 150–420 / 192–836 | PLL 输出上限 480 MHz |
| STM32H7 | H743/H750（DS12110 VCOH 960） | MCO1/MCO2 | 1–16 MHz | 150–420 / 192–960 | 与上一档并存，按所用 DS 选择 |
| STM32H7 | H723/H725/H730/H733/H735 | MCO1/MCO2 | 1–16 MHz | 150–420 / 192–836 | PLL1P 允许 `/1`，PLL 输出上限 550 MHz |
| STM32H7 | H7R/H7S（RM0477） | MCO1/MCO2 | 1–16 MHz | 150–420 / 192–836 | 标注“需复核”，打样前对照具体型号 |
| STM32U5 | U535/545/575/585/U59x/U5Fx | MCO1 | 4–16 MHz | 128–544 | PLL1R 分频 1–128 |
| STM32C0 | C011/031/051/071/091 | MCO1/MCO2 | 无 PLL | — | 仅直通，MCOPRE `/1…/128` |
| 自定义 | 按手册填写 | MCO1/MCO2 | 1–16 MHz | 页面输入覆盖 | M/N/MCO 分频取通用上限 |

> 具体字段（PLLM/PLLN、抽头分频集合、输出上限等）以 `src/profiles.js` 与 `docs/VERIFICATION.md` 为准。
>
> CPU 主频排序上限（`cpuMax`）：F1 72、F4 168（保守取组内 168 MHz 料号；F427/437/439 等 180 MHz 料号请按具体 DS 核对）、F411 100、F7 216、L4 80、L4+ 120、L5 110、G0/G0B/WB 64、G4 170、WL 48、H5 250、H743/H743_960 480、H723/H7RS 550、U5 160、C0 48 MHz；自定义档不填上限，不参与 CPU 排序。CPU 与 MCO 共用同一 PLL 时（MCO1 用 PLL1Q、MCO2 用 PLL1P、F1 的 VCO 等），CPU 潜力取同一 VCO 下合法的 CPU 抽头分频最高值；H5/H7 的 MCO2 选 PLL2P 时 PLL1 独立，CPU 潜力按同一输入源下 PLL1 可配置的最高值计算。

## 建模边界与免责声明

- 仅建模 **MCO 输出路径**：PLL 输入分频 → PLLM → ref → PLLN → VCO → 选中抽头分频 →（可选固定后置分频）→ MCO 预分频 → MCO 引脚。页面上的 SYSCLK / HCLK / PCLK 仅用于展示，不参与 MCO 求解；未指定 CPU 主频时，CPU 主频潜力只作为同一频率精度档内的排序键与参考值展示，不会改变频率档位的先后顺序；用户明确指定 CPU 主频时，改为按 `MCO_ppm² + 2 × CPU_ppm²` 平衡分排序（MCO 偏差超过 ±1.6% 的候选不参与平衡，同时保留 MCO 最准 / CPU 最准的备选卡），但不会超过 `cpuMax`；默认自动模式会跨全部 MCO 引脚与 PLL 抽头求最优，并保留每个引脚的最优候选作为对比。源直通模式不建模 CPU 主频。
- 未建模：小数分频 PLL、PLLI2S/PLLSAI/PLL2/PLL3 的完整系统时钟树、MCO GPIO 复用与速度等级、具体封装 AF 映射、VOS 电压档对 PLL 上限的细粒度影响。
- 结果用于方案筛选与学习；**落地前请按具体型号的 RM/DS 复核**。标注“需复核”的 profile 尤其需要注意子型号差异。

## 许可证

MIT，见 [`LICENSE`](LICENSE)。
