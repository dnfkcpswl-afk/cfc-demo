// layer: ui
/**
 * DARKROOM — 현상 슬라이더, 인화 공정 6종 캐러셀, Negative Vault(네거티브 보관함), 근거·매니페스트, 내보내기.
 *
 * 슬라이더 7종: 노출 · 증감/감감(Push/Pull) · 인화 대비 · 입상성(Grain) · 색온도 · 틴트 · 색수차
 * (레거시 4종 + v2 신규 3종. DESIGN_v2 §4.3·§4.5)
 *
 * 네거티브 재현상이 켜져 있으면 슬라이더 변경은 보관된 밀도 버퍼에서 다시 현상한다(원본 재읽기 없음).
 *
 * v2.1 수리
 *  - 슬라이더 이중 커밋 제거: 예전에는 input(디바운스)와 change 가 모두 커밋해 한 번 끌 때 두 번 현상되고
 *    undo 스택도 두 번 쌓였다. 지금은 제스처당 undo 1회, 커밋은 한 경로로만.
 *  - 내보내기 취소 버튼(재진입 방지와 함께) — 긴 4K 렌더를 사용자가 멈출 수 있다.
 *  - U 등급 항목은 '수치 미적용'으로 표시한다(값을 숨기지 않고 왜 안 쓰였는지 남긴다).
 */
import { qs, qsa, el, on, fmt, debounce } from './dom.js';
import { PROCESS_IDS, PROCESSES } from '../data/processes.js';
import { term, NOTICE } from '../data/i18n.js';

const SLIDERS = [
  { key: 'ev', label: term('exposure'), min: -3, max: 3, step: 0.1, format: fmt.ev },
  { key: 'push', label: term('pushPull'), min: -2, max: 3, step: 0.5, format: fmt.push },
  { key: 'contrast', label: term('contrast'), min: 0.75, max: 1.35, step: 0.01, format: (v) => Number(v).toFixed(2) },
  { key: 'grain', label: term('grain'), min: 0, max: 2, step: 0.05, format: (v) => Number(v).toFixed(2) },
  { key: 'kelvin', label: term('temperature'), min: 2500, max: 10000, step: 50, format: fmt.kelvin },
  { key: 'tint', label: term('tint'), min: -1, max: 1, step: 0.02, format: fmt.tint },
  { key: 'ca', label: term('aberration'), min: 0, max: 1, step: 0.02, format: fmt.ca },
];

export function createDarkroom({ root = document, store, api }) {
  const rail = qs('#print-rail', root);
  const sliderHost = qs('#dev-sliders', root);
  const evidenceHost = qs('#evidence', root);
  const warnHost = qs('#warnings', root);
  const vaultHost = qs('#vault', root);
  const progress = qs('#export-progress', root);
  const progressBar = qs('#export-bar', root);
  const negToggle = qs('#negative-toggle', root);
  const metaHost = qs('#film-meta', root);
  const inputs = new Map();

  /* ------------------------------------------------------------- 슬라이더 */
  function buildSliders() {
    if (!sliderHost) return;
    sliderHost.innerHTML = '';
    for (const s of SLIDERS) {
      const id = `dev-${s.key}`;
      const row = el('div', { class: 'slider' });
      row.appendChild(el('label', { class: 'slider-label', for: id, text: s.label }));
      const out = el('output', { class: 'slider-value', for: id, id: `out-${s.key}` });
      const input = el('input', {
        type: 'range',
        id,
        min: s.min,
        max: s.max,
        step: s.step,
        'aria-label': s.label,
      });
      input.value = store.getState().dev[s.key];
      out.textContent = s.format(input.value);
      // 커밋은 한 경로만: input → 디바운스, change → 즉시(대기 중인 디바운스 취소)
      const commit = debounce((val) => api.onDevChange({ [s.key]: Number(val) }, { preview: true }), 40);
      let gestureOpen = false;
      const begin = () => {
        if (gestureOpen) return;
        gestureOpen = true;
        api.beginDevGesture?.();
      };
      const end = () => {
        gestureOpen = false;
      };
      on(input, 'pointerdown', begin);
      on(input, 'keydown', begin);
      on(input, 'focus', begin);
      on(input, 'input', () => {
        begin();
        out.textContent = s.format(input.value);
        commit(input.value);
      });
      on(input, 'change', () => {
        commit.cancel();
        out.textContent = s.format(input.value);
        api.onDevChange({ [s.key]: Number(input.value) }, { preview: false });
        end();
      });
      on(input, 'pointerup', end);
      on(input, 'blur', end);
      row.appendChild(el('div', { class: 'slider-track' }, [input]));
      row.appendChild(out);
      sliderHost.appendChild(row);
      inputs.set(s.key, { input, out, spec: s });
    }
  }

  function syncSliders(dev) {
    for (const [k, ref] of inputs) {
      if (document.activeElement === ref.input && ref.input.type === 'range') continue;
      ref.input.value = dev[k];
      ref.out.textContent = ref.spec.format(dev[k]);
    }
  }

  /* ---------------------------------------------------------- 인화 캐러셀 */
  function buildPrints() {
    if (!rail) return;
    rail.innerHTML = '';
    for (const id of PROCESS_IDS) {
      const p = PROCESSES[id];
      const card = el('button', {
        class: 'print-card',
        type: 'button',
        'data-process': id,
        'aria-label': `${term('printProcess')} · ${p.name}`,
        onclick: () => api.onProcessSelect(id),
      });
      const shot = el('div', {
        class: 'print-thumb print-tone',
        style: `--tone-shadow:${rgb(p.tone.shadow)};--tone-paper:${rgb(p.tone.paper)}`,
      });
      shot.appendChild(el('img', { alt: '', id: `print-img-${id}` }));
      card.appendChild(shot);
      card.appendChild(el('span', { class: 'print-name', text: p.name }));
      card.appendChild(el('span', { class: 'print-grade', text: `등급 ${p.grade}` }));
      rail.appendChild(card);
    }
  }

  function rgb(a) {
    return `rgb(${a.map((v) => Math.round(v * 255)).join(',')})`;
  }

  function paintPrints(state, rig) {
    const film = rig && rig.film;
    qsa('.print-card', rail || document).forEach((card) => {
      const id = card.dataset.process;
      const status = film && film.processes ? film.processes[id] : 'possible';
      const blocked = status === 'blocked';
      card.classList.toggle('is-active', rig && rig.process_id === id);
      card.classList.toggle('is-blocked', blocked);
      card.disabled = blocked;
      card.setAttribute('aria-pressed', rig && rig.process_id === id ? 'true' : 'false');
      card.title = blocked ? `${film.name}에는 ${PROCESSES[id].name} 경로가 없습니다` : PROCESSES[id].notes || '';
      const img = qs(`#print-img-${id}`, card);
      const url = api.printThumbnail(id);
      if (img && url && img.src !== url) img.src = url;
    });
  }

  /* ------------------------------------------------------------- 근거 카드 */
  function paintEvidence(state) {
    const r = state.lastRender;
    if (!evidenceHost) return;
    if (!r || !r.manifest) {
      evidenceHost.innerHTML = '<p class="muted">아직 현상한 프레임이 없습니다.</p>';
      return;
    }
    const m = r.manifest;
    evidenceHost.innerHTML = '';
    const head = el('div', { class: 'evidence-head' });
    head.appendChild(el('span', { class: 'mono', text: m.schema }));
    head.appendChild(el('span', { class: 'grade-row' }, [
      el('b', { text: `A ${m.evidence_summary.A}` }),
      el('b', { text: `B ${m.evidence_summary.B}` }),
      el('b', { text: `C ${m.evidence_summary.C}` }),
      el('b', { class: 'u', text: `U ${m.evidence_summary.U}` }),
    ]));
    evidenceHost.appendChild(head);
    const list = el('ul', { class: 'ops' });
    for (const op of m.ops) {
      const li = el('li', {}, [
        el('span', { class: 'op-name', text: op.op }),
        el('span', { class: `badge grade-${op.evidence_grade}`, text: op.evidence_grade }),
      ]);
      if (op.params && op.params.applied === false) {
        li.appendChild(el('span', { class: 'op-note', text: '수치 미적용' }));
      }
      list.appendChild(li);
    }
    evidenceHost.appendChild(list);
    if (m.u_paths.length) {
      evidenceHost.appendChild(
        el('div', { class: 'u-paths' }, [
          el('span', { class: 'muted', text: 'U 경로(미확인 · 수치 미적용)' }),
          ...m.u_paths.map((p) => el('code', { text: p })),
        ]),
      );
    }
    const meter = m.camera_mode && m.camera_mode.meter;
    if (meter) {
      evidenceHost.appendChild(
        el('p', { class: 'note', text: `노출계 ${meter.label} (${fmt.stops(meter.stops)} stop · ${meter.mode_label}) · ${NOTICE.metering}` }),
      );
    }
  }

  function paintWarnings(state) {
    if (!warnHost) return;
    const r = state.lastRender;
    const rig = r && r.rig;
    warnHost.innerHTML = '';
    if (!rig || !rig.warnings || !rig.warnings.length) {
      warnHost.hidden = true;
      return;
    }
    warnHost.hidden = false;
    for (const w of rig.warnings) warnHost.appendChild(el('p', { class: 'warn-line', text: w }));
  }

  /** 필름 스톡 해설 — 사진학적 설명·계조·관용도·현상액·푸시표·등급. */
  function paintFilmMeta(state) {
    if (!metaHost) return;
    const r = state.lastRender;
    if (!r || !r.film) {
      metaHost.innerHTML = '';
      return;
    }
    const f = r.film;
    metaHost.innerHTML = '';
    metaHost.appendChild(
      el('div', { class: 'meta-head' }, [
        el('strong', { text: f.name }),
        el('span', { class: `badge grade-${f.curve_grade}`, text: `곡선 ${f.curve_grade}` }),
        el('span', { class: `badge grade-${f.rms_grade}`, text: `입상성 ${f.rms_grade}` }),
        el('span', { class: `badge grade-${f.halation_grade || 'U'}`, text: `할레이션 ${f.halation_grade || 'U'}` }),
        el('span', { class: 'mono', text: `ISO ${f.iso} · ${f.kind}` }),
      ]),
    );
    if (f.halation_grade === 'U') {
      metaHost.appendChild(el('p', { class: 'note warn', text: '할레이션 등급 U — 수치를 렌더에 쓰지 않고 경로만 남깁니다.' }));
    }
    if (f.tone_note) metaHost.appendChild(el('p', { class: 'meta-text', text: f.tone_note }));
    if (f.latitude_note) metaHost.appendChild(el('p', { class: 'meta-text', text: f.latitude_note }));
    if (f.push_table && f.push_table.length) {
      metaHost.appendChild(
        el('div', { class: 'meta-table' }, [
          el('span', { class: 'muted', text: `${term('pushPull')} 참고` }),
          ...f.push_table.map((p) => el('span', { class: 'chip-mini', text: `EI ${p.ei} · ${p.push_stops > 0 ? '+' : ''}${p.push_stops}` })),
        ]),
      );
    }
    if (f.developers && f.developers.length) {
      metaHost.appendChild(
        el('div', { class: 'meta-table' }, [
          el('span', { class: 'muted', text: term('developer') }),
          ...f.developers.map((d) => el('span', { class: 'chip-mini', text: `${d.name} · EI ${d.ei}` })),
        ]),
      );
    }
    if (f.curve_repaired) {
      metaHost.appendChild(el('p', { class: 'note warn', text: `곡선 보정: ${f.curve_note}` }));
    }
    if (f.curve_grade !== 'A') {
      metaHost.appendChild(el('p', { class: 'note', text: f.curve_note || '곡선 좌표 미추출 — 파라메트릭 근사(C).' }));
    }
  }

  function paintVault(state) {
    if (!vaultHost) return;
    vaultHost.innerHTML = '';
    if (!state.negatives.length) {
      vaultHost.appendChild(el('p', { class: 'muted', text: '보관된 네거티브가 없습니다 — 셔터를 누르면 자동으로 보관됩니다.' }));
      return;
    }
    for (const n of state.negatives) {
      const b = el('button', {
        class: `vault-item${state.activeNegativeId === n.id ? ' is-active' : ''}`,
        type: 'button',
        'aria-pressed': state.activeNegativeId === n.id ? 'true' : 'false',
        onclick: () => api.onSelectNegative(n.id),
      });
      b.appendChild(el('img', { alt: '', src: n.thumb }));
      b.appendChild(el('span', { class: 'vault-meta', text: `${n.filmName}` }));
      b.appendChild(el('span', { class: 'vault-meta muted', text: `${n.width}×${n.height} · ${n.time}` }));
      vaultHost.appendChild(b);
    }
  }

  /* --------------------------------------------------------------- 내보내기 */
  function setProgress(p) {
    if (!progress) return;
    if (!p) {
      progress.hidden = true;
      return;
    }
    progress.hidden = false;
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    if (progressBar) progressBar.style.width = `${pct}%`;
    const label = qs('#export-label', progress);
    if (label) {
      label.textContent =
        p.phase === 'encode'
          ? 'PNG 인코딩 중…'
          : `타일 ${p.done}/${p.total} · ${pct}%`;
    }
  }

  function paint(state, rig) {
    syncSliders(state.dev);
    paintPrints(state, rig);
    paintEvidence(state);
    paintWarnings(state);
    paintFilmMeta(state);
    paintVault(state);
    if (negToggle) negToggle.checked = !!state.redevelop;
  }

  on(qs('#dev-reset', root), 'click', () => api.onResetDev());
  on(qs('#dev-save', root), 'click', () => api.onSaveCombo());
  on(qs('#manifest-copy', root), 'click', () => api.onCopyRecord());
  on(qs('#download-png', root), 'click', () => api.onDownloadPng());
  on(qs('#export-btn', root), 'click', () => api.onExport());
  on(qs('#export-cancel', root), 'click', () => api.onExportCancel?.());
  on(qs('#export-size', root), 'change', (ev) => api.onExportSize(Number(ev.target.value)));
  on(negToggle, 'change', (ev) => api.onRedevelopToggle(ev.target.checked));
  on(qs('#auto-shutter', root), 'click', () => api.onAutoShutter());

  buildSliders();
  buildPrints();

  return { paint, setProgress, buildPrints, syncSliders };
}
