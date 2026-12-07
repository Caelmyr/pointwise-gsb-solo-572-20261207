// Tile Weft fog studio controller (native DOM + browser APIs only).
// Mounts the complete volumetric-fog workbench into a container. Shared by
// fog.html (full page) and resume.html (390px standalone continuation page).

import { h, downloadText, downloadBytes, paintRgbaCanvas, uid } from './dom.mjs';
import { decodePlatformPNG, encodePNG } from '../archive/png.mjs';
import {
  makeSource, validateDraft, validateSettings, draftFingerprint, FogError,
  MAX_SEGMENTS, MAX_DEPTH, MAX_MULTIPLIER,
} from './model.mjs';
import { prepareDraft, accumulate, floatToRGBA, renderProductFloat } from './render.mjs';
import { solveFog, bakeRecord, STRATEGY_ID } from './solve.mjs';
import { sealProduct, sealFogProject, openFogProject, verifyProduct } from './project.mjs';
import { buildProofModel, PROOF } from './proof.mjs';

const PROOF_SOURCE_NAMES = {
  'proof-red': '校样红 (255,0,0) · 2×2 真源',
  'proof-yellow': '校样黄 (255,255,0) · 2×2 真源',
  'proof-blue': '校样蓝 (0,0,255) · 2×2 真源',
};

function fmtErr(v) {
  if (v === 0) return '0';
  return Number(v.toPrecision(8)).toString();
}

export function mountStudio(root, options = {}) {
  const compact = Boolean(options.compact);
  root.classList.add('fog-studio');
  if (compact) root.classList.add('compact');

  const initialProof = buildProofModel();
  const state = {
    sources: {},
    draft: structuredClone(initialProof.draft),
    settings: { ...initialProof.settings },
    result: null,
    adopted: null, // { sealed }
    reviewId: null,
  };
  for (const [id, s] of Object.entries(initialProof.sources)) {
    state.sources[id] = makeSource(id, s.image, { name: PROOF_SOURCE_NAMES[id] ?? id, kind: 'builtin-solid' });
  }

  const targets = new Map();

  // ------------------------------------------------------------ small views
  function canvasFigure(id, title, hint) {
    const canvas = h('canvas', { id: `cv-${id}`, class: 'fog-canvas', width: 2, height: 2, 'data-testid': `canvas-${id}` });
    const note = h('div', { class: 'canvas-note', id: `note-${id}` });
    const frame = h('div', { class: 'canvas-frame' }, [canvas, note]);
    const exportBtn = h('button', { type: 'button', class: 'mini-btn', 'data-export': id }, '下载此视图 PNG');
    const fig = h('figure', { class: 'fig' }, [
      frame,
      h('figcaption', {}, [title, h('span', { class: 'fig-hint' }, hint)]),
      exportBtn,
    ]);
    targets.set(id, { canvas, note, rgb: null, w: 2, h: 2, name: id });
    return fig;
  }

  function paint(id, rgb, w, h, noteText = '') {
    const target = targets.get(id);
    if (!target) return;
    target.rgb = rgb;
    target.w = w;
    target.h = h;
    const rgba = floatToRGBA(rgb, w, h);
    target.canvas.width = w;
    target.canvas.height = h;
    const ctx = target.canvas.getContext('2d');
    ctx.putImageData(new ImageData(Uint8ClampedArray.from(rgba.data), w, h), 0, 0);
    if (noteText) {
      target.note.textContent = noteText;
      target.note.classList.add('show');
    } else {
      target.note.textContent = '';
      target.note.classList.remove('show');
    }
  }

  function exportTarget(id) {
    const target = targets.get(id);
    if (!target || !target.rgb) throw new FogError('export-empty', '该视图还没有可导出的雾景。');
    const png = encodePNG(floatToRGBA(target.rgb, target.w, target.h));
    downloadBytes(`tile-weft-fog-${id}.png`, png, 'image/png');
  }

  // ------------------------------------------------------------------ shell
  const errorBox = h('div', { class: 'error-box', id: 'fog-error', role: 'alert' });
  const banner = h('div', { class: 'banner', id: 'solve-banner', 'data-testid': 'solve-banner' });
  const explainBox = h('div', { class: 'info-box', id: 'explain-box', style: 'display:none;white-space:pre-wrap' });
  const staleFlag = h('div', { class: 'stale-flag', id: 'stale-flag', 'data-testid': 'stale-flag' });
  const statusLine = h('p', { class: 'status-line', id: 'status-line', role: 'status' });

  const segmentList = h('div', { class: 'segment-list', id: 'segment-list', 'data-testid': 'segment-list' });
  const sourcePool = h('div', { class: 'source-pool', id: 'source-pool' });
  const sourceFile = h('input', { type: 'file', accept: 'image/png', id: 'source-file', 'aria-label': '导入颜色纹理 PNG' });
  const projectFile = h('input', { type: 'file', accept: 'application/json,.json', id: 'project-file', 'aria-label': '打开续做工程 JSON' });

  const kInput = h('input', { type: 'number', id: 'set-k', min: 1, max: 10, step: 1, 'data-testid': 'input-k', 'aria-label': '最多交接段数 K' });
  const daInput = h('input', { type: 'number', id: 'set-da', min: 0, max: 16, step: 'any', 'data-testid': 'input-dA', 'aria-label': '测试幕深度 dA' });
  const dbInput = h('input', { type: 'number', id: 'set-db', min: 0, max: 16, step: 'any', 'data-testid': 'input-dB', 'aria-label': '测试幕深度 dB' });
  const laInput = h('input', { type: 'number', id: 'set-la', min: 0, step: 'any', 'data-testid': 'input-limitA', 'aria-label': '误差上限 A' });
  const lbInput = h('input', { type: 'number', id: 'set-lb', min: 0, step: 'any', 'data-testid': 'input-limitB', 'aria-label': '误差上限 B' });

  const candidateBody = h('div', { class: 'table-wrap' });
  const reviewTitle = h('div', { class: 'hint', id: 'review-title' });
  const evidencePre = h('pre', { class: 'evidence-json', id: 'evidence-json' });

  const addSegmentBtn = h('button', { type: 'button', class: 'btn', id: 'btn-add-segment', 'data-testid': 'btn-add-segment' }, '＋ 添加深度段（≤10）');
  const importSourceLabel = h('label', { class: 'file-btn btn', for: 'source-file' }, ['导入 RGBA8 PNG 颜色纹理', sourceFile]);
  const loadProofBtn = h('button', { type: 'button', class: 'btn gold', id: 'btn-load-proof', 'data-testid': 'btn-load-proof' }, '载入交付的三张真实校样 PNG（红/黄/蓝 2×2）');
  const solveBtn = h('button', { type: 'button', class: 'primary', id: 'btn-solve', 'data-testid': 'btn-solve' }, '自主求解并采用一件双误差非支配成品');
  const saveProjectBtn = h('button', { type: 'button', class: 'btn', id: 'btn-save-project', 'data-testid': 'btn-save-project' }, '保存续做工程（原稿＋上一成品）');
  const openProjectLabel = h('label', { class: 'file-btn btn', for: 'project-file' }, ['打开续做工程 JSON', projectFile]);
  const exportAdoptedBtn = h('button', { type: 'button', class: 'btn', id: 'btn-export-adopted', 'data-testid': 'btn-export-adopted' }, '导出采用成品 JSON');
  const exportReviewBtn = h('button', { type: 'button', class: 'btn', id: 'btn-export-review', 'data-testid': 'btn-export-review' }, '导出当前复核分组 JSON');
  const entityLink = h('a', { class: 'btn', href: 'entity.html' }, '独立“放入实体”入口 →');
  const homeLink = h('a', { class: 'btn', href: 'index.html' }, '返回 RGBA 拼片工作台');

  const controls = h('aside', { class: 'fog-panel' }, [
    h('section', { class: 'card' }, [
      h('h2', {}, '① 深度原稿（未合并，可编辑）'),
      h('p', { class: 'hint' }, '1–10 段连续不重叠区间：首段近端为 0，远端不超过 16，near&lt;far；深度从相机向后增大。每段选一张同尺寸 RGBA8 颜色纹理（最长边 ≤32）与 0–4 密度倍率。RGB/255 即线性雾色；rho=倍率×alpha/255，alpha=0 为真空，黑色不透明仍吸收。'),
      segmentList,
      h('div', { class: 'row', style: 'margin-top:10px' }, [addSegmentBtn]),
      h('h3', {}, '颜色纹理来源（保留原像与哈希）'),
      sourcePool,
      h('div', { class: 'row', style: 'margin-top:10px' }, [importSourceLabel, loadProofBtn]),
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, '② 交接 K 与两个黑色测试幕硬限'),
      h('div', { class: 'input-grid' }, [
        h('label', { class: 'field' }, ['最多交接段数 K（1..段数）', kInput]),
        h('label', { class: 'field' }, ['dA 黑幕深度', daInput]),
        h('label', { class: 'field' }, ['dB 黑幕深度', dbInput]),
        h('label', { class: 'field' }, ['误差上限 A（@dA）', laInput]),
        h('label', { class: 'field' }, ['误差上限 B（@dB）', lbInput]),
      ]),
      h('p', { class: 'hint' }, '误差＝全部像素×RGB 三通道浮点平方差平均。系统在同原稿、同 K 与硬限下自动采用一份双误差非支配成品；无解则保留上一件，试算不冒充交接。'),
      solveBtn,
      staleFlag,
    ]),
    h('section', { class: 'card' }, [
      h('h2', {}, '③ 工程、成品与实体'),
      h('div', { class: 'row' }, [saveProjectBtn, openProjectLabel]),
      h('div', { class: 'row', style: 'margin-top:8px' }, [exportAdoptedBtn, exportReviewBtn]),
      h('div', { class: 'row', style: 'margin-top:8px' }, [entityLink, homeLink]),
      statusLine,
    ]),
  ]);

  const stage = h('section', { class: 'stage' }, [
    errorBox,
    banner,
    explainBox,
    h('section', { class: 'stage-card' }, [
      h('h2', {}, '④ 真实雾景（近→远 T/C 累积；下方 PNG 按钮导出四舍五入 RGBA）'),
      h('div', { class: 'figure-grid' }, [
        canvasFigure('live', '未合并原稿 · 全深度（默认黑色远幕）', '逐像素真实段累积'),
        canvasFigure('refA', `参考雾景 · 黑色幕 dA`, '未合并原稿实际渲染'),
        canvasFigure('refB', `参考雾景 · 黑色幕 dB`, '未合并原稿实际渲染'),
      ]),
    ]),
    h('section', { class: 'stage-card' }, [
      h('h2', {}, '⑤ 系统已采用的交接成品（仅含采用组的区间＋逐像素 rho/雾色）'),
      h('div', { class: 'figure-grid' }, [
        canvasFigure('adoptFull', '采用成品 · 全深度', '合并段均匀化后实际渲染'),
        canvasFigure('adoptA', '采用成品 · 黑色幕 dA', '与参考 A 同深度比较'),
        canvasFigure('adoptB', '采用成品 · 黑色幕 dB', '与参考 B 同深度比较'),
      ]),
    ]),
    h('section', { class: 'stage-card' }, [
      h('h2', {}, '⑥ 全部分组试算与另一份复核'),
      candidateBody,
      reviewTitle,
      h('div', { class: 'figure-grid', style: 'margin-top:10px' }, [
        canvasFigure('reviewFull', '复核分组 · 全深度', '点击下表“查看复核”切换'),
        canvasFigure('reviewA', '复核分组 · 黑色幕 dA', ''),
        canvasFigure('reviewB', '复核分组 · 黑色幕 dB', ''),
      ]),
      h('details', { class: 'evidence' }, [h('summary', {}, '查看可验证求解证据 JSON'), evidencePre]),
    ]),
  ]);

  const layout = h('div', { class: 'studio-grid' }, [controls, stage]);
  if (compact) root.append(h('div', { class: 'resume-ribbon' }, '390px 独立续做页 · 打开“改源后未完工单”继续'));
  root.append(layout);

  // ------------------------------------------------------------ state sync
  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.add('show');
  }
  function clearError() {
    errorBox.textContent = '';
    errorBox.classList.remove('show');
  }
  function setStatus(text) { statusLine.textContent = text; }

  function syncSettingsInputs() {
    kInput.value = String(state.settings.k);
    daInput.value = String(state.settings.dA);
    dbInput.value = String(state.settings.dB);
    laInput.value = String(state.settings.limitA);
    lbInput.value = String(state.settings.limitB);
    daInput.max = String(state.draft.segments.at(-1)?.far ?? 16);
    dbInput.max = daInput.max;
  }

  function readSettings() {
    const n = state.draft.segments.length;
    const far = state.draft.segments.at(-1)?.far ?? 0;
    return validateSettings({
      k: Number(kInput.value),
      dA: Number(daInput.value),
      dB: Number(dbInput.value),
      limitA: Number(laInput.value),
      limitB: Number(lbInput.value),
    }, n, far);
  }

  function currentFingerprint() {
    return draftFingerprint(state);
  }

  function syncStale() {
    const fp = currentFingerprint();
    const oldHash = state.adopted?.sealed?.bake?.draftHash ?? null;
    if (state.result && state.result.draftHash === fp && state.result.status === 'adopted') {
      staleFlag.classList.remove('show');
      staleFlag.textContent = '';
      return;
    }
    if (oldHash && oldHash !== fp) {
      staleFlag.classList.add('show');
      staleFlag.textContent = `原稿已改动（当前 hash ${fp.slice(0, 8)}）；上一成品绑定旧原稿 hash ${oldHash.slice(0, 8)}。旧缓存证据不会复用，请重新求解另烘。`;
    } else if (state.result && state.result.status === 'none' && state.adopted) {
      staleFlag.classList.add('show');
      staleFlag.textContent = `本轮试算无解：保留的上一成品绑定 hash ${oldHash?.slice(0, 8)}；调整 K、硬限、幕深或原稿后重新求解。`;
    } else {
      staleFlag.classList.remove('show');
      staleFlag.textContent = '';
    }
  }

  // ----------------------------------------------------------- segment UI
  function renderSourcePool() {
    sourcePool.replaceChildren();
    for (const source of Object.values(state.sources)) {
      const thumb = h('canvas', { class: 'source-thumb' });
      paintRgbaCanvas(thumb, source.image);
      sourcePool.append(h('div', { class: 'source-item', 'data-source': source.id }, [
        thumb,
        h('div', { class: 'source-meta' }, [
          h('div', { class: 'source-name', title: source.name }, source.name),
          h('div', { class: 'source-sub' }, `${source.image.width}×${source.image.height} · ${source.hash}${source.file ? ` · ${source.file}` : ''}`),
        ]),
      ]));
    }
  }

  function paintThumb(canvas, image) { paintRgbaCanvas(canvas, image); }

  function renderSegments() {
    segmentList.replaceChildren();
    state.draft.segments.forEach((seg, i) => {
      const source = state.sources[seg.sourceId];
      const card = h('div', { class: 'seg-card', 'data-card': i, 'data-testid': `segment-card-${i}` });
      const thumb = h('canvas', { class: 'seg-thumb' });
      if (source) paintThumb(thumb, source.image);

      const nearInput = h('input', {
        type: 'number', step: 'any', class: 'num-input', value: String(seg.near),
        'data-i': i, 'data-field': 'near', 'aria-label': `第${i + 1}段近端`,
      });
      if (i === 0) nearInput.disabled = true;
      const farInput = h('input', {
        type: 'number', step: 'any', class: 'num-input', value: String(seg.far),
        'data-i': i, 'data-field': 'far', 'aria-label': `第${i + 1}段远端`,
      });
      const multInput = h('input', {
        type: 'number', min: 0, max: String(MAX_MULTIPLIER), step: '0.01', class: 'num-input',
        value: String(seg.multiplier), 'data-i': i, 'data-field': 'mult', 'aria-label': `第${i + 1}段密度倍率`,
      });
      const select = h('select', {
        class: 'num-input', 'data-i': i, 'data-field': 'source', 'aria-label': `第${i + 1}段颜色纹理`,
      }, Object.values(state.sources).map((s) => h('option', { value: s.id, selected: s.id === seg.sourceId },
        `${s.name}（${s.image.width}×${s.image.height} ${s.hash}）`)));

      const rangeLabel = h('span', { class: 'seg-range', 'data-range': i },
        `[${seg.near}, ${seg.far}) · 长 ${Number((seg.far - seg.near).toFixed(6))}`);
      const removeBtn = h('button', {
        type: 'button', class: 'mini-btn danger', 'data-action': 'remove-seg', 'data-i': i,
        disabled: state.draft.segments.length <= 1,
      }, '删除');

      card.append(
        h('div', { class: 'seg-head' }, [
          h('span', { class: 'seg-title' }, `第 ${i + 1} 段`),
          h('span', { style: 'display:flex;gap:8px;align-items:center' }, [rangeLabel, removeBtn]),
        ]),
        h('div', { class: 'seg-source-row' }, [
          thumb,
          h('label', { class: 'field seg-source' }, ['颜色纹理（同尺寸 RGBA8）', select]),
        ]),
        h('div', { class: 'seg-grid' }, [
          h('label', { class: 'field' }, ['近端 near（首段固定 0）', nearInput]),
          h('label', { class: 'field' }, ['远端 far（≤16）', farInput]),
          h('label', { class: 'field' }, ['密度倍率 0–4', multInput]),
          h('label', { class: 'field' }, ['段序号', h('input', { type: 'text', class: 'num-input', value: `${i + 1} / ${state.draft.segments.length}`, disabled: true })]),
        ]),
      );
      segmentList.append(card);
    });
  }

  function updateRangeLabels() {
    segmentList.querySelectorAll('[data-range]').forEach((el) => {
      const i = Number(el.dataset.range);
      const seg = state.draft.segments[i];
      if (seg) el.textContent = `[${seg.near}, ${seg.far}) · 长 ${Number((seg.far - seg.near).toFixed(6))}`;
    });
  }

  // Commit one numeric segment input through full-chain validation.
  function commitNumberInput(el) {
    const i = Number(el.dataset.i);
    const field = el.dataset.field;
    const raw = el.value;
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) {
      throw new FogError('input-number', '端点/倍率必须是有限数字。');
    }
    const next = state.draft.segments.map((s) => ({ ...s }));
    if (field === 'mult') {
      next[i].multiplier = value;
    } else if (field === 'near') {
      if (i === 0) throw new FogError('first-near-zero', '首段近端固定为 0。');
      next[i].near = value;
      next[i - 1].far = value; // shared boundary keeps the chain continuous
    } else if (field === 'far') {
      next[i].far = value;
      if (i + 1 < next.length) next[i + 1].near = value;
    } else {
      return;
    }
    validateDraft({ ...state.draft, segments: next }, state.sources);
    state.draft.segments = next;
    // Mirror the shared boundary into the linked input without rebuilding.
    const link = (idx, f) => segmentList.querySelector(`input[data-i="${idx}"][data-field="${f}"]`);
    if (field === 'near') {
      const linked = link(i - 1, 'far');
      if (linked && document.activeElement !== linked) linked.value = String(value);
    } else if (field === 'far' && i + 1 < state.draft.segments.length) {
      const linked = link(i + 1, 'near');
      if (linked && document.activeElement !== linked) linked.value = String(value);
    }
    updateRangeLabels();
  }

  function revertInput(el) {
    const i = Number(el.dataset.i);
    const field = el.dataset.field;
    const seg = state.draft.segments[i];
    if (seg) el.value = String(field === 'mult' ? seg.multiplier : seg[field]);
  }

  segmentList.addEventListener('input', (event) => {
    const el = event.target.closest('input[data-field]');
    if (!el) return;
    try {
      commitNumberInput(el);
      el.closest('.seg-card')?.classList.remove('invalid');
      clearError();
      refreshLiveStage();
      syncStale();
    } catch (e) {
      showError(e.message);
      el.closest('.seg-card')?.classList.add('invalid');
    }
  });
  segmentList.addEventListener('change', (event) => {
    const el = event.target.closest('input[data-field]');
    if (el) {
      el.closest('.seg-card')?.classList.remove('invalid');
      try { commitNumberInput(el); clearError(); refreshLiveStage(); syncStale(); }
      catch (e) { showError(`已拒绝该输入：${e.message}（字段已恢复为上一合法值）`); revertInput(el); }
      return;
    }
    const select = event.target.closest('select[data-field="source"]');
    if (select) {
      const i = Number(select.dataset.i);
      try {
        const candidate = state.draft.segments.map((s, idx) => idx === i ? { ...s, sourceId: select.value } : { ...s });
        validateDraft({ ...state.draft, segments: candidate }, state.sources);
        state.draft.segments = candidate;
        clearError();
        renderSegments();
        refreshLiveStage();
        syncStale();
      } catch (e) {
        showError(`拒绝更换颜色纹理：${e.message}`);
        select.value = state.draft.segments[i].sourceId;
      }
    }
  });
  segmentList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action="remove-seg"]');
    if (!btn) return;
    const i = Number(btn.dataset.i);
    try { removeSegment(i); clearError(); } catch (e) { showError(e.message); }
  });

  function removeSegment(i) {
    const segs = state.draft.segments;
    if (segs.length <= 1) throw new FogError('segment-count', '至少保留 1 段。');
    const removed = segs[i];
    segs.splice(i, 1);
    if (i > 0) {
      segs[i - 1].far = removed.far; // absorb interval into previous segment
    } else {
      segs[0].near = 0; // new first segment extends back to depth 0
    }
    validateDraft(state.draft, state.sources);
    renderSegments();
    syncSettingsInputs();
    refreshLiveStage();
    syncStale();
    setStatus(`已删除第 ${i + 1} 段，其深度区间并入相邻段；当前 ${segs.length} 段。`);
  }

  addSegmentBtn.addEventListener('click', () => {
    try {
      const segs = state.draft.segments;
      if (segs.length >= MAX_SEGMENTS) throw new FogError('segment-count', `最多 ${MAX_SEGMENTS} 段，不能继续添加。`);
      const last = segs[segs.length - 1];
      const near = last.far;
      const far = near + 1;
      if (far > MAX_DEPTH) throw new FogError('depth-max', `新段远端 ${far} 超过 ${MAX_DEPTH}；请先缩短现有端点。`);
      segs.push({ id: uid('seg'), near, far, multiplier: 1, sourceId: last.sourceId });
      renderSegments();
      syncSettingsInputs();
      refreshLiveStage();
      syncStale();
      clearError();
    } catch (e) { showError(e.message); }
  });

  // ------------------------------------------------------------- imports
  sourceFile.addEventListener('change', async () => {
    const file = sourceFile.files?.[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const image = await decodePlatformPNG(bytes);
      const id = uid('imp');
      const source = makeSource(id, image, { name: file.name || '导入 PNG', kind: 'imported-png', file: file.name });
      state.sources[id] = source;
      renderSourcePool();
      renderSegments();
      clearError();
      setStatus(`已导入真实 PNG 来源「${source.name}」：${image.width}×${image.height}，哈希 ${source.hash}。在段卡片下拉中选用。`);
    } catch (e) {
      showError(`PNG 导入被拒绝：${e.message}`);
    } finally {
      sourceFile.value = '';
    }
  });

  loadProofBtn.addEventListener('click', async () => {
    try {
      clearError();
      const base = new URL('deliverables/fog-proof/sources/', document.baseURI);
      const names = ['red-2x2.png', 'yellow-2x2.png', 'blue-2x2.png'];
      const buffers = await Promise.all(names.map(async (name) => {
        const res = await fetch(new URL(name, base));
        if (!res.ok) throw new Error(`无法读取交付源图 ${name}（HTTP ${res.status}）`);
        return new Uint8Array(await res.arrayBuffer());
      }));
      const images = await Promise.all(buffers.map((b) => decodePlatformPNG(b)));
      const meta = [
        ['proof-red', '校样红 (255,0,0) · 真实 PNG', 'sources/red-2x2.png'],
        ['proof-yellow', '校样黄 (255,255,0) · 真实 PNG', 'sources/yellow-2x2.png'],
        ['proof-blue', '校样蓝 (0,0,255) · 真实 PNG', 'sources/blue-2x2.png'],
      ];
      images.forEach((image, i) => {
        const [id, name, file] = meta[i];
        state.sources[id] = makeSource(id, image, { name, kind: 'proof-png', file });
      });
      const proof = buildProofModel();
      state.draft = structuredClone(proof.draft);
      state.settings = { ...proof.settings };
      state.result = null;
      state.reviewId = null;
      syncSettingsInputs();
      renderSegments();
      renderSourcePool();
      setStatus('已从交付目录解码三张真实 2×2 PNG 并重建 [0,1)/[1,2)/[2,3) 校样稿；正在自主求解…');
      await runSolve();
    } catch (e) {
      showError(`载入校样三源失败：${e.message}`);
    }
  });

  // --------------------------------------------------------- live preview
  function refreshLiveStage() {
    const prepared = prepareDraft(state.draft, state.sources);
    paint('live', accumulate(prepared.layers, prepared.width, prepared.height, null), prepared.width, prepared.height);
    const settings = readSettings();
    paint('refA', accumulate(prepared.layers, prepared.width, prepared.height, settings.dA, null), prepared.width, prepared.height);
    paint('refB', accumulate(prepared.layers, prepared.width, prepared.height, settings.dB, null), prepared.width, prepared.height);
    const aCap = `参考雾景 · 黑色幕 dA=${settings.dA}`;
    const bCap = `参考雾景 · 黑色幕 dB=${settings.dB}`;
    const figA = targets.get('refA')?.canvas.closest('figure');
    const figB = targets.get('refB')?.canvas.closest('figure');
    if (figA) figA.querySelector('.fig-hint').textContent = aCap;
    if (figB) figB.querySelector('.fig-hint').textContent = bCap;
  }

  for (const input of [kInput, daInput, dbInput, laInput, lbInput]) {
    input.addEventListener('input', () => {
      try {
        state.settings = readSettings();
        refreshLiveStage();
        syncStale();
        clearError();
      } catch (e) { showError(e.message); }
    });
  }

  // ------------------------------------------------------------ solving
  function renderCandidateTable(result) {
    candidateBody.replaceChildren();
    const table = h('table', { class: 'candidate-table', 'data-testid': 'candidate-table' });
    table.append(h('thead', {}, h('tr', {}, [
      h('th', {}, '合法分组（相邻连续，≤K 组）'), h('th', {}, '组数'),
      h('th', {}, `误差 A @dA=${result.settings.dA}`), h('th', {}, `误差 B @dB=${result.settings.dB}`),
      h('th', {}, '硬限'), h('th', {}, '非支配'), h('th', {}, '平衡评分'), h('th', {}, '复核'),
    ])));
    const tbody = h('tbody');
    for (const c of result.candidates) {
      const passA = c.errors.a <= result.settings.limitA;
      const passB = c.errors.b <= result.settings.limitB;
      const row = h('tr', {
        class: [c.id === result.adoptedId ? 'row-adopted' : '', c.feasible ? '' : 'row-infeasible'].join(' ').trim(),
        'data-candidate': c.id,
      }, [
        h('td', {}, c.label + (c.id === result.adoptedId ? '（系统采用）' : '')),
        h('td', {}, String(c.groupCount)),
        h('td', { 'data-testid': `err-a-${c.id}` }, fmtErr(c.errors.a)),
        h('td', { 'data-testid': `err-b-${c.id}` }, fmtErr(c.errors.b)),
        h('td', {}, [
          h('span', { class: `badge ${c.feasible ? 'ok' : 'no'}` }, c.feasible ? '双限合格' : '越限'),
        ]),
        h('td', {}, c.nondominated ? h('span', { class: 'badge pareto' }, '非支配') : h('span', { class: 'badge no' }, '—')),
        h('td', {}, Number.isFinite(c.score) ? c.score.toFixed(4) : '∞'),
        h('td', {}, h('button', {
          type: 'button', class: 'mini-btn', 'data-review': c.id, 'data-testid': `review-${c.id}`,
        }, '查看复核')),
      ]);
      tbody.append(row);
    }
    table.append(tbody);
    candidateBody.append(table);
  }

  candidateBody.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-review]');
    if (!btn || !state.result) return;
    state.reviewId = btn.dataset.review;
    renderReview();
    document.getElementById('review-title')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  function paintAdoptedView() {
    if (!state.adopted) {
      for (const id of ['adoptFull', 'adoptA', 'adoptB']) paint(id, new Float64Array(0), 2, 2, '尚无已采用成品');
      return;
    }
    const product = verifyProduct(state.adopted.sealed);
    const s = state.settings;
    paint('adoptFull', renderProductFloat(product, {}), product.width, product.height);
    paint('adoptA', renderProductFloat(product, { cutoff: s.dA }), product.width, product.height);
    paint('adoptB', renderProductFloat(product, { cutoff: s.dB }), product.width, product.height);
    const figA = targets.get('adoptA')?.canvas.closest('figure');
    const figB = targets.get('adoptB')?.canvas.closest('figure');
    if (figA) figA.querySelector('.fig-hint').textContent = `成品 ${product.bake?.groupingLabel ?? ''} · dA=${s.dA}`;
    if (figB) figB.querySelector('.fig-hint').textContent = `成品 ${product.bake?.groupingLabel ?? ''} · dB=${s.dB}`;
  }

  function renderReview() {
    if (!state.result) return;
    const candidate = state.result.candidates.find((c) => c.id === state.reviewId)
      ?? state.result.candidates.find((c) => c.id === state.result.adoptedId)
      ?? state.result.candidates[0];
    state.reviewId = candidate.id;
    paint('reviewFull', candidate.renderFull, resultWidth(), resultHeight());
    paint('reviewA', candidate.renderA, resultWidth(), resultHeight());
    paint('reviewB', candidate.renderB, resultWidth(), resultHeight());
    reviewTitle.textContent = `复核分组 ${candidate.id}：${candidate.label}｜误差 A=${fmtErr(candidate.errors.a)}，B=${fmtErr(candidate.errors.b)}｜${candidate.feasible ? '双限合格' : '越限'}${candidate.nondominated ? '｜非支配' : ''}`;
  }
  function resultWidth() { return state.result?.width ?? state.draft.width ?? 2; }
  function resultHeight() { return state.result?.height ?? state.draft.height ?? 2; }

  function renderBanner(result) {
    banner.classList.remove('adopted', 'none', 'stale');
    if (result.status === 'adopted') {
      const c = result.adopted;
      banner.classList.add('adopted');
      banner.textContent =
        `✅ 系统自主采用（单件交接）：${c.label}\n` +
        `策略 ${result.strategy}；K=${result.settings.k}。\n` +
        `真实浮点误差：dA=${result.settings.dA} → ${fmtErr(c.errors.a)}（上限 ${result.settings.limitA}）；` +
        `dB=${result.settings.dB} → ${fmtErr(c.errors.b)}（上限 ${result.settings.limitB}）。\n` +
        `该分组在所有合法分组中双误差非支配；成品 JSON 只含所采用组的区间与实际逐像素密度/雾色，不带隐藏原段。`;
      explainBox.style.display = 'block';
      explainBox.textContent = result.explanation?.text ?? '';
    } else {
      banner.classList.add('none');
      const near = (result.nearMiss ?? []).slice(0, 3).map((c) =>
        `· ${c.label}：A=${fmtErr(c.errors.a)}（限 ${result.settings.limitA}），B=${fmtErr(c.errors.b)}（限 ${result.settings.limitB}）`).join('\n');
      banner.textContent =
        `⚠ 在当前原稿、K=${result.settings.k} 与双硬限（A≤${result.settings.limitA}，B≤${result.settings.limitB}）下，没有合法的双误差非支配成品。\n` +
        `本轮全部为试算；系统保留上一件已交接成品（⑤ 区与“导出采用成品 JSON”仍为上一件），不以试算替换交接。\n` +
        `最接近的试算：\n${near || '（无候选）'}\n` +
        `可放宽上限、增大 K、调整测试幕深度或修改原稿后重新求解。`;
      explainBox.style.display = 'none';
      explainBox.textContent = '';
    }
  }

  function renderEvidence(result) {
    const summary = {
      draftHash: result.draftHash,
      strategy: result.strategy,
      status: result.status,
      settings: result.settings,
      adoptedId: result.adoptedId,
      adopted: result.adopted ? {
        id: result.adopted.id, label: result.adopted.label, grouping: result.adopted.grouping,
        groupCount: result.adopted.groupCount, errors: result.adopted.errors, score: result.adopted.score,
        productStamp: state.adopted?.sealed?.stamp ?? null,
      } : null,
      paretoIds: result.paretoIds,
      candidates: result.candidates.map((c) => ({
        id: c.id, label: c.label, grouping: c.grouping, groupCount: c.groupCount,
        errors: c.errors, feasible: c.feasible, nondominated: c.nondominated, score: c.score,
      })),
      conflict: result.explanation ? {
        lossCurtain: result.explanation.lossCurtain, lossDepth: result.explanation.lossDepth,
        lossPixel: result.explanation.lossPixel, lossChannel: result.explanation.lossChannel,
        refValue: result.explanation.refValue, gotValue: result.explanation.gotValue,
      } : null,
    };
    evidencePre.textContent = JSON.stringify(summary, null, 2);
  }

  async function runSolve() {
    clearError();
    try {
      // Commit any still-open typed values.
      segmentList.querySelectorAll('input[data-field]').forEach((el) => {
        try { commitNumberInput(el); } catch { /* the handler shows the error on interaction */ }
      });
      state.settings = readSettings();
      const result = solveFog(state);
      state.result = result;
      paint('live', result.references.full, result.width, result.height);
      paint('refA', result.references.a, result.width, result.height);
      paint('refB', result.references.b, result.width, result.height);
      renderCandidateTable(result);
      renderBanner(result);
      renderEvidence(result);

      if (result.status === 'adopted') {
        const candidate = result.adopted;
        const sealed = sealProduct(candidate.product, bakeRecord(result, candidate, 'adopted'));
        verifyProduct(sealed);
        state.adopted = { sealed };
        state.reviewId = result.candidates.find((c) => c.nondominated && c.id !== candidate.id)?.id ?? candidate.id;
        setStatus(`已烘制并采用 ${candidate.id}（${candidate.label}）；draftHash ${result.draftHash}，成品戳 ${sealed.stamp}。`);
      } else {
        setStatus(state.adopted
          ? `本轮无解：保留上一成品（戳 ${state.adopted.sealed.stamp}）；试算表已更新。`
          : '本轮无解且尚无历史成品；请调整参数或原稿。');
      }
      paintAdoptedView();
      renderReview();
      syncStale();
      return result;
    } catch (e) {
      showError(`求解被拒绝：${e.message}`);
      throw e;
    }
  }
  solveBtn.addEventListener('click', () => { runSolve().catch(() => {}); });

  // ------------------------------------------------------------- exports
  root.addEventListener('click', (event) => {
    const exportBtn = event.target.closest('[data-export]');
    if (exportBtn) {
      try { exportTarget(exportBtn.dataset.export); }
      catch (e) { showError(e.message); }
    }
  });

  exportAdoptedBtn.addEventListener('click', () => {
    try {
      if (!state.adopted) throw new FogError('no-product', '还没有可导出的已采用成品；请先成功求解一次。');
      const product = verifyProduct(state.adopted.sealed);
      const hash = product.bake?.draftHash ?? 'draft';
      downloadText(`tile-weft-fog-product-adopted-${hash.slice(0, 8)}.json`,
        JSON.stringify(state.adopted.sealed, null, 2));
      setStatus('已导出采用成品 JSON（浮点格式，含校验戳与求解证据）。');
    } catch (e) { showError(e.message); }
  });

  exportReviewBtn.addEventListener('click', () => {
    try {
      if (!state.result) throw new FogError('no-trial', '请先运行求解生成候选。');
      const candidate = state.result.candidates.find((c) => c.id === state.reviewId) ?? state.result.adopted;
      if (!candidate) throw new FogError('no-review', '没有可导出的复核分组。');
      const role = candidate.id === state.result.adoptedId ? 'adopted' : 'review-nondominated';
      const sealed = sealProduct(candidate.product, bakeRecord(state.result, candidate, role));
      verifyProduct(sealed);
      downloadText(`tile-weft-fog-product-${candidate.id.toLowerCase()}.json`, JSON.stringify(sealed, null, 2));
      setStatus(`已导出复核成品 ${candidate.id}（${candidate.label}）。`);
    } catch (e) { showError(e.message); }
  });

  saveProjectBtn.addEventListener('click', () => {
    try {
      const settings = readSettings();
      const project = sealFogProject({
        app: 'Tile Weft fog studio',
        kind: 'fog-resume-order',
        note: '雾台续做工程：当前未完工原稿 + 上一已采用成品（可能绑定更早的原稿 hash）。',
        draft: state.draft,
        sources: state.sources,
        settings,
        previousProduct: state.adopted?.sealed ?? null,
        savedAt: new Date().toISOString(),
      });
      downloadText('tile-weft-fog-project.json', JSON.stringify(project, null, 2));
      setStatus('已保存 tile-weft-fog-project.json：含当前原稿、来源像素、参数与上一成品。');
    } catch (e) { showError(`保存工程失败：${e.message}`); }
  });

  projectFile.addEventListener('change', async () => {
    const file = projectFile.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const body = openFogProject(raw);
      state.sources = body.sources;
      state.draft = body.draft;
      state.settings = body.settings;
      state.result = null;
      state.reviewId = null;
      state.adopted = body.previousProduct ? { sealed: body.previousProduct } : null;
      syncSettingsInputs();
      renderSegments();
      renderSourcePool();
      paintAdoptedView();
      refreshLiveStage();
      const fp = draftFingerprint(state);
      const oldHash = body.previousProduct?.bake?.draftHash ?? null;
      setStatus(`已在${compact ? ' 390px 续做页' : '雾台'}打开工程：原稿 hash ${fp.slice(0, 8)}；上一成品绑定 ${oldHash ? oldHash.slice(0, 8) : '无'}${oldHash && oldHash !== fp ? '（与当前改源原稿不一致，将重新另烘）' : ''}。`);
      await runSolve();
    } catch (e) {
      showError(`打开续做工程失败：${e.message}`);
    } finally {
      projectFile.value = '';
    }
  });

  // -------------------------------------------------------------- boot
  renderSourcePool();
  renderSegments();
  syncSettingsInputs();
  try {
    refreshLiveStage();
  } catch (e) { showError(e.message); }
  runSolve().catch(() => {});

  // Minimal automation/debug handle (the UI itself is fully usable by hand).
  root.ownerDocument.defaultView.__tileWeftFogStudio = {
    runSolve: () => runSolve(),
    loadProofPack: loadProofBtn.click.bind(loadProofBtn),
    state: () => ({
      draftHash: currentFingerprint(),
      segmentCount: state.draft.segments.length,
      resultStatus: state.result?.status ?? null,
      adoptedId: state.result?.adoptedId ?? null,
      adoptedLabel: state.result?.adopted?.label ?? null,
      adoptedErrors: state.result?.adopted?.errors ?? null,
      adoptedStamp: state.adopted?.sealed?.stamp ?? null,
      candidates: state.result?.candidates.map((c) => ({
        id: c.id, label: c.label, errors: c.errors, feasible: c.feasible, nondominated: c.nondominated,
      })) ?? [],
    }),
  };

  return { state, runSolve };
}
