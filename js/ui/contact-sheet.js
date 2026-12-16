// layer: ui
/**
 * Contact Sheet(밀착 인화) — 촬영 6칸 롤(레거시 F-24·F-25 계승).
 *
 * 레거시는 7컷째부터 가장 오래된 칸을 밀어냈다. v2 는 같은 6칸 상한을 유지하고,
 * 칸을 누르면 그 프레임이 DARKROOM 소스가 된다. 칸에는 촬영유형 배지(REAL/AI/PROCEDURAL/UNKNOWN)를 붙인다.
 *
 * v2.1 수리(검사 지적 ③)
 *  - 칸을 다시 열 때 180px 썸네일이 아니라 **보관된 원본 캔버스**(asset)를 쓴다.
 *    asset 이 없는 예전 프레임만 썸네일로 폴백하며, 그때는 해상도·이중현상 위험을 화면에 명시한다.
 *  - 파일에서 알 수 없는 출처(업로드)는 REAL 이 아니라 UNKNOWN 으로 표기한다.
 */
import { el, qs } from './dom.js';

const CAPTURE_LABEL = {
  LIVE_CAMERA: 'REAL',
  UPLOAD: 'UNKNOWN',
  AI_WORKER: 'AI',
  AI_BYOK: 'AI',
  TEST_SCENE: 'PROCEDURAL',
  UNKNOWN: 'UNKNOWN',
};

export function createContactSheet({ root = document, store, onSelect = () => {}, onOpenFrame = () => {} }) {
  const host = qs('#roll', root);
  const modalHost = qs('#roll-modal-grid', root);
  const countEl = qs('#roll-count', root);
  const headEl = qs('#roll-head', root);

  function frameNode(frame, index, big) {
    const label = CAPTURE_LABEL[frame.captureSource] || 'UNKNOWN';
    const px = frame.asset ? `${frame.asset.width}×${frame.asset.height}` : frame.thumbPx || '썸네일';
    const node = el('button', {
      class: `sheet-frame${big ? ' is-big' : ''}${frame.asset ? '' : ' is-thumb-only'}`,
      type: 'button',
      'aria-label': `${index + 1}번 컷 · ${frame.name || '프레임'} · ${label} · ${px}`,
      title: `${frame.name || '프레임'} · ${label} · ${px}${frame.asset ? '' : ' (원본 없음 — 썸네일로 다시 현상)'}`,
      onclick: () => onOpenFrame(frame),
    });
    const img = el('img', { alt: '', src: frame.thumb });
    node.appendChild(img);
    node.appendChild(el('span', { class: 'sheet-num', text: String(index + 1).padStart(2, '0') }));
    node.appendChild(el('span', { class: 'sheet-tag', text: label }));
    if (!frame.asset) node.appendChild(el('span', { class: 'sheet-warn', text: '원본없음' }));
    return node;
  }

  function render(state) {
    const roll = state.roll;
    if (countEl) countEl.textContent = `${roll.length}/6`;
    if (headEl) {
      const rig = state.lastRender && state.lastRender.rig;
      headEl.textContent = rig ? `ROLL 001 · ${rig.format_label} · ${rig.body_name}` : 'ROLL 001 · 6×6 · 120';
    }
    const paint = (host2, big) => {
      if (!host2) return;
      host2.innerHTML = '';
      if (!roll.length) {
        host2.appendChild(el('div', { class: 'sheet-empty', text: big ? '아직 컷이 없습니다 — 셔터를 누르거나 사진을 불러오세요.' : '—' }));
        return;
      }
      roll.forEach((f, i) => host2.appendChild(frameNode(f, i, big)));
      const blanks = 6 - roll.length;
      for (let i = 0; i < blanks && !big; i++) host2.appendChild(el('div', { class: 'sheet-frame is-blank' }));
    };
    paint(host, false);
    paint(modalHost, true);
  }

  return { render };
}
