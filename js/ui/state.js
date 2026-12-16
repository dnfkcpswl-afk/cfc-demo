// layer: ui
/**
 * 상태 스토어 — 모든 UI 가 공유하는 단일 출처(DESIGN_v2 §2.2 R3: ui 끼리 직접 참조 금지, store 경유).
 *
 * 저장(localStorage `cfc2.state`)
 *   탭·조합·현상값·측광 방식·초점점·비교 모드·기억한 조합을 저장한다.
 *   Contact Sheet 롤과 네거티브는 메모리에만 둔다(파일을 저장소에 남기지 않는다 — 레거시 F-84 계승).
 *
 * v2.1 수리
 *  - 저장값 검증을 값 단위로 한다(QA-018): 숫자 범위·허용 문자열·조합 유효성을 확인해
 *    오염된 localStorage 로 렌더가 깨지지 않게 한다.
 *  - 기억한 조합(history)을 실제로 영구 저장한다(QA-014 — 예전에는 persist 대상이 아니었다).
 *  - 프리셋 적용이 조합 전체(바디·렌즈·셔터 포함)를 복원한다(v2.1 — 예전에는 필름/공정/조리개만).
 */
import { BODIES } from '../data/cameras.js';
import { getFilm } from '../data/films.js';
import { getLens } from '../data/lenses.js';
import { getProcess } from '../data/processes.js';
import { PRESETS } from '../data/presets.js';

const LS_KEY = 'cfc2.state';
const METER_MODES = ['average', 'center', 'spot'];
const EXPORT_SIZES = [1024, 2048, 4096];

export const DEFAULT_RIG = Object.freeze({
  body: 'hasselblad-503cw',
  lens: 'lens-distagon50',
  film: 'kodak:trix400',
  process: 'silver',
  aperture: 8,
  shutter: '1/125',
  focus: 3000,
});

export const DEFAULT_DEV = Object.freeze({
  ev: 0,
  push: 0,
  contrast: 1,
  grain: 1,
  kelvin: 5500,
  tint: 0,
  ca: 0,
});

const DEV_RANGE = {
  ev: [-3, 3],
  push: [-2, 3],
  contrast: [0.75, 1.35],
  grain: [0, 2],
  kelvin: [2500, 10000],
  tint: [-1, 1],
  ca: [0, 1],
};

export const DEFAULT_STATE = Object.freeze({
  tab: 'camera',
  rig: DEFAULT_RIG,
  dev: DEFAULT_DEV,
  metering: 'center',
  focusPoint: { x: 0.5, y: 0.5 },
  compare: false,
  grid: true,
  presetIndex: null,
  exportLongSide: 4096,
  redevelop: false,
  sheetOpen: false,
});

function readSaved() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const j = JSON.parse(raw);
    return j && typeof j === 'object' ? j : {};
  } catch (e) {
    return {};
  }
}

const numIn = (v, lo, hi, fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n < lo ? lo : n > hi ? hi : n;
};

function sanitizeDev(saved) {
  const out = Object.assign({}, DEFAULT_DEV);
  if (!saved || typeof saved !== 'object') return out;
  for (const k of Object.keys(DEV_RANGE)) {
    if (saved[k] == null) continue;
    out[k] = numIn(saved[k], DEV_RANGE[k][0], DEV_RANGE[k][1], DEFAULT_DEV[k]);
  }
  return out;
}

function sanitizeRig(saved) {
  const rig = Object.assign({}, DEFAULT_RIG);
  if (!saved || typeof saved !== 'object') return rig;
  if (BODIES[saved.body]) rig.body = saved.body;
  if (getLens(saved.lens)) rig.lens = saved.lens;
  if (getFilm(saved.film)) rig.film = saved.film;
  if (getProcess(saved.process)) rig.process = saved.process;
  rig.aperture = numIn(saved.aperture, 1.4, 22, DEFAULT_RIG.aperture);
  if (typeof saved.shutter === 'string' && /^[0-9/]+$/.test(saved.shutter)) rig.shutter = saved.shutter;
  rig.focus = numIn(saved.focus, 800, 100000, DEFAULT_RIG.focus);
  return rig;
}

function sanitizeHistory(saved) {
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((h) => h && typeof h === 'object' && h.rig && typeof h.rig === 'object')
    .slice(0, 12)
    .map((h) => ({
      key: String(h.key || `${h.rig.body}|${h.rig.lens}|${h.rig.film}|${h.rig.process}`),
      label: String(h.label || '조합'),
      detail: String(h.detail || ''),
      rig: sanitizeRig(h.rig),
    }));
}

function sanitize(saved) {
  const out = {};
  if (typeof saved.tab === 'string' && ['camera', 'generate', 'darkroom'].includes(saved.tab)) out.tab = saved.tab;
  out.rig = sanitizeRig(saved.rig);
  out.dev = sanitizeDev(saved.dev);
  if (typeof saved.metering === 'string' && METER_MODES.includes(saved.metering)) out.metering = saved.metering;
  if (saved.focusPoint && typeof saved.focusPoint.x === 'number' && typeof saved.focusPoint.y === 'number') {
    out.focusPoint = { x: numIn(saved.focusPoint.x, 0, 1, 0.5), y: numIn(saved.focusPoint.y, 0, 1, 0.5) };
  }
  if (typeof saved.grid === 'boolean') out.grid = saved.grid;
  if (EXPORT_SIZES.includes(Number(saved.exportLongSide))) out.exportLongSide = Number(saved.exportLongSide);
  if (typeof saved.redevelop === 'boolean') out.redevelop = saved.redevelop;
  if (Array.isArray(saved.history)) out.history = sanitizeHistory(saved.history);
  return out;
}

export function createStore() {
  const saved = sanitize(readSaved());
  let state = Object.assign({}, DEFAULT_STATE, saved, {
    // 메모리 전용
    source: null, // {name, captureSource, width, height, id}
    roll: [], // [{id, thumb, name, captureSource, createdAt, asset, negativeId}]
    negatives: [], // [{id, negative, filmId, sourceId, thumb, time, width, height}]
    activeNegativeId: null,
    recent: [],
    history: saved.history || [],
    ai: {
      prompt: '',
      status: '',
      busy: false,
      dataUrl: null,
      captureSource: null,
      provider: 'openai',
      model: '',
      key: '',
      remember: false,
    },
    lastRender: null,
    busy: false,
    sheetOpen: false,
  });
  const subs = new Set();

  function emit(reason) {
    for (const fn of subs) fn(state, reason);
  }

  function persist() {
    try {
      localStorage.setItem(
        LS_KEY,
        JSON.stringify({
          tab: state.tab,
          rig: state.rig,
          dev: state.dev,
          metering: state.metering,
          focusPoint: state.focusPoint,
          grid: state.grid,
          exportLongSide: state.exportLongSide,
          redevelop: state.redevelop,
          history: state.history,
        }),
      );
    } catch (e) {
      /* 저장 실패는 조용히 넘긴다(사파리 프라이빗 모드 등) */
    }
  }

  return {
    getState: () => state,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    /** 얕은 병합 + 저장 + 알림 */
    patch(patch, reason = 'patch') {
      state = Object.assign({}, state, patch);
      persist();
      emit(reason);
    },
    setRig(patch, reason = 'rig') {
      state = Object.assign({}, state, { rig: Object.assign({}, state.rig, patch) });
      persist();
      emit(reason);
    },
    setDev(patch, reason = 'dev') {
      state = Object.assign({}, state, { dev: Object.assign({}, state.dev, patch) });
      persist();
      emit(reason);
    },
    addToRoll(entry) {
      const roll = [entry, ...state.roll].slice(0, 6);
      state = Object.assign({}, state, { roll });
      emit('roll');
    },
    addNegative(entry) {
      const negatives = [entry, ...state.negatives].slice(0, 6);
      state = Object.assign({}, state, { negatives, activeNegativeId: entry.id });
      emit('negatives');
    },
    setActiveNegative(id) {
      state = Object.assign({}, state, { activeNegativeId: id });
      emit('negative');
    },
    addRecent(entry) {
      const recent = [entry, ...state.recent.filter((r) => r.key !== entry.key)].slice(0, 8);
      state = Object.assign({}, state, { recent });
      persist();
      emit('recent');
    },
    addHistory(entry) {
      const history = [entry, ...state.history.filter((h) => h.key !== entry.key)].slice(0, 12);
      state = Object.assign({}, state, { history });
      persist();
      emit('history');
    },
    /** 프리셋 — 조합 전체(바디·렌즈·필름·공정·조리개·셔터)를 복원한다. */
    applyPreset(index) {
      const p = PRESETS.find((x) => x.index === Number(index));
      if (!p) return null;
      const rig = Object.assign({}, state.rig, {
        film: p.filmId,
        process: p.processId,
        aperture: p.fnum,
      });
      if (p.bodyId && BODIES[p.bodyId]) rig.body = p.bodyId;
      if (p.lensId && getLens(p.lensId)) rig.lens = p.lensId;
      if (p.shutter) rig.shutter = p.shutter;
      state = Object.assign({}, state, { presetIndex: p.index, rig });
      persist();
      emit('preset');
      return p;
    },
    setAi(patch) {
      state = Object.assign({}, state, { ai: Object.assign({}, state.ai, patch) });
      emit('ai');
    },
  };
}
