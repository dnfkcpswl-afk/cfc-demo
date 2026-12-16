// layer: engine
/**
 * 고해상도 내보내기 — 타일 렌더 + PNG 인코딩 (DESIGN_v2 §5.2).
 *
 * 왜 타일인가: 4K 는 11~17M px 이고 픽셀당 12단계 연산을 하면 한 번에 잡을 때 메모리·시간이 급증한다.
 * 1024px 타일 + 64px 헤일로로 나눠 렌더하고, 헤일로를 잘라 한 장으로 합친다.
 * 헤일로가 없으면 할레이션·심도 블러가 타일 경계에서 끊긴다(설계 §12 정정 ③).
 *
 * v2.1 수리(검수 지적 ①②)
 *  - 소스 → 출력 변환이 역방향이었다(`scaleX = srcW/width`). 출력이 소스보다 크면 타일이 검게 나왔다.
 *    지금은 `scaleX = width/srcW` 이며, 작은 소스(900px)를 4K 로 올려도 전 영역이 채워진다.
 *  - 재현상(네거티브) 경로를 같은 함수에 넣었다. 미리보기에서 선택한 네거티브가 내보내기의 소스가 되고,
 *    밀도 버퍼를 출력 해상도로 보간해 현상한다 — 화면과 파일이 같은 데이터에서 나온다(WYSIWYG).
 *  - 색수차·그레인은 전역 좌표 기준이라 타일 경계에서 끊기지 않는다(canvas-pipeline 참조).
 *
 * 실행 위치: 워커가 없어도 되도록 메인 스레드에서 타일 사이에 양보하며 돈다(진행률·취소 유지).
 * 워커/OffscreenCanvas 가 있는 환경에서는 같은 함수를 워커로 옮길 수 있게 순수 함수로 유지했다.
 */
import { renderFrame, developFromDensity, resampleDensity } from './canvas-pipeline.js';
import { canvasToBlob } from './imaging.js';

/** 내보내기 규격 — 판형 비율별 장변 기준(4K = 4096). */
export const EXPORT_SIZES = Object.freeze({
  4: { label: '4K', longSide: 4096 },
  2: { label: '2K', longSide: 2048 },
  1: { label: '1K', longSide: 1024 },
});

export function exportDimensions({ aspect, longSide = 4096 }) {
  if (aspect >= 1) {
    return { width: Math.round(longSide), height: Math.round(longSide / aspect) };
  }
  return { width: Math.round(longSide * aspect), height: Math.round(longSide) };
}

const nextFrame = () => new Promise((r) => setTimeout(r, 0));

/**
 * 타일 단위로 렌더해 한 장의 PNG 로 만든다.
 *
 * @param {Object} o
 * @param {HTMLCanvasElement} [o.source]  이미 판형 크롭된 소스(비율 = o.width/o.height)
 * @param {Object} [o.negative]           네거티브 보관 항목({dens,width,height,params}) — 주면 이 경로로 렌더
 * @param {Object} o.film
 * @param {Object} o.process
 * @param {Object} o.params               buildRenderParams 결과(blurPx 는 출력 기준으로 스케일된 값)
 * @param {number} o.width
 * @param {number} o.height
 * @param {number} [o.tileSize=1024]
 * @param {number} [o.halo=64]
 * @param {(p:{done:number,total:number,phase:string,ms:number})=>void} [o.onProgress]
 * @param {()=>boolean} [o.isCancelled]
 */
export async function exportTiled(o) {
  const {
    source,
    negative = null,
    film,
    process,
    params,
    width,
    height,
    tileSize = 1024,
    halo = 64,
    onProgress = () => {},
    isCancelled = () => false,
  } = o;
  if (!negative && !source) throw new Error('내보낼 소스가 없습니다');
  const t0 = performance.now();
  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  const total = cols * rows;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const outCtx = out.getContext('2d');
  outCtx.fillStyle = '#000';
  outCtx.fillRect(0, 0, width, height);

  const srcW = source ? source.width : 0;
  const srcH = source ? source.height : 0;
  // 출력 → 소스 변환: 출력 1px 이 소스에서 차지하는 크기(역수가 아니라 이 방향이어야 한다)
  const scaleX = source ? width / srcW : 1;
  const scaleY = source ? height / srcH : 1;
  const evOffset = negative ? Number(params.ev || 0) - Number(negative.params.ev || 0) : 0;

  let done = 0;
  for (let ry = 0; ry < rows; ry++) {
    for (let rx = 0; rx < cols; rx++) {
      if (isCancelled()) {
        return { cancelled: true, done, total, width, height, ms: performance.now() - t0 };
      }
      const x0 = rx * tileSize;
      const y0 = ry * tileSize;
      const tw = Math.min(tileSize, width - x0);
      const th = Math.min(tileSize, height - y0);
      const padL = Math.min(halo, x0);
      const padT = Math.min(halo, y0);
      const padR = Math.min(halo, width - (x0 + tw));
      const padB = Math.min(halo, height - (y0 + th));
      const cw = tw + padL + padR;
      const ch = th + padT + padB;
      const tileParams = Object.assign({}, params, {
        refWidth: width,
        tile: { ox: x0 - padL, oy: y0 - padT, W: width, H: height },
      });

      let imageData;
      if (negative) {
        // 밀도 버퍼를 출력 좌표로 보간 → 현상·인화만 다시 계산(원본 재읽기 없음)
        const dens = resampleDensity(negative.dens, negative.width, negative.height, cw, ch, x0 - padL, y0 - padT, width, height);
        imageData = developFromDensity(dens, cw, ch, film, process, tileParams, evOffset);
      } else {
        // 타일 캔버스: 전체 출력 좌표계를 그대로 쓰고 원점만 옮긴다(심도·비네팅이 전체 좌표로 계산된다)
        const tileCanvas = document.createElement('canvas');
        tileCanvas.width = cw;
        tileCanvas.height = ch;
        const g = tileCanvas.getContext('2d', { willReadFrequently: true });
        g.fillStyle = '#000';
        g.fillRect(0, 0, cw, ch);
        g.imageSmoothingQuality = 'high';
        // 변환은 (소스 → 출력) 이고 이동량은 **출력 픽셀** 단위다 — scale 을 곱하면 타일이 통째로 밀려난다.
        g.setTransform(scaleX, 0, 0, scaleY, -(x0 - padL), -(y0 - padT));
        g.drawImage(source, 0, 0);
        g.setTransform(1, 0, 0, 1, 0, 0);
        imageData = renderFrame(tileCanvas, { film, process, params: tileParams, keepNegative: false }).imageData;
      }

      // 헤일로를 잘라 실제 타일 영역만 옮긴다
      const cut = document.createElement('canvas');
      cut.width = tw;
      cut.height = th;
      cut.getContext('2d').putImageData(imageData, -padL, -padT);
      outCtx.drawImage(cut, x0, y0);

      done++;
      onProgress({ done, total, phase: 'render', ms: performance.now() - t0 });
      await nextFrame();
    }
  }

  onProgress({ done, total, phase: 'encode', ms: performance.now() - t0 });
  const blob = await canvasToBlob(out, 'image/png');
  return {
    blob,
    width,
    height,
    tiles: total,
    sourceKind: negative ? 'negative' : 'source',
    sourcePx: negative ? [negative.width, negative.height] : [srcW, srcH],
    evOffset,
    cancelled: false,
    ms: performance.now() - t0,
  };
}

/** 파일 이름: CFC_<body>_<film>_<YYYYMMDD_HHMM>.png */
export function exportFileName({ body, film, ext = 'png', date = new Date() }) {
  const p = (n) => String(n).padStart(2, '0');
  const slug = `${body}_${film}`.replace(/[^\w가-힣-]+/g, '-').slice(0, 48);
  return `CFC_${slug}_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}.${ext}`;
}

/** Blob 을 사용자 다운로드로. (앱은 모바일 미니앱에서도 같은 경로를 쓴다) */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
