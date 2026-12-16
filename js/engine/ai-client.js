// layer: engine
/**
 * AI 생성 경로 (DESIGN_v2 §8, 레거시 F-41~F-50 계승 · v2.1 보안 수리).
 *
 * 경로
 *   ① BYOK — 사용자 본인 키(OpenAI / Gemini). 기본은 메모리만, 체크 시에만 localStorage
 *   ② 무료 엔진 — Cloudflare Worker `cfc-ai-gen`(키 없이 무료 티어 · FLUX.1 schnell) 또는
 *      미니앱 프록시 `api/generate`(외부 네트워크가 막힌 WebView)
 *   ③ 절차적 모의 장면(scenes.js) — 네트워크가 없어도 화면이 비지 않는다
 *
 * v2.1 수리(검수 지적)
 *  - **무동의 폴백 전송 금지**: BYOK 가 실패해도 사용자가 '무료 엔진으로 다시 시도'를 누르기 전에는
 *    장면 서술을 외부로 보내지 않는다. 무료 경로는 한 번에 한 엔드포인트로만 보내고, 다른 경로는
 *    사용자가 명시적으로 요청할 때만 쓴다(같은 페이로드 중복 전송·쿼터 소모 방지).
 *  - Gemini 키를 URL 쿼리가 아니라 `x-goog-api-key` 헤더로 보낸다.
 *  - BYOK·무료 경로 모두 요청 시간 상한, 응답 크기 상한, 청크 개수 상한을 둔다.
 *  - 키 저장을 해제하면 그 자리에서 저장분을 삭제한다.
 *
 * 비밀키는 페이지·저장소에 두지 않는다(Worker 는 AI 바인딩만 사용). 이 원칙은 v2 에서도 불변.
 */
const CFC_AI_WORKER = 'https://cfc-ai-gen.tenq-global.workers.dev/generate';
const CFC_AI_TIMEOUT_MS = 30000;
const PROXY_TIMEOUT_MS = 26000;
const BYOK_TIMEOUT_MS = 90000;
/** 응답 상한 — 비정상적으로 큰 응답·과도한 청크가 브라우저 메모리를 먹지 않게 한다. */
export const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
export const MAX_CHUNKS = 24;
export const MAX_CHUNK_CHARS = 4 * 1024 * 1024;

export function fetchWithTimeout(url, opts, ms) {
  if (typeof AbortController === 'undefined') return fetch(url, opts);
  const ctl = new AbortController();
  const t = setTimeout(() => {
    try {
      ctl.abort();
    } catch (e) {
      /* 무시 */
    }
  }, ms || CFC_AI_TIMEOUT_MS);
  return fetch(url, Object.assign({}, opts, { signal: ctl.signal })).finally(() => clearTimeout(t));
}

let backendProbe = null;

/**
 * 미니앱(WebView) 환경인가 — 정적 호스팅에서는 프로브를 아예 보내지 않는다.
 * (<meta name="cfc-target" content="miniapp"> 또는 프레임 임베드일 때만 api/health 를 확인)
 */
export function isMiniAppTarget() {
  const meta = document.querySelector ? document.querySelector('meta[name="cfc-target"]') : null;
  if (meta) return meta.getAttribute('content') === 'miniapp';
  return !!(window.parent && window.parent !== window);
}

/** 미니앱 프록시가 있는가 — `api/health` 를 2.5초만 확인하고 캐시한다(레거시 hasBackend). */
export async function hasBackend() {
  if (backendProbe !== null) return backendProbe;
  if (!isMiniAppTarget()) {
    backendProbe = false;
    return backendProbe;
  }
  try {
    const r = await fetchWithTimeout('api/health', { cache: 'no-store' }, 2500);
    backendProbe = r.ok && (await r.json()).ok === true;
  } catch (e) {
    backendProbe = false;
  }
  return backendProbe;
}

export function resetBackendProbe() {
  backendProbe = null;
}

function blobToDataUrl(blob) {
  if (blob.size > MAX_RESPONSE_BYTES) throw new Error('응답 이미지가 너무 큽니다');
  return new Promise((ok, bad) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result));
    fr.onerror = () => bad(new Error('이미지를 읽지 못했습니다'));
    fr.readAsDataURL(blob);
  });
}

/** 프록시/Worker 호출 — JSON·바이너리·청크를 모두 받는다(레거시 F-44) + 상한 적용. */
export async function generateRemote(url, payload, ms) {
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    },
    ms,
  );
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 160);
    } catch (e) {
      /* 무시 */
    }
    throw new Error(`HTTP ${res.status}${detail ? ` · ${detail}` : ''}`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.indexOf('json') < 0) return { dataUrl: await blobToDataUrl(await res.blob()), meta: null };
  const text = await res.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error('응답이 너무 큽니다');
  const j = JSON.parse(text);
  if (j && j.ok === false) throw new Error((j.error || '생성 실패') + (j.detail ? ` · ${String(j.detail).slice(0, 120)}` : ''));
  if (j && j.chunked && j.id) {
    if (Number(j.chunks) > MAX_CHUNKS) throw new Error('이미지 조각 수가 상한을 넘습니다');
    let s = '';
    for (let i = 0; i < j.chunks; i++) {
      const r = await fetchWithTimeout(`api/frame/${encodeURIComponent(j.id)}/${i}`, { cache: 'no-store' }, 15000);
      if (!r.ok) throw new Error(`이미지 조각 ${i} 실패`);
      const part = (await r.json()).part || '';
      if (part.length > MAX_CHUNK_CHARS) throw new Error('이미지 조각이 상한을 넘습니다');
      s += part;
      if (s.length > MAX_RESPONSE_BYTES) throw new Error('이미지가 상한을 넘습니다');
    }
    if (!/^data:image\//.test(s)) throw new Error('이미지 조각이 비었습니다');
    return { dataUrl: s, meta: j };
  }
  const u = (j && (j.dataUrl || j.image || j.dataURL)) || '';
  if (!/^data:image\//.test(u)) throw new Error('응답에 이미지가 없습니다');
  if (u.length > MAX_RESPONSE_BYTES) throw new Error('이미지가 상한을 넘습니다');
  return { dataUrl: u, meta: j };
}

/**
 * 무료 경로 — 한 번에 **하나의** 엔드포인트로만 보낸다.
 * @param {{route?: 'auto'|'proxy'|'worker'}} o.route  auto = 미니앱이면 프록시, 아니면 Worker
 */
export async function aiWorkerGenerate({ rig, film, process, scene, prompt, route = 'auto', onStatus = () => {} }) {
  const ratio = rig.mask || (rig.format === '135' ? '3:2' : rig.format === '6x6' ? '1:1' : '5:4');
  const text =
    (prompt || '').trim() ||
    (scene || '').trim() ||
    "a quiet scene that shows the film's tonal range, soft directional daylight, subject slightly off-centre";
  const payload = {
    scene: text,
    profile: {
      camera: rig.body_name,
      lens: rig.lens_name,
      film: film ? film.name : '',
      process: process ? process.name : '',
      ratio,
    },
    width: 900,
    height: Math.max(1, Math.round(900 / rig.aspect)),
    steps: 4,
  };
  let ep;
  if (route === 'proxy') ep = { url: 'api/generate', tag: '미니앱 프록시', ms: PROXY_TIMEOUT_MS };
  else if (route === 'worker') ep = { url: CFC_AI_WORKER, tag: '무료 생성 엔진', ms: CFC_AI_TIMEOUT_MS };
  else
    ep = (await hasBackend())
      ? { url: 'api/generate', tag: '미니앱 프록시', ms: PROXY_TIMEOUT_MS }
      : { url: CFC_AI_WORKER, tag: '무료 생성 엔진', ms: CFC_AI_TIMEOUT_MS };
  try {
    onStatus(`AI 사진을 만드는 중… (${ep.tag})`, 'busy');
    const res = await generateRemote(ep.url, payload, ep.ms);
    return {
      ok: true,
      dataUrl: res.dataUrl,
      tag: ep.tag,
      route: ep.url === CFC_AI_WORKER ? 'worker' : 'proxy',
      meta: res.meta,
      translated: !!(res.meta && res.meta.translated),
    };
  } catch (e) {
    return {
      ok: false,
      reason: 'network',
      route: ep.url === CFC_AI_WORKER ? 'worker' : 'proxy',
      message: String((e && e.message) || e || '연결 실패'),
    };
  }
}

/** BYOK — 사용자 키로 실사 생성. 시간·크기 상한을 둔다. */
export async function byokGenerate({ provider, key, model, prompt, aspect, onStatus = () => {} }) {
  if (!key) return { ok: false, reason: 'nokey', message: 'API 키가 없습니다.' };
  onStatus(`생성 중… (${provider}${model ? ` · ${model}` : ''})`, 'busy');
  try {
    let dataUrl;
    if (provider === 'openai') {
      const size = aspect > 1.15 ? '1536x1024' : aspect < 0.9 ? '1024x1536' : '1024x1024';
      const res = await fetchWithTimeout(
        'https://api.openai.com/v1/images/generations',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({ model: model || 'gpt-image-1', prompt, n: 1, size }),
        },
        BYOK_TIMEOUT_MS,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 240)}`);
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error('응답이 너무 큽니다');
      const j = JSON.parse(text);
      const b64 = j.data && j.data[0] && j.data[0].b64_json;
      if (!b64) throw new Error(`응답에 이미지가 없습니다: ${text.slice(0, 200)}`);
      dataUrl = `data:image/png;base64,${b64}`;
    } else {
      // Gemini — 키는 쿼리가 아니라 헤더로 보낸다(v2.1). URL 쿼리는 진단 도구·프록시 로그에 남는다.
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model || 'gemini-2.5-flash-image',
      )}:generateContent`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseModalities: ['IMAGE'] },
          }),
        },
        BYOK_TIMEOUT_MS,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 240)}`);
      const text = await res.text();
      if (text.length > MAX_RESPONSE_BYTES) throw new Error('응답이 너무 큽니다');
      const j = JSON.parse(text);
      const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
      const imgPart = parts.filter((p) => p.inlineData || p.inline_data)[0];
      if (!imgPart) throw new Error(`응답에 이미지가 없습니다: ${text.slice(0, 200)}`);
      const inl = imgPart.inlineData || imgPart.inline_data || {};
      dataUrl = `data:${inl.mimeType || inl.mime_type || 'image/png'};base64,${inl.data}`;
    }
    if (!dataUrl || dataUrl.length > MAX_RESPONSE_BYTES) throw new Error('이미지가 상한을 넘습니다');
    return { ok: true, dataUrl, provider };
  } catch (e) {
    return { ok: false, reason: 'error', message: String((e && e.message) || e) };
  }
}

/** 프롬프트 조립 — 장면 + 조합(영문)을 한 덩어리로. */
export function buildAiPrompt({ rig, film, process, scene }) {
  const bits = [];
  if (scene && scene.trim()) bits.push(scene.trim());
  const subject = [
    `shot on ${rig.body_name}`,
    `${rig.lens_name}`,
    film ? `${film.name} film` : '',
    process ? `${process.name} print` : '',
    `f/${rig.aperture}`,
    rig.shutter,
  ]
    .filter(Boolean)
    .join(', ');
  bits.push(subject);
  bits.push('natural grain, realistic optical falloff, no text, no watermark');
  return bits.join('\n');
}

/** BYOK 키 보관 — 기본 메모리, 저장은 사용자가 체크했을 때만. */
const KEYSTORE = (prov) => `cfc2.key.${prov}`;

export function loadKey(prov) {
  try {
    return localStorage.getItem(KEYSTORE(prov)) || '';
  } catch (e) {
    return '';
  }
}

export function saveKey(prov, key) {
  try {
    if (key) localStorage.setItem(KEYSTORE(prov), key);
    else localStorage.removeItem(KEYSTORE(prov));
    return true;
  } catch (e) {
    return false;
  }
}

/** 저장된 키 전부 지우기 — '키 저장' 체크를 해제했을 때 호출한다. */
export function clearKeys(providers = ['openai', 'gemini']) {
  for (const p of providers) saveKey(p, '');
}
