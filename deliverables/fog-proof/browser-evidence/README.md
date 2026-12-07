# 真实浏览器走查证据

使用环境内 Playwright + Chromium headless shell（159）对 `python3 serve.py --port 8000`
下的真实页面执行端到端走查，脚本 42 项断言全部通过，完整输出见 `walkthrough.log`。

- `shot-01-fog-studio-initial.png`：`fog.html` 首屏自动求解并采用 G2（误差 0, 1/64），
  左侧段编辑器/来源池/参数，右侧参考幕与成品画布、候选表、复核视图。
- `shot-02-fog-edited-stale.png`：导入真实 `red-2x2-edited.png` 并指派给第 1 段后，
  指纹变为 `89fabec2`，陈旧提示明确指出上一成品绑定旧 hash `2e50a081`。
- `shot-03-resume-390.png`：`resume.html` 在 390×844 视口（`scrollWidth=390`，无横向溢出）
  打开 UI 保存的改源工程并自动重新求解、继续改密度、再次保存。
- `shot-04-entity-G1-unusable.png` / `shot-05-entity-G2-usable.png`：独立实体页分别打开
  G1/G2 成品 + 全绿物体、d=3/2、(0,0)、R−G≥0；G1 判不可用（包差约 -0.0303301），
  G2 判可用（包差 0.1464466）。
- `browser-ui-saved-edited-project.json`：雾台“保存续做工程”按钮经浏览器下载的真实工程
  （改源未完工单 + 上一 G2 成品），即 390px 续做页打开的那份。
- `browser-390-resume-saved-project.json`：390px 续做页继续编辑后再次保存的工程。
- `browser-ui-exported-adopted-product.json`：雾台“导出采用成品 JSON”经浏览器下载的
  带戳成品（时间戳不同故戳不同于烘焙文件，分组与误差一致）。
- `browser-export-entity-G2-green-d1p5.png`：实体页“导出当前实体雾景 PNG”经浏览器
  `encodePNG` 生成的 2×2 RGBA PNG，像素为 `(146,109,19,255)`。

说明：本无头容器未安装中文字体，截图里的中文显示为方框；这是截图环境的字体缺失，
不影响 DOM 文本、事件与数值断言（走查通过 `textContent`/浮点读数/画布像素/下载字节
完成核验）。在带 CJK 字体的浏览器中文字正常显示。

复现走查（需要 Playwright 与随环境的 Chromium；非交付运行的必需项，`node --test`
与 `node scripts/verify-fog-artifacts.mjs` 不依赖浏览器）：

```bash
python3 serve.py --port 8000 &
LD_LIBRARY_PATH=/opt/pointwise-env/libs/lib/x86_64-linux-gnu:/opt/pointwise-env/libs/usr/lib/x86_64-linux-gnu \
  python3 /tmp/fog_walk.py
```
