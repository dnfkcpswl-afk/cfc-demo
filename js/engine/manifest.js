// layer: engine
/**
 * 매니페스트 v2.1 조립 (DESIGN_v2 §7).
 *
 * 레거시 `cfc-miniapp/0.3.0` 의 필드(capture_type, ops, evidence_summary, gps_stripped)를 유지하면서
 * v2 필드(entry, rig, params, engine, u_paths)를 더했다. 화면의 "Shooting Record 복사" 는 이 JSON 을 그대로 준다.
 *
 * 원칙
 *  - 등급은 시드·레지스트리에서 직접 읽어 붙인다(엔진이 만들어 올리지 않는다 — H-1 계승).
 *  - 출처 기본값은 **UNKNOWN**. 모르는 것을 AI_GENERATED 로도 REAL_CAPTURE 로도 단정하지 않는다(v2.1).
 *  - ops 는 실제 파이프라인 순서·구성과 같게 적는다(크로스토크 포함).
 *  - U 등급 항목은 params.applied=false 로 실어 '수치 미적용'을 파일에서도 읽을 수 있게 한다.
 */
import { halationForRender, uPathsFor } from './evidence.js';

export const MANIFEST_SCHEMA = 'cfc/2.1.0';
export const PIPELINE_VERSION = 'cfc-js/2.1.0';

/**
 * 촬영 유형 4분류.
 *  - REAL_CAPTURE  : 이 기기의 카메라로 지금 찍은 프레임만 해당한다.
 *  - UPLOAD        : 사용자가 가져온 파일 — 실제 촬영인지 AI 생성인지 알 수 없다(UNKNOWN 취급).
 *  - AI_GENERATED  : 앱이 생성 엔진으로 만든 이미지
 *  - PROCEDURAL    : 앱이 그린 절차적 장면(테스트 차트·모의 장면)
 *  - UNKNOWN       : 위 어디에도 해당하지 않는 모든 경우(기본값)
 */
export function captureTypeFor(source) {
  switch (source) {
    case 'LIVE_CAMERA':
      return 'REAL_CAPTURE';
    case 'TEST_SCENE':
      return 'PROCEDURAL';
    case 'AI_WORKER':
    case 'AI_BYOK':
      return 'AI_GENERATED';
    case 'UPLOAD':
      return 'UPLOAD';
    default:
      return 'UNKNOWN';
  }
}

/** 출력물의 촬영 유형 — 현상을 거친 결과라는 사실을 이름에 남긴다. */
export function outputCaptureTypeFor(ct) {
  if (ct === 'REAL_CAPTURE') return 'REAL_CAPTURE_EMULATED';
  if (ct === 'UPLOAD') return 'UPLOAD_EMULATED';
  return ct || 'UNKNOWN';
}

/** 화면 배지 문구. */
export function captureLabelFor(source) {
  switch (source) {
    case 'LIVE_CAMERA':
      return 'REAL CAPTURE';
    case 'TEST_SCENE':
      return 'PROCEDURAL';
    case 'AI_WORKER':
    case 'AI_BYOK':
      return 'AI GENERATED';
    case 'UPLOAD':
      return 'UNKNOWN SOURCE';
    default:
      return 'UNKNOWN';
  }
}

/** 렌더 단계별 등급·파라미터 — 실제 실행 순서와 같게 나열한다. */
export function opsFor({ rig, film, params, entry }) {
  const hal = halationForRender(film);
  const ops = [
    { op: 'decode', evidence_grade: 'A', params: { color_space: 'sRGB IEC61966-2.1' } },
    { op: 'white_balance', evidence_grade: 'C', params: { kelvin: params.kelvin, tint: params.tint } },
    { op: 'exposure_push', evidence_grade: 'A', params: { ev: params.ev, push: params.push } },
    { op: 'chromatic_aberration', evidence_grade: 'C', params: { ca: params.ca, frame: 'global' } },
  ];
  if (entry !== 'darkroom' && rig.dof) {
    ops.push({
      op: 'dof_blur',
      evidence_grade: rig.dof.grade,
      params: { blur_px: rig.dof.blur_px, near_zone: rig.dof.near_zone, coc_mm: rig.dof.coc_mm },
    });
  }
  ops.push({
    op: 'halation',
    evidence_grade: hal.grade,
    params: { intensity: hal.intensity, declared: hal.declared, applied: hal.applied, reason: hal.reason },
  });
  ops.push({
    op: 'vignetting',
    evidence_grade: 'C',
    params: { aperture: rig.aperture, coverage: rig.coverage_status, focal_mm: rig.focal_mm },
  });
  ops.push({ op: 'film_curve', evidence_grade: film.curve_grade, params: { lut_n: film.lut_n, repaired: !!film.curve_repaired } });
  ops.push({ op: 'develop', evidence_grade: 'C', params: { push: params.push, contrast: params.contrast } });
  if (!film.mono) {
    ops.push({ op: 'crosstalk', evidence_grade: 'C', params: { matrix: 'b/g/r 1.00/0.05/0.01' } });
  }
  ops.push({ op: 'grain', evidence_grade: film.rms_grade, params: { rms: film.rms, amount: params.grain, frame: 'global' } });
  ops.push({
    op: 'print_process',
    evidence_grade: rig.process ? rig.process.grade : 'C',
    params: { process: rig.process_id, paper: rig.process ? rig.process.paper : null },
  });
  ops.push({ op: 'encode_srgb', evidence_grade: 'A' });
  return ops;
}

export function summarize(ops) {
  const sum = { A: 0, B: 0, C: 0, U: 0 };
  for (const op of ops) sum[op.evidence_grade] = (sum[op.evidence_grade] || 0) + 1;
  return sum;
}

/**
 * @param {Object} o
 * @param {'camera'|'generate'|'darkroom'} o.entry
 * @param {Object} o.rig            resolveRig 결과
 * @param {Object} o.params         buildRenderParams 결과
 * @param {Object} o.source         {name, width, height, source, exif_extracted}
 * @param {Object} o.film
 * @param {'webgl2'|'canvas2d'|'negative'} o.backend
 * @param {[number,number]} [o.outputPx]  이 매니페스트가 가리키는 출력 픽셀
 * @param {Object} [o.exportInfo]         내보냈을 때의 실제 값({px, sourcePx, kind, upscaleFrom})
 */
export function buildManifest({ entry, rig, params, source, film, backend, outputPx, previewPx, exportInfo }) {
  const captureSource = (source && source.source) || 'UNKNOWN';
  const captureType = captureTypeFor(captureSource);
  const outType = outputCaptureTypeFor(captureType);
  const ops = opsFor({ rig, film, params, entry });
  const evidence = summarize(ops);
  const uPaths = uPathsFor(film);
  const man = {
    schema: MANIFEST_SCHEMA,
    manifest_version: MANIFEST_SCHEMA,
    pipeline_version: PIPELINE_VERSION,
    entry,
    mode: entry === 'generate' ? 'AI' : entry === 'camera' ? 'CAMERA' : 'DARKROOM',
    capture_type: captureType,
    capture_source: captureSource,
    output_capture_type: outType,
    simulation_class: 'SIMULATED',
    no_promotion: true,
    process_result: {
      input_capture_type: captureType,
      output_capture_type: outType,
      simulation_class: 'SIMULATED',
      no_promotion: true,
    },
    source: {
      name: (source && source.name) || '없음',
      width: (source && source.width) || 1,
      height: (source && source.height) || 1,
      gps_stripped: true,
      exif_extracted: !!(source && source.exif_extracted),
      note: '브라우저 안에서만 처리 — 파일을 서버로 보내지 않고, 저장·출력에 EXIF/GPS를 쓰지 않는다.',
      capture_source_known: captureType === 'REAL_CAPTURE' || captureType === 'PROCEDURAL' || captureType === 'AI_GENERATED',
    },
    rig: {
      body: rig.body_id,
      body_name: rig.body_name,
      lens: rig.lens_id,
      lens_name: rig.lens_name,
      film: film.id,
      film_name: film.name,
      process: rig.process_id,
      format: rig.format,
      aperture: rig.aperture,
      shutter: rig.shutter,
      focus_mm: rig.focus_mm,
      mount_status: rig.mount_status,
      coverage_status: rig.coverage_status,
      process_status: rig.process_status,
      blocked: !!rig.blocked,
      evidence: rig.grade || null,
    },
    params: {
      ev: params.ev,
      push: params.push,
      contrast: params.contrast,
      grain: params.grain,
      kelvin: params.kelvin,
      tint: params.tint,
      ca: params.ca,
      seed: params.seed,
    },
    ops,
    evidence_summary: evidence,
    u_paths: uPaths,
    unknown_count: uPaths.length,
    camera_mode: {
      format: rig.format,
      frame_mm: rig.frame_mm,
      aspect: rig.aspect,
      focal_mm: rig.focal_mm,
      equiv_mm: rig.equiv_mm,
      aperture: rig.aperture,
      shutter: rig.shutter,
      focus_mm: rig.focus_mm,
      dof: rig.dof,
      meter: rig.meter,
      warnings: rig.warnings,
      blocked: rig.blocked,
    },
    engine: {
      backend,
      output_px: outputPx || null,
      preview_px: previewPx || outputPx || null,
      export_px: null,
      export_source: null,
      upscale_from: null,
      color_space: 'sRGB IEC61966-2.1',
      bit_depth: 8,
    },
    created_at: new Date().toISOString(),
  };
  if (exportInfo) {
    man.engine.export_px = exportInfo.px || null;
    man.engine.export_source = exportInfo.kind || null;
    man.engine.upscale_from = exportInfo.upscaleFrom || null;
    man.export = {
      output_px: exportInfo.px || null,
      source_kind: exportInfo.kind || null,
      source_px: exportInfo.sourcePx || null,
      tiles: exportInfo.tiles || null,
      rendered_ms: exportInfo.ms || null,
      note: exportInfo.note || null,
    };
  }
  return man;
}

/** 클립보드 복사(폴백 포함). */
export async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {
    /* 폴백으로 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) {
    return false;
  }
}
