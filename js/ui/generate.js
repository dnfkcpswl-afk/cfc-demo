// layer: ui
/**
 * GENERATE — 장면 서술 → AI 생성(BYOK/무료 엔진) → 같은 프로파일로 현상 (레거시 F-40~F-52 계승).
 *
 * 순서(사용자 선택을 존중한다 — v2.1)
 *   1) 사용자가 개인 키를 넣었으면 BYOK 로만 보낸다.
 *      실패하면 **자동으로 무료 엔진에 다시 보내지 않는다**. 화면에 '무료 엔진으로 다시 시도' 버튼을
 *      띄우고, 사용자가 누를 때만 장면 서술이 외부로 나간다(검수 지적: 무동의 폐백 전송).
 *   2) 키가 없으면 무료 엔진(Worker 또는 미니앱 프록시)으로 한 번만 보낸다. 실패하면 다른 경로 재시도·
 *      절차적 장면은 사용자가 고른다.
 *   3) 프롬프트를 직접 고쳤으면 그 문장을 그대로 쓴다(QA-013). 자동 조립은 사용자가 '조립'을 누를 때만.
 *
 * 생성 결과는 촬영유형(AI_BYOK / AI_WORKER)을 그대로 달고 DARKROOM·Contact Sheet 로 간다.
 */
import { qs, on, announce } from './dom.js';
import { aiWorkerGenerate, byokGenerate, buildAiPrompt, loadKey, saveKey } from '../engine/ai-client.js';

export function createGenerate({ root = document, store, api }) {
  const brief = qs('#ai-brief', root);
  const goBtn = qs('#ai-generate', root);
  const mockBtn = qs('#ai-mock', root);
  const statusEl = qs('#ai-status', root);
  const promptEl = qs('#ai-prompt', root);
  const resultEl = qs('#ai-result', root);
  const useBtn = qs('#ai-use', root);
  const notice = qs('#ai-notice', root);
  const providerEl = qs('#ai-provider', root);
  const keyEl = qs('#ai-key', root);
  const modelEl = qs('#ai-model', root);
  const rememberEl = qs('#ai-remember', root);
  const forgetBtn = qs('#ai-forget', root);
  const fallbackEl = qs('#ai-fallback', root);
  const fallbackText = qs('#ai-fallback-text', root);
  const fallbackGo = qs('#ai-fallback-go', root);
  const fallbackCancel = qs('#ai-fallback-cancel', root);

  let promptDirty = false;

  // 저장된 키 복원(사용자가 체크했던 경우만)
  const savedProvider = providerEl ? providerEl.value : 'openai';
  const savedKey = loadKey(savedProvider);
  if (savedKey && keyEl) {
    keyEl.value = savedKey;
    if (rememberEl) rememberEl.checked = true;
  }

  function setStatus(text, kind = '') {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.dataset.kind = kind;
    announce(text);
  }

  function setNotice(text) {
    if (!notice) return;
    notice.textContent = text || '';
    notice.hidden = !text;
  }

  function setFallback(spec) {
    if (!fallbackEl) return;
    if (!spec) {
      fallbackEl.hidden = true;
      fallbackEl.dataset.reason = '';
      return;
    }
    fallbackEl.hidden = false;
    fallbackEl.dataset.reason = spec.reason || 'byok';
    if (fallbackText) {
      fallbackText.textContent =
        spec.reason === 'byok'
          ? `개인 키 생성이 실패했습니다(${spec.message || '오류'}). 무료 엔진으로 다시 보내면 장면 서술이 외부(Cloudflare Workers AI)로 전송됩니다 — 원하실 때만 눌러 주세요.`
          : `무료 엔진 연결이 실패했습니다(${spec.message || '연결 실패'}). 다른 무료 경로로 다시 시도하면 장면 서술이 다시 전송되고, 절차적 장면으로 대체할 수도 있습니다.`;
    }
    if (fallbackGo) fallbackGo.dataset.route = spec.route || 'auto';
  }

  function setBusy(on2, label) {
    if (goBtn) {
      goBtn.disabled = !!on2;
      goBtn.textContent = on2 ? label || 'AI 사진 만드는 중…' : '이미지 생성하기';
    }
    store.setAi({ busy: !!on2 });
  }

  function buildPrompt() {
    const r = store.getState().lastRender;
    if (!r) return '';
    const p = buildAiPrompt({
      rig: r.rig,
      film: r.film,
      process: r.process,
      scene: brief ? brief.value : '',
    });
    if (promptEl) promptEl.value = p;
    promptDirty = false;
    store.setAi({ prompt: p });
    return p;
  }

  /** 생성에 쓸 프롬프트 — 사용자가 고친 문장이 있으면 그것을 그대로 쓴다(QA-013). */
  function effectivePrompt() {
    const edited = promptEl ? promptEl.value.trim() : '';
    return edited || buildPrompt();
  }

  async function runFree(route) {
    const r = store.getState().lastRender;
    if (!r) {
      setStatus('먼저 조합과 장면을 준비해 주세요.', 'err');
      return;
    }
    setBusy(true);
    setFallback(null);
    try {
      if (!route && promptDirty) buildPrompt(); // Worker 는 서술·프로파일을 받는다
      const prompt = promptDirty && promptEl ? promptEl.value.trim() : '';
      const res = await aiWorkerGenerate({
        rig: r.rig,
        film: r.film,
        process: r.process,
        scene: brief ? brief.value : '',
        prompt,
        route: route || 'auto',
        onStatus: setStatus,
      });
      if (res.ok) {
        await api.onAiImage(res.dataUrl, `AI 생성 이미지 · ${res.tag}`, 'AI_WORKER', { route: res.route });
        setNotice(`무료 엔진(${res.tag})으로 만든 AI 사진입니다 · ${r.film.name} 프로파일로 현상`);
        setStatus('생성 완료 — DARKROOM 에서 인화할 수 있습니다.', 'ok');
        return;
      }
      setFallback({ reason: 'free', message: res.message, route: res.route === 'worker' ? 'proxy' : 'worker' });
      setStatus(`무료 엔진 실패: ${res.message}`, 'err');
    } catch (err) {
      setStatus(`생성 실패: ${(err && err.message) || err}`, 'err');
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    const key = keyEl ? keyEl.value.trim() : '';
    const provider = providerEl ? providerEl.value : 'openai';
    const model = modelEl ? modelEl.value.trim() : '';
    const remember = !!(rememberEl && rememberEl.checked);
    // 체크를 풀었으면 저장분을 이 자리에서 지운다(검수 지적: 키 저장 해제 구멍)
    if (key && remember) saveKey(provider, key);
    else saveKey(provider, '');
    const r = store.getState().lastRender;
    if (!r) {
      setStatus('먼저 조합과 장면을 준비해 주세요.', 'err');
      return;
    }
    if (!key) {
      await runFree(null);
      return;
    }
    setBusy(true);
    setNotice('');
    setFallback(null);
    try {
      const prompt = effectivePrompt();
      const res = await byokGenerate({ provider, key, model, prompt, aspect: r.rig.aspect, onStatus: setStatus });
      if (res.ok) {
        await api.onAiImage(res.dataUrl, 'AI 생성 이미지(BYOK)', 'AI_BYOK');
        setStatus('생성 완료 — 뷰파인더·Contact Sheet 에 들어갔습니다.', 'ok');
        return;
      }
      // 자동 폴백 없음 — 사용자가 버튼을 눌러야 무료 엔진으로 간다
      setFallback({ reason: 'byok', message: res.message });
      setStatus(`개인 키 생성 실패: ${res.message}`, 'err');
    } catch (err) {
      setStatus(`생성 실패: ${(err && err.message) || err}`, 'err');
    } finally {
      setBusy(false);
    }
  }

  on(goBtn, 'click', generate);
  on(mockBtn, 'click', () => {
    setFallback(null);
    api.onMockScene(brief ? brief.value : '');
  });
  on(fallbackGo, 'click', () => {
    const route = (fallbackGo && fallbackGo.dataset.route) || 'auto';
    runFree(route === 'auto' ? null : route);
  });
  on(fallbackCancel, 'click', () => {
    setFallback(null);
    setStatus('외부 전송을 취소했습니다 — 절차적 장면으로 대체하려면 아래 버튼을 눌러 주세요.', 'warn');
  });
  on(qs('#ai-build', root), 'click', () => {
    buildPrompt();
    setStatus('프롬프트를 조립했습니다.', 'ok');
  });
  on(qs('#ai-copy', root), 'click', async () => {
    const p = effectivePrompt();
    await api.copyText(p);
    setStatus('프롬프트를 복사했습니다.', 'ok');
  });
  on(useBtn, 'click', () => {
    const s = store.getState().ai;
    if (s.dataUrl) api.onAiImage(s.dataUrl, 'AI 미리보기', s.captureSource || 'AI_BYOK');
  });
  on(forgetBtn, 'click', () => {
    const provider = providerEl ? providerEl.value : 'openai';
    saveKey(provider, '');
    if (keyEl) keyEl.value = '';
    if (rememberEl) rememberEl.checked = false;
    setStatus('저장된 키를 지웠습니다.', 'ok');
  });
  on(providerEl, 'change', () => {
    const k = loadKey(providerEl.value);
    if (keyEl) keyEl.value = k;
    if (rememberEl) rememberEl.checked = !!k;
  });
  on(brief, 'input', () => {
    // 입력 중에는 프롬프트를 자동 갱신하지 않는다(사용자가 조립을 누를 때만 — 저장소 낭비도 막는다)
  });
  on(promptEl, 'input', () => {
    promptDirty = true;
    store.setAi({ prompt: promptEl.value });
  });

  function paint(state) {
    if (promptEl && !promptDirty && state.ai.prompt && promptEl.value !== state.ai.prompt) promptEl.value = state.ai.prompt;
    if (resultEl) {
      resultEl.hidden = !state.ai.dataUrl;
      if (state.ai.dataUrl && resultEl.src !== state.ai.dataUrl) resultEl.src = state.ai.dataUrl;
    }
    if (useBtn) useBtn.disabled = !state.ai.dataUrl;
  }

  if (notice) notice.textContent = '';
  if (fallbackEl) fallbackEl.hidden = true;

  return { paint, generate, buildPrompt, status: () => (statusEl ? statusEl.textContent : '') };
}
