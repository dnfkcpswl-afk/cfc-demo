// layer: engine
/**
 * 색 계산 — sRGB 전달함수 LUT, 색온도/틴트 게인, 인화 톤 매핑. 순수 함수.
 *
 * 레거시는 S2L(256)·L2S(4096) LUT 만 있었다. v2 는 색온도·틴트·색수차 게인을 더했고
 * (DESIGN_v2 §4.3, 등급 C 신규), 인화 톤 매핑은 공정 6종의 shadow/paper 색을 쓴다.
 */

/** sRGB 8bit → 선형 (등급 A, IEC 61966-2-1 전달함수) */
export const S2L = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    t[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  return t;
})();

/** 선형 → sRGB 8bit (4096 엔트리, 등급 A) */
export const L2S = (() => {
  const t = new Uint8ClampedArray(4096);
  for (let i = 0; i < 4096; i++) {
    const c = i / 4095;
    t[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
  }
  return t;
})();

export function srgbToLinear8(v) {
  return S2L[v & 255];
}

export function linearToSrgb8(v) {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  return L2S[(c * 4095) | 0];
}

/** 선형 sRGB 한 채널을 sRGB 8bit 실수(0..1)로 — 셰이더와 맞추기 위한 스칼라 버전 */
export function encodeSrgbScalar(c) {
  const v = c < 0 ? 0 : c > 1 ? 1 : c;
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/**
 * 흑체 색온도 → 선형 RGB (Kang et al. 2002 근사). 5500K 를 기준으로 정규화해 게인으로 쓴다.
 * 등급 C — 분광 측정이 아니라 표시 정합용 근사(DESIGN_v2 §4.3).
 */
export function kelvinToLinearRgb(kelvin) {
  const T = Math.min(40000, Math.max(1000, Number(kelvin) || 5500)) / 100;
  let r;
  let g;
  let b;
  if (T <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(T) - 161.1195681661;
    b = T <= 19 ? 0 : 138.5177312231 * Math.log(T - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(T - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(T - 60, -0.0755148492);
    b = 255;
  }
  const clamp8 = (v) => Math.min(255, Math.max(0, v)) / 255;
  return [Math.pow(clamp8(r), 2.2), Math.pow(clamp8(g), 2.2), Math.pow(clamp8(b), 2.2)];
}

/**
 * 색온도/틴트 → 채널 게인. 그린을 1로 고정해 밝기 변화를 최소화한다.
 * tint > 0 이면 마젠타 쪽(그린 감소).
 */
export function whiteBalanceGain(kelvin, tint = 0) {
  const rgb = kelvinToLinearRgb(kelvin);
  const ref = kelvinToLinearRgb(5500);
  const gain = [rgb[0] / ref[0], rgb[1] / ref[1], rgb[2] / ref[2]];
  const g = 1 + Number(tint || 0) * 0.35;
  gain[0] /= g;
  gain[1] /= 1;
  gain[2] /= g;
  const norm = gain[1] > 0 ? 1 / gain[1] : 1;
  return [gain[0] * norm, gain[1] * norm, gain[2] * norm];
}

/** 인화 공정 톤: 0..1 휘도를 shadow→paper 색으로 매핑(등급 C). */
export function processToneColor(process, y) {
  const t = y < 0 ? 0 : y > 1 ? 1 : y;
  const sh = process.tone.shadow;
  const pp = process.tone.paper;
  return [sh[0] + (pp[0] - sh[0]) * t, sh[1] + (pp[1] - sh[1]) * t, sh[2] + (pp[2] - sh[2]) * t];
}

/** 3×3 크로스토크 행렬(대각 1.0, 비대각 0.01~0.05) — 레거시와 같은 값. */
export const CROSSTALK = Object.freeze([
  [1.0, 0.05, 0.01],
  [0.04, 1.0, 0.04],
  [0.01, 0.05, 1.0],
]);
