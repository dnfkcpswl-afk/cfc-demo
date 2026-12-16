// layer: ui
/**
 * CFC v2.1 부트스트랩 — 어댑터·파이프라인 선택 → UI 마운트(DESIGN_v2 §2.1 main.js 역할).
 *
 * 이 파일만이 모든 계층을 안다. engine 은 DOM 을 모르고 data 는 아무것도 모른다(R1~R3).
 * 실패는 조용히 저하한다: WebGL2 없음 → Canvas2D, 네거티브 없음 → 원본 재현상, 소스 없음 → 절차적 장면.
 *
 * v2.1 수리 요약
 *  ② 재현상↔내보내기 대상 일치 + 네거티브 생성 경합 제거(소스 토큰·파라미터 스냅샷)
 *  ③ Contact Sheet 재열람은 원본 캔버스/네거티브에 연결, 내보낸 PNG 에 출처·output_px 기록
 *  ⑤ 모바일 필름 선택 UI, history 복원 화면 갱신, 비교(롱프레스·버튼) 실제 작동, 죽은 버튼·
 *     AI 롤 미등록 정리, 프롬프트 편집 반영, 슬라이더 이중 커밋 제거, 프리셋 조합 복원, window.CFC 운영 노출 제거
 */
import { qs, qsa, el, on, fmt, toast, announce, clamp } from './dom.js';
import { createStore } from './state.js';
import { createViewfinder } from './viewfinder.js';
import { createLiveCamera } from './camera-live.js';
import { createDarkroom } from './darkroom.js';
import { createGenerate } from './generate.js';
import { createContactSheet } from './contact-sheet.js';
import { createCompare } from './compare.js';

import { checkDataSchema } from '../data/index.js';
import { FILM_LIST, FILM_FAMILIES, FILM_STATS } from '../data/films.js';
import { getBody, bodyList } from '../data/cameras.js';
import { getLens, lensList } from '../data/lenses.js';
import { getProcess, processList } from '../data/processes.js';
import { PRESETS } from '../data/presets.js';
import { getFormat } from '../data/formats.js';
import { NOTICE } from '../data/i18n.js';

import { resolveRig, buildRenderParams, apertureOptions, lensesForBody, autoShutter, paramsForOutput } from '../engine/optics.js';
import { renderFrame, redevelop as redevelopNegative } from '../engine/canvas-pipeline.js';
import { createWebGLPipeline } from '../engine/webgl-pipeline.js';
import { exportTiled, exportDimensions, exportFileName, downloadBlob } from '../engine/tile-export.js';
import { buildManifest, captureLabelFor, copyText } from '../engine/manifest.js';
import { blobWithTextChunks, cfcTextEntries } from '../engine/png.js';
import * as imaging from '../engine/imaging.js';
import { makeScene, pickScene } from '../engine/scenes.js';

const store = createStore();
const previewMax = () => (window.matchMedia('(min-width: 1024px)').matches ? 1600 : 1100);
const DIAG_ENABLED = (() => {
  try {
    if (/[?&]cfc-diag=1\b/.test(location.search)) return true;
    const m = document.querySelector('meta[name="cfc-diag"]');
    return !!(m && m.getAttribute('content') === '1');
  } catch (e) {
    return false;
  }
})();

/* ------------------------------------------------------------------ 상태 */
let pipeline = null; // WebGL2 또는 null
let glCanvas = null; // WebGL2 렌더 전용 캔버스(표시 캔버스와 분리)
let backend = 'canvas2d';
let previewSource = null; // 현재 소스의 프리뷰용 캔버스(판형 크롭·축소)
let previewFull = null; // 축소 전 크롭본(내보내기 품질 기준)
let previewVersion = 0;
let sourceId = 0; // 소스 세대 — 네거티브·내보내기가 같은 이미지를 가리키는지 판단한다
let ui = {};
let renderQueued = false;
let undoStack = [];
let lastInteraction = 0;
let hiResTimer = null;
let exporting = false;
let cancelExportRequested = false;
const thumbCache = new Map();

function state() {
  return store.getState();
}

/* ------------------------------------------------------------ 조합·파라미터 */
function computeRig(extra = {}) {
  const s = state();
  const r = s.rig;
  const luma = s.source ? sampleLuma() : { average: 0.18 };
  const measured = luma[s.metering] != null ? luma[s.metering] : luma.average;
  return resolveRig({
    body: r.body,
    lens: r.lens,
    film: r.film,
    process: r.process,
    aperture: r.aperture,
    shutter: r.shutter,
    focus: r.focus,
    sceneLuma: measured,
    meterMode: s.metering,
    width: previewSource ? previewSource.width : 900,
    ...extra,
  });
}

function sampleLuma() {
  if (!previewSource) return { average: 0.18, center: 0.18, spot: 0.18 };
  if (!previewSource.__luma) previewSource.__luma = imaging.measureLuma(previewSource);
  return previewSource.__luma;
}

function currentParams(rig, refWidth) {
  const s = state();
  return buildRenderParams({
    rig,
    dev: s.dev,
    seed: 20261210,
    focusPoint: s.focusPoint,
    refWidth: refWidth || (previewSource ? previewSource.width : 0),
  });
}

/** 재현상 모드에서 지금 조합과 짝이 맞는 네거티브만 고른다(다른 이미지·다른 필름이면 쓰지 않는다). */
function pickNegative(rig) {
  const s = state();
  if (!s.redevelop || !s.activeNegativeId) return null;
  const neg = s.negatives.find((n) => n.id === s.activeNegativeId);
  if (!neg) return null;
  if (neg.filmId !== rig.film_id) return null;
  if (neg.sourceId != null && neg.sourceId !== sourceId) return null;
  return neg;
}

/* ------------------------------------------------------------------ 소스 관리 */
function loadSource(canvas, { name = '없음', captureSource = 'TEST_SCENE' } = {}, opts = {}) {
  const rig = computeRig();
  const aspect = rig.aspect || 1.5;
  const cropped = imaging.cropToAspect(canvas, aspect);
  previewFull = cropped;
  previewSource = imaging.fitTo(cropped, previewMax());
  previewVersion++;
  sourceId++;
  store.patch(
    {
      source: { id: sourceId, name, captureSource, width: previewFull.width, height: previewFull.height },
      presetIndex: null,
    },
    'source',
  );
  ui.viewfinder.setEmpty(false);
  ui.viewfinder.setAspect(aspect, rig.mask);
  ui.viewfinder.setBefore(previewSource);
  renderPreview();
  if (!opts.skipNegative) queueNegativeBuild();
  return previewSource;
}

/**
 * 네거티브 보관함 — 촬영/불러오기 직후 백그라운드로 밀도 버퍼를 만든다.
 * 작업을 예약한 시점의 소스 세대·조합·파라미터를 **그대로 캡처**하고, 실행 시점에 세대가 바뀌었으면 버린다.
 * (예전에는 실행 시점의 전역 previewSource/현재 조합을 읽어, 이미지 A 의 네거티브가 B 로 만들어졌다)
 */
function queueNegativeBuild() {
  if (!previewSource) return;
  const mySourceId = sourceId;
  const canvasRef = previewSource;
  const rigSnap = computeRig();
  const paramsSnap = currentParams(rigSnap, canvasRef.width);
  const build = () => {
    try {
      if (mySourceId !== sourceId) return; // 다른 소스로 넘어갔다 — 이 작업은 무효
      const { negative } = renderFrame(canvasRef, { film: rigSnap.film, process: rigSnap.process, params: paramsSnap });
      const thumb = makeThumbFromImageData(
        redevelopNegative(negative, { film: rigSnap.film, process: rigSnap.process, params: paramsSnap }),
      );
      store.addNegative({
        id: `neg-${mySourceId}-${Date.now()}`,
        negative,
        filmId: rigSnap.film.id,
        filmName: rigSnap.film.name,
        sourceId: mySourceId,
        width: negative.width,
        height: negative.height,
        sourcePx: [canvasRef.width, canvasRef.height],
        thumb,
        time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
      });
    } catch (err) {
      console.warn('[cfc] negative build failed', err);
    }
  };
  if (window.requestIdleCallback) requestIdleCallback(build, { timeout: 1200 });
  else setTimeout(build, 60);
}

function makeThumbFromImageData(imageData, maxSide = 180) {
  const scale = Math.min(1, maxSide / Math.max(imageData.width, imageData.height));
  const c = el('canvas');
  c.width = Math.max(1, Math.round(imageData.width * scale));
  c.height = Math.max(1, Math.round(imageData.height * scale));
  const tmp = el('canvas');
  tmp.width = imageData.width;
  tmp.height = imageData.height;
  tmp.getContext('2d').putImageData(imageData, 0, 0);
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(tmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

function makeThumb(canvas, maxSide = 180) {
  const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
  const c = el('canvas');
  c.width = Math.max(1, Math.round(canvas.width * scale));
  c.height = Math.max(1, Math.round(canvas.height * scale));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/* ------------------------------------------------------------------ 렌더 */
/** 조작 시작 — 낮은 해상도 렌더 + 손을 뗀 뒤 전체 해상도 재렌더 예약 */
function markInteraction() {
  lastInteraction = performance.now();
  clearTimeout(hiResTimer);
  hiResTimer = setTimeout(() => {
    lastInteraction = 0;
    scheduleRender('hi-res');
  }, 300);
}

function scheduleRender(reason) {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderPreview({ reason });
  });
}

function renderPreview() {
  if (!previewSource) {
    ui.viewfinder.setEmpty(true);
    return;
  }
  const s = state();
  const rig = computeRig();
  if (!rig || rig.error) {
    ui.viewfinder.setEmpty(true, '이 조합은 해석할 수 없습니다 — 바디·렌즈·필름을 다시 골라 주세요.');
    return;
  }
  const params = currentParams(rig);
  // 프레임 비율을 먼저 맞춘다 — 나중에 맞추면 layout 이 캔버스를 리사이즈하며 GL 결과를 지운다
  ui.viewfinder.setAspect(rig.aspect, rig.mask);
  const outW = ui.viewfinder.outCanvas.width;
  const outH = ui.viewfinder.outCanvas.height;
  let usedBackend = 'canvas2d';

  // 네거티브 재현상 경로 — 보관된 밀도에서 다시 현상(같은 소스·같은 필름일 때만)
  const neg = pickNegative(rig);
  if (neg) {
    const imageData = redevelopNegative(neg.negative, { film: rig.film, process: rig.process, params });
    ui.viewfinder.drawImageData(imageData);
    usedBackend = 'negative';
  } else if (backend === 'webgl2') {
    const res = pipeline.render({
      source: previewSource,
      width: outW,
      height: outH,
      film: rig.film,
      process: rig.process,
      params,
      live: false,
    });
    if (!res.ok) {
      backend = 'canvas2d';
      ui.viewfinder.drawImageData(renderCPUScaled(rig, params));
      usedBackend = 'canvas2d';
    } else {
      ui.viewfinder.drawImageSource(glCanvas);
      usedBackend = 'webgl2';
    }
  } else {
    ui.viewfinder.drawImageData(renderCPUScaled(rig, params));
    usedBackend = 'canvas2d';
  }

  // 비교 모드 — 원본을 함께 보관하고, 켜져 있으면 원본을 보여 준다
  ui.viewfinder.setBefore(previewSource);
  if (s.compare) ui.viewfinder.setCompareMode(true);

  const manifest = buildManifest({
    entry: s.tab === 'generate' ? 'generate' : s.tab === 'darkroom' ? 'darkroom' : 'camera',
    rig,
    params,
    source: s.source ? { ...s.source, source: s.source.captureSource } : { source: 'UNKNOWN' },
    film: rig.film,
    backend: usedBackend === 'negative' ? 'canvas2d' : usedBackend,
    outputPx: [previewSource.width, previewSource.height],
  });

  store.patch(
    { lastRender: { rig, film: rig.film, process: rig.process, params, manifest, backend: usedBackend, negativeId: neg ? neg.id : null } },
    'render',
  );
  paintStatus(rig, usedBackend);
  ui.darkroom.paint({ ...state(), lastRender: state().lastRender }, rig);
}

function renderCPUScaled(rig, params) {
  const target = ui.viewfinder.outCanvas;
  const long = Math.max(target.width, target.height);
  const src = previewSource;
  // 조작 중(260ms 이내)에는 0.62 배로 먼저 그려 반응을 살리고, 손을 떼면 전체 해상도로 다시 그린다
  const interacting = performance.now() - lastInteraction < 260;
  const quality = interacting ? 0.62 : 1;
  const scale = Math.min(1, (long * quality) / Math.max(src.width, src.height));
  const work = scale < 0.999 ? imaging.drawSource(src, Math.round(src.width * scale), Math.round(src.height * scale)) : src;
  const p = Object.assign({}, params, { refWidth: src.width });
  return renderFrame(work, { film: rig.film, process: rig.process, params: p, keepNegative: false }).imageData;
}

function renderLive(scratch) {
  if (!scratch) return;
  const rig = computeRig();
  const params = currentParams(rig);
  if (backend === 'webgl2') {
    const res = pipeline.render({
      source: scratch,
      width: ui.viewfinder.outCanvas.width,
      height: ui.viewfinder.outCanvas.height,
      film: rig.film,
      process: rig.process,
      params,
      live: true,
    });
    if (res && res.ok) ui.viewfinder.drawImageSource(glCanvas);
    else if (res && !res.ok) backend = 'canvas2d';
  } else {
    const small = imaging.fitTo(scratch, 640);
    const imageData = renderFrame(small, {
      film: rig.film,
      process: rig.process,
      params: Object.assign({}, params, { refWidth: small.width }),
    }).imageData;
    ui.viewfinder.drawImageData(imageData);
  }
}

function paintStatus(rig, used) {
  const q = (id, text) => {
    const n = qs(id);
    if (n) n.textContent = text;
  };
  q('#status-film', rig.film_name);
  q('#status-backend', used === 'webgl2' ? 'WebGL2' : used === 'negative' ? 'Negative Vault' : 'Canvas2D');
  q('#status-res', previewSource ? fmt.resolution(previewSource.width, previewSource.height) : '—');
  q('#status-color', NOTICE.color);
  const label = captureLabelFor(state().source ? state().source.captureSource : 'UNKNOWN');
  q('#capture-type', label);
  ui.viewfinder.setBadge(label);

  const meter = rig.meter;
  q('#meter-label', `${meter.label} · ${meter.mode_label}`);
  q('#meter-stops', `${fmt.stops(meter.stops)} stop`);
  q('#meter-ev', `EV100 설정 ${meter.ev100_settings} / 필요 ${meter.ev100_required}`);
  const bar = qs('#meter-bar');
  if (bar) {
    const pct = clamp((meter.stops + 3) / 6, 0, 1);
    bar.style.setProperty('--meter-pos', `${Math.round(pct * 100)}%`);
    bar.dataset.label = meter.label;
  }
  q('#dof-near', rig.dof.near_mm ? `${(rig.dof.near_mm / 1000).toFixed(2)} m` : '—');
  q('#dof-far', rig.dof.far_mm ? `${(rig.dof.far_mm / 1000).toFixed(2)} m` : '∞');
  q('#dof-hyper', `${Math.round(rig.dof.hyperfocal_mm / 1000)} m`);
  q('#dof-blur', `${rig.dof.blur_px} px · CoC ${rig.dof.coc_mm}mm`);
  q('#equiv-mm', `${rig.equiv_mm}mm 상당`);
  q('#rig-warn', rig.warnings.length ? `${rig.warnings.length}건 주의` : '조합 정상');
}

/* ------------------------------------------------------------------ 촬영 */
async function takeShot() {
  if (state().busy) return;
  store.patch({ busy: true }, 'busy');
  const btn = qs('#shutter-btn');
  btn?.classList.add('is-firing');
  try {
    let frame = null;
    let captureSource = 'UNKNOWN';
    if (ui.live && ui.live.isRunning()) {
      frame = ui.live.capture({ targetW: Math.min(2000, previewMax() * 1.4) });
      captureSource = 'LIVE_CAMERA';
    } else if (ui.live) {
      ui.live.flash();
      ui.live.shutterSound();
    }
    if (!frame) {
      if (!previewSource) {
        ui.generate.buildPrompt();
        const sceneId = pickScene(Date.now() / 1000);
        const rig = computeRig();
        const dims = exportDimensions({ aspect: rig.aspect, longSide: 1400 });
        const scene = makeScene(sceneId, dims.width, dims.height);
        loadSource(scene, { name: `테스트 장면 · ${sceneId}`, captureSource: 'TEST_SCENE' });
        announce('소스가 없어 테스트 장면으로 한 컷을 만들었습니다');
        return;
      }
      // 라이브가 꺼져 있으면 현재 뷰파인더 프레임을 한 컷으로(QA 수리 계승)
      frame = previewFull || previewSource;
      captureSource = state().source ? state().source.captureSource : 'UNKNOWN';
    }

    const rig = computeRig();
    const cropped = imaging.cropToAspect(frame, rig.aspect);
    const work = imaging.fitTo(cropped, previewMax());
    const params = Object.assign(currentParams(rig), { refWidth: work.width });
    const { imageData, negative } = renderFrame(work, { film: rig.film, process: rig.process, params });
    ui.viewfinder.drawImageData(imageData);

    if (captureSource === 'LIVE_CAMERA') {
      previewFull = cropped;
      previewSource = work;
      previewVersion++;
      sourceId++;
      store.patch({ source: { id: sourceId, name: '라이브 촬영', captureSource, width: cropped.width, height: cropped.height } }, 'source');
      ui.viewfinder.setBefore(previewSource);
    }

    const thumb = makeThumbFromImageData(imageData);
    const negId = `neg-shot-${sourceId}-${Date.now()}`;
    store.addNegative({
      id: negId,
      negative,
      filmId: rig.film.id,
      filmName: rig.film.name,
      sourceId,
      width: negative.width,
      height: negative.height,
      sourcePx: [work.width, work.height],
      thumb,
      time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
    });
    store.addToRoll({
      id: `frame-${Date.now()}`,
      thumb,
      name: state().source ? state().source.name : '프레임',
      captureSource,
      createdAt: Date.now(),
      negativeId: negId,
      asset: work, // 썸네일이 아니라 이 캔버스로 다시 연다(v2.1)
      assetPx: [work.width, work.height],
    });
    announce('한 컷을 촬영해 Contact Sheet 에 넣었습니다');
    toast('한 컷 — Contact Sheet 에 넣었습니다', 'ok');
  } catch (err) {
    console.error(err);
    toast(`촬영 실패: ${(err && err.message) || err}`, 'err');
  } finally {
    store.patch({ busy: false }, 'busy');
    setTimeout(() => btn?.classList.remove('is-firing'), 160);
  }
}

/* ------------------------------------------------------------- 파일 불러오기 */
async function uploadFromInput(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const canvas = await imaging.fileToCanvas(file);
    const big = imaging.fitTo(canvas, 3200);
    loadSource(big, { name: file.name, captureSource: 'UPLOAD' });
    toast(`${file.name} · ${big.width}×${big.height} 를 현상합니다`, 'ok');
    announce('사진을 불러왔습니다');
  } catch (err) {
    toast((err && err.message) || '사진을 열지 못했습니다', 'err');
  }
}

/* --------------------------------------------------------------- AI 결과 */
async function onAiImage(dataUrl, name, captureSource) {
  const img = await loadImage(dataUrl);
  const rig = computeRig();
  const cropped = imaging.cropToAspect(img, rig.aspect);
  const fitted = imaging.fitTo(cropped, previewMax());
  loadSource(cropped, { name, captureSource });
  store.setAi({ dataUrl, captureSource });
  // 생성 완료 문구가 약속한 대로 Contact Sheet 에도 넣는다(v2.1 — 예전에는 롤에 들어가지 않았다)
  const params = Object.assign(currentParams(rig), { refWidth: fitted.width });
  const { imageData, negative } = renderFrame(fitted, { film: rig.film, process: rig.process, params });
  const thumb = makeThumbFromImageData(imageData);
  const negId = `neg-ai-${sourceId}-${Date.now()}`;
  store.addNegative({
    id: negId,
    negative,
    filmId: rig.film.id,
    filmName: rig.film.name,
    sourceId,
    width: negative.width,
    height: negative.height,
    sourcePx: [fitted.width, fitted.height],
    thumb,
    time: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
  });
  store.addToRoll({
    id: `frame-ai-${Date.now()}`,
    thumb,
    name,
    captureSource,
    createdAt: Date.now(),
    negativeId: negId,
    asset: fitted,
    assetPx: [fitted.width, fitted.height],
  });
  toast('AI 이미지를 현상하고 Contact Sheet 에 넣었습니다', 'ok');
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 열지 못했습니다'));
    img.src = src;
  });
}

function onMockScene(sceneText) {
  const rig = computeRig();
  const dims = exportDimensions({ aspect: rig.aspect, longSide: 1400 });
  const id = pickScene(String(sceneText || '').length || Date.now());
  const scene = makeScene(id, dims.width, dims.height);
  loadSource(scene, { name: `절차적 장면 · ${id}`, captureSource: 'TEST_SCENE' });
  toast('절차적 장면으로 대체했습니다 (PROCEDURAL)', 'warn');
}

/* --------------------------------------------------------------- 내보내기 */
async function exportImage() {
  if (exporting) {
    toast('내보내기가 이미 진행 중입니다 — 취소를 누르면 멈춥니다', 'warn');
    return;
  }
  const rig = computeRig();
  if (!rig || rig.error) {
    toast('조합을 해석할 수 없어 내보낼 수 없습니다', 'warn');
    return;
  }
  const neg = pickNegative(rig);
  if (!previewFull && !neg) {
    toast('내보낼 프레임이 없습니다 — 먼저 촬영하거나 사진을 불러오세요', 'warn');
    return;
  }
  const longSide = state().exportLongSide || 4096;
  const dims = exportDimensions({ aspect: rig.aspect, longSide });
  const source = neg ? null : imaging.cropToAspect(imaging.fitTo(previewFull, longSide), rig.aspect);
  const params = paramsForOutput({
    rig,
    params: currentParams(rig),
    baseWidth: previewSource ? previewSource.width : dims.width,
    outputWidth: dims.width,
  });
  exporting = true;
  cancelExportRequested = false;
  const btn = qs('#export-btn');
  const cancelBtn = qs('#export-cancel');
  if (btn) btn.disabled = true;
  if (cancelBtn) cancelBtn.hidden = false;
  ui.darkroom.setProgress({ done: 0, total: 1, phase: 'render' });
  try {
    const res = await exportTiled({
      source: source || undefined,
      negative: neg ? neg.negative : null,
      film: rig.film,
      process: rig.process,
      params,
      width: dims.width,
      height: dims.height,
      tileSize: 1024,
      halo: 96,
      onProgress: (p) => ui.darkroom.setProgress(p),
      isCancelled: () => cancelExportRequested,
    });
    ui.darkroom.setProgress(null);
    if (res.cancelled) {
      toast('내보내기를 취소했습니다', 'warn');
      return;
    }
    const upscaleFrom = res.sourcePx && res.sourcePx[0] && res.sourcePx[0] < res.width ? res.sourcePx : null;
    const exportInfo = {
      px: [res.width, res.height],
      kind: res.sourceKind,
      sourcePx: res.sourcePx,
      tiles: res.tiles,
      ms: Math.round(res.ms),
      upscaleFrom,
      note: neg
        ? `네거티브 재현상 · 밀도 ${neg.width}x${neg.height} 에서 보간`
        : upscaleFrom
          ? `소스 ${upscaleFrom[0]}x${upscaleFrom[1]} 를 확대 — 광학 디테일은 늘지 않습니다`
          : null,
    };
    const manifest = buildManifest({
      entry: state().tab === 'generate' ? 'generate' : state().tab === 'darkroom' ? 'darkroom' : 'camera',
      rig,
      params,
      source: state().source ? { ...state().source, source: state().source.captureSource } : { source: 'UNKNOWN' },
      film: rig.film,
      backend: neg ? 'negative' : backend,
      outputPx: [res.width, res.height],
      previewPx: previewSource ? [previewSource.width, previewSource.height] : null,
      exportInfo,
    });
    const blob = await blobWithTextChunks(
      res.blob,
      cfcTextEntries(manifest, {
        negativePx: neg ? [neg.width, neg.height] : null,
        upscaleFrom,
      }),
    );
    downloadBlob(blob, exportFileName({ body: rig.body_name, film: rig.film.name }));
    store.addRecent({
      key: `${rig.film.id}|${rig.process_id}|${Date.now()}`,
      label: `${rig.film.name} · ${rig.process_name}`,
      detail: `${res.width}×${res.height} · ${res.tiles}타일 · ${(res.ms / 1000).toFixed(1)}s${neg ? ' · 네거티브' : ''}`,
      thumb: makeThumb(previewSource || source, 180),
      at: Date.now(),
    });
    store.patch({ lastRender: Object.assign({}, state().lastRender, { manifest, exportInfo }) }, 'render');
    toast(`내보냈습니다 · ${res.width}×${res.height} · ${(res.ms / 1000).toFixed(1)}초`, 'ok');
    announce(`PNG 내보내기 완료 ${res.width} 곱하기 ${res.height}`);
  } catch (err) {
    console.error(err);
    ui.darkroom.setProgress(null);
    toast(`내보내기 실패: ${(err && err.message) || err}`, 'err');
  } finally {
    exporting = false;
    if (btn) btn.disabled = false;
    if (cancelBtn) cancelBtn.hidden = true;
  }
}

function cancelExport() {
  if (!exporting) return;
  cancelExportRequested = true;
}

/* --------------------------------------------------------------- 프리셋·롤 */
function buildRigControls() {
  const bodySel = qs('#rig-body');
  const lensSel = qs('#rig-lens');
  const apSel = qs('#rig-aperture');
  const shSel = qs('#rig-shutter');
  const focus = qs('#rig-focus');
  if (!bodySel) return null;

  bodySel.innerHTML = '';
  for (const b of bodyList()) {
    bodySel.appendChild(el('option', { value: b.id, text: `${b.name} · ${getFormat(b.format).label}` }));
  }
  const refreshLenses = () => {
    const allowed = lensesForBody(state().rig.body, lensList());
    lensSel.innerHTML = '';
    for (const id of allowed) {
      const l = getLens(id);
      lensSel.appendChild(el('option', { value: id, text: `${l.name} · ${l.focal_mm}mm` }));
    }
    if (!allowed.includes(state().rig.lens) && allowed.length) store.setRig({ lens: allowed[0] }, 'lens-auto');
  };
  const refreshApertures = () => {
    const lens = getLens(state().rig.lens);
    apSel.innerHTML = '';
    for (const a of apertureOptions(state().rig.lens)) {
      apSel.appendChild(el('option', { value: a, text: `f/${a}` }));
    }
    if (lens) store.setRig({ aperture: clamp(state().rig.aperture, lens.max_aperture, lens.min_aperture) }, 'ap-auto');
  };
  const refreshShutter = () => {
    const body = getBody(state().rig.body);
    shSel.innerHTML = '';
    for (const s of body.shutter_speeds) shSel.appendChild(el('option', { value: s, text: s }));
  };
  const sync = () => {
    bodySel.value = state().rig.body;
    lensSel.value = state().rig.lens;
    apSel.value = String(state().rig.aperture);
    shSel.value = state().rig.shutter;
    if (focus) {
      focus.value = state().rig.focus;
      const out = qs('#rig-focus-out');
      if (out) out.textContent = `${(state().rig.focus / 1000).toFixed(2)} m`;
    }
  };

  refreshLenses();
  refreshApertures();
  refreshShutter();
  sync();

  on(bodySel, 'change', () => {
    store.setRig({ body: bodySel.value }, 'body');
    refreshLenses();
    refreshApertures();
    refreshShutter();
    sync();
  });
  on(lensSel, 'change', () => {
    store.setRig({ lens: lensSel.value }, 'lens');
    refreshApertures();
    sync();
  });
  on(apSel, 'change', () => store.setRig({ aperture: Number(apSel.value) }, 'aperture'));
  on(shSel, 'change', () => store.setRig({ shutter: shSel.value }, 'shutter'));
  if (focus) {
    on(focus, 'input', () => {
      const out = qs('#rig-focus-out');
      if (out) out.textContent = `${(focus.value / 1000).toFixed(2)} m`;
      store.setRig({ focus: Number(focus.value) }, 'focus');
    });
  }

  const meterSel = qs('#meter-mode');
  if (meterSel) {
    meterSel.value = state().metering;
    on(meterSel, 'change', () => store.patch({ metering: meterSel.value }, 'metering'));
  }
  return { refreshLenses, refreshApertures, refreshShutter, sync };
}

/**
 * 필름 레일 — PC 사이드 레일과 모바일 필름 시트에 같은 목록을 그린다.
 * (v2.1: 예전에는 `.rail` 안에만 있어 1024px 미만에서 필름 23종을 고를 수 없었다)
 */
function buildFilmRail() {
  const hosts = [
    { rail: qs('#film-rail'), fam: qs('#family-tabs') },
    { rail: qs('#film-rail-mobile'), fam: qs('#family-tabs-mobile') },
  ].filter((h) => h.rail);
  if (!hosts.length) return;
  let family = 'all';
  const families = [{ id: 'all', label: `전체 ${FILM_STATS.total}` }, ...FILM_FAMILIES];

  function chip(f, onPick) {
    return el('button', {
      class: `chip${f.id === family ? ' is-active' : ''}`,
      type: 'button',
      text: f.label,
      onclick: () => {
        family = f.id;
        onPick();
        paintAll();
      },
    });
  }

  function paintAll() {
    for (const h of hosts) {
      if (h.fam) {
        h.fam.innerHTML = '';
        for (const f of families) h.fam.appendChild(chip(f, () => paintAll()));
      }
      h.rail.innerHTML = '';
      const list = FILM_LIST.filter((f) => family === 'all' || f.family === family);
      for (const f of list) {
        const active = state().rig.film === f.id;
        const card = el('button', {
          class: `film-card${active ? ' is-active' : ''}${f.s1_candidate ? ' is-s1' : ''}`,
          type: 'button',
          'aria-pressed': active ? 'true' : 'false',
          'data-film': f.id,
          onclick: () => {
            store.setRig({ film: f.id }, 'film');
            paintAll();
            closeFilmSheet();
          },
        });
        card.appendChild(el('span', { class: 'film-name', text: f.name }));
        card.appendChild(
          el('span', { class: 'film-sub', text: `${f.kind} · ISO ${f.iso} · 곡선 ${f.curve_grade}${f.s1_candidate ? ' · S1' : ''}` }),
        );
        h.rail.appendChild(card);
      }
    }
  }
  paintAll();
  return paintAll;
}

function openFilmSheet() {
  const m = qs('#film-modal');
  if (m) m.hidden = false;
}
function closeFilmSheet() {
  const m = qs('#film-modal');
  if (m) m.hidden = true;
}

function buildPresets() {
  const host = qs('#preset-list');
  if (!host) return;
  host.innerHTML = '';
  for (const p of PRESETS) {
    host.appendChild(
      el('button', {
        class: 'preset-row',
        type: 'button',
        'data-preset': String(p.index),
        onclick: () => {
          const applied = store.applyPreset(p.index);
          if (!applied) return;
          refreshRigUi();
          const fmtId = applied.formatId || (applied.format === '120' ? '6x6' : applied.format);
          const fmtSpec = getFormat(fmtId);
          if (fmtSpec) ui.viewfinder.setAspect(fmtSpec.aspect, fmtSpec.mask);
          scheduleRender('preset');
          toast(`${applied.num} ${applied.title.replace(/^[①②③④⑤⑥⑦⑧′]+\s*/, '')} 적용`, 'ok');
        },
      }, [
        el('span', { class: 'preset-num', text: p.num }),
        el('span', { class: 'preset-title', text: p.title }),
        el('span', { class: 'preset-meta', text: `A${p.evidence.A} B${p.evidence.B} C${p.evidence.C} U${p.evidence.U}` }),
      ]),
    );
  }
}

/** 조합이 코드 밖에서 바뀌었을 때(프리셋·기억한 조합·키보드) 화면 전체를 다시 맞춘다. */
function refreshRigUi() {
  ui.rigControls?.refreshLenses?.();
  ui.rigControls?.refreshApertures?.();
  ui.rigControls?.refreshShutter?.();
  ui.rigControls?.sync?.();
  ui.paintFilms?.();
  const rig = computeRig();
  if (rig && !rig.error) ui.viewfinder.setAspect(rig.aspect, rig.mask);
}

function buildTabs() {
  const btns = qsa('.tab-btn[data-tab], .ab-tab[data-tab]');
  const panes = qsa('.pane');
  const paint = (tab) => {
    btns.forEach((b) => {
      const active = b.dataset.tab === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    panes.forEach((p) => {
      p.hidden = p.dataset.pane !== tab;
    });
    document.getElementById('app')?.setAttribute('data-tab', tab);
    // 모바일: 생성·현상 탭은 컨트롤 시트를 펼쳐야 조작할 수 있다
    if (tab !== 'camera') ui.openSheet?.(true);
    scheduleRender('tab');
  };
  btns.forEach((b) => on(b, 'click', () => store.patch({ tab: b.dataset.tab }, 'tab')));
  return paint;
}

function buildRecentAndHistory() {
  const recent = qs('#recent');
  const history = qs('#history');
  const paint = () => {
    if (recent) {
      recent.innerHTML = '';
      if (!state().recent.length) recent.appendChild(el('p', { class: 'muted', text: '내보낸 기록이 없습니다.' }));
      for (const r of state().recent) {
        recent.appendChild(
          el('div', { class: 'list-row' }, [
            el('img', { alt: '', src: r.thumb }),
            el('div', {}, [el('strong', { text: r.label }), el('span', { class: 'muted', text: r.detail })]),
          ]),
        );
      }
    }
    if (history) {
      history.innerHTML = '';
      if (!state().history.length) history.appendChild(el('p', { class: 'muted', text: '기억한 조합이 없습니다.' }));
      for (const h of state().history) {
        history.appendChild(
          el('button', {
            class: 'list-row is-button',
            type: 'button',
            onclick: () => {
              // 조합 복원 — 화면(선택 상자·필름 레일·비율·렌더)을 전부 다시 맞춘다(v2.1)
              store.setRig(h.rig, 'history-restore');
              refreshRigUi();
              scheduleRender('history-restore');
              toast('조합을 복원했습니다', 'ok');
            },
          }, [el('div', {}, [el('strong', { text: h.label }), el('span', { class: 'muted', text: h.detail })])]),
        );
      }
    }
  };
  return paint;
}

/* ------------------------------------------------------------------ 시트 */
function buildSheet() {
  const inspector = qs('#inspector');
  const handle = qs('#sheet-handle');
  let open = window.matchMedia('(min-width: 1024px)').matches;
  function setOpen(v) {
    open = v;
    inspector?.classList.toggle('is-open', v);
    document.getElementById('app')?.classList.toggle('sheet-open', v);
    if (handle) handle.setAttribute('aria-expanded', v ? 'true' : 'false');
  }
  on(handle, 'click', () => setOpen(!open));
  setOpen(open);
  return setOpen;
}

function openSheetModal() {
  const m = qs('#sheet-modal');
  if (!m) return;
  m.hidden = false;
  qs('#sheet-close')?.focus?.();
}
function closeSheetModal() {
  const m = qs('#sheet-modal');
  if (m) m.hidden = true;
}

/* ------------------------------------------------------------------ 초기화 */
function boot() {
  const schema = checkDataSchema();
  if (!schema.ok) console.warn('[cfc] 데이터 스키마 문제', schema.problems);

  const viewfinder = createViewfinder({
    onFocusChange: (p) => {
      store.patch({ focusPoint: p }, 'focus-point');
      scheduleRender('focus-point');
    },
    onLongPress: (on2) => ui.compare.press(on2),
    onResize: () => scheduleRender('resize'),
  });

  glCanvas = document.createElement('canvas');
  pipeline = createWebGLPipeline(glCanvas, {
    onContextLost: () => {
      backend = 'canvas2d';
      pipeline = null;
      toast('GPU 컨텍스트를 잃어 Canvas2D 로 계속합니다', 'warn');
      scheduleRender('backend-fallback');
    },
  });
  if (pipeline && pipeline.failed) {
    console.warn(
      '[cfc] WebGL2 경로를 쓰지 않습니다 — Canvas2D 폴백:',
      pipeline.reason || 'shader',
      pipeline.detail || pipeline.error || '',
    );
    pipeline = null;
  }
  backend = pipeline ? 'webgl2' : 'canvas2d';

  ui.viewfinder = viewfinder;
  ui.compare = createCompare({ store, viewfinder });
  ui.contactSheet = createContactSheet({
    store,
    onOpenFrame: (frame) => {
      // 칸을 열면 원본 캔버스(없으면 썸네일)로 소스를 되살린다(v2.1)
      if (frame.asset) {
        loadSource(frame.asset, { name: frame.name, captureSource: frame.captureSource }, { skipNegative: true });
        if (frame.negativeId && state().negatives.some((n) => n.id === frame.negativeId)) {
          store.setActiveNegative(frame.negativeId);
          store.patch({ redevelop: true }, 'redevelop');
          toast(`프레임을 ${frame.assetPx ? frame.assetPx.join('×') : '원본'} 원본으로 열었습니다 · 네거티브 재현상`, 'ok');
        } else {
          toast(`프레임을 ${frame.assetPx ? frame.assetPx.join('×') : '원본'} 원본으로 열었습니다`, 'ok');
        }
        closeSheetModal();
        return;
      }
      if (frame.thumb) {
        // 원본이 없는 예전 프레임 — 썸네일로 열고 한계를 명시한다
        loadImage(frame.thumb).then((img) => {
          loadSource(img, { name: frame.name, captureSource: frame.captureSource });
          toast('이 프레임은 원본이 없어 180px 썸네일로 다시 현상합니다 — 해상도가 낮고 필름 룩이 이중 적용됩니다', 'warn');
          closeSheetModal();
        });
      }
    },
  });
  ui.darkroom = createDarkroom({
    store,
    api: {
      beginDevGesture: () => pushUndo(),
      onDevChange: (patch) => {
        markInteraction();
        store.setDev(patch, 'dev');
      },
      onProcessSelect: (id) => store.setRig({ process: id }, 'process'),
      onResetDev: () => {
        pushUndo();
        store.setDev({ ev: 0, push: 0, contrast: 1, grain: 1, kelvin: 5500, tint: 0, ca: 0 }, 'dev-reset');
        toast('현상 값을 초기화했습니다', 'ok');
      },
      onSaveCombo: () => {
        const rig = computeRig();
        store.addHistory({
          key: `${rig.body_id}|${rig.lens_id}|${rig.film_id}|${rig.process_id}`,
          label: `${rig.body_name} + ${rig.lens_name}`,
          detail: `${rig.film_name} · ${rig.process_name} · f/${rig.aperture} · ${rig.shutter}`,
          rig: { ...state().rig },
        });
        toast('조합을 기억했습니다', 'ok');
      },
      onCopyRecord: async () => {
        const r = state().lastRender;
        if (!r) return;
        const ok = await copyText(JSON.stringify(r.manifest, null, 2));
        toast(ok ? 'Shooting Record(JSON)를 복사했습니다' : '복사에 실패했습니다 — 브라우저 권한을 확인해 주세요', ok ? 'ok' : 'err');
      },
      onDownloadPng: () => exportImage(),
      onExport: () => exportImage(),
      onExportCancel: () => cancelExport(),
      onExportSize: (n) => store.patch({ exportLongSide: n }, 'export-size'),
      onRedevelopToggle: (on2) => {
        store.patch({ redevelop: !!on2 }, 'redevelop');
        if (on2 && !pickNegative(computeRig())) {
          toast('이 조합에 맞는 보관 네거티브가 없습니다 — 보관된 밀도가 생길 때까지 원본에서 현상합니다', 'warn');
        } else {
          toast(on2 ? '네거티브 재현상 — 보관된 밀도에서 다시 현상합니다' : '라이브 프리뷰로 돌아갑니다', 'ok');
        }
        scheduleRender('redevelop');
      },
      onSelectNegative: (id) => {
        store.setActiveNegative(id);
        store.patch({ redevelop: true }, 'redevelop');
        scheduleRender('redevelop');
      },
      onAutoShutter: () => {
        const rig = computeRig();
        const luma = sampleLuma();
        const s = autoShutter({
          bodyId: state().rig.body,
          aperture: state().rig.aperture,
          iso: rig.film_iso,
          sceneLuma: luma[state().metering] != null ? luma[state().metering] : luma.average,
          mode: state().metering,
        });
        store.setRig({ shutter: s }, 'shutter-auto');
        ui.rigControls?.sync?.();
        toast(`측광에 맞춰 셔터를 ${s} 로 맞췄습니다`, 'ok');
      },
      printThumbnail: (processId) => {
        if (!previewSource) return null;
        const rig = computeRig();
        const fp = state().focusPoint || { x: 0.5, y: 0.5 };
        const key = `${rig.film_id}|${processId}|${previewVersion}|${JSON.stringify(state().dev)}|${Number(fp.x).toFixed(2)}`;
        if (thumbCache.has(key)) return thumbCache.get(key);
        try {
          const small = imaging.fitTo(previewSource, 132);
          const params = Object.assign(currentParams(rig, small.width), { tile: null });
          const proc = getProcess(processId);
          const imageData = renderFrame(small, { film: rig.film, process: proc, params }).imageData;
          const url = makeThumbFromImageData(imageData, 132);
          thumbCache.set(key, url);
          return url;
        } catch (e) {
          return null;
        }
      },
    },
  });
  ui.generate = createGenerate({ store, api: { onAiImage, onMockScene, copyText } });
  ui.live = createLiveCamera({
    viewfinder,
    store,
    renderLive,
    onStatus: (t) => {
      const n = qs('#live-status-text');
      if (n) n.textContent = t;
    },
  });
  ui.paintTabs = buildTabs();
  ui.openSheet = buildSheet();
  ui.paintRecent = buildRecentAndHistory();
  ui.rigControls = buildRigControls();
  ui.paintFilms = buildFilmRail();
  buildPresets();

  // 파일 입력
  for (const id of ['#file-gallery', '#file-camera', '#file-darkroom']) {
    const input = qs(id);
    if (input) on(input, 'change', () => uploadFromInput(input));
  }
  for (const id of ['#upload-btn', '#gallery-upload', '#sheet-upload']) {
    const b = qs(id);
    if (b) on(b, 'click', () => qs('#file-gallery')?.click());
  }
  const darkUpload = qs('#darkroom-upload');
  if (darkUpload) on(darkUpload, 'click', () => qs('#file-darkroom')?.click());

  on(qs('#shutter-btn'), 'click', takeShot);
  on(qs('#gallery-btn'), 'click', openSheetModal);
  on(qs('#sheet-btn'), 'click', openSheetModal);
  on(qs('#sheet-close'), 'click', closeSheetModal);
  on(qs('#film-btn'), 'click', openFilmSheet);
  on(qs('#film-close'), 'click', closeFilmSheet);
  on(qs('#film-modal'), 'click', (ev) => {
    if (ev.target && ev.target.id === 'film-modal') closeFilmSheet();
  });
  if (qs('#export-size')) qs('#export-size').value = String(state().exportLongSide);

  on(qs('#grid-toggle'), 'click', () => {
    const v = !state().grid;
    store.patch({ grid: v }, 'grid');
    viewfinder.setGrid(v);
  });
  on(qs('#native-camera'), 'click', () => qs('#file-camera')?.click());

  // 단축키 · Esc
  on(window, 'keydown', (ev) => {
    if (ev.key === 'Escape') {
      closeSheetModal();
      closeFilmSheet();
      return;
    }
    const tag = ev.target && ev.target.tagName;
    if (tag && /INPUT|TEXTAREA|SELECT/.test(tag)) return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      takeShot();
    } else if (ev.key === '1') store.patch({ tab: 'camera' }, 'tab');
    else if (ev.key === '2') store.patch({ tab: 'generate' }, 'tab');
    else if (ev.key === '3') store.patch({ tab: 'darkroom' }, 'tab');
    else if (ev.key === 'e' || ev.key === 'E') exportImage();
    else if (ev.key === '[' || ev.key === ']') {
      const ids = FILM_LIST.map((f) => f.id);
      const i = ids.indexOf(state().rig.film);
      const next = ids[(i + (ev.key === ']' ? 1 : -1) + ids.length) % ids.length];
      store.setRig({ film: next }, 'film');
      ui.paintFilms?.();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key === 'z') {
      const prev = undoStack.pop();
      if (prev) {
        store.setDev(prev, 'undo');
        toast('현상 값을 되돌렸습니다', 'ok');
      }
    }
  });

  // 스토어 구독 → 화면 갱신
  store.subscribe((s, reason) => {
    if (reason === 'tab') ui.paintTabs(s.tab);
    if (reason === 'dev' || reason === 'dev-reset' || reason === 'process' || reason === 'redevelop' || reason === 'undo') {
      scheduleRender(reason);
    }
    if (reason === 'film' || reason === 'body' || reason === 'lens' || reason === 'aperture' || reason === 'shutter' || reason === 'focus') {
      ui.paintFilms?.();
      scheduleRender(reason);
      ui.rigControls?.sync?.();
    }
    if (reason === 'source' || reason === 'roll') ui.contactSheet.render(s);
    if (reason === 'negatives' || reason === 'negative' || reason === 'render') ui.darkroom.paint(s, s.lastRender && s.lastRender.rig);
    if (reason === 'recent' || reason === 'history') ui.paintRecent();
    if (reason === 'metering') scheduleRender('metering');
    if (reason === 'ai') ui.generate.paint(s);
    if (reason === 'compare') {
      ui.compare.apply(s.compare);
      scheduleRender('compare');
    }
  });

  // 초기 상태 반영
  viewfinder.setGrid(state().grid);
  ui.paintTabs(state().tab);
  viewfinder.setCompare(!!state().compare);
  ui.contactSheet.render(state());
  ui.paintRecent();
  ui.darkroom.paint(state(), null);

  // 첫 화면: 소스가 없으면 절차적 장면을 깔아 둔다(빈 화면 금지)
  if (!state().source) {
    const rig = computeRig();
    const dims = exportDimensions({ aspect: rig.aspect, longSide: 1400 });
    const scene = makeScene('landscape', dims.width, dims.height);
    loadSource(scene, { name: '절차적 장면 · landscape', captureSource: 'TEST_SCENE' });
  } else {
    scheduleRender('boot');
  }

  // 진단 API — `?cfc-diag=1` 일 때만 노출한다(운영 화면에 내부 상태를 열어 두지 않는다).
  if (DIAG_ENABLED) {
    window.CFC = {
      version: '2.1.0',
      store,
      get state() {
        return state();
      },
      get rig() {
        return computeRig();
      },
      get backend() {
        return backend;
      },
      data: { films: FILM_STATS, schema },
      takeShot,
      exportImage,
      cancelExport,
      loadProcedural: (id) => {
        const rig = computeRig();
        const dims = exportDimensions({ aspect: rig.aspect, longSide: 1400 });
        loadSource(makeScene(id || 'landscape', dims.width, dims.height), { name: `절차적 장면 · ${id}`, captureSource: 'TEST_SCENE' });
      },
      loadImage,
      uploadFile: async (file) => {
        const canvas = await imaging.fileToCanvas(file);
        loadSource(imaging.fitTo(canvas, 3200), { name: file.name, captureSource: 'UPLOAD' });
      },
      setRig: (patch) => {
        store.setRig(patch, 'body');
        refreshRigUi();
      },
      setDev: (patch) => store.setDev(patch, 'dev'),
      setTab: (tab) => store.patch({ tab }, 'tab'),
      renderNow: () => renderPreview(),
      focusPoint: (p) => viewfinder.setFocusPoint(p),
      measure: () => sampleLuma(),
      compare: {
        press: (v) => ui.compare.press(v),
        toggle: () => ui.compare.toggle(),
        mode: () => (viewfinder.compareMode ? 'before' : 'after'),
      },
      live: () => ui.live.streamInfo(),
      rollInfo: () =>
        state().roll.map((f) => ({
          name: f.name,
          captureSource: f.captureSource,
          assetPx: f.assetPx || null,
          negativeId: f.negativeId || null,
        })),
      exportState: () => ({ exporting, cancelled: cancelExportRequested, longSide: state().exportLongSide }),
      renderInfo: () => {
        const r = state().lastRender;
        return r
          ? {
              backend: r.backend,
              film: r.film.id,
              process: r.process.id,
              params: r.params,
              output: ui.viewfinder.outCanvas ? [ui.viewfinder.outCanvas.width, ui.viewfinder.outCanvas.height] : null,
              manifest: r.manifest,
              negativeId: r.negativeId || null,
              exportInfo: r.exportInfo || null,
            }
          : null;
      },
    };
  }

  console.info('[cfc] boot ok', { backend, films: FILM_STATS.total, schema: schema.ok, diag: DIAG_ENABLED });
}

function pushUndo() {
  undoStack.push({ ...state().dev });
  if (undoStack.length > 20) undoStack.shift();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
