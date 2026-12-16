// layer: data
/**
 * 데이터 계층 진입점 (js/data)
 *
 * 출처: cfc-demo v0.3.5 `index.html` 의 `script#cfc-data` (커밋 4921e53) — 값 변경 없이 이관.
 * 생성: `tools/gen_data.py` (재생성 가능). 손으로 고치지 말고 생성기의 입력을 고친다.
 * 이 모듈은 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
 */

// layer: data
/**
 * 데이터 계층 진입점 — 스키마 검사와 조회를 한 곳에 모은다.
 * 개별 모듈은 서로를 import 하지 않으므로 순환 참조가 생기지 않는다(DESIGN_v2 §2.2 R1).
 */
export { FILMS, FILM_IDS, FILM_LIST, FILMS_SCHEMA, getFilm, curveAt, curveDirection } from './films.js';
export { FORMATS, FORMAT_IDS, FORMATS_SCHEMA, COVERAGE_RANK, getFormat, formatAspect } from './formats.js';
export { BODIES, BODY_IDS, CAMERAS_SCHEMA, SHUTTER_DEFAULT, getBody, bodyList } from './cameras.js';
export { LENSES, LENS_IDS, LENSES_SCHEMA, APERTURES, getLens, lensList } from './lenses.js';
export { PROCESSES, PROCESS_IDS, PROCESSES_SCHEMA, getProcess, processList } from './processes.js';
export { PRESETS, PRESETS_SCHEMA, getPreset } from './presets.js';

import { FILMS, FILMS_SCHEMA } from './films.js';
import { FORMATS, FORMATS_SCHEMA } from './formats.js';
import { BODIES, CAMERAS_SCHEMA } from './cameras.js';
import { LENSES, LENSES_SCHEMA } from './lenses.js';
import { PROCESSES, PROCESSES_SCHEMA } from './processes.js';
import { PRESETS, PRESETS_SCHEMA } from './presets.js';

export const DATA_SCHEMA = 'cfc.data/2';

/** 스키마 버전 확인 — 로더가 첫 로드에서 한 번 부른다(DESIGN_v2 §3.1). */
export function checkDataSchema() {
  const modules = [
    ['films', FILMS_SCHEMA, Object.keys(FILMS).length],
    ['formats', FORMATS_SCHEMA, Object.keys(FORMATS).length],
    ['cameras', CAMERAS_SCHEMA, Object.keys(BODIES).length],
    ['lenses', LENSES_SCHEMA, Object.keys(LENSES).length],
    ['processes', PROCESSES_SCHEMA, Object.keys(PROCESSES).length],
    ['presets', PRESETS_SCHEMA, PRESETS.length],
  ];
  const problems = [];
  for (const [name, schema, count] of modules) {
    if (schema !== DATA_SCHEMA) problems.push(`${name}: schema ${schema}`);
    if (!count) problems.push(`${name}: empty`);
  }
  return { ok: problems.length === 0, problems };
}

export const DATA = Object.freeze({ FILMS, FORMATS, BODIES, LENSES, PROCESSES, PRESETS });
