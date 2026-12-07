# Tile Weft — 可插入实体遮挡的体积雾材质

在原有 RGBA 拼片工作台（`index.html`，功能与工程格式不变）之外，新增一套原生
HTML/CSS/JavaScript（ESM，无框架、无 CDN、无业务后端、无构建步骤）的深度体积雾
材质与有限层数交接/自动求解链路。全部数值核心同时被 Node 回归、烘焙脚本与浏览器
页面复用（`src/fog/*.mjs`）。

## 打开方式

```bash
python3 serve.py --port 8000
# 首页（原 RGBA 拼片工作台，顶部新增导航）：
#   http://127.0.0.1:8000/index.html
# 体积雾工作台（原稿/段编辑/双幕试算/自动采用/工程存取/PNG 导出）：
#   http://127.0.0.1:8000/fog.html
# 独立“放入实体”入口（只开成品 JSON + 自己的物体 PNG）：
#   http://127.0.0.1:8000/entity.html
# 390px 独立续做页（与 fog.html 同一控制器，紧凑外壳）：
#   http://127.0.0.1:8000/resume.html
```

回归（不需要安装或下载）：

```bash
node --test --test-reporter=tap     # 83 个测试，含 23 个雾相关测试
npm test
node scripts/verify-fog-artifacts.mjs   # 独立重算并逐字节核对 deliverables 制品
node scripts/bake-fog-proof.mjs         # 重新生成 deliverables/fog-proof
```

## 业务约定（实现与测试逐条对应）

- 雾稿由 1–10 段连续、不重叠深度区间组成：首段 `near=0`，相邻段
  `next.near === prev.far`，末段 `far ≤ 16`，每段 `near < far`。
- 每段引用一张同尺寸 RGBA8 颜色纹理（最长边 ≤ 32）与密度倍率 `m ∈ [0,4]`；
  可使用内置真实纹理、导入 PNG（浏览器走 `decodePlatformPNG`，Node 走项目自带
  PNG 解码器），来源保留 `id/name/file/hash` 与原像素。
- RGB 字节 `/255` 直接作为本轮线性雾色，不做色彩管理；逐点密度
  `rho = m × alpha/255`。`alpha=0` 是真空（rho=0，不增色不吸收）；
  不透明黑（RGB=0, alpha=255, rho>0）照样吸收。
- 每像素近→远累积：`T=1, C=0`；真正走过长度 `l` 时
  `t = 2^(−rho·l)`，`C += T(1−t)·color`，`T *= t`；`rho=0` 无贡献。
  默认远端为黑色不透明幕（加 `T·0`）。
- 深度 `d` 插入不透明物体/黑幕时只累积 `[0,d)`；落在段内只取该段到 `d` 的部分，
  最后 `C += T·objectRGB`。浮点结果用于判定（容差 1e-9）；仅显示/PNG 导出时
  `Math.round(clamp(v)·255)` 为不透明 RGBA。
- 交接分组：把原段按顺序划成 `g ≤ K`（K 为 1..段数的“最多组数”）个相邻组，
  不丢段、不重排、不改总深度。单段组原样保留；多段组逐像素合并为均匀段：
  `tau_i = rho_i·l_i`，`newRho = Σtau_i / Σl_i`，
  `newColor = Σ(tau_i·color_i)/Σtau_i`（`Σtau=0` 时雾色为 0）。
  不是把多段 RGBA 叠成一个平面。
- 成品 JSON（`Tile Weft fog product/1`）只含采用组的 `near/far` 与实际逐像素
  `rho[]`、`rgb[]`（长度 W·H / W·H·3），外加 `bake` 求解证据与 8 位校验戳；
  `verifyProduct` 校验戳、格式、尺寸、连续区间、有限数、rho∈[0,4]、RGB∈[0,1]。
  PNG 只是渲染输出，不充当深度载荷。
- 求解器枚举全部 `2^(n-1)` 相邻划分并按 `g≤K` 过滤；参考景用未合并原稿在
  `dA/dB` 黑幕下实际渲染；误差为全部像素×3 通道浮点平方差平均。先筛双硬限合格，
  再取 Pareto 非支配；自主策略 `balanced-minimax-normalized/v1`：在非支配前沿上
  最小化 `max(errA/limitA, errB/limitB)`（不偏向任一幕），平局取更少组、再取
  枚举顺序。无解时不替换 `state.adopted`，保留上一件；试算表与实际交接分离。
- 原稿指纹 `draftFingerprint` 覆盖全部端点/倍率/来源像素；换源、改像素、改端点或
  密度都会改变 hash，旧成品/缓存证据被标记失效，必须重新求解另烘；成品戳覆盖
  `bake`（含任何 `passed`/角色字段），手改颜色、密度或证据都会使校验失败。

## 2×2 校样结论（三张真实 PNG：红/黄/蓝，区间 [0,1)/[1,2)/[2,3)，倍率 1）

`dA=1, dB=2, K=2, 上限 1/40 与 1/50`：

| 分组 | 误差 A | 误差 B | 结论 |
|---|---|---|---|
| 合并前两段 + 保留末段 `[[0,1],[2]]`（G1） | 1/48 | 1/192 | 合格、非支配，交付为复核件 |
| 保留首段 + 合并后两段 `[[0],[1,2]]`（G2） | 0 | 1/64 | 合格、非支配，策略自主采用 |
| 全合一段 `[[0,1,2]]` | 1/36 | 1/24 | 越限，不可交付 |

边界：`K=1` 无解；`K=2` 且双限均 `1/100` 无解。

独立实体校样（全绿物体、`d=3/2`、像素 (0,0)、R−G 下限 0）：

- G1 包差 `1/2 − 3√2/8 = -0.030330085889910596` → 不可用；
- G2 包差 `1/2 − √2/4 = 0.14644660940672627` → 可用。

## 交付物 `deliverables/fog-proof/`

- `sources/`：`red/yellow/blue-2x2.png` 三张真源、`green-object-2x2.png` 实体、
  `red-2x2-edited.png` 改源像素（(1,1) 改为 (190,24,48)）。
- `products/`：`product-merge-first-two.json`（G1 复核成品）、
  `product-keep-first-merge-last-two.json`（G2 系统采用成品），均带戳与完整求解证据。
- `renders/`：原稿全景、参考黑幕 A/B、两份成品各自全景/黑幕 A/B、两份实体渲染、
  改源续做稿全景；全部由浮点结果四舍五入编码为真实 PNG，并被
  `scripts/verify-fog-artifacts.mjs` 逐字节重算核对。
- `project/fog-resume-project.json`：带戳续做工程＝改源后的未完工单＋绑定旧原稿
  hash 的上一成品 G2，可直接在 `resume.html`（390px）或 `fog.html` 打开续做。
- `REPORT.md`：完整数值表、冲突失色调深度解释、无解边界、复现步骤与文件清单；
  `manifest.json`：每个文件的字节数与 sha256、关键数值与边界状态。
- `browser-evidence/`：真实 Chromium（Playwright）走查截图与浏览器导出/保存的
  工程和成品，走查日志见 `walkthrough.log`。

## 代码地图

- `src/fog/model.mjs`：常量、RGBA/稿/参数校验、稳定序列化与 FNV 戳、原稿指纹。
- `src/fog/render.mjs`：逐像素 T/C 累积、黑幕/实体截取、MSE、浮点→RGBA。
- `src/fog/merge.mjs`：相邻划分枚举、合法性、逐像素 tau 合并与成品构造。
- `src/fog/solve.mjs`：参考渲染、候选评估、Pareto、自主采用策略、冲突解释、烘焙证据。
- `src/fog/project.mjs`：成品/工程封存戳与独立校验。
- `src/fog/proof.mjs`：校样规格与精确期望值（仅烘焙/测试/样例加载使用，求解器不依赖）。
- `src/fog/artifact-check.mjs`：制品目录独立核验库；`scripts/verify-fog-artifacts.mjs` 为 CLI。
- `src/fog/dom.mjs`、`src/fog/studio.mjs`、`src/fog/studio-boot.mjs`：雾台 UI。
- `src/fog/entity-page.mjs`：独立实体入口 UI。
- `test/fog.test.mjs`、`test/fog-deliverables.test.mjs`：回归。
