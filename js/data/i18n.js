// layer: data
/**
 * 문구·용어 테이블 (S5 확정: 1팀 용어·카피 표준).
 *
 * 규칙
 * - 화면에 나가는 업무 용어는 `TERMS[key].ko` 를 쓴다(영문 표기 + 한국어 괄호 병기).
 * - 정직성 고지는 `NOTICE` 문구를 그대로 쓴다(임의 축약 금지).
 * - 이 모듈은 다른 계층을 import 하지 않는다(R1). UI 문자열을 코드에 하드코딩하지 않는다(D-09).
 */

export const LOCALE = 'ko';

/** 업무 용어 — S5 표준 표기(영문(한국어) 병기). */
export const TERMS = Object.freeze({
  body: { ko: 'Body(바디)', en: 'Body' },
  lens: { ko: 'Lens(렌즈)', en: 'Lens' },
  film: { ko: 'Film Stock(필름 스톡)', en: 'Film Stock' },
  developer: { ko: 'Developer(현상액)', en: 'Developer' },
  pushPull: { ko: 'Push/Pull(증감/감감 현상)', en: 'Push/Pull' },
  halation: { ko: 'Halation(할레이션)', en: 'Halation' },
  grain: { ko: 'Grain(입상성)', en: 'Grain' },
  printProcess: { ko: 'Print Process(인화 공정)', en: 'Print Process' },
  negativeVault: { ko: 'Negative Vault(네거티브 보관함)', en: 'Negative Vault' },
  contactSheet: { ko: 'Contact Sheet(밀착 인화)', en: 'Contact Sheet' },
  exposure: { ko: 'Exposure(노출)', en: 'Exposure' },
  aperture: { ko: 'Aperture(조리개)', en: 'Aperture' },
  shutter: { ko: 'Shutter(셔터)', en: 'Shutter' },
  focus: { ko: 'Focus(초점)', en: 'Focus' },
  temperature: { ko: 'Color Temperature(색온도)', en: 'Color Temperature' },
  tint: { ko: 'Tint(틴트)', en: 'Tint' },
  aberration: { ko: 'Chromatic Aberration(색수차)', en: 'Chromatic Aberration' },
  vignette: { ko: 'Vignette(비네팅)', en: 'Vignette' },
  contrast: { ko: 'Print Contrast(인화 대비)', en: 'Print Contrast' },
  method: { ko: 'Method(측광 방식)', en: 'Metering' },
});

/** 정직성 고지 — S5 표준 문구(그대로 노출). */
export const NOTICE = Object.freeze({
  simulated:
    '실제 광학·필름 데이터를 바탕으로 구현한 시뮬레이션(SIMULATED) 결과이며, EXIF GPS 정보는 제거됩니다.',
  approximation: 'SIMULATED · APPROXIMATION',
  grades: 'A 공식 · B 공인 2차 · C 추정 · U 미확인 — 등급은 시드·레지스트리에서 직접 읽습니다.',
  metering: 'SIMULATED (C등급 근사)',
  dof: 'SIMULATED (2D 근사)',
  color: 'sRGB IEC61966-2.1 · 8bit',
  gps: 'EXIF/GPS 미수집 · 저장 파일에 기록하지 않음',
  localOnly: '파일은 브라우저 안에서만 처리됩니다 — 서버로 보내지 않습니다.',
});

/** 등급 범례 — 인스펙터·매니페스트 카드. */
export const GRADE_LEGEND = Object.freeze([
  { grade: 'A', label: '공식', note: '제조사 데이터시트·규격에서 직접 추출' },
  { grade: 'B', label: '공인 2차', note: '공개 사양·2차 문헌' },
  { grade: 'C', label: '추정', note: '모델·근사 — 실측 대조 전' },
  { grade: 'U', label: '미확인', note: '근거 없음 — 수치 추정 금지, 경로만 표시' },
]);

/** 탭·주요 액션 라벨. */
export const UI = Object.freeze({
  tabs: [
    { id: 'camera', label: 'LIVE CAMERA' },
    { id: 'generate', label: 'GENERATE' },
    { id: 'darkroom', label: 'DARKROOM' },
  ],
  shutter: '셔터',
  shutterHint: '한 컷 촬영 (Space)',
  compare: '원본 비교',
  compareHint: '길게 누르면 원본 (B)',
  export: '내보내기',
  copyRecord: 'Shooting Record 복사',
  upload: '사진 불러오기',
  generate: '이미지 생성하기',
  reset: '현상 초기화',
  saveCombo: '조합 기억',
  redevelop: '네거티브 재현상',
});

export function term(key) {
  return (TERMS[key] && TERMS[key].ko) || key;
}
