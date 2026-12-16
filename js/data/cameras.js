// layer: data
/**
 * 카메라 바디 7종 레지스트리
 *
 * 출처: cfc-demo v0.3.5 `index.html` 의 `script#cfc-data` (커밋 4921e53) — 값 변경 없이 이관.
 * 생성: `tools/gen_data.py` (재생성 가능). 손으로 고치지 말고 생성기의 입력을 고친다.
 * 이 모듈은 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
 */

export const CAMERAS_SCHEMA = 'cfc.data/2';

/** 바디 7종 — 판형·마운트·셔터 단(제조사 공개 사양 2차 문헌, 등급 B). */
export const BODIES = Object.freeze({"hasselblad-503cw": {"id": "hasselblad-503cw", "name": "Hasselblad 503CW", "format": "6x6", "mount": "hasselblad-v", "fixed_lens_id": null, "shutter_speeds": ["1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.002, "weight_g": 1450, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "6×6 중형 SLR. 렌즈 셔터(1/500), 거울 반사 큼. V 마운트."}, "nikon-fm2": {"id": "nikon-fm2", "name": "Nikon FM2", "format": "135", "mount": "nikon-f", "fixed_lens_id": null, "shutter_speeds": ["1/4000", "1/2000", "1/1000", "1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.00025, "weight_g": 540, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "기계식 1/4000, 마운트 니콘 F. 조리개 우선은 없고 완전 수동."}, "canon-f1": {"id": "canon-f1", "name": "Canon F-1", "format": "135", "mount": "canon-fd", "fixed_lens_id": null, "shutter_speeds": ["1/2000", "1/1000", "1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.0005, "weight_g": 780, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "FD 마운트, 1/2000. 방진·방한 기계식."}, "pentax-67": {"id": "pentax-67", "name": "Pentax 67", "format": "6x7", "mount": "pentax-67", "fixed_lens_id": null, "shutter_speeds": ["1/1000", "1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.001, "weight_g": 1660, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "포컬플레인 1/1000, 거울 충격이 큰 중형 SLR."}, "mamiya-rb67-pros": {"id": "mamiya-rb67-pros", "name": "Mamiya RB67 Pro-S", "format": "6x7", "mount": "mamiya-rb", "fixed_lens_id": null, "shutter_speeds": ["1/400", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.0025, "weight_g": 2400, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "렌즈 셔터(1/400), 회전 백. 미러업 없이 진동이 크다."}, "rolleiflex-28f": {"id": "rolleiflex-28f", "name": "Rolleiflex 2.8F", "format": "6x6", "mount": "rolleiflex-fixed", "fixed_lens_id": "lens-80f28", "shutter_speeds": ["1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.002, "weight_g": 1200, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "교환 불가 고정 렌즈(Planar 80mm f/2.8). 렌즈 셔터 1/500."}, "wista-45dx": {"id": "wista-45dx", "name": "Wista 45DX", "format": "4x5", "mount": "linhof-board", "fixed_lens_id": null, "shutter_speeds": ["1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8"], "shutter_min_s": 0.002, "weight_g": 1900, "grade": "B", "source": "제조사 공개 사양(2차 문헌)", "notes": "필드 카메라. 렌즈 보드에 셔터가 붙는다. 틸트·시프트로 심도 조절 가능."}});

export const BODY_IDS = Object.freeze(["hasselblad-503cw", "nikon-fm2", "canon-f1", "pentax-67", "mamiya-rb67-pros", "rolleiflex-28f", "wista-45dx"]);

export const SHUTTER_DEFAULT = "1/60";

export function getBody(id) {
  return BODIES[id] || null;
}

export function bodyList() {
  return BODY_IDS.map((id) => BODIES[id]);
}
