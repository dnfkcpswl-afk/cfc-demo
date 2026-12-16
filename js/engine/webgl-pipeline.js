// layer: engine
/**
 * WebGL2 렌더 파이프라인 — 프리뷰·라이브 룩의 1차 경로.
 *
 * 구조(DESIGN_v2 §4.2 를 GPU 패스로 압축)
 *   P1 optics   : 선형화 → 색온도/틴트 → 노출 → 색수차 → 비네팅            (풀해상도 FBO)
 *   P2 dof      : ½ 다운샘플 → 가로/세로 가우시안 (초점점 방사 마스크는 P4 에서)
 *   P3 halation : 임계(0.75) → ¼ 다운샘플 → 가로/세로 가우시안
 *   P4 film     : 심도 혼합 + 할레이션 + 필름 곡선(1D LUT) + 현상 + 크로스토크 (밀도/4 로 저장)
 *   P5 print    : 인화 톤 → 그레인 → sRGB 인코딩 → 캔버스
 *
 * 라이브(경량): P1 → P4(심도·할레이션 없이) → P5 (30ms 스로틀).
 * WebGL2 가 없거나 셰이더가 실패하면 canvas-pipeline.js 로 조용히 내려간다(§1.3).
 * 정밀도: RGBA16F(가능한 기기) → RGBA8 폴백. 밀도는 두 경우 모두 /4 로 정규화해 저장한다.
 */
import { curveAt, FILMS } from '../data/films.js';
import { PROCESSES } from '../data/processes.js';
import { whiteBalanceGain } from './color.js';
import { halationForRender } from './evidence.js';
import { renderFrame as renderCPU } from './canvas-pipeline.js';

const VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main(){
  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAG_OPTICS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec3 uWb;
uniform float uGain;
uniform float uCa;
uniform float uAspect;   // h / w — 색수차 r² 을 CPU 경로와 같은 좌표계로 만들기 위해
uniform float uThetaMax;
uniform float uMech;
uniform float uStorageSrgb;
out vec4 o;
vec3 enc(vec3 c){
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
vec3 toLinear(vec3 c){
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}
void main(){
  vec2 d = vUv * 2.0 - 1.0;
  float r2v = 0.5 * dot(d, d);
  // 색수차는 x축만 민다 — CPU 경로(linearize)와 같은 식: offset_px = dx * uCa*0.006 * r² * W
  vec2 du = vec2(vUv.x - 0.5, (vUv.y - 0.5) * uAspect);
  float r2 = dot(du, du);
  vec3 c;
  if (uCa > 0.0001) {
    float k = uCa * 0.006 * r2;
    c.r = texture(uSrc, clamp(vUv + vec2(du.x * k, 0.0), 0.0, 1.0)).r;
    c.g = texture(uSrc, vUv).g;
    c.b = texture(uSrc, clamp(vUv - vec2(du.x * k, 0.0), 0.0, 1.0)).b;
  } else {
    c = texture(uSrc, vUv).rgb;
  }
  vec3 lin = toLinear(c) * uWb * uGain;
  float vig = pow(max(cos(sqrt(r2v) * uThetaMax), 0.0), 4.0) * (1.0 - uMech * r2v);
  vec3 outc = max(lin * max(vig, 0.0), vec3(0.0));
  if (uStorageSrgb > 0.5) outc = enc(outc);
  o = vec4(outc, 1.0);
}`;

const FRAG_DOWN = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
out vec4 o;
void main(){ o = vec4(texture(uSrc, vUv).rgb, 1.0); }`;

const FRAG_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uDir;      // 픽셀 단위 방향(텍셀 * 반경)
out vec4 o;
void main(){
  // 9탭 가우시안(가중치 합 1.0) — 블룸/심도는 저주파라 이 정도로 충분하다
  float w[5];
  w[0] = 0.2270270270; w[1] = 0.1945945946; w[2] = 0.1216216216; w[3] = 0.0540540541; w[4] = 0.0162162162;
  vec3 acc = texture(uSrc, vUv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = uDir * float(i);
    acc += texture(uSrc, vUv + off).rgb * w[i];
    acc += texture(uSrc, vUv - off).rgb * w[i];
  }
  o = vec4(acc, 1.0);
}`;

const FRAG_THRESH = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform float uThreshold;
out vec4 o;
void main(){
  vec3 c = texture(uSrc, vUv).rgb;
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  o = vec4(c * max(y - uThreshold, 0.0) / max(y, 1e-4), 1.0);
}`;

const FRAG_FILM = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSharp;
uniform sampler2D uDof;
uniform sampler2D uHal;
uniform sampler2D uLut;
uniform float uUseDof;
uniform float uUseHal;
uniform vec2 uFocus;
uniform float uNearZone;
uniform float uImgAspect;
uniform float uBloom;
uniform float uX0;
uniform float uLutRange;
uniform float uXmid;
uniform vec3 uDmin;
uniform vec3 uDmax;
uniform float uSlope;
uniform float uFog;
uniform float uMono;
uniform mat3 uXtalk;
uniform float uStorageSrgb;
out vec4 o;
const float LN10 = 2.302585092994046;
vec3 dec(vec3 c){
  if (uStorageSrgb < 0.5) return c;
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

float smoothstep2(float e0, float e1, float x){
  float t = clamp((x - e0) / max(1e-4, e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float lutCoord(float x){
  return clamp((x - uX0) / uLutRange, 0.0, 1.0);
}
/* 필터링·바인딩 편차를 피하려고 texelFetch 로 직접 읽고, 두 텍셀을 선형 보간한다
   (최근접 단일 표본은 256단 계단을 만들어 8bit 밴딩을 만들었다 — v2.1 수리) */
float lutChan(vec4 v, int ch){ return ch == 0 ? v.r : (ch == 1 ? v.g : v.b); }
float lut1(float x, int ch){
  float t = clamp(x, 0.0, 1.0) * 255.0;
  int i0 = int(floor(t));
  int i1 = min(i0 + 1, 255);
  float f = t - float(i0);
  float a = lutChan(texelFetch(uLut, ivec2(i0, 0), 0), ch);
  float b = lutChan(texelFetch(uLut, ivec2(i1, 0), 0), ch);
  return mix(a, b, f);
}
vec3 lutSample(vec3 xc){
  return vec3(lut1(xc.r, 0), lut1(xc.g, 1), lut1(xc.b, 2));
}
void main(){
  vec3 sharp = dec(texture(uSharp, vUv).rgb);
  vec3 col = sharp;
  if (uUseDof > 0.5) {
    vec2 d = vUv - uFocus;
    d.y *= uImgAspect;
    float m = length(d);
    float b = uNearZone;
    float w1 = smoothstep2(b, b + 0.16, m);
    float w2 = smoothstep2(b * 1.30, b * 1.30 + 0.24, m);
    float w3 = smoothstep2(b * 1.62, b * 1.62 + 0.28, m);
    vec3 blur = dec(texture(uDof, vUv).rgb);
    col = mix(col, blur, clamp(w1 + w2 + w3, 0.0, 1.0));
  }
  if (uUseHal > 0.5) {
    col += dec(texture(uHal, vUv).rgb) * uBloom * vec3(1.0, 0.35, 0.0);
  }
  float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 v = uMono > 0.5 ? vec3(max(y, 1e-6)) : max(col, vec3(1e-6));
  vec3 x = vec3(uXmid + log(v / 0.18) / LN10);
  // LUT 텍스처는 밀도/4 로 저장돼 있다 — 여기서 밀도 단위로 되돌려 uDmin/uDmax 와 단위를 맞춘다.
  // (v2.1 수리: 반환값이 /4 인 채로 밀도와 섞여 거의 모든 픽셀이 dmin 으로 눌렸다 — GPU 경로 전면 오류)
  vec3 dens = lutSample(vec3(lutCoord(x.r), lutCoord(x.g), lutCoord(x.b))) * 4.0;
  vec3 dminF = uDmin + uFog;
  dens = dminF + (dens - uDmin) * uSlope;
  dens = clamp(dens, dminF, uDmax);
  if (uMono < 0.5) dens = uXtalk * dens;
  o = vec4(clamp(dens / 4.0, 0.0, 1.0), 1.0);
}`;

const FRAG_PRINT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec3 uDmid;
uniform vec3 uSpan;
uniform float uSign;
uniform float uAnchor;
uniform float uGEff;
uniform float uMono;
uniform vec3 uSat;
uniform vec3 uWarm;
uniform float uProcMono;
uniform float uProcContrast;
uniform vec3 uShadow;
uniform vec3 uPaper;
uniform float uGrainAmp;
uniform float uGrainScale;
uniform float uSeed;
out vec4 o;

float hash21(vec2 p){
  p = fract(p * vec2(443.897, 441.423) + uSeed * 0.017);
  p += dot(p, p + 19.19);
  return fract((p.x + p.y) * p.x);
}
float encode(float c){
  c = clamp(c, 0.0, 1.0);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}
vec3 srgbColor(vec3 lin){
  return vec3(encode(lin.r), encode(lin.g), encode(lin.b));
}
vec3 toLin(vec3 c){
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}
void main(){
  vec3 dens = texture(uSrc, vUv).rgb * 4.0;
  vec3 n = (dens - uDmid) / uSpan;
  vec3 v = uAnchor * pow(vec3(10.0), uSign * n * uGEff);
  v = min(v, vec3(4.0));
  if (uMono > 0.5) {
    float y = dot(v, vec3(0.2126, 0.7152, 0.0722));
    v = vec3(y);
  } else {
    float y = dot(v, vec3(0.2126, 0.7152, 0.0722));
    v = mix(vec3(y), v, uSat.r) * (vec3(1.0) + uWarm * vec3(1.0, 0.0, -1.0));
  }
  if (uProcMono > 0.5) {
    // CPU 경로와 같은 순서: 선형 휘도 → 대비 → sRGB 지수에서 인화지 톤 혼합 → 선형
    // (v2.1 수리: 예전에는 선형 y 로 sRGB 톤을 섞고 pow(2.2) 로 되돌려 중간톤이 어두워졌다)
    float yl = clamp(dot(v, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    yl = 0.5 + (yl - 0.5) * uProcContrast;
    float ys = encode(clamp(yl, 0.0, 1.0));
    vec3 tone = mix(uShadow, uPaper, ys);
    v = toLin(clamp(tone, 0.0, 1.0));
  }
  if (uGrainAmp > 0.0) {
    // 두 옥타브 해시 노이즈 — 픽셀 단위 세밀 + 입자 크기 옥타브
    float g1 = hash21(gl_FragCoord.xy) - 0.5;
    float g2 = hash21(floor(gl_FragCoord.xy / max(uGrainScale, 1.0))) - 0.5;
    float g = (g1 * 0.55 + g2 * 0.9);
    float y = dot(v, vec3(0.2126, 0.7152, 0.0722));
    float wt = clamp(1.0 - abs(y - 0.35) * 1.4, 0.15, 1.0);
    v += g * uGrainAmp * wt;
  }
  o = vec4(srgbColor(v), 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`셰이더 컴파일 실패: ${log}`);
  }
  return sh;
}

function program(gl, frag) {
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  const fs = compile(gl, gl.FRAGMENT_SHADER, frag);
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`프로그램 링크 실패: ${gl.getProgramInfoLog(p)}`);
  }
  return { program: p, uniforms: new Map() };
}

function u(gl, pr, name) {
  if (!pr.uniforms.has(name)) pr.uniforms.set(name, gl.getUniformLocation(pr.program, name));
  return pr.uniforms.get(name);
}

/** 필름 LUT(280) → 텍스처용 256 샘플 × RGB. */
function lutSamples(film) {
  const n = 256;
  const data = new Uint8Array(n * 4);
  const range = film.lut_dx * (film.lut[0].length - 1);
  for (let i = 0; i < n; i++) {
    const x = film.x0 + (i / (n - 1)) * range;
    for (let c = 0; c < 3; c++) {
      const v = curveAt(film, c, x);
      // 밀도 0..4 → 0..255 (프린트 단계에서 4를 곱해 복원)
      data[i * 4 + c] = Math.max(0, Math.min(255, Math.round((v / 4) * 255)));
    }
    data[i * 4 + 3] = 255;
  }
  return { data, range };
}

export function createWebGLPipeline(canvas, options = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;

  let halfFloat = !options.forceRGBA8 &&
    (!!gl.getExtension('EXT_color_buffer_half_float') || !!gl.getExtension('EXT_color_buffer_float'));
  let internal = halfFloat ? gl.RGBA16F : gl.RGBA8;
  let type = halfFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

  /* 컨텍스트 손실 — 손실 뒤에는 {ok:true} 를 돌려주지 않는다(검수 지적: 4133행).
     앱은 ok:false 를 받으면 Canvas2D 로 내려가고, 같은 실패를 반복하지 않는다. */
  let contextLost = false;
  const onLost = (ev) => {
    try {
      if (ev && ev.preventDefault) ev.preventDefault();
    } catch (e) {
      /* 무시 */
    }
    contextLost = true;
    if (typeof options.onContextLost === 'function') options.onContextLost();
  };
  if (canvas.addEventListener) canvas.addEventListener('webglcontextlost', onLost, false);
  if (canvas.addEventListener) {
    canvas.addEventListener('webglcontextrestored', () => { contextLost = true; }, false);
  }

  let progs;
  try {
    progs = {
      optics: program(gl, FRAG_OPTICS),
      down: program(gl, FRAG_DOWN),
      blur: program(gl, FRAG_BLUR),
      thresh: program(gl, FRAG_THRESH),
      film: program(gl, FRAG_FILM),
      print: program(gl, FRAG_PRINT),
    };
  } catch (err) {
    return { failed: true, error: err.message };
  }

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  let srcTex = null;
  let lutTex = null;
  let lutFilmId = null;
  const targets = new Map();

  function makeTarget(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h, ok };
  }

  function getTarget(key, w, h) {
    const t = targets.get(key);
    if (t && t.w === w && t.h === h && t.ok) return t;
    if (t) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
    const nt = makeTarget(w, h);
    targets.set(key, nt);
    return nt;
  }

  function bindTex(target, tex, unit) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  function drawTo(target, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function uploadSource(source) {
    if (!srcTex) {
      srcTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, srcTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  function uploadLut(film) {
    if (!lutTex) {
      lutTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, lutTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    if (lutFilmId === film.id) return lutCache.range;
    const { data, range } = lutSamples(film);
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    lutFilmId = film.id;
    lutCache = { range };
    return range;
  }
  let lutCache = { range: 1 };

  /**
   * 한 프레임 렌더.
   * @param {{source:CanvasImageSource, width:number, height:number, film:Object, process:Object, params:Object, live?:boolean}} opts
   */
  function render({ source, width, height, film, process, params, live = false }) {
    if (contextLost) return { ok: false, reason: 'context-lost' };
    // 캔버스 크기를 먼저 확정하고 나서 w/h 를 읽는다(자기검사가 16×16 으로 남긴 크기를 물려받지 않게)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const w = canvas.width;
    const h = canvas.height;
    uploadSource(source);
    const lutRange = uploadLut(film);

    const full = getTarget('full', w, h);
    const filmT = getTarget('film', w, h);
    if (!full.ok || !filmT.ok) return { ok: false, error: '프레임버퍼 생성 실패' };
    const halfW = Math.max(2, Math.round(w / 2));
    const halfH = Math.max(2, Math.round(h / 2));
    const quarterW = Math.max(2, Math.round(w / 4));
    const quarterH = Math.max(2, Math.round(h / 4));
    const dofA = getTarget('dofA', halfW, halfH);
    const dofB = getTarget('dofB', halfW, halfH);
    const halA = getTarget('halA', quarterW, quarterH);
    const halB = getTarget('halB', quarterW, quarterH);

    // ---- P1 optics
    gl.useProgram(progs.optics.program);
    bindTex(null, srcTex, 0);
    gl.uniform1i(u(gl, progs.optics, 'uSrc'), 0);
    const wb = whiteBalanceGain(params.kelvin, params.tint);
    gl.uniform3f(u(gl, progs.optics, 'uWb'), wb[0], wb[1], wb[2]);
    gl.uniform1f(u(gl, progs.optics, 'uGain'), Math.pow(2, params.ev - params.push));
    gl.uniform1f(u(gl, progs.optics, 'uCa'), params.ca || 0);
    gl.uniform1f(u(gl, progs.optics, 'uAspect'), h / w);
    gl.uniform1f(u(gl, progs.optics, 'uStorageSrgb'), halfFloat ? 0 : 1);
    const halfDiag = Math.hypot(params.frameW, params.frameH) / 2;
    gl.uniform1f(u(gl, progs.optics, 'uThetaMax'), Math.atan(halfDiag / Math.max(params.focal, 1)));
    gl.uniform1f(
      u(gl, progs.optics, 'uMech'),
      0.18 * (params.fmax / Math.max(params.fnum, 1)) * (params.coverageMul || 1),
    );
    drawTo(full, w, h);

    const hal = halationForRender(film);
    const useDof = !live && params.blurPx > 0.4;
    const useHal = !live && hal.intensity > 0;

    // ---- P2 dof (½ 다운샘플 + 양방향 블러)
    if (useDof) {
      gl.useProgram(progs.down.program);
      bindTex(null, full.tex, 0);
      gl.uniform1i(u(gl, progs.down, 'uSrc'), 0);
      drawTo(dofA, halfW, halfH);
      const r = Math.max(1, Math.min(24, params.blurPx * 0.5));
      gl.useProgram(progs.blur.program);
      gl.uniform1i(u(gl, progs.blur, 'uSrc'), 0);
      bindTex(null, dofA.tex, 0);
      gl.uniform2f(u(gl, progs.blur, 'uDir'), r / halfW, 0);
      drawTo(dofB, halfW, halfH);
      bindTex(null, dofB.tex, 0);
      gl.uniform2f(u(gl, progs.blur, 'uDir'), 0, r / halfH);
      drawTo(dofA, halfW, halfH);
    }

    // ---- P3 halation (임계 → ¼ + 양방향 블러)
    if (useHal) {
      gl.useProgram(progs.thresh.program);
      bindTex(null, full.tex, 0);
      gl.uniform1i(u(gl, progs.thresh, 'uSrc'), 0);
      // 저장 공간이 sRGB 이면 임계값도 그 공간으로 옮긴다(선형 0.75 ≈ sRGB 0.88)
      gl.uniform1f(u(gl, progs.thresh, 'uThreshold'), halfFloat ? 0.75 : 0.88);
      drawTo(halA, quarterW, quarterH);
      const r = Math.max(1, Math.min(20, Math.floor(params.refWidth * 0.01 * 0.25) || 2));
      gl.useProgram(progs.blur.program);
      gl.uniform1i(u(gl, progs.blur, 'uSrc'), 0);
      bindTex(null, halA.tex, 0);
      gl.uniform2f(u(gl, progs.blur, 'uDir'), r / quarterW, 0);
      drawTo(halB, quarterW, quarterH);
      bindTex(null, halB.tex, 0);
      gl.uniform2f(u(gl, progs.blur, 'uDir'), 0, r / quarterH);
      drawTo(halA, quarterW, quarterH);
    }

    // ---- P4 film
    gl.useProgram(progs.film.program);
    // 주의: LUT 를 unit 3 에 두면 이 드라이버(SwiftShader)에서 표본이 0 으로 떨어진다.
    // unit 0 에 LUT, 나머지를 1..3 으로 밀어 모든 백엔드에서 같은 결과가 나오게 한다.
    bindTex(null, lutTex, 0);
    gl.uniform1i(u(gl, progs.film, 'uLut'), 0);
    bindTex(null, full.tex, 1);
    gl.uniform1i(u(gl, progs.film, 'uSharp'), 1);
    bindTex(null, useDof ? dofA.tex : full.tex, 2);
    gl.uniform1i(u(gl, progs.film, 'uDof'), 2);
    bindTex(null, useHal ? halA.tex : full.tex, 3);
    gl.uniform1i(u(gl, progs.film, 'uHal'), 3);
    gl.uniform1f(u(gl, progs.film, 'uUseDof'), useDof ? 1 : 0);
    gl.uniform1f(u(gl, progs.film, 'uUseHal'), useHal ? 1 : 0);
    const fx = params.focus && params.focus.x != null ? params.focus.x : 0.5;
    const fy = params.focus && params.focus.y != null ? params.focus.y : 0.5;
    gl.uniform2f(u(gl, progs.film, 'uFocus'), fx, 1 - fy);
    gl.uniform1f(u(gl, progs.film, 'uNearZone'), params.nearZone || 0.25);
    gl.uniform1f(u(gl, progs.film, 'uImgAspect'), h / w);
    gl.uniform1f(u(gl, progs.film, 'uBloom'), hal.intensity);
    gl.uniform1f(u(gl, progs.film, 'uX0'), film.x0);
    gl.uniform1f(u(gl, progs.film, 'uLutRange'), lutRange);
    gl.uniform1f(u(gl, progs.film, 'uXmid'), film.xmid);
    gl.uniform3f(u(gl, progs.film, 'uDmin'), film.dmin[0], film.dmin[1], film.dmin[2]);
    gl.uniform3f(u(gl, progs.film, 'uDmax'), film.dmax[0], film.dmax[1], film.dmax[2]);
    const slope = (1 + 0.1 * Math.max(params.push, 0) - 0.06 * Math.max(-params.push, 0)) * params.contrast;
    gl.uniform1f(u(gl, progs.film, 'uSlope'), slope);
    gl.uniform1f(u(gl, progs.film, 'uFog'), 0.012 * Math.max(params.push, 0));
    gl.uniform1f(u(gl, progs.film, 'uMono'), film.mono ? 1 : 0);
    gl.uniform1f(u(gl, progs.film, 'uStorageSrgb'), halfFloat ? 0 : 1);
    gl.uniformMatrix3fv(u(gl, progs.film, 'uXtalk'), false, new Float32Array([
      1.0, 0.05, 0.01,
      0.04, 1.0, 0.04,
      0.01, 0.05, 1.0,
    ]));
    drawTo(filmT, w, h);

    // ---- P5 print
    gl.useProgram(progs.print.program);
    bindTex(null, filmT.tex, 0);
    gl.uniform1i(u(gl, progs.print, 'uSrc'), 0);
    gl.uniform3f(u(gl, progs.print, 'uDmid'), film.dmid[0], film.dmid[1], film.dmid[2]);
    gl.uniform3f(u(gl, progs.print, 'uSpan'), film.span[0], film.span[1], film.span[2]);
    const sign = film.mono || film.kind === 'C41' ? 1 : -1;
    gl.uniform1f(u(gl, progs.print, 'uSign'), sign);
    gl.uniform1f(u(gl, progs.print, 'uAnchor'), sign > 0 ? 0.115 : 0.18);
    gl.uniform1f(u(gl, progs.print, 'uGEff'), film.gamma * params.contrast);
    gl.uniform1f(u(gl, progs.print, 'uMono'), film.mono ? 1 : 0);
    gl.uniform3f(u(gl, progs.print, 'uSat'), film.sat, film.sat, film.sat);
    gl.uniform3f(u(gl, progs.print, 'uWarm'), film.warm, film.warm, film.warm);
    const procMono = process && process.type === 'mono';
    gl.uniform1f(u(gl, progs.print, 'uProcMono'), procMono ? 1 : 0);
    gl.uniform1f(u(gl, progs.print, 'uProcContrast'), procMono ? Number(process.contrast) || 1 : 1);
    if (procMono) {
      gl.uniform3f(u(gl, progs.print, 'uShadow'), process.tone.shadow[0], process.tone.shadow[1], process.tone.shadow[2]);
      gl.uniform3f(u(gl, progs.print, 'uPaper'), process.tone.paper[0], process.tone.paper[1], process.tone.paper[2]);
    } else {
      gl.uniform3f(u(gl, progs.print, 'uShadow'), 0, 0, 0);
      gl.uniform3f(u(gl, progs.print, 'uPaper'), 1, 1, 1);
    }
    const area = params.frameW * params.frameH;
    const fmtF = Math.min(1.4, Math.max(0.15, Math.sqrt((36 * 24) / area)));
    const grainAmp = (film.rms / 1000) * fmtF * (1 + 0.25 * Math.max(params.push, 0)) * params.grain * 0.6;
    gl.uniform1f(u(gl, progs.print, 'uGrainAmp'), params.grain > 0 ? grainAmp : 0);
    gl.uniform1f(u(gl, progs.print, 'uGrainScale'), Math.max(1, Math.round(((params.refWidth || w) / 1400) * (1 + 0.5 * fmtF))));
    gl.uniform1f(u(gl, progs.print, 'uSeed'), (params.seed || 1) % 997);
    drawTo(null, w, h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { ok: true, backend: 'webgl2', halfFloat };
  }

  /**
   * 자기검사(패리티 게이트) — 32×32 합성 장면을 GL 과 CPU(canvas-pipeline)로 각각 현상해
   * 평균 채널차를 잰다. 반부동 표본이 0 으로 떨어지거나 LUT 텍스처를 잘못 읽는 드라이버
   * (소프트웨어 래스터라이저 포함)는 여기서 걸러 Canvas2D 로 조용히 내려간다(DESIGN_v2 §1.3).
   * 실기기 GPU 에서는 이 게이트를 통과해 WebGL2 경로가 그대로 쓰인다.
   */
  function selfTest() {
    if (contextLost) return { ok: false, reason: 'context-lost' };
    try {
      const N = 32;
      const src = document.createElement('canvas');
      src.width = N;
      src.height = N;
      const g = src.getContext('2d');
      const grad = g.createLinearGradient(0, 0, N, N);
      grad.addColorStop(0, '#101418');
      grad.addColorStop(0.5, '#8a6a4a');
      grad.addColorStop(1, '#f0e8dc');
      g.fillStyle = grad;
      g.fillRect(0, 0, N, N);
      g.fillStyle = '#c03a2a';
      g.fillRect(2, 2, 8, 8);
      const film = FILMS['kodak:trix400'];
      const process = PROCESSES.silver;
      const params = {
        ev: 0, push: 0, contrast: 1, grain: 0, kelvin: 5500, tint: 0, ca: 0, seed: 7,
        processId: 'silver', filmId: film.id, frameW: 56, frameH: 56, focal: 50, fnum: 8, fmax: 4,
        coverageMul: 1, blurPx: 0, nearZone: 0.4, focus: { x: 0.5, y: 0.5 }, refWidth: N,
      };
      const res = render({ source: src, width: N, height: N, film, process, params });
      if (!res.ok) return { ok: false, reason: 'render' };
      const px = new Uint8Array(N * N * 4);
      gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const cpu = renderCPU(src, { film, process, params }).imageData.data;
      let sum = 0;
      let n = 0;
      let max = 0;
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const gi = ((N - 1 - y) * N + x) * 4; // 업로드에서 세로를 뒤집었다
          const ci = (y * N + x) * 4;
          for (let c = 0; c < 3; c++) {
            const d = Math.abs(px[gi + c] - cpu[ci + c]);
            sum += d;
            n++;
            if (d > max) max = d;
          }
        }
      }
      const mean = sum / Math.max(1, n);
      return { ok: mean <= 10 && max <= 48, mean: Math.round(mean * 100) / 100, max };
    } catch (e) {
      return { ok: false, reason: String(e && e.message) };
    }
  }

  // 진단용(skipGate) — 검증 하네스가 패스별 중간 버퍼를 직접 읽을 때만 쓴다.
  const gate = options.skipGate ? { ok: true, skipped: true } : selfTest();
  if (!gate.ok) {
    console.warn('[cfc] WebGL2 패리티 게이트 실패 — Canvas2D 로 내려갑니다', gate);
    return { failed: true, reason: 'parity', detail: gate };
  }

  return {
    backend: 'webgl2',
    halfFloat,
    render,
    /** 검증용 — 패스별 유니폼 값(없으면 null). */
    debugUniforms(stage, names) {
      const pr = progs[stage];
      if (!pr) return null;
      const out = {};
      gl.useProgram(pr.program);
      for (const n of names) {
        const loc = gl.getUniformLocation(pr.program, n);
        out[n] = loc ? gl.getUniform(pr.program, loc) : null;
      }
      return out;
    },
    /** 검증용 — 프레임버퍼 목록 상태. */
    debugTargets() {
      return Array.from(targets.entries()).map(([k, t]) => ({ key: k, w: t.w, h: t.h, ok: t.ok }));
    },
    /** 검증용 — LUT 텍스처 표본(업로드 확인). */
    debugLut(xs) {
      if (!lutTex) return null;
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lutTex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      let out = null;
      if (ok) {
        out = {};
        for (const x of xs) {
          const px = new Uint8Array(4);
          gl.readPixels(x, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          out[x] = Array.from(px);
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      return { ok, out, filmId: lutFilmId };
    },
    /** 검증용 — RGBA8 모드에서 중간 버퍼 픽셀을 읽는다(forceRGBA8 로 만든 파이프라인 전용). */
    debugRead(key, x = 0, y = 0, w = 1, h = 1) {
      const t = targets.get(key);
      if (!t) return null;
      const out = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return Array.from(out);
    },
    dispose() {
      for (const t of targets.values()) {
        gl.deleteTexture(t.tex);
        gl.deleteFramebuffer(t.fbo);
      }
      targets.clear();
      if (srcTex) gl.deleteTexture(srcTex);
      if (lutTex) gl.deleteTexture(lutTex);
      gl.deleteVertexArray(vao);
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    },
  };
}
