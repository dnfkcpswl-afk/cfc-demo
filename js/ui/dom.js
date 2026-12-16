// layer: ui
/** DOM 헬퍼 — 이 파일만 DOM 을 직접 다루는 유틸을 모은다(다른 ui 모듈은 여기를 쓴다). */

export function qs(sel, root = document) {
  return root.querySelector(sel);
}

export function qsa(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export function on(target, type, handler, opts) {
  if (!target) return () => {};
  target.addEventListener(type, handler, opts);
  return () => target.removeEventListener(type, handler, opts);
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const fmt = {
  fnum: (v) => `f/${Number(v).toFixed(Number(v) % 1 === 0 ? 0 : 1)}`,
  ev: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)} EV`,
  push: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}`,
  stops: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(1)}`,
  mm: (v) => `${Math.round(Number(v) / 10) / 100} m`,
  px: (v) => `${Math.round(v)} px`,
  pct: (v) => `${Math.round(v * 100)}%`,
  kelvin: (v) => `${Math.round(v)} K`,
  tint: (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}`,
  ca: (v) => Number(v).toFixed(2),
  resolution: (w, h) => `${w} × ${h}`,
};

/** 상태 낭독(스크린리더) — aria-live 영역에 넣는다. */
export function announce(text, root = document) {
  const live = root.getElementById('live-status');
  if (live) live.textContent = String(text);
}

/** 토스트 — 3초 뒤 사라진다(레거시 #toast 계승). */
let toastTimer = null;
export function toast(message, kind = 'info') {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = message;
  t.dataset.kind = kind;
  t.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-visible'), 3200);
}

export function debounce(fn, ms = 60) {
  let h = null;
  const wrapped = (...args) => {
    clearTimeout(h);
    h = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(h);
  return wrapped;
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename, rel: 'noopener' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
