# Tile Weft 体积雾校样交付报告

生成时间：2026-12-07T07:47:02.910Z

## 1. 校样原稿（三张真实 2×2 不透明 PNG）

- 近→远：全图红 `(255,0,0)` → `sources/red-2x2.png`，区间 [0,1)
- 全图黄 `(255,255,0)` → `sources/yellow-2x2.png`，区间 [1,2)
- 全图蓝 `(0,0,255)` → `sources/blue-2x2.png`，区间 [2,3)
- 三段密度倍率均为 1（不透明 alpha=255，故每像素 rho=1）
- 实体校样物体：全绿 `(0,255,0)` → `sources/green-object-2x2.png`

RGB 字节 /255 直接作为本轮线性雾色；判定全部使用浮点，容差 1e-9；仅 PNG 导出乘 255 四舍五入。

## 2. 黑幕误差（误差 = 全部 4 像素 × 3 通道浮点平方差平均）

测试幕 dA=1、dB=2，K=2，硬限 1/40=0.025 与 1/50=0.02。参考景按未合并原稿实际渲染。

| 分组 | 成品文件 | 误差 A @dA=1 | 误差 B @dB=2 | 硬限判定 | 非支配 |
|---|---|---|---|---|---|
| 合并前两段 + 保留末段 [[0,1],[2]] | `products/product-merge-first-two.json` | 2.083333e-2 (≈0.020833) = 1/48 | 5.208333e-3 (≈0.005208) = 1/192 | 合格 | 是（复核件） |
| 保留首段 + 合并后两段 [[0],[1,2]] | `products/product-keep-first-merge-last-two.json` | 0.000000e+0 (≈0.000000) = 0 | 1.562500e-2 (≈0.015625) = 1/64 | 合格 | 是（**系统自主采用**） |
| 全合一段 [[0,1,2]] | （不可交付） | 2.777778e-2 (≈0.027778) = 1/36 | 4.166667e-2 (≈0.041667) = 1/24 | 不合格 | 否 |

两份合格成品互为双误差非支配：G1 在 dB 幕更准（1/192 vs 1/64），G2 在 dA 幕完全一致（0 vs 1/48）。
策略 `balanced-minimax-normalized/v1` 不指定先照顾哪个幕：在非支配前沿上最小化 `max(errA/limitA, errB/limitB)`
（G1 归一化最大占限 0.833333；G2 为 0.781250），
平局时取更少组、再取枚举顺序，因此系统自主实际交付 **G2（保留首段、合并后两段）**，G1 作为另一份复核成品一并交付。

## 3. 冲突时色调在哪个遮挡深度失去

- 当前实际采用「保留第 1 段 + 合并第 2–3 段」（2 个交接组；策略 balanced-minimax-normalized/v1：在双硬限内取归一化最大占限最小的非支配件）。
- 两幕真实浮点误差：dA=1 时 0.00000000000（上限 0.025）；dB=2 时 0.0156250000000（上限 0.02）。
- 当前雾景失去色调最明显的遮挡深度是黑色测试幕 dB=2：像素 (0,0) 的 R 通道 参考未合并原稿=0.75，采用成品=0.625，绝对差=0.125（该幕 MSE=0.01562500000）。
- 另一份可行的非支配分组「合并第 1–2 段 + 保留第 3 段」真实误差为 dA 幕 0.0208333333333、dB 幕 0.00520833333333；它与采用件互不支配（一项更小、另一项更大），系统不指定先照顾哪个幕，故按上述平衡策略自主交付当前件，该复核件可另行导出。

## 4. 无解边界（实际求解，非名称分支）

- K=1（只允许全合一段）：状态 `none`；全合误差 (1/36,1/24) 双双越限。
- K=2 但双限都为 1/100=0.01：状态 `none`；
  G1 的 A=1/48≈0.02083、G2 的 B=1/64=0.015625 均越限。
- 无解时工作台保留上一件已采用成品，试算表与实际交接严格区分；换源/改段后 draftHash 改变，必须重新求解另烘。

## 5. 独立“放入实体”校样

只使用深度成品 JSON + 自己的不透明物体 PNG（全绿），深度 d=3/2（位于半段内部，只截取该组到 d 的部分），
查像素 (0,0) 的 R−G 有号下限 0：

| 成品 | 正确包差 R−G | 数值 | 判定（≥0） | 实体渲染 PNG |
|---|---|---|---|---|
| G1 合并前两段 | 1/2 − 3√2/8 | -0.0303300859 | 不可用 | `renders/10-entity-merge-first-two-green-d1p5.png` |
| G2 合并后两段 | 1/2 − √2/4 | 0.1464466094 | 可用 | `renders/10-entity-keep-first-merge-last-two-green-d1p5.png` |

两件在发送方（黑幕双硬限）都合格；实体用途由新物体的位置、颜色与它遮掉的雾在当前成品上独立决定，
不借用发送方原段、旧黑幕 PNG、同源或总透过率结论。

## 6. 可续工程

`project/fog-resume-project.json` 是带校验戳的 Fog project：内含**改源后未完工单**
（红源 (1,1) 像素真实改色，见 `sources/red-2x2-edited.png` 与 `renders/12-resume-edited-draft-full.png`）
和**上一成品** G2（绑定未改原稿 draftHash）。打开 `resume.html`（390px 独立续做页）或 `fog.html`
载入该工程即可继续编辑、重新求解与导出。

## 7. 复现与验证

```bash
# 回归（无需安装/下载）
node --test --test-reporter=tap
# 重新烘焙本目录
node scripts/bake-fog-proof.mjs
# 独立校验全部成品 JSON 与渲染 PNG
node scripts/verify-fog-artifacts.mjs
# 打开应用
python3 serve.py --port 8000
# 首页 index.html（原 RGBA 拼片工作台）；fog.html 体积雾；entity.html 独立实体放入；resume.html 390px 续做
```

## 8. 交付文件

- `sources/red-2x2.png`（86 bytes, sha256 `de11064a1fe6798b…`）
- `sources/yellow-2x2.png`（86 bytes, sha256 `78e18a99eddb04e0…`）
- `sources/blue-2x2.png`（86 bytes, sha256 `6bffa6d3e3af5863…`）
- `sources/green-object-2x2.png`（86 bytes, sha256 `810e4f6295fc22b2…`）
- `sources/red-2x2-edited.png`（86 bytes, sha256 `04869504ad879414…`）
- `products/product-merge-first-two.json`（2884 bytes, sha256 `43b63c6e431b54f5…`）
- `products/product-keep-first-merge-last-two.json`（2846 bytes, sha256 `c869898c4b9fdb3c…`）
- `renders/01-draft-full.png`（86 bytes, sha256 `08c7dffca50fbc8e…`）
- `renders/02-reference-curtain-A-d1.png`（86 bytes, sha256 `adb1a883716c4d5f…`）
- `renders/03-reference-curtain-B-d2.png`（86 bytes, sha256 `9b8f88c1103a156d…`）
- `renders/04-product-merge-first-two-full.png`（86 bytes, sha256 `900771376ea0c2b7…`）
- `renders/05-product-merge-first-two-curtain-A-d1.png`（86 bytes, sha256 `de5990703453eb85…`）
- `renders/06-product-merge-first-two-curtain-B-d2.png`（86 bytes, sha256 `43afb10d676babb9…`）
- `renders/10-entity-merge-first-two-green-d1p5.png`（86 bytes, sha256 `7ccd72e9640bc70f…`）
- `renders/04-product-keep-first-merge-last-two-full.png`（86 bytes, sha256 `e1e8a6ffa0f879e1…`）
- `renders/05-product-keep-first-merge-last-two-curtain-A-d1.png`（86 bytes, sha256 `adb1a883716c4d5f…`）
- `renders/06-product-keep-first-merge-last-two-curtain-B-d2.png`（86 bytes, sha256 `053c1777d70b93d3…`）
- `renders/10-entity-keep-first-merge-last-two-green-d1p5.png`（86 bytes, sha256 `f5fdce3fd5a21e21…`）
- `renders/12-resume-edited-draft-full.png`（86 bytes, sha256 `b1700179af46fa79…`）
- `project/fog-resume-project.json`（5667 bytes, sha256 `c631cff1369d6616…`）
