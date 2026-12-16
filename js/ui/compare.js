// layer: ui
/**
 * Before/After 비교 — 버튼 토글 + 프리뷰 롱프레스(350ms) (조 벤치마크 §1-3 계승).
 *
 * v2.1 수리: 예전에는 클래스만 바꾸고 다시 그리지 않아 **아무 일도 일어나지 않았다**
 * (CSS 규칙도, 원본 그리기 호출도 없었다). 지금은 viewfinder.setCompareMode 로
 * 실제로 마지막 현상 결과 ↔ 원본을 바꿔 그린다.
 *
 * 버튼은 상태를 고정(토글)한다 — 접근성(키보드 B)과 모바일 길게 누르기를 모두 지원.
 */
import { qs, on, announce } from './dom.js';

export function createCompare({ root = document, store, viewfinder }) {
  const btn = qs('#compare-btn', root);
  const btnMobile = qs('#compare-mobile', root);

  function paint(on2) {
    for (const b of [btn, btnMobile]) {
      if (!b) continue;
      b.classList.toggle('is-active', !!on2);
      b.setAttribute('aria-pressed', on2 ? 'true' : 'false');
    }
    document.getElementById('app')?.classList.toggle('is-compare', !!on2);
  }

  function apply(on2) {
    paint(on2);
    viewfinder?.setCompareMode?.(!!on2);
    const badge = qs('#capture-badge', root);
    if (badge && badge.dataset.base == null) badge.dataset.base = badge.textContent || '';
    if (badge) badge.dataset.compare = on2 ? 'before' : 'after';
  }

  function set(on2, reason = 'button') {
    store.patch({ compare: !!on2 }, 'compare');
    apply(on2);
    if (reason === 'button') announce(on2 ? '원본 보기 (비교 켜짐)' : '현상 결과 보기 (비교 꺼짐)');
  }

  function toggle() {
    set(!store.getState().compare);
  }

  /** 롱프레스: 누르고 있는 동안만 원본, 떼면 현상 결과로 돌아온다(상태는 바꾸지 않는다) */
  function press(on2) {
    viewfinder?.setCompareMode?.(!!on2);
    if (btnMobile) btnMobile.classList.toggle('is-active', !!on2);
    document.getElementById('app')?.classList.toggle('is-compare', !!on2);
  }

  on(btn, 'click', toggle);
  on(btnMobile, 'click', (ev) => {
    ev.preventDefault();
    toggle();
  });
  on(window, 'keydown', (ev) => {
    if (ev.key === 'b' || ev.key === 'B') {
      if (ev.target && /input|textarea|select/i.test(ev.target.tagName)) return;
      toggle();
    }
  });

  return { set, toggle, press, paint, apply };
}
