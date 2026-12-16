// layer: engine
/**
 * Canvas2D 렌더러 — 레거시 12단계 필름 파이프라인을 모듈로 옮기고 v2 단계를 더했다.
 *
 * 쓰임
 *  1) WebGL2 가 없는 기기에서 프리뷰 폴백(DESIGN_v2 §1.3 "실패는 조용히 저하한다")
 *  2) 고해상도 타일 내보내기(tile-export.js) — 워커/GL 없이도 같은 수학으로 렌더
 *  3) 인화 공정 미리보기 썸네일(132px)
 *
 * 레거시와 같은 것: 선형화 → 노출 → 심도 → 할레이션 → 비네팅 → 필름곡선 → 현상 → 크로스토크
 *                   → 그레인 → 인화 → 공정 톤 → sRGB 인코딩
 * v2 에서 더한 것: 색온도/틴트(S3 계열 C), 색수차(C), 판형 CoC 기반 심도(S4), 네거티브 보관·재현상
 *
 * 타일 일관성(v2.1 수리)
 *  - 색수차는 **전역 UV** 기준으로 계산한다(tile.ox/oy/W/H). 타일 로컬 좌표로 계산하면 경계에서 끊긴다.
 *  - 그레인은 **전역 픽셀 좌표 시드**의 value noise 이며 정규화 상수를 고정했다.
 *    타일마다 난수를 새로 뽑아 RMS 로 나누면 타일 경계에서 단차가 생긴다.
 *  - 심도 blurPx 는 호출자가 출력 해상도에 비례해 스케일해서 넘긴다(optics.dofMetrics 는 프리뷰 기준).
 *
 * 모든 수식의 등급은 DESIGN_v2 §4.3 표기를 따른다.
 */
import { S2L, L2S, whiteBalanceGain, processToneColor } from './color.js';
import { curveAt } from '../data/films.js';
import { halationForRender } from './evidence.js';

const LOG2 = Math.LN2;
const ANCHOR_NEG = 0.115;
const ANCHOR_SLIDE = 0.18;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

/* ---------------------------------------------------------------- 버퍼 풀
 * 렌더 한 장에 Float32Array 를 6~10개 만든다(676² 기준 장당 ~11MB). 슬라이더를 움직일 때마다
 * 새로 잡으면 GC 가 화면을 끊는다. 크기별로 재사용한다. */
const pool = new Map();
function take(n) {
  const list = pool.get(n);
  if (list && list.length) return list.pop();
  return new Float32Array(n);
}
function give(buf) {
  if (!buf || buf.length === 0) return;
  const list = pool.get(buf.length) || [];
  if (list.length < 4) list.push(buf);
  pool.set(buf.length, list);
}

/* 비네팅 r² LUT 캐시 — 조합이 바뀔 때만 다시 만든다 */
let vigCache = { key: '', table: null };
function vignetteTable(p) {
  const key = `${p.frameW}|${p.frameH}|${p.focal}|${p.fnum}|${p.fmax}|${p.coverageMul || 1}`;
  if (vigCache.key === key) return vigCache.table;
  const halfDiag = Math.hypot(p.frameW, p.frameH) / 2;
  const thetaMax = Math.atan(halfDiag / Math.max(p.focal, 1));
  const mech = 0.18 * (p.fmax / Math.max(p.fnum, 1)) * (p.coverageMul || 1);
  const VT = new Float32Array(4097);
  for (let i = 0; i <= 4096; i++) {
    const rr = i / 4096;
    const c4 = Math.pow(Math.cos(Math.sqrt(rr) * thetaMax), 4);
    VT[i] = Math.max(0, Math.min(1, c4 * (1 - mech * rr)));
  }
  vigCache = { key, table: VT };
  return VT;
}

/* ------------------------------------------------------------------ 블러 */
/** 단일 채널 박스 블러(제자리, 슬라이딩 윈도). */
function boxBlur(src, w, h, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(w * h);
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let i = -r; i <= r; i++) acc += src[row + clamp(i, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win;
      acc += src[row + clamp(x + r + 1, 0, w - 1)] - src[row + clamp(x - r, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) acc += tmp[clamp(i, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      src[y * w + x] = acc / win;
      acc += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
    }
  }
  return src;
}

/** RGB 인터리브 버퍼용 박스 블러(채널별, 제자리). */
function boxBlurRGB(src, w, h, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(src.length);
  const win = r * 2 + 1;
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w * 3 + c;
      for (let i = -r; i <= r; i++) acc += src[row + clamp(i, 0, w - 1) * 3];
      for (let x = 0; x < w; x++) {
        tmp[row + x * 3] = acc / win;
        acc += src[row + clamp(x + r + 1, 0, w - 1) * 3] - src[row + clamp(x - r, 0, w - 1) * 3];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) acc += tmp[clamp(i, 0, h - 1) * w * 3 + x * 3 + c];
      for (let y = 0; y < h; y++) {
        const idx = y * w * 3 + x * 3 + c;
        src[idx] = acc / win;
        acc += tmp[clamp(y + r + 1, 0, h - 1) * w * 3 + x * 3 + c] - tmp[clamp(y - r, 0, h - 1) * w * 3 + x * 3 + c];
      }
    }
  }
  return src;
}

/* ------------------------------------------------------------------ 그레인
 * value noise — 전역 좌표에서 결정된다. 같은 전역 픽셀은 어느 타일에서 렌더해도 같은 값이고,
 * 정규화 상수가 고정이라 타일별 RMS 편차로 생기던 단차가 없다. */
function hash2i(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** value noise 의 표준편차(균등 격자값 + smoothstep 쌍선형) — 해석값 1/sqrt(12) 기반. */
const COARSE_SD = 0.2144;
const FINE_SD = 0.2886751345948129;
/** 0.8 * coarse + 0.2 * fine 의 표준편차. */
const MIX_SD = 0.8246;

function grainField(w, h, ox, oy, cell, seed) {
  const out = new Float32Array(w * h);
  const c = Math.max(1, Math.round(cell));
  const lx0 = Math.floor((ox - c) / c);
  const ly0 = Math.floor((oy - c) / c);
  const lw = Math.ceil((w + 3 * c) / c) + 2;
  const lh = Math.ceil((h + 3 * c) / c) + 2;
  const lat = new Float32Array(lw * lh);
  for (let j = 0; j < lh; j++) {
    for (let i = 0; i < lw; i++) lat[j * lw + i] = hash2i(lx0 + i, ly0 + j, seed);
  }
  const s2 = (seed ^ 0x9e3779b9) >>> 0;
  for (let y = 0; y < h; y++) {
    const fy = (oy + y) / c;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const sy = ty * ty * (3 - 2 * ty);
    const j0 = iy - ly0;
    const rowA = j0 * lw;
    const rowB = (j0 + 1) * lw;
    for (let x = 0; x < w; x++) {
      const fx = (ox + x) / c;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const sx = tx * tx * (3 - 2 * tx);
      const i0 = ix - lx0;
      const a = lat[rowA + i0];
      const b = lat[rowA + i0 + 1];
      const cc = lat[rowB + i0];
      const d = lat[rowB + i0 + 1];
      const coarse = (a + (b - a) * sx) * (1 - sy) + (cc + (d - cc) * sx) * sy;
      const fine = hash2i(ox + x, oy + y, s2);
      out[y * w + x] = ((coarse - 0.5) / COARSE_SD * 0.8 + (fine - 0.5) / FINE_SD * 0.2) / MIX_SD;
    }
  }
  return out;
}

/* -------------------------------------------------------------- 1) 선형화 + 색 */
/**
 * sRGB → 선형, 색온도/틴트 게인, 노출·푸시, 색수차.
 * 색수차는 방사형 채널 스케일(R +k·r², B −k·r²)이며 등급 C(신규).
 * r² 과 이동량은 **전역 출력 좌표**로 계산한다(tile 넘김이 없으면 자기 크기가 전역이다).
 */
function linearize(src, w, h, p, tile) {
  const lin = take(w * h * 3);
  const gain = Math.pow(2, p.ev - p.push);
  const wb = whiteBalanceGain(p.kelvin, p.tint);
  const k = (p.ca || 0) * 0.006;
  const N = w * h;
  const ox = tile ? tile.ox : 0;
  const oy = tile ? tile.oy : 0;
  const gw = tile ? tile.W : w;
  const gh = tile ? tile.H : h;
  if (!k) {
    for (let i = 0, j = 0; i < N; i++, j += 4) {
      lin[i * 3] = S2L[src[j]] * wb[0] * gain;
      lin[i * 3 + 1] = S2L[src[j + 1]] * wb[1] * gain;
      lin[i * 3 + 2] = S2L[src[j + 2]] * wb[2] * gain;
    }
    return lin;
  }
  const gwand = gw - 1 || 1;
  const ghand = gh - 1 || 1;
  const aspect = ghand / gwand;
  const sample = (x, y, c) => {
    const xi = clamp(x, 0, w - 1);
    const yi = clamp(y, 0, h - 1);
    const x0 = Math.floor(xi);
    const y0 = Math.floor(yi);
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const fx = xi - x0;
    const fy = yi - y0;
    const a = src[(y0 * w + x0) * 4 + c];
    const b = src[(y0 * w + x1) * 4 + c];
    const cc = src[(y1 * w + x0) * 4 + c];
    const d = src[(y1 * w + x1) * 4 + c];
    return S2L[a] * (1 - fx) * (1 - fy) + S2L[b] * fx * (1 - fy) + S2L[cc] * (1 - fx) * fy + S2L[d] * fx * fy;
  };
  for (let y = 0; y < h; y++) {
    const dy = ((oy + y) / ghand - 0.5) * aspect;
    for (let x = 0; x < w; x++) {
      const dx = (ox + x) / gwand - 0.5;
      const r2 = dx * dx + dy * dy;
      const i = (y * w + x) * 3;
      lin[i] = sample(x + dx * k * r2 * gwand, y, 0) * wb[0] * gain;
      lin[i + 1] = S2L[src[(y * w + x) * 4 + 1]] * wb[1] * gain;
      lin[i + 2] = sample(x + dx * -k * r2 * gwand, y, 2) * wb[2] * gain;
    }
  }
  return lin;
}

/* -------------------------------------------------------------------- 2) 심도 */
/**
 * 배경 착란원 근사(S4, 등급 C). 장면 깊이맵이 없으므로 초점점에서의 방사 거리로 초점면 밖을 키운다.
 * blurPx 는 출력 픽셀 기준(호출자가 출력 해상도에 비례해 스케일해서 넘긴다).
 */
function dofPass(lin, w, h, blurPx, nearZone, focus, tile) {
  if (!(blurPx > 0.4)) return;
  const hw = Math.max(2, Math.ceil(w / 2));
  const hh = Math.max(2, Math.ceil(h / 2));
  const small = new Float32Array(hw * hh * 3);
  for (let y = 0; y < h; y++) {
    const sy = y >> 1;
    for (let x = 0; x < w; x++) {
      const sx = x >> 1;
      const j = (y * w + x) * 3;
      const kk = (sy * hw + sx) * 3;
      small[kk] += lin[j];
      small[kk + 1] += lin[j + 1];
      small[kk + 2] += lin[j + 2];
    }
  }
  for (let i = 0; i < small.length; i += 3) {
    small[i] *= 0.25;
    small[i + 1] *= 0.25;
    small[i + 2] *= 0.25;
  }
  const levels = [0.45, 0.75, 1.0];
  const bufs = levels.map((m) => {
    const b = new Float32Array(small);
    const r = Math.max(1, Math.round(blurPx * m * 0.5));
    boxBlurRGB(b, hw, hh, r);
    return b;
  });
  const fx = focus && focus.x != null ? focus.x : 0.5;
  const fy = focus && focus.y != null ? focus.y : 0.5;
  const base = clamp(nearZone || 0.25, 0.06, 0.42) * (nearZone ? 1 : 0.6);
  const band = [base, base * 1.3, base * 1.62];
  const widthFrac = [0.16, 0.24, 0.28];
  const smooth = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-4, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const ox = tile ? tile.ox : 0;
  const oy = tile ? tile.oy : 0;
  const gw = tile ? tile.W : w;
  const gh = tile ? tile.H : h;
  for (let y = 0; y < h; y++) {
    const sy = y >> 1;
    const dy = ((oy + y) / (gh - 1 || 1) - fy) * (gh / gw);
    for (let x = 0; x < w; x++) {
      const dx = (ox + x) / (gw - 1 || 1) - fx;
      const m = Math.sqrt(dx * dx + dy * dy);
      const w1 = smooth(band[0], band[0] + widthFrac[0], m);
      const w2 = smooth(band[1], band[1] + widthFrac[1], m);
      const w3 = smooth(band[2], band[2] + widthFrac[2], m);
      if (w1 + w2 + w3 <= 0.0005) continue;
      const j = (y * w + x) * 3;
      const kk = (sy * hw + (x >> 1)) * 3;
      for (let c = 0; c < 3; c++) {
        let v = lin[j + c];
        v = lerp(v, bufs[0][kk + c], w1);
        v = lerp(v, bufs[1][kk + c], w2);
        v = lerp(v, bufs[2][kk + c], w3);
        lin[j + c] = v;
      }
    }
  }
}

/* ---------------------------------------------------------------- 3) 할레이션 */
function halationPass(lin, w, h, intensity, refW) {
  if (!(intensity > 0)) return;
  const N = w * h;
  const mask = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const y = 0.2126 * lin[i * 3] + 0.7152 * lin[i * 3 + 1] + 0.0722 * lin[i * 3 + 2];
    mask[i] = Math.max(0, y - 0.75);
  }
  boxBlur(mask, w, h, Math.max(2, Math.round(refW * 0.01)));
  for (let i = 0; i < N; i++) {
    lin[i * 3] += mask[i] * intensity;
    lin[i * 3 + 1] += mask[i] * intensity * 0.35;
  }
}

/* ------------------------------------------------------------------ 4) 비네팅 */
function vignettePass(lin, w, h, p, tile) {
  const VT = vignetteTable(p);
  const ox = tile ? tile.ox : 0;
  const oy = tile ? tile.oy : 0;
  const gw = tile ? tile.W : w;
  const gh = tile ? tile.H : h;
  const rrx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const rx = ((ox + x) - (gw - 1) / 2) / ((gw - 1) / 2 || 1);
    rrx[x] = rx * rx * 0.5;
  }
  for (let y = 0; y < h; y++) {
    const ry = ((oy + y) - (gh - 1) / 2) / ((gh - 1) / 2 || 1);
    const rry = ry * ry * 0.5;
    let j = y * w * 3;
    for (let x = 0; x < w; x++, j += 3) {
      const v = VT[clamp(((rrx[x] + rry) * 4096) | 0, 0, 4096)];
      lin[j] *= v;
      lin[j + 1] *= v;
      lin[j + 2] *= v;
    }
  }
}

/* --------------------------------------------------------------- 5) 필름 곡선 */
/** 선형 → 밀도(로그). 여기서 나온 버퍼가 네거티브(보관함)다. */
function filmCurve(lin, w, h, film) {
  const N = w * h;
  const dens = take(N * 3);
  const xmid = film.xmid;
  if (film.mono) {
    for (let i = 0; i < N; i++) {
      const y = Math.max(1e-6, 0.2126 * lin[i * 3] + 0.7152 * lin[i * 3 + 1] + 0.0722 * lin[i * 3 + 2]);
      const x = xmid + Math.log(y / 0.18) / Math.LN10;
      const d = curveAt(film, 0, x);
      dens[i * 3] = d;
      dens[i * 3 + 1] = d;
      dens[i * 3 + 2] = d;
    }
  } else {
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) {
        const y = Math.max(1e-6, lin[i * 3 + c]);
        const x = xmid + Math.log(y / 0.18) / Math.LN10;
        dens[i * 3 + c] = curveAt(film, c, x);
      }
    }
  }
  return dens;
}

/* ------------------------------------- 6) 현상 + 그레인 + 인화 + 인코딩 (재현상 구간) */
/**
 * 네거티브(밀도 버퍼)에서 인화까지. 슬라이더(푸시·대비·입상성·공정)를 바꾸면 이 구간만 다시 돈다.
 * evOffset 은 재현상 전용 근사(밀도 오프셋) — 원본 픽셀을 다시 읽지 않기 위한 것이다(C).
 * E-6 슬라이드는 밀도가 반대로 움직이므로 노출 오프셋의 부호도 뒤집는다(v2.1 수리).
 */
export function developFromDensity(dens, w, h, film, process, p, evOffset = 0) {
  const N = w * h;
  const work = take(N * 3);
  work.set(dens);
  const press = p.push;
  const tempFactor = film.mono ? Math.pow(1.1, 0) : 1 + 0.06 * 0;
  let slope = 1 + (0.35 * Math.log(tempFactor)) / LOG2;
  slope *= 1 + 0.1 * Math.max(press, 0) - 0.06 * Math.max(-press, 0);
  slope *= p.contrast;
  const fog = 0.012 * Math.max(press, 0);
  const delta = evOffset * 0.4 * (film.kind === 'E6' ? -1 : 1);
  for (let i = 0; i < N * 3; i++) {
    const c = i % 3;
    const dmin = film.dmin[c] + fog;
    const d = dmin + (work[i] - film.dmin[c]) * slope + delta;
    work[i] = Math.max(dmin, Math.min(film.dmax[c], d));
  }

  // 층간 크로스토크(컬러만)
  if (!film.mono) {
    for (let i = 0; i < N; i++) {
      const b = work[i * 3];
      const g = work[i * 3 + 1];
      const r = work[i * 3 + 2];
      const m = (b + g + r) / 3;
      work[i * 3] = m + (b - m) * 1.0 + (g - m) * 0.04 + (r - m) * 0.01;
      work[i * 3 + 1] = m + (b - m) * 0.05 + (g - m) * 1.0 + (r - m) * 0.05;
      work[i * 3 + 2] = m + (b - m) * 0.01 + (g - m) * 0.04 + (r - m) * 1.0;
    }
  }

  // 그레인 — 입자 크기는 출력 폭 비례(해상도 독립), 전역 좌표 시드 value noise
  if (p.grain > 0) {
    const area = p.frameW * p.frameH;
    const fmtF = Math.min(1.4, Math.max(0.15, Math.sqrt((36 * 24) / area)));
    const refW = p.refWidth || w;
    const grainCell = Math.max(1, Math.round((refW / 1400) * (1 + 0.5 * fmtF)));
    const ox = p.tile ? p.tile.ox : 0;
    const oy = p.tile ? p.tile.oy : 0;
    const seed = (p.seed >>> 0) || 1;
    const amp = (film.rms / 1000) * fmtF * (1 + 0.25 * Math.max(press, 0)) * p.grain;
    const chans = film.mono ? 1 : 3;
    const fields = [];
    for (let c = 0; c < chans; c++) fields.push(grainField(w, h, ox, oy, grainCell, (seed + c * 7919) >>> 0));
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) {
        const nz = film.mono ? fields[0][i] : fields[c][i];
        const dd = work[i * 3 + c];
        const wt = Math.max(0.05, Math.min(1, 1 - Math.pow(Math.abs(dd - film.dmid[c]) / (film.span[c] * 0.9), 1.2)));
        work[i * 3 + c] += nz * amp * wt;
      }
    }
  }

  // 인화/스캔
  const sign = film.mono || film.kind === 'C41' ? 1 : -1;
  const anchor = sign > 0 ? ANCHOR_NEG : ANCHOR_SLIDE;
  const gEff = film.gamma * p.contrast;
  const out = take(N * 3);
  const sat = film.sat;
  const warm = film.warm;
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < 3; c++) {
      const n = (work[i * 3 + c] - film.dmid[c]) / film.span[c];
      let v = anchor * Math.pow(10, sign * n * gEff);
      if (v > 4) v = 4;
      out[i * 3 + c] = v;
    }
    if (film.mono) {
      const y = 0.2126 * out[i * 3] + 0.7152 * out[i * 3 + 1] + 0.0722 * out[i * 3 + 2];
      out[i * 3] = y;
      out[i * 3 + 1] = y;
      out[i * 3 + 2] = y;
    } else {
      const y = 0.2126 * out[i * 3] + 0.7152 * out[i * 3 + 1] + 0.0722 * out[i * 3 + 2];
      out[i * 3] = y + (out[i * 3] - y) * sat;
      out[i * 3 + 1] = y + (out[i * 3 + 1] - y) * sat;
      out[i * 3 + 2] = y + (out[i * 3 + 2] - y) * sat;
      if (warm) {
        out[i * 3] *= 1 + warm;
        out[i * 3 + 2] *= 1 - warm;
      }
    }
  }

  // 인화 공정 톤(모노 공정만 — 컬러 공정은 필름 색 그대로)
  if (process && process.type === 'mono') {
    const con = Number(process.contrast) || 1;
    for (let i = 0; i < N; i++) {
      let y = 0.2126 * out[i * 3] + 0.7152 * out[i * 3 + 1] + 0.0722 * out[i * 3 + 2];
      y = 0.5 + (y - 0.5) * con;
      const idx = L2S[clamp(y, 0, 1) * 4095 | 0];
      const rgb = processToneColor(process, idx / 255);
      out[i * 3] = S2L[clamp(Math.round(rgb[0] * 255), 0, 255)];
      out[i * 3 + 1] = S2L[clamp(Math.round(rgb[1] * 255), 0, 255)];
      out[i * 3 + 2] = S2L[clamp(Math.round(rgb[2] * 255), 0, 255)];
    }
  }

  // sRGB 인코딩
  const dst = new Uint8ClampedArray(N * 4); // 출력(호출자가 보관하므로 풀을 쓰지 않는다)
  for (let i = 0; i < N; i++) {
    for (let c = 0; c < 3; c++) {
      const v = clamp(out[i * 3 + c], 0, 1);
      dst[i * 4 + c] = L2S[(v * 4095) | 0];
    }
    dst[i * 4 + 3] = 255;
  }
  give(work);
  give(out);
  return new ImageData(dst, w, h);
}

/* --------------------------------------------------------------- 공개 진입점 */
/**
 * 한 장을 완전히 현상한다.
 * @param {HTMLCanvasElement} sourceCanvas - 이미 판형 크롭·리사이즈된 소스
 * @param {{film:Object, process:Object, params:Object, keepNegative?:boolean}} ctx
 * @returns {{imageData:ImageData, negative:{dens:Float32Array,width:number,height:number,filmId:string}}}
 */
export function renderFrame(sourceCanvas, ctx) {
  const { film, process, params } = ctx;
  const keepNegative = ctx.keepNegative !== false;
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const src = sourceCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const refW = params.refWidth || w;
  const tile = params.tile || null;
  const halation = halationForRender(film);

  const lin = linearize(src, w, h, params, tile);
  if (params.blurPx > 0.4) dofPass(lin, w, h, params.blurPx, params.nearZone, params.focus, tile);
  halationPass(lin, w, h, halation.intensity, refW);
  vignettePass(lin, w, h, params, tile);
  const dens = filmCurve(lin, w, h, film);
  give(lin);
  const imageData = developFromDensity(dens, w, h, film, process, params, 0);
  if (ctx.keepNegative === false) give(dens); // 프리뷰는 네거티브를 보관하지 않는다
  return {
    imageData,
    negative: keepNegative ? { dens, width: w, height: h, filmId: film.id, processId: process.id, params } : null,
  };
}

/** 네거티브 재현상 — 원본을 다시 읽지 않고 현상·인화 단계만 재계산한다. */
export function redevelop(negative, { film, process, params }) {
  const evOffset = Number(params.ev || 0) - Number(negative.params.ev || 0);
  return developFromDensity(negative.dens, negative.width, negative.height, film, process, params, evOffset);
}

/**
 * 네거티브 밀도 버퍼를 출력 좌표계로 다시 표본한다 — 재현상 내보내기(exportTiled negative 경로).
 * 밀도는 이미 심도·할레이션·비네팅·곡선이 반영된 값이므로 여기서는 보간만 한다(선형).
 *
 * @param {Float32Array} dens  원본 밀도(폭 sw × 높이 sh, RGB 인터리브)
 * @param {number} gx0,gy0     출력 타일의 전역 시작 좌표
 * @param {number} W,H         출력 전체 크기
 */
export function resampleDensity(dens, sw, sh, outW, outH, gx0, gy0, W, H) {
  const out = new Float32Array(outW * outH * 3);
  const rx = sw / Math.max(1, W);
  const ry = sh / Math.max(1, H);
  for (let y = 0; y < outH; y++) {
    const fy = (gy0 + y + 0.5) * ry - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const yA = clamp(y0, 0, sh - 1);
    const yB = clamp(y0 + 1, 0, sh - 1);
    for (let x = 0; x < outW; x++) {
      const fx = (gx0 + x + 0.5) * rx - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const xA = clamp(x0, 0, sw - 1);
      const xB = clamp(x0 + 1, 0, sw - 1);
      const iA = (yA * sw + xA) * 3;
      const iB = (yA * sw + xB) * 3;
      const iC = (yB * sw + xA) * 3;
      const iD = (yB * sw + xB) * 3;
      const o = (y * outW + x) * 3;
      for (let c = 0; c < 3; c++) {
        const a = dens[iA + c];
        const b = dens[iB + c];
        const cc = dens[iC + c];
        const d = dens[iD + c];
        out[o + c] = (a + (b - a) * tx) * (1 - ty) + (cc + (d - cc) * tx) * ty;
      }
    }
  }
  return out;
}
