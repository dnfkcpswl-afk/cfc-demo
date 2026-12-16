// layer: ui
/**
 * 라이브 카메라 — getUserMedia + 경량 필름 룩 프리뷰(D-03 해소).
 *
 * 레거시는 라이브 중 원본만 그렸고(90ms 스로틀 ≈ 11fps) 필름 룩이 없었다.
 * v2 는 30ms 스로틀 + 경량 3패스(선형화·노출 → 곡선·현상 → 인화·인코딩)로 카메라 화면 자체에 룩을 입힌다.
 * 프레임이 밀리면 자동으로 해상도를 한 단계 낮춘다(적응형 2단).
 *
 * 권한 거부·비보안 주소·인앱 브라우저에서는 배너로 폰 카메라 버튼을 즉시 노출한다(레거시 F-14).
 *
 * v2.1 수리(검수 지적 ④ — 스트림 누수)
 *  - 시작/정지가 겹쳐도 스트림이 새지 않는다. `getUserMedia` 를 기다리는 동안 정지를 누르면
 *    세션 토큰이 올라가고, 늦게 도착한 스트림은 **즉시 트랙을 멈춘다**. 예전에는 running 을
 *    스트림을 받은 뒤에 세워서, 권한 대기 중 재시작하면 스트림이 둘 생기고 먼저 것이 남았다.
 *  - 페이지를 떠날 때(pagehide)도 트랙을 멈춘다 — 카메라 표시등이 남지 않는다.
 *  - `#native-camera` 리스너를 여기서 또 걸지 않는다(중복 등록 → 파일 선택창 두 번).
 */
import { qs, el, on } from './dom.js';

export function createLiveCamera({ root = document, viewfinder, store, renderLive, onStatus = () => {} }) {
  const banner = qs('#live-banner', root);
  const video = qs('#live-video', root);
  const btn = qs('#live-toggle', root);

  let stream = null;
  let running = false;
  let starting = false;
  let wantRunning = false;
  let sessionToken = 0;
  let raf = null;
  let lastDraw = 0;
  let quality = 1; // 1 → 1/2 → 1/3
  let slowFrames = 0;
  let scratch = null;
  let scratchCtx = null;

  function setBanner(text, kind = 'info') {
    if (!banner) return;
    banner.hidden = !text;
    banner.dataset.kind = kind;
    const p = qs('#live-banner-text', banner);
    if (p && text) p.textContent = text;
  }

  function ensureScratch(w, h) {
    if (!scratch) {
      scratch = el('canvas');
      scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
    }
    const scale = quality === 1 ? 1 : quality === 2 ? 1 / 2 : 1 / 3;
    const tw = Math.max(2, Math.round(w * scale));
    const th = Math.max(2, Math.round(h * scale));
    if (scratch.width !== tw || scratch.height !== th) {
      scratch.width = tw;
      scratch.height = th;
    }
    return { w: tw, h: th };
  }

  /** 비디오 프레임을 판형 비율로 잘라 캔버스로 만든다. */
  function grabFrame(targetW) {
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const aspect = viewfinder.aspect;
    let cw = vw;
    let ch = Math.round(vw / aspect);
    let ox = 0;
    let oy = Math.round((vh - ch) / 2);
    if (ch > vh) {
      ch = vh;
      cw = Math.round(vh * aspect);
      ox = Math.round((vw - cw) / 2);
      oy = 0;
    }
    const w = Math.min(targetW || cw, cw);
    const h = Math.round(w / aspect);
    const out = el('canvas');
    out.width = w;
    out.height = h;
    const g = out.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, ox, oy, cw, ch, 0, 0, w, h);
    return out;
  }

  function loop(now) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (now - lastDraw < 30) return;
    if (!video.videoWidth) return;
    lastDraw = now;
    const { w, h } = ensureScratch(video.videoWidth, video.videoHeight);
    const aspect = viewfinder.aspect;
    const cw = Math.min(w, Math.round(h * aspect));
    const ch = Math.round(cw / aspect);
    const mult = quality === 1 ? 1 : quality === 2 ? 2 : 3;
    scratchCtx.drawImage(
      video,
      Math.round((video.videoWidth - cw * mult) / 2),
      Math.round((video.videoHeight - ch * mult) / 2),
      cw * mult,
      ch * mult,
      0,
      0,
      scratch.width,
      scratch.height,
    );
    const t0 = performance.now();
    try {
      renderLive(scratch);
    } catch (err) {
      /* 렌더 실패는 라이브를 멈추지 않는다 */
    }
    const dt = performance.now() - t0;
    if (dt > 34) {
      slowFrames++;
      if (slowFrames > 12 && quality < 3) {
        quality = quality === 1 ? 2 : 3;
        slowFrames = 0;
      }
    } else if (slowFrames > 0) {
      slowFrames--;
    }
  }

  /** 스트림·비디오를 확실히 놓는다. 몇 번 불러도 안전하다. */
  function releaseStream() {
    if (stream) {
      for (const t of stream.getTracks()) {
        try {
          t.stop();
        } catch (e) {
          /* 무시 */
        }
      }
      stream = null;
    }
    if (video && video.srcObject) video.srcObject = null;
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    running = false;
    if (btn) btn.textContent = '카메라 켜기';
  }

  async function start() {
    if (running || starting) return running;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setBanner('이 브라우저에서는 카메라를 열 수 없습니다 — 폰 카메라로 찍은 사진을 불러와 주세요.', 'warn');
      return false;
    }
    if (!window.isSecureContext) {
      setBanner('보안 주소(https)가 아니어서 카메라를 열 수 없습니다 — 폰 카메라로 찍어 주세요.', 'warn');
      return false;
    }
    const myToken = ++sessionToken;
    wantRunning = true;
    starting = true;
    if (btn) btn.textContent = '여는 중…';
    let got = null;
    try {
      got = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      // 기다리는 사이에 정지했거나 다른 세션이 시작됐다 → 이 스트림은 쓰지 않고 즉시 멈춘다
      if (myToken !== sessionToken || !wantRunning) {
        for (const t of got.getTracks()) t.stop();
        return false;
      }
      stream = got;
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play().catch(() => {});
      if (myToken !== sessionToken) {
        releaseStream();
        return false;
      }
      running = true;
      quality = 1;
      setBanner('');
      if (btn) btn.textContent = '카메라 끄기';
      viewfinder.setEmpty(false);
      onStatus('라이브 · 필름 룩 적용 중');
      raf = requestAnimationFrame(loop);
      return true;
    } catch (err) {
      if (got) for (const t of got.getTracks()) t.stop();
      const name = (err && err.name) || '';
      const msg =
        name === 'NotAllowedError'
          ? '카메라 권한이 거부되었습니다 — 브라우저 설정에서 허용하거나 폰 카메라로 찍어 주세요.'
          : name === 'NotFoundError'
            ? '카메라를 찾지 못했습니다 — 폰 카메라로 찍어 주세요.'
            : '카메라를 열지 못했습니다(인앱 브라우저일 수 있습니다) — 폰 카메라로 찍어 주세요.';
      setBanner(msg, 'warn');
      onStatus('라이브 카메라를 열 수 없습니다 — 업로드·생성 경로를 쓰세요.');
      return false;
    } finally {
      starting = false;
      if (!running && btn && btn.textContent === '여는 중…') btn.textContent = '카메라 켜기';
    }
  }

  function stop() {
    // 진행 중인 getUserMedia 결과를 무효화한다(늦게 온 스트림은 start 안에서 즉시 종료된다)
    wantRunning = false;
    sessionToken++;
    releaseStream();
    onStatus('라이브 정지');
  }

  /** 셔터음 — 오디오 파일 없이 WebAudio 로 합성(레거시 F-16 계승). */
  function shutterSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const dur = 0.12;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const t = i / data.length;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 6) * (t < 0.06 ? 1 : 0.4);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1800;
      bp.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      src.connect(bp).connect(g).connect(ctx.destination);
      src.start();
      setTimeout(() => ctx.close().catch(() => {}), 600);
    } catch (e) {
      /* 소리는 실패해도 촬영에 영향 없다 */
    }
  }

  function flash() {
    const f = qs('#flash', root);
    if (!f) return;
    f.classList.remove('is-on');
    void f.offsetWidth;
    f.classList.add('is-on');
  }

  /** 셔터 — 라이브 중이면 현재 프레임, 아니면 null(호출부가 현재 소스를 한 컷으로 쓴다). */
  function capture({ targetW = 1600 } = {}) {
    flash();
    shutterSound();
    if (running && video.videoWidth) return grabFrame(targetW);
    return null;
  }

  if (btn) on(btn, 'click', () => (running || starting ? stop() : start()));

  // 페이지를 떠날 때 카메라를 남기지 않는다
  if (window.addEventListener) {
    window.addEventListener('pagehide', () => {
      if (running || starting || stream) stop();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && (running || starting)) stop();
    });
  }

  return {
    start,
    stop,
    capture,
    shutterSound,
    flash,
    isRunning: () => running,
    isStarting: () => starting,
    stopIfRunning: () => {
      if (running || starting) stop();
    },
    getQuality: () => quality,
    /** 진단용 — 살아 있는 트랙 수(0 이면 카메라가 꺼진 상태). */
    streamInfo: () => ({
      running,
      starting,
      tracks: stream ? stream.getTracks().map((t) => ({ kind: t.kind, state: t.readyState })) : [],
      videoSrc: !!video && !!video.srcObject,
      token: sessionToken,
    }),
  };
}
