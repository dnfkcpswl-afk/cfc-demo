// layer: engine
/**
 * 광학·측광 계산 — 순수 함수만 둔다(DOM·GL 모름). Node 테스트 대상(DESIGN_v2 §9).
 *
 * 출처: 레거시 `cfc-demo` v0.3.5 엔진의 `camResolve` / `dofMetrics` / `meterMetrics` /
 * `snapAperture` / `apertureScale` / `shutterSeconds` 를 모듈로 옮기고 등급 표기를 유지했다.
 * 값이 바뀐 곳은 없다. DOF·측광은 프록시(C)이므로 등급을 결과에 함께 실어 보낸다.
 */
import { getFilm, FILM_LIST } from '../data/films.js';
import { getFormat, COVERAGE_RANK } from '../data/formats.js';
import { getBody, bodyList, SHUTTER_DEFAULT } from '../data/cameras.js';
import { getLens, lensList, APERTURES } from '../data/lenses.js';
import { getProcess, processList } from '../data/processes.js';

/** 조리개 11단 — 렌즈 범위로 필터링해 UI 선택지로 쓴다. */
export function apertureOptions(lensId) {
  return apertureScale(lensId);
}

export const DOF = Object.freeze({
  focus_min_mm: 800,
  focus_max_mm: 100000,
  focus_default_mm: 3000,
  near_zone_base: 0.4,
  near_zone_falloff: 0.55,
  blur_cap_px: 26.0,
  grade: 'C',
});

export const METER = Object.freeze({
  grade: 'C',
  modes: Object.freeze(['average', 'center', 'spot']),
  mode_labels: Object.freeze({ average: '평균', center: '중앙중점', spot: '스팟' }),
  note: '표준 노출 방정식 EV100 = log2(N²/t) − log2(ISO/100) 과 18% 중성 회색(선형 평균 휘도 0.18) 기준을 쓴다. 스팟·중앙중점 가중치는 화면 표본의 가중 평균이며 SIMULATED (C등급 근사) 이다.',
});

/**
 * 판형 계열별 표준 허용착란원(S4 확정) — 35mm 0.030mm / 중형 0.045mm / 대형 0.110mm.
 * 레지스트리의 coc_mm(레거시 B등급 값)은 보존하고, 심도 계산에는 이 표준값을 쓴다.
 */
export const DOF_COC = Object.freeze({
  '135': { coc_mm: 0.03, family: '35mm' },
  '6x6': { coc_mm: 0.045, family: 'medium' },
  '6x7': { coc_mm: 0.045, family: 'medium' },
  '4x5': { coc_mm: 0.11, family: 'large' },
});

export function dofCoc(formatId) {
  return (DOF_COC[formatId] || DOF_COC['135']).coc_mm;
}

const round2 = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;

/** '1/125' → 0.008 */
export function shutterSeconds(s) {
  if (typeof s === 'number') return s;
  return String(s).indexOf('1/') === 0 ? 1 / parseFloat(String(s).slice(2)) : parseFloat(s);
}

/** 렌즈가 실제로 가진 조리개 단(개방값 포함). */
export function apertureScale(lensId) {
  const lens = getLens(lensId);
  if (!lens) return [];
  const lo = Number(lens.max_aperture);
  const hi = Number(lens.min_aperture);
  const cands = APERTURES.filter((a) => a >= lo - 1e-9 && a <= hi + 1e-9);
  if (!cands.some((a) => Math.abs(a - lo) < 1e-9)) cands.push(lo);
  return cands.slice().sort((a, b) => a - b);
}

/** 요청 조리개를 렌즈 단에 스냅. 반환 [snapped, requested]. */
export function snapAperture(lensId, requested) {
  const lens = getLens(lensId);
  if (!lens) return [Number(requested) || 8, Number(requested) || 8];
  const req = requested ? Number(requested) : Number(lens.max_aperture);
  const lo = Number(lens.max_aperture);
  const hi = Number(lens.min_aperture);
  const target = Math.min(Math.max(req, lo), hi);
  const cands = apertureScale(lensId);
  if (!cands.length) return [target, req];
  let best = cands[0];
  for (const a of cands) {
    if (Math.abs(Math.log(a) - Math.log(target)) < Math.abs(Math.log(best) - Math.log(target))) best = a;
  }
  return [best, req];
}

/** 바디에 물릴 수 있는 렌즈 목록 — 조합 자동 맞춤·선택지 축소에 쓴다. */
export function lensesForBody(bodyId, lensList) {
  const body = getBody(bodyId);
  if (!body) return [];
  return lensList
    .filter((l) => (body.fixed_lens_id ? l.id === body.fixed_lens_id : l.mounts.includes(body.mount)))
    .map((l) => l.id);
}

/** 심도·피사계 계산(프록시, 등급 C). blur_px 는 출력 픽셀 기준. */
export function dofMetrics({ focal, aperture, focus, coc, frameW, width }) {
  const f = Number(focal);
  const N = Number(aperture);
  const d = Number(focus);
  const c = Number(coc);
  const H = (f * f) / (N * c) + f;
  const dn = H + d - 2 * f;
  const near = dn > 0 ? (d * (H - f)) / dn : d;
  const far = H <= d ? Infinity : (d * (H - f)) / (H - d);
  const cocInf = d > f ? (f * f) / (N * (d - f)) : 0;
  const blur = Math.min(DOF.blur_cap_px, (cocInf / frameW) * width);
  const t = Math.log2(8 / N);
  let nearZone = DOF.near_zone_base * Math.pow(2, -DOF.near_zone_falloff * t);
  nearZone = Math.min(0.45, Math.max(0.05, nearZone));
  return {
    coc_inf_mm: round2(cocInf),
    blur_px: round2(blur),
    near_mm: Math.round(near),
    far_mm: far === Infinity ? null : Math.round(far),
    hyperfocal_mm: Math.round(H),
    near_zone: round3(nearZone),
    grade: DOF.grade,
  };
}

/**
 * 노출계 — 표준 표기: +는 과다, −는 부족.
 * EV100 = log2(N²/t) − log2(ISO/100)  (S3 확정식: 설정이 함의하는 장면 EV100)
 * 필요 EV100 = log2(L/0.18) + 12        (18% 중성 회색 기준)
 * stops = 필요 − 설정 → +면 과다, −면 부족.
 */
export function meterMetrics({ aperture, shutterS, iso, sceneLuma, mode = 'average' }) {
  const evSetFull = Math.log2((aperture * aperture) / Math.max(shutterS, 1e-6));
  const ev100Settings = evSetFull - Math.log2(Math.max(Number(iso) || 100, 1) / 100);
  let ev100Required = ev100Settings;
  let stops = 0;
  if (sceneLuma != null) {
    const L = Math.max(Number(sceneLuma), 1e-4);
    ev100Required = Math.log2(L / 0.18) + 12;
    stops = ev100Required - ev100Settings;
  }
  const label = stops > 0.75 ? '과다' : stops < -0.75 ? '부족' : '적정';
  return {
    ev_settings: round2(evSetFull),
    ev100_settings: round2(ev100Settings),
    ev100_required: round2(ev100Required),
    stops: round2(stops),
    label,
    mode,
    mode_label: METER.mode_labels[mode] || mode,
    grade: METER.grade,
    simulated: 'SIMULATED (C등급 근사)',
  };
}

/** 측광에 맞는 셔터를 바디 단에서 고른다. */
export function autoShutter({ bodyId, aperture, iso, sceneLuma, mode = 'average' }) {
  const body = getBody(bodyId);
  const speeds = body ? body.shutter_speeds : ['1/125'];
  if (sceneLuma == null) return speeds[Math.floor(speeds.length / 2)] || SHUTTER_DEFAULT;
  const evRequired = Math.log2(Math.max(Number(sceneLuma), 1e-4) / 0.18) + 12;
  let best = speeds[0];
  let bestErr = Infinity;
  for (const s of speeds) {
    const t = shutterSeconds(s);
    const ev100 = Math.log2((aperture * aperture) / t) - Math.log2(Math.max(Number(iso) || 100, 1) / 100);
    const err = Math.abs(ev100 - evRequired);
    if (err < bestErr) {
      bestErr = err;
      best = s;
    }
  }
  return best;
}

/**
 * 조합 해석 — 바디·렌즈·필름·공정·조리개·셔터·초점을 받아 렌더에 필요한 모든 값을 낸다.
 * warnings 는 화면에 그대로 보여 준다(차단 사유 포함).
 */
export function resolveRig({ body, lens, film, process, aperture, shutter, focus, sceneLuma = null, meterMode = 'average', width = 900 }) {
  const warnings = [];
  // 해석 불가 조합도 **같은 스키마**로 돌려준다(v2.1). 예전에는 {blocked, warnings} 만 돌려
  // 소비자가 rig.dof/rig.meter 를 읽다가 크래시했다. 지금은 기본값으로 계산하고 blocked/error 를 세운다.
  const unresolved = [];
  let b = getBody(body);
  let l = getLens(lens);
  let f = getFilm(film);
  let p = getProcess(process);
  if (!b) unresolved.push(`body:${body || '없음'}`);
  if (!l) unresolved.push(`lens:${lens || '없음'}`);
  if (!f) unresolved.push(`film:${film || '없음'}`);
  if (!p) unresolved.push(`process:${process || '없음'}`);
  if (unresolved.length) {
    b = b || bodyList()[0];
    l = l || lensList()[0];
    f = f || FILM_LIST[0];
    p = p || processList()[0];
    warnings.push(`조합을 해석할 수 없습니다(${unresolved.join(', ')}) — 기본 조합으로 계산했습니다.`);
  }
  const fmt = getFormat(b.format);
  const frameW = Number(fmt.frame_mm.width);
  const frameH = Number(fmt.frame_mm.height);

  // 마운트
  let mount = 'native';
  if (b.fixed_lens_id) {
    if (lens !== b.fixed_lens_id) {
      mount = 'blocked';
      warnings.push(`${b.name}는 교환 불가 고정 렌즈입니다 — ${getLens(b.fixed_lens_id).name}만 씁니다.`);
    } else mount = 'fixed';
  } else if (l.native_mounts.indexOf(b.mount) >= 0) mount = 'native';
  else if (l.mounts.indexOf(b.mount) >= 0) {
    mount = 'adapter';
    warnings.push(`어댑터 조합(${l.name} → ${b.name}) — 자동 조리개·측거 연동은 없다고 봅니다.`);
  } else {
    mount = 'blocked';
    warnings.push(`${l.name}은 ${b.name} 마운트(${b.mount})에 붙지 않습니다.`);
  }

  // 이미지서클
  const lensRank = COVERAGE_RANK[l.coverage_format] || 0;
  const bodyRank = COVERAGE_RANK[b.format] || 0;
  let coverage = 'native';
  if (lensRank < bodyRank) {
    coverage = 'coverage_warning';
    warnings.push(
      `이미지서클 부족 — ${l.name}은 ${getFormat(l.coverage_format).label}용, ${fmt.label} 화면을 다 덮지 못합니다(네 모서리 감광 저하).`,
    );
  }

  // 필름 × 공정
  const procStatus = (f.processes && f.processes[process]) || 'blocked';
  if (procStatus === 'blocked') warnings.push(`${f.name}에는 ${p.name} 경로가 없습니다 — ${f.process_notes || ''}`);
  else if (procStatus === 'possible') {
    warnings.push(`${p.name} × ${f.name}은 정상 경로가 아닙니다 — 단색 변환·인터네거티브 등 중간 단계가 필요하고 화질 손실이 있습니다.`);
  }

  const blocked = unresolved.length > 0 || mount === 'blocked' || procStatus === 'blocked';
  const [ap, apReq] = snapAperture(lens, aperture);
  if (Math.abs(apReq - ap) > 1e-9) {
    warnings.push(`이 렌즈의 조리개 범위는 f/${l.max_aperture}~f/${l.min_aperture} — 요청 f/${apReq}을 f/${ap}으로 맞췄습니다.`);
  }
  const sh = shutter || SHUTTER_DEFAULT;
  const focusMm = focus ? Number(focus) : DOF.focus_default_mm;
  // S4 확정: 판형 계열 표준 CoC(35mm 0.030 / 중형 0.045 / 대형 0.110)로 심도 비율을 유지한다.
  const cocMm = dofCoc(b.format);
  const dof = dofMetrics({ focal: l.focal_mm, aperture: ap, focus: focusMm, coc: cocMm, frameW, width });
  dof.coc_mm = cocMm;
  dof.coc_registry_mm = fmt.coc_mm;
  dof.note = 'SIMULATED (2D 근사) — 깊이맵 없이 초점점 방사 거리로 근사';
  const meter = meterMetrics({ aperture: ap, shutterS: shutterSeconds(sh), iso: f.iso, sceneLuma, mode: meterMode });

  return {
    body_id: b.id,
    body_name: b.name,
    format: b.format,
    format_label: fmt.label,
    frame_mm: { width: frameW, height: frameH },
    aspect: Number(fmt.aspect),
    mask: fmt.mask,
    lens_id: l.id,
    lens_name: l.name,
    focal_mm: Number(l.focal_mm),
    aperture: ap,
    aperture_requested: apReq,
    aperture_min: Number(l.max_aperture),
    aperture_max: Number(l.min_aperture),
    shutter: sh,
    shutter_s: shutterSeconds(sh),
    focus_mm: focusMm,
    film_id: f.id,
    film_name: f.name,
    film_iso: Number(f.iso),
    film_mono: !!f.mono,
    process_id: p.id,
    process_name: p.name,
    process_type: p.type,
    process: p,
    film: f,
    mount_status: mount,
    coverage_status: coverage,
    process_status: procStatus,
    blocked,
    error: unresolved.length > 0,
    unresolved,
    warnings,
    dof,
    meter,
    equiv_mm: Math.round(((Number(l.focal_mm) * 43.27) / Math.hypot(frameW, frameH)) * 10) / 10,
    coverage_mul: coverage === 'coverage_warning' ? 1.8 : 1,
    grade: { mount: 'B', coverage: l.coverage_grade || 'C', dof: dof.grade, meter: meter.grade, process: p.grade },
  };
}

/** 렌더 파라미터를 만든다 — UI 슬라이더 값과 조합을 하나의 평면 객체로. */
export function buildRenderParams({ rig, dev, seed = 20261210, focusPoint = { x: 0.5, y: 0.5 }, refWidth }) {
  return {
    ev: Number(dev.ev || 0),
    push: Number(dev.push || 0),
    contrast: Number(dev.contrast != null ? dev.contrast : 1),
    grain: Number(dev.grain != null ? dev.grain : 1),
    kelvin: Number(dev.kelvin != null ? dev.kelvin : 5500),
    tint: Number(dev.tint || 0),
    ca: Number(dev.ca || 0),
    seed: seed >>> 0,
    processId: rig.process_id,
    filmId: rig.film_id,
    frameW: rig.frame_mm.width,
    frameH: rig.frame_mm.height,
    focal: rig.focal_mm,
    fnum: rig.aperture,
    fmax: rig.aperture_min,
    coverageMul: rig.coverage_mul,
    blurPx: rig.dof.blur_px,
    nearZone: rig.dof.near_zone,
    focus: focusPoint,
    refWidth: refWidth || 0,
  };
}

/**
 * 출력 해상도용 파라미터 — 프리뷰 파라미터를 출력 픽셀에 맞춰 다시 계산한다.
 * blurPx 는 optics.dofMetrics 가 프리뷰 기준으로 낸 값이므로 출력/프리뷰 비율로 스케일한다(v2.1 수리).
 * 이 스케일이 없으면 4K 내보내기의 심도 블러가 약 2.5배 약해진다(검수 지적: 3014/3518행).
 */
export function paramsForOutput({ rig, params, baseWidth, outputWidth }) {
  const base = Number(baseWidth) || Number(params.refWidth) || Number(outputWidth) || 1;
  const out = Number(outputWidth) || base;
  const scale = Math.max(1, out / base);
  return Object.assign({}, params, {
    refWidth: out,
    blurPx: Number(rig.dof && rig.dof.blur_px ? rig.dof.blur_px : 0) * scale,
    nearZone: rig.dof && rig.dof.near_zone != null ? rig.dof.near_zone : params.nearZone,
  });
}
