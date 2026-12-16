// layer: ui
/**
 * 뷰파인더 — 캔버스 3겹(원본·현상·오버레이)과 프레임 계산.
 *
 * 레거시 `beforeCv` / `afterWrap>afterCv` / `vf` 3겹 구조를 계승하되,
 * 비교는 clip-path 대신 캔버스 표시 전환으로 처리한다(모바일 합성 비용이 더 낮다).
 * 오버레이는 격자·코너 마크·중앙 십자·초점점이며 초점점은 끌어서 옮길 수 있다(DOF 근사의 초점 위치).
 */
import { qs, el } from './dom.js';

export function createViewfinder({ root = document, onFocusChange = () => {}, onLongPress = () => {}, onResize = () => {} } = {}) {
  const wrap = qs('#vp-frame', root);
  const outCanvas = qs('#out-canvas', root);
  const overlay = outCanvas; // 오버레이는 표시 캔버스 위에 직접 그린다(캔버스 겹침 합성 편차 회피)
  const empty = qs('#empty-state', root);
  const badge = qs('#capture-badge', root);

  const overlayCtx = outCanvas.getContext('2d');
  // 표시 캔버스는 항상 2D — WebGL2 는 별도 캔버스에 그린 뒤 여기로 옮겨 그린다(백엔드 교체가 자유롭다)
  const outCtx2d = outCanvas.getContext('2d');

  const frameCanvas = document.createElement('canvas');
  const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
  // 비교 모드: 현상 결과 사본(afterSnapshot)과 원본(beforeSource)을 프레임 캔버스에 번갈아 그린다.
  const afterSnapshot = document.createElement('canvas');
  const afterCtx = afterSnapshot.getContext('2d', { willReadFrequently: true });
  let beforeSource = null;
  let compareMode = false;
  let aspect = 1.5;
  let zoom = 1;
  let lastKey = '';
  let grid = true;
  let focusPoint = { x: 0.5, y: 0.5 };
  let showFocus = true;
  let frameMask = '3:2';

  function dpr() {
    return Math.min(2, window.devicePixelRatio || 1);
  }

  function layout() {
    const box = wrap.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // 남는 영역에 aspect 를 맞춰 'contain' 배치
    let w = box.width;
    let h = w / aspect;
    if (h > box.height) {
      h = box.height;
      w = h * aspect;
    }
    w *= zoom;
    h *= zoom;
    const scale = dpr();
    for (const c of [outCanvas]) {
      c.style.width = `${Math.round(w)}px`;
      c.style.height = `${Math.round(h)}px`;
      const bw = Math.max(2, Math.round(w * scale));
      const bh = Math.max(2, Math.round(h * scale));
      if (c.width !== bw || c.height !== bh) {
        c.width = bw;
        c.height = bh;
      }
    }
    wrap.style.setProperty('--frame-w', `${Math.round(w)}px`);
    wrap.style.setProperty('--frame-h', `${Math.round(h)}px`);
    drawOverlay();
    const key = `${outCanvas.width}x${outCanvas.height}`;
    if (key !== lastKey) {
      lastKey = key;
      onResize({ w: outCanvas.width, h: outCanvas.height });
    }
    return { w: outCanvas.width, h: outCanvas.height };
  }

  /** 표시 캔버스 = 마지막 프레임 + 오버레이(격자·코너·초점점). 캔버스를 겹치지 않는다. */
  function drawOverlay() {
    const w = outCanvas.width;
    const h = outCanvas.height;
    if (!w || !h) return;
    outCtx2d.clearRect(0, 0, w, h);
    if (frameCanvas.width > 1 && frameCanvas.height > 1) {
      // 크기가 바뀐 직후에도 마지막 프레임을 늘려 그린다(빈 화면 방지)
      outCtx2d.imageSmoothingQuality = 'high';
      outCtx2d.drawImage(frameCanvas, 0, 0, w, h);
    }
    const overlayCtx = outCtx2d;
    const s = Math.min(w, h);
    overlayCtx.lineWidth = Math.max(1, s * 0.0022);
    overlayCtx.strokeStyle = 'rgba(244,244,245,0.55)';
    if (grid) {
      overlayCtx.beginPath();
      for (let i = 1; i < 3; i++) {
        overlayCtx.moveTo((w / 3) * i, 0);
        overlayCtx.lineTo((w / 3) * i, h);
        overlayCtx.moveTo(0, (h / 3) * i);
        overlayCtx.lineTo(w, (h / 3) * i);
      }
      overlayCtx.stroke();
    }
    // 코너 마크
    const m = s * 0.035;
    overlayCtx.strokeStyle = 'rgba(232,180,92,0.9)';
    overlayCtx.lineWidth = Math.max(1.2, s * 0.0035);
    overlayCtx.beginPath();
    overlayCtx.moveTo(m, m * 1.6);
    overlayCtx.lineTo(m, m);
    overlayCtx.lineTo(m * 1.6, m);
    overlayCtx.moveTo(w - m * 1.6, m);
    overlayCtx.lineTo(w - m, m);
    overlayCtx.lineTo(w - m, m * 1.6);
    overlayCtx.moveTo(m, h - m * 1.6);
    overlayCtx.lineTo(m, h - m);
    overlayCtx.lineTo(m * 1.6, h - m);
    overlayCtx.moveTo(w - m * 1.6, h - m);
    overlayCtx.lineTo(w - m, h - m);
    overlayCtx.lineTo(w - m, h - m * 1.6);
    overlayCtx.stroke();
    // 중앙 십자
    overlayCtx.strokeStyle = 'rgba(244,244,245,0.35)';
    overlayCtx.lineWidth = Math.max(1, s * 0.0018);
    overlayCtx.beginPath();
    overlayCtx.moveTo(w / 2 - s * 0.02, h / 2);
    overlayCtx.lineTo(w / 2 + s * 0.02, h / 2);
    overlayCtx.moveTo(w / 2, h / 2 - s * 0.02);
    overlayCtx.lineTo(w / 2, h / 2 + s * 0.02);
    overlayCtx.stroke();
    // 초점점
    if (showFocus) {
      const fx = focusPoint.x * w;
      const fy = focusPoint.y * h;
      overlayCtx.strokeStyle = 'rgba(125,195,156,0.95)';
      overlayCtx.lineWidth = Math.max(1.2, s * 0.0026);
      overlayCtx.beginPath();
      overlayCtx.arc(fx, fy, s * 0.028, 0, Math.PI * 2);
      overlayCtx.stroke();
      overlayCtx.beginPath();
      overlayCtx.moveTo(fx - s * 0.04, fy);
      overlayCtx.lineTo(fx - s * 0.012, fy);
      overlayCtx.moveTo(fx + s * 0.012, fy);
      overlayCtx.lineTo(fx + s * 0.04, fy);
      overlayCtx.stroke();
    }
  }

  /** 프레임 캔버스에 한 장을 그린다(크기는 표시 캔버스와 같게 맞춘다). */
  function paintFrame(source) {
    resizeFrame(outCanvas.width, outCanvas.height);
    frameCtx.clearRect(0, 0, frameCanvas.width, frameCanvas.height);
    frameCtx.imageSmoothingQuality = 'high';
    frameCtx.drawImage(source, 0, 0, frameCanvas.width, frameCanvas.height);
    if (afterSnapshot.width !== frameCanvas.width || afterSnapshot.height !== frameCanvas.height) {
      afterSnapshot.width = frameCanvas.width;
      afterSnapshot.height = frameCanvas.height;
    }
    afterCtx.clearRect(0, 0, afterSnapshot.width, afterSnapshot.height);
    afterCtx.imageSmoothingQuality = 'high';
    afterCtx.drawImage(frameCanvas, 0, 0);
    drawOverlay();
  }

  /** 원본(비교용) — 비교 모드가 켜져 있을 때만 화면에 반영된다. */
  function setBefore(source) {
    if (!source) return;
    beforeSource = source;
    if (compareMode) paintFrame(beforeSource);
  }

  /** 비교 모드 — true 면 원본, false 면 마지막 현상 결과(사본에서 복원). */
  function setCompareMode(on) {
    compareMode = !!on;
    wrap.classList.toggle('is-compare', compareMode);
    document.getElementById('app')?.classList.toggle('is-compare', compareMode);
    if (compareMode && beforeSource) {
      paintFrame(beforeSource);
    } else if (frameCanvas.width > 1) {
      frameCtx.clearRect(0, 0, frameCanvas.width, frameCanvas.height);
      if (afterSnapshot.width > 1) frameCtx.drawImage(afterSnapshot, 0, 0);
      drawOverlay();
    }
    return compareMode;
  }

  /* 이전 API 호환 — setBefore 는 원본 지정 + 즉시 표시(호출자가 비교 모드를 켤 때만 쓴다) */
  function showBefore(source) {
    beforeSource = source;
    if (beforeSource) paintFrame(beforeSource);
  }

  function resizeFrame(w, h) {
    if (frameCanvas.width !== w || frameCanvas.height !== h) {
      frameCanvas.width = w;
      frameCanvas.height = h;
    }
  }

  /** CPU 경로 결과 표시 — 프레임 버퍼에 그린 뒤 오버레이와 함께 합성한다. */
  function drawImageData(imageData) {
    if (!outCtx2d) return false;
    const tmp = document.createElement('canvas');
    tmp.width = imageData.width;
    tmp.height = imageData.height;
    tmp.getContext('2d').putImageData(imageData, 0, 0);
    paintFrame(tmp);
    return true;
  }

  /** GL 결과·원본 등 캔버스 소스 표시. */
  function drawImageSource(source) {
    if (!outCtx2d) return false;
    paintFrame(source);
    return true;
  }

  function setEmpty(show, message) {
    if (!empty) return;
    empty.hidden = !show;
    if (message) {
      const p = qs('#empty-text', empty);
      if (p) p.textContent = message;
    }
  }

  function setBadge(text) {
    if (badge) badge.textContent = text;
  }

  function setCompare(on) {
    setCompareMode(on);
  }

  function setAspect(a, mask) {
    aspect = a || 1.5;
    frameMask = mask || frameMask;
    wrap.dataset.mask = frameMask;
    layout();
  }

  function setZoom(z) {
    zoom = Math.min(3, Math.max(1, z));
    layout();
  }

  function setGrid(on) {
    grid = !!on;
    drawOverlay();
  }

  function setFocusPoint(p, notify = true) {
    focusPoint = { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    drawOverlay();
    if (notify) onFocusChange(focusPoint);
  }

  function setShowFocus(on) {
    showFocus = !!on;
    drawOverlay();
  }

  // 초점점 끌기 + 롱프레스(비교)
  let dragging = false;
  let pressTimer = null;
  let longPressed = false;
  const pointFromEvent = (ev) => {
    const r = overlay.getBoundingClientRect();
    const t = ev.touches ? ev.touches[0] : ev;
    return { x: (t.clientX - r.left) / r.width, y: (t.clientY - r.top) / r.height };
  };
  overlay.addEventListener('pointerdown', (ev) => {
    dragging = true;
    longPressed = false;
    overlay.setPointerCapture?.(ev.pointerId);
    pressTimer = setTimeout(() => {
      longPressed = true;
      onLongPress(true);
    }, 350);
  });
  overlay.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const p = pointFromEvent(ev);
    if (longPressed) return;
    setFocusPoint(p, true);
  });
  const endPress = () => {
    dragging = false;
    clearTimeout(pressTimer);
    if (longPressed) {
      longPressed = false;
      onLongPress(false);
    }
  };
  overlay.addEventListener('pointerup', endPress);
  overlay.addEventListener('pointercancel', endPress);
  overlay.addEventListener('pointerleave', () => {
    if (dragging) endPress();
  });

  window.addEventListener('resize', () => layout());

  return {
    layout,
    drawOverlay,
    setBefore,
    showBefore,
    setCompareMode,
    get compareMode() {
      return compareMode;
    },
    drawImageData,
    drawImageSource,
    setEmpty,
    setBadge,
    setCompare,
    setAspect,
    setZoom,
    setGrid,
    setFocusPoint,
    setShowFocus,
    get aspect() {
      return aspect;
    },
    get focusPoint() {
      return focusPoint;
    },
    get outCanvas() {
      return outCanvas;
    },
    hasGl: () => false,
  };
}
