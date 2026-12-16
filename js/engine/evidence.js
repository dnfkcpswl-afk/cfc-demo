// layer: engine
/**
 * 근거 등급의 렌더 규칙 — 등급은 데이터에서 읽고, 엔진은 그 등급이 금지한 수치를 쓰지 않는다.
 *
 * 규칙(DESIGN_v2 §4.3, 범례 U 정의):
 *  - U(미확인) 항목은 **수치 추정 금지** — 렌더에 값을 넣지 않고 경로만 매니페스트·UI 에 남긴다.
 *  - A/B/C 는 값이 있으면 쓰고, 매니페스트 ops.params 에 그 값과 등급을 함께 싣는다.
 *
 * 이 모듈이 없으면 canvas-pipeline 과 webgl-pipeline 이 각자 film.halation 을 읽어
 * U 등급 필름(Velvia 50)에도 미검증 추정치가 조용히 적용된다(검수 지적).
 */

/** 할레이션 — U 등급이면 0 으로 막고, 매니페스트가 이유를 실을 수 있게 한다. */
export function halationForRender(film) {
  const grade = (film && film.halation_grade) || 'U';
  const declared = Number(film && film.halation) || 0;
  const applied = grade !== 'U' && declared > 0;
  return {
    intensity: applied ? declared : 0,
    applied,
    grade,
    declared,
    reason: applied ? null : grade === 'U' ? 'U 등급 — 수치 미적용(경로만 표시)' : '값 없음',
  };
}

/** U 경로 — 필름 시드의 u_paths 와 파생 U(할레이션 등)를 합친다. */
export function uPathsFor(film) {
  const paths = new Set((film && film.u_paths) || []);
  const hal = halationForRender(film);
  if (!hal.applied && hal.grade === 'U' && film && film.id) paths.add(`registry.films.${film.id}.halation`);
  return Array.from(paths);
}

/** 등급 서열 — 낮을수록 약한 근거. */
export const GRADE_RANK = Object.freeze({ A: 0, B: 1, C: 2, U: 3 });

export function worstGrade(grades) {
  let worst = 'A';
  for (const g of grades || []) {
    if (g == null) continue;
    if ((GRADE_RANK[g] ?? 3) > (GRADE_RANK[worst] ?? 0)) worst = g;
  }
  return worst;
}
