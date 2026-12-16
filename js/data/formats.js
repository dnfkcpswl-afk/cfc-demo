// layer: data
/**
 * 판형 4종 레지스트리
 *
 * 출처: cfc-demo v0.3.5 `index.html` 의 `script#cfc-data` (커밋 4921e53) — 값 변경 없이 이관.
 * 생성: `tools/gen_data.py` (재생성 가능). 손으로 고치지 말고 생성기의 입력을 고친다.
 * 이 모듈은 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
 */

export const FORMATS_SCHEMA = 'cfc.data/2';

/** 판형 4종 — 프레임 mm·화면비·허용착란원·마스크. 135 / 6×6 / 6×7 / 4×5. */
export const FORMATS = Object.freeze({"135": {"id": "135", "label": "135 · 35mm", "frame_mm": {"width": 36.0, "height": 24.0}, "aspect": 1.5, "coc_mm": 0.03, "mask": "3:2", "grade": "B", "source": "ISO 1007 규격 판형(36×24mm), 관용 허용착란원 0.030mm", "note": "135 필름 한 롤의 화면. 3:2."}, "6x6": {"id": "6x6", "label": "6×6 · 120", "frame_mm": {"width": 56.0, "height": 56.0}, "aspect": 1.0, "coc_mm": 0.053, "mask": "1:1", "grade": "B", "source": "120 필름 6×6 판형(56×56mm), 허용착란원 0.053mm(대각/1720 근사)", "note": "롤라이플렉스 정사각 화면. 1:1."}, "6x7": {"id": "6x7", "label": "6×7 · 120", "frame_mm": {"width": 70.0, "height": 56.0}, "aspect": 1.25, "coc_mm": 0.059, "mask": "5:4", "grade": "B", "source": "120 필름 6×7 판형(56×70mm), 허용착란원 0.059mm", "note": "4:5에 가까운 중형 비율. 펜탁스 67 · 마미야 RB67."}, "4x5": {"id": "4x5", "label": "4×5 inch", "frame_mm": {"width": 127.0, "height": 102.0}, "aspect": 1.245, "coc_mm": 0.11, "mask": "5:4", "grade": "B", "source": "4×5 시트 필름(101.6×127mm), 허용착란원 0.11mm", "note": "대형 포맷. 그라운드 글래스 격자(3×3) 표시."}});

export const FORMAT_IDS = Object.freeze(["135", "6x6", "6x7", "4x5"]);

export function getFormat(id) {
  return FORMATS[id] || null;
}

/** 판형 이름으로 화면비와 마스크만 얻는다(오버레이·크롭 계산용). */
export function formatAspect(id) {
  const f = FORMATS[id];
  return f ? f.aspect : 1.5;
}

/** 커버리지 서열 — 큰 판형이 뒤(숫자가 큼). */
export const COVERAGE_RANK = Object.freeze({"135": 1, "6x6": 2, "6x7": 3, "4x5": 4});
