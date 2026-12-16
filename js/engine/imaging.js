// layer: engine
/**
 * 캔버스·이미지 유틸 — 소스 정규화, 판형 크롭, 측광 표본. DOM canvas 를 다루지만 UI 는 모른다.
 *
 * 측광(S3 확정): 표본 간격 4px 로 선형 휘도를 모아 세 가지 가중 평균을 낸다.
 *   average — 화면 전체 균등 평균
 *   center  — 중심에서 멀어질수록 가우시안 감쇠(중앙중점)
 *   spot    — 중심 반지름 12% 이내만(스팟)
 * 모두 SIMULATED (C등급 근사) 이며 화면에 그렇게 표기한다.
 */
import { S2L } from './color.js';

/** 어떤 소스든(이미지·비디오·캔버스·비트맵) 그릴 수 있는 캔버스로. */
export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function sourceSize(source) {
  const w = source.naturalWidth || source.videoWidth || source.width || 1;
  const h = source.naturalHeight || source.videoHeight || source.height || 1;
  return { w, h };
}

export function drawSource(source, w, h) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** 장변이 maxSide 를 넘으면 줄인다(레거시 downscaleIfHuge 계승). */
export function fitTo(source, maxSide, maxScale = 1) {
  const { w, h } = sourceSize(source);
  const long = Math.max(w, h);
  const scale = Math.min(maxScale, maxSide / long);
  if (scale >= 0.999) return drawSource(source, w, h);
  return drawSource(source, Math.round(w * scale), Math.round(h * scale));
}

/** 판형 비율로 가운데 크롭. */
export function cropToAspect(source, aspect) {
  const { w, h } = sourceSize(source);
  const cur = w / h;
  let cw = w;
  let ch = h;
  let ox = 0;
  let oy = 0;
  if (Math.abs(cur - aspect) > 1e-3) {
    if (cur > aspect) {
      cw = Math.round(h * aspect);
      ox = Math.round((w - cw) / 2);
    } else {
      ch = Math.round(w / aspect);
      oy = Math.round((h - ch) / 2);
    }
  }
  const c = makeCanvas(cw, ch);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, ox, oy, cw, ch, 0, 0, cw, ch);
  return c;
}

export function canvasImageData(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
}

export function imageDataCanvas(imageData) {
  const c = makeCanvas(imageData.width, imageData.height);
  c.getContext('2d').putImageData(imageData, 0, 0);
  return c;
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Blob 생성 실패'))), type, quality);
  });
}

/**
 * 장면 선형 휘도 표본 — average / center / spot.
 * 반환값은 모두 선형(0..1+) 휘도이며, 18% 중성 회색과 비교하는 값이다.
 */
export function measureLuma(source) {
  const canvas = source.getContext ? source : drawSource(source, sourceSize(source).w, sourceSize(source).h);
  const w = canvas.width;
  const h = canvas.height;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  let sum = 0;
  let n = 0;
  let cSum = 0;
  let cW = 0;
  let sSum = 0;
  let sN = 0;
  const cx = 0.5;
  const cy = 0.5;
  const aspect = h / w;
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const j = (y * w + x) * 4;
      const l = 0.2126 * S2L[d[j]] + 0.7152 * S2L[d[j + 1]] + 0.0722 * S2L[d[j + 2]];
      sum += l;
      n++;
      const dx = x / (w - 1 || 1) - cx;
      const dy = (y / (h - 1 || 1) - cy) * aspect;
      const r = Math.sqrt(dx * dx + dy * dy);
      const wgt = Math.exp(-(r * r) / (2 * 0.22 * 0.22));
      cSum += l * wgt;
      cW += wgt;
      if (r <= 0.12) {
        sSum += l;
        sN++;
      }
    }
  }
  const average = n ? sum / n : 0.18;
  const center = cW ? cSum / cW : average;
  const spot = sN ? sSum / sN : center;
  return { average, center, spot, samples: n, spot_samples: sN };
}

/** 표본 파일(File) → 캔버스. 실패하면 Error 를 던진다(HEIC·RAW 안내는 UI 몫). */
export async function fileToCanvas(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return drawSource(bmp, bmp.width, bmp.height);
    } catch (e) {
      /* 폴백: <img> 디코드 */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('이 브라우저가 이 파일 형식을 열지 못합니다(HEIC/RAW는 지원 밖).'));
      el.src = url;
    });
    return drawSource(img, img.width, img.height);
  } finally {
    URL.revokeObjectURL(url);
  }
}
