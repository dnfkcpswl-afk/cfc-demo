// layer: data
/**
 * 렌즈 6종 레지스트리
 *
 * 출처: cfc-demo v0.3.5 `index.html` 의 `script#cfc-data` (커밋 4921e53) — 값 변경 없이 이관.
 * 생성: `tools/gen_data.py` (재생성 가능). 손으로 고치지 말고 생성기의 입력을 고친다.
 * 이 모듈은 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
 */

export const LENSES_SCHEMA = 'cfc.data/2';

/** 렌즈 6종 — 초점거리·조리개 범위·이미지서클 판형·마운트(화각 B, 이미지서클 C 추정). */
export const LENSES = Object.freeze({"lens-distagon50": {"id": "lens-distagon50", "name": "Distagon 50mm f/4", "focal_mm": 50.0, "max_aperture": 4.0, "min_aperture": 22.0, "coverage_format": "6x6", "mounts": ["hasselblad-v"], "native_mounts": ["hasselblad-v"], "grade": "B", "coverage_grade": "C", "source": "제조사 공개 사양(2차 문헌) · 이미지서클은 판형 설계에서 추정(C)", "notes": "6×6 광각 단렌즈. 503CW 기본 조합의 표준 화각."}, "lens-35f2": {"id": "lens-35f2", "name": "35mm f/2", "focal_mm": 35.0, "max_aperture": 2.0, "min_aperture": 22.0, "coverage_format": "135", "mounts": ["nikon-f", "canon-fd"], "native_mounts": ["nikon-f", "canon-fd"], "grade": "B", "coverage_grade": "C", "source": "제조사 공개 사양(2차 문헌) · 이미지서클은 판형 설계에서 추정(C)", "notes": "광각 단렌즈. 135 전용. 중형·대형에는 이미지서클이 못 미친다."}, "lens-50f14": {"id": "lens-50f14", "name": "50mm f/1.4", "focal_mm": 50.0, "max_aperture": 1.4, "min_aperture": 16.0, "coverage_format": "135", "mounts": ["nikon-f", "canon-fd"], "native_mounts": ["nikon-f", "canon-fd"], "grade": "B", "coverage_grade": "C", "source": "제조사 공개 사양(2차 문헌) · 이미지서클은 판형 설계에서 추정(C)", "notes": "표준 단렌즈. 최대 개방 f/1.4에서 심도가 매우 얕다."}, "lens-80f28": {"id": "lens-80f28", "name": "80mm f/2.8", "focal_mm": 80.0, "max_aperture": 2.8, "min_aperture": 22.0, "coverage_format": "6x6", "mounts": ["rolleiflex-fixed", "pentax-67"], "native_mounts": ["rolleiflex-fixed"], "grade": "B", "coverage_grade": "C", "source": "제조사 공개 사양(2차 문헌) · 이미지서클은 판형 설계에서 추정(C)", "notes": "6×6 표준(플래너). 6×7 바디에는 어댑터로만 붙고 네 모서리가 덜 덮인다."}, "lens-105f24": {"id": "lens-105f24", "name": "105mm f/2.4", "focal_mm": 105.0, "max_aperture": 2.4, "min_aperture": 22.0, "coverage_format": "6x7", "mounts": ["pentax-67", "mamiya-rb", "linhof-board"], "native_mounts": ["pentax-67"], "grade": "B", "coverage_grade": "C", "source": "제조사 공개 사양(2차 문헌) · 이미지서클은 판형 설계에서 추정(C)", "notes": "6×7 표준 화각. 대형 보드에는 어댑터로만, 4×5에서는 화면을 못 덮는다."}, "lens-150f56": {"id": "lens-150f56", "name": "150mm f/5.6", "focal_mm": 150.0, "max_aperture": 5.6, "min_aperture": 22.0, "coverage_format": "4x5", "mounts": ["linhof-board", "mamiya-rb", "pentax-67"], "native_mounts": ["linhof-board"], "grade": "B", "coverage_grade": "C", "source": "제조사 공개 사양(2차 문헌) · 이미지서클은 판형 설계에서 추정(C)", "notes": "4×5 표준. 중형 바디에는 어댑터(화각이 길어짐)."}});

export const LENS_IDS = Object.freeze(["lens-distagon50", "lens-35f2", "lens-50f14", "lens-80f28", "lens-105f24", "lens-150f56"]);

/** 조리개 11단 — 렌즈 범위 안에서 스냅한다. */
export const APERTURES = Object.freeze([1.4, 1.8, 2.0, 2.8, 3.5, 4.0, 5.6, 8.0, 11.0, 16.0, 22.0]);

export function getLens(id) {
  return LENSES[id] || null;
}

export function lensList() {
  return LENS_IDS.map((id) => LENSES[id]);
}
