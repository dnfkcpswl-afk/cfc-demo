#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CFC v2.1 실브라우저 검증 하네스 (Playwright + 로컬 정적 서버).

v2 와 달라진 점 — "오류 없음"만 보던 하네스를 **주장을 실제로 확인하는** 하네스로 바꿨다.
  · 데이터 스키마·필름 23종·WebGL2/Canvas2D 백엔드 일치를 assert
  · 내보낸 PNG 의 실제 픽셀 크기·비검정·비크롭(분산)과 타일 경계 연속성을 assert
  · 작은 소스(900px) → 4K 내보내기가 전 타일을 채우는지 assert
  · PNG tEXt 메타데이터(출처·output_px·upscale_from)를 실제로 읽어 assert
  · Contact Sheet 재열람이 180px 썸네일이 아니라 원본/네거티브에 연결되는지 assert
  · 모바일(390px)에서 필름 선택이 실제로 되는지 assert
  · getUserMedia 권한 대기 중 정지 → 스트림 0개 assert (가짜 카메라 장치로 실제 호출)
  · 롱프레스 비교가 화면을 원본으로 바꾸는지 assert
  · BYOK 실패 시 무동의 외부 전송이 없는지(요청 가로채기) assert
  · 프리셋·blocked rig·U 등급 수치 미적용·네거티브 재현상 내보내기를 assert
  · `--only` 값이 뷰포트 이름과 맞지 않으면 FAIL (예전에는 0건 실행이 PASS 였다)

실행:  python3 tests/verify.py [--base http://127.0.0.1:8765] [--only desktop|mobile]
"""
import argparse
import json
import pathlib
import sys
import time

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOT_DIR = ROOT / "tests" / "screens"
OUT_DIR = ROOT / "tests" / "out"
VIEWPORTS = ("desktop", "mobile")


class CheckError(AssertionError):
    pass


def need(cond, message):
    if not cond:
        raise CheckError(message)


class Recorder:
    def __init__(self, page_name):
        self.page_name = page_name
        self.console_errors = []
        self.page_errors = []
        self.failed_requests = []
        self.console_all = []
        self.blocked_requests = []
        self.allow_outbound = False

    def attach(self, page, context):
        page.on("console", self._on_console)
        page.on("pageerror", self._on_pageerror)
        page.on("requestfailed", self._on_reqfail)
        page.on("response", self._on_response)
        context.route("**/*", self._on_route)

    def _blocked(self, url):
        return any(k in url for k in ("api.openai.com", "generativelanguage.googleapis.com", "workers.dev"))

    def _on_route(self, route):
        url = route.request.url
        if self._blocked(url):
            self.blocked_requests.append(url)
            if not self.allow_outbound:
                route.abort()
                return
            route.abort()  # 검증 중에는 실제 생성 비용을 쓰지 않는다
            return
        route.continue_()

    def _on_response(self, r):
        if self._blocked(r.url):
            return
        if r.status >= 400 and "/api/" not in r.url:
            self.failed_requests.append(f"{r.status} {r.url}")

    def _on_console(self, msg):
        text = f"{msg.type}: {msg.text}"
        self.console_all.append(text)
        if msg.type == "error" and "404" in msg.text and "api/" in msg.text:
            self.console_all.append("[expected] " + text)
            return
        # 네트워크 수준 실패는 failed_requests 로 따로 모은다(검증이 일부러 끊은 요청과 구분하기 위해)
        if "Failed to load resource" in msg.text:
            return
        if msg.type == "error" and "favicon" not in msg.text:
            self.console_errors.append(text)

    def _on_pageerror(self, err):
        self.page_errors.append(str(err))

    def _on_reqfail(self, req):
        # 검증이 일부러 끊은 외부 요청(BYOK 동의 시험)은 실패로 세지 않는다
        if self._blocked(req.url):
            return
        self.failed_requests.append(f"FAILED {req.url} {req.failure}")

    def summary(self):
        return {
            "viewport": self.page_name,
            "console_errors": self.console_errors,
            "page_errors": self.page_errors,
            "failed_requests": self.failed_requests,
        }


def shot(page, name):
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    path = SHOT_DIR / f"{name}.png"
    page.screenshot(path=str(path), full_page=False)
    print(f"  · screenshot {path.relative_to(ROOT)}")
    return path


def make_sample_jpeg(path, w=1600, h=1067, seed=0):
    """검증용 실사 대체 이미지 — 그라데이션 + 도형(EXIF 없음). 타일 경계 검사에 쓰는 대각 패턴 포함."""
    from PIL import ImageDraw

    img = Image.new("RGB", (w, h), (18, 20, 26))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(40 + 180 * t), int(60 + 120 * t), int(90 + 90 * (1 - t))))
    d.ellipse([w * 0.62, h * 0.12, w * 0.80, h * 0.34], fill=(255, 240, 200))
    d.rectangle([w * 0.08, h * 0.55, w * 0.42, h * 0.9], fill=(30, 34, 40))
    d.rectangle([w * 0.15, h * 0.6, w * 0.35, h * 0.78], fill=(230, 210, 180))
    d.ellipse([w * 0.5, h * 0.62, w * 0.62, h * 0.86], fill=(190, 60, 50))
    for i in range(0, w, 40):
        d.line([(i, h * 0.92), (i + 20, h * 0.98)], fill=(200, 200, 200), width=2)
    # 대각 격자 — 크롭·확대 판정에 쓴다(검정 여백이 생기면 사라진다)
    for i in range(-h, w, 120 + seed):
        d.line([(i, 0), (i + h, h)], fill=(120, 140, 160), width=3)
    img.save(path, "JPEG", quality=92)
    return path


def png_stats(path):
    with Image.open(path) as im:
        im = im.convert("RGB")
        stat = ImageStat.Stat(im)
        gray = im.convert("L")
        return {"size": im.size, "mean": sum(stat.mean) / 3, "stddev": sum(stat.stddev) / 3, "gray": gray}


def block_means(gray, tile=1024):
    """타일 격자별 평균 밝기 — 검게 비어 있는 타일을 찾는다."""
    w, h = gray.size
    out = []
    for y0 in range(0, h, tile):
        for x0 in range(0, w, tile):
            box = (x0, y0, min(x0 + tile, w), min(y0 + tile, h))
            out.append(round(ImageStat.Stat(gray.crop(box)).mean[0], 1))
    return out


def column_means(gray):
    w, h = gray.size
    px = gray.load()
    cols = []
    for x in range(w):
        s = 0
        for y in range(0, h, 17):
            s += px[x, y]
        cols.append(s / len(range(0, h, 17)))
    return cols


def check_export(path, expect_size, label, min_mean=18.0, min_std=6.0):
    path = pathlib.Path(path)
    st = png_stats(path)
    need(st["size"] == expect_size, f"{label}: PNG 크기 {st['size']} != 기대 {expect_size}")
    need(st["mean"] >= min_mean, f"{label}: 평균 밝기 {st['mean']:.1f} < {min_mean} — 검은 타일 의심")
    need(st["stddev"] >= min_std, f"{label}: 표준편차 {st['stddev']:.1f} < {min_std} — 단색/크롭 의심")
    means = block_means(st["gray"])
    worst = min(means)
    need(worst >= min_mean * 0.35, f"{label}: 타일 블록 평균 최소 {worst} — 빈 타일 있음 {means}")
    cols = column_means(st["gray"])
    seams = []
    for boundary in range(1024, expect_size[0], 1024):
        left = sum(cols[boundary - 24:boundary]) / 24
        right = sum(cols[boundary:boundary + 24]) / 24
        ratio = right / left if left else 0
        seams.append(round(ratio, 3))
        need(0.75 <= ratio <= 1.35, f"{label}: 타일 경계 x={boundary} 에서 열 평균 비 {ratio:.2f} — 이음매 단차")
    return {"size": st["size"], "mean": round(st["mean"], 1), "stddev": round(st["stddev"], 1),
            "block_means": means, "seam_ratios": seams, "bytes": path.stat().st_size}


def png_text(path):
    with Image.open(pathlib.Path(path)) as im:
        return dict(im.info or {})


def run_viewport(browser, base, name, viewport, mobile, sample_large, sample_small):
    ctx = browser.new_context(
        viewport=viewport,
        device_scale_factor=1,
        is_mobile=mobile,
        has_touch=mobile,
        accept_downloads=True,
    )
    page = ctx.new_page()
    rec = Recorder(name)
    rec.attach(page, ctx)
    result = {"viewport": name, "steps": [], "checks": {}}
    downloads = []
    page.on("download", lambda d: downloads.append(d))

    def step(label, fn):
        t0 = time.time()
        try:
            value = fn()
            try:
                json.dumps(value)
            except TypeError:
                value = str(value)
            result["steps"].append({"step": label, "ok": True, "ms": int((time.time() - t0) * 1000), "value": value})
            print(f"  ✓ {label} ({(time.time()-t0)*1000:.0f}ms)")
            return value
        except Exception as exc:  # noqa: BLE001
            result["steps"].append({"step": label, "ok": False, "error": str(exc)})
            print(f"  ✗ {label}: {exc}")
            raise

    def goto_tab(tab):
        page.click(f'.tab-btn[data-tab="{tab}"]:visible, .ab-tab[data-tab="{tab}"]:visible')
        page.wait_for_timeout(500)

    def open_sheet_modal():
        page.click("#gallery-btn" if mobile else "#sheet-btn")
        page.wait_for_selector("#sheet-modal:not([hidden])", timeout=5000)

    page.goto(f"{base}/index.html?cfc-diag=1", wait_until="load")
    step("boot", lambda: page.wait_for_function("() => !!window.CFC && !!window.CFC.renderInfo()", timeout=25000))

    diag = page.evaluate(
        """() => ({ backend: window.CFC.backend, films: window.CFC.data.films,
                    schema: window.CFC.data.schema, info: window.CFC.renderInfo() })"""
    )
    result["diag"] = {"backend": diag["backend"], "films": diag["films"], "schema": diag["schema"]}
    step("schema ok", lambda: need(diag["schema"]["ok"], f"데이터 스키마 실패: {diag['schema']['problems']}"))
    step("films 23", lambda: need(diag["films"]["total"] == 23, f"필름 {diag['films']['total']}종(23 기대)"))
    step(
        "backend 일치",
        lambda: need(
            diag["backend"] == diag["info"]["backend"],
            f"선택 백엔드 {diag['backend']} != 렌더 백엔드 {diag['info']['backend']}",
        ),
    )
    result["checks"]["backend"] = diag["backend"]
    print(f"  · backend={diag['backend']} render={diag['info']['backend']} films={diag['films']['total']}")
    shot(page, f"{name}-01-camera")

    # ── 필름 선택(모바일 포함) ──────────────────────────────────────────────
    def pick_film():
        page.click("#film-btn")
        page.wait_for_selector("#film-modal:not([hidden])", timeout=5000)
        page.click("#film-rail-mobile .film-card[data-film='kodak:portra400']")
        page.wait_for_timeout(600)
        film = page.evaluate("() => window.CFC.state.rig.film")
        modal_hidden = page.evaluate("() => document.querySelector('#film-modal').hidden")
        return {"film": film, "modal_hidden": modal_hidden}

    got = step("film picker → portra400", pick_film)
    step("film 적용", lambda: need(got["film"] == "kodak:portra400", f"필름이 바뀌지 않음: {got['film']}"))
    step("film modal 닫힘", lambda: need(got["modal_hidden"], "필름 모달이 닫히지 않음"))
    shot(page, f"{name}-02-film")

    # ── 프리셋(조합 복원) ─────────────────────────────────────────────────
    def apply_preset():
        goto_tab("darkroom")
        page.click("#preset-list .preset-row[data-preset='0']")
        page.wait_for_timeout(800)
        return page.evaluate(
            """() => ({ body: window.CFC.state.rig.body, lens: window.CFC.state.rig.lens,
                        film: window.CFC.state.rig.film, ap: window.CFC.state.rig.aperture,
                        aspect: window.CFC.rig.aspect, preset: window.CFC.state.presetIndex })"""
        )

    pv = step("preset ① 적용", apply_preset)
    step("preset body 복원", lambda: need(pv["body"] == "hasselblad-503cw", f"body={pv['body']}"))
    step("preset lens 복원", lambda: need(pv["lens"] == "lens-distagon50", f"lens={pv['lens']}"))
    step("preset film 복원", lambda: need(pv["film"] == "kodak:portra400", f"film={pv['film']}"))
    step("preset aspect 1:1", lambda: need(abs(pv["aspect"] - 1.0) < 1e-6, f"aspect={pv['aspect']}"))

    # ── 롱프레스 비교 ─────────────────────────────────────────────────────
    def long_press_compare():
        box = page.evaluate(
            """() => { const c = document.querySelector('#out-canvas'); const r = c.getBoundingClientRect();
                       return {x: r.left + r.width/2, y: r.top + r.height/2}; }"""
        )
        page.mouse.move(box["x"], box["y"])
        page.mouse.down()
        page.wait_for_timeout(650)
        before = page.evaluate("() => window.CFC.compare.mode()")
        page.mouse.up()
        page.wait_for_timeout(250)
        after = page.evaluate("() => window.CFC.compare.mode()")
        return {"before": before, "after": after}

    cmp_state = step("long press compare", long_press_compare)
    step("롱프레스 중 원본", lambda: need(cmp_state["before"] == "before", f"누르는 동안 {cmp_state['before']}"))
    step("떼면 결과", lambda: need(cmp_state["after"] == "after", f"뗀 뒤 {cmp_state['after']}"))
    shot(page, f"{name}-03-compare")

    # ── blocked rig 도 같은 스키마 ────────────────────────────────────────
    def blocked_rig():
        return page.evaluate(
            """() => {
              // 마운트가 맞지 않는 조합(고정 렌즈 바디 + 다른 렌즈) — UI 의 자동 보정을 건너뛰고 엔진에 직접 넣는다
              window.CFC.store.setRig({ body: 'rolleiflex-28f', lens: 'lens-50f14' }, 'body');
              const r = window.CFC.rig;
              const mount = { blocked: r.blocked, error: r.error, hasDof: !!r.dof, hasMeter: !!r.meter,
                              warnings: r.warnings.length };
              // 해석 불가 조합(없는 필름) — 같은 스키마로 돌아와야 한다
              window.CFC.store.setRig({ film: 'nonexistent:film' }, 'body');
              const u = window.CFC.rig;
              const unresolved = { blocked: u.blocked, error: u.error, hasDof: !!u.dof, hasMeter: !!u.meter,
                                   warnings: u.warnings.length, film: u.film_id };
              window.CFC.setRig({ body: 'hasselblad-503cw', lens: 'lens-distagon50', film: 'kodak:trix400', process: 'silver' });
              return { mount, unresolved };
            }"""
        )

    blk = step("blocked rig 스키마", blocked_rig)
    step("마운트 차단 표시", lambda: need(blk["mount"]["blocked"] is True, f"blocked 아님: {blk['mount']}"))
    step("마운트 차단 dof/meter 존재", lambda: need(
        blk["mount"]["hasDof"] and blk["mount"]["hasMeter"], "dof/meter 없음(소비자 크래시 위험)"))
    step("해석 불가도 같은 스키마", lambda: need(
        blk["unresolved"]["hasDof"] and blk["unresolved"]["hasMeter"] and blk["unresolved"]["error"] is True,
        f"미해석 조합이 스키마를 잃음: {blk['unresolved']}"))

    # ── U 등급 수치 미적용 ────────────────────────────────────────────────
    def u_grade():
        page.evaluate("() => window.CFC.setRig({ body: 'hasselblad-503cw', lens: 'lens-distagon50', film: 'fujifilm:velvia50', process: 'ra4' })")
        page.wait_for_timeout(900)
        m = page.evaluate("() => window.CFC.renderInfo().manifest")
        hal = [op for op in m["ops"] if op["op"] == "halation"][0]
        return {"grade": hal["evidence_grade"], "applied": hal["params"]["applied"],
                "intensity": hal["params"]["intensity"], "u_paths": m["u_paths"]}

    ug = step("U 등급 할레이션", u_grade)
    step("U 등급 수치 미적용", lambda: need(
        ug["applied"] is False and ug["intensity"] == 0,
        f"U 등급인데 적용됨: {ug}",
    ))
    step("U 경로 표기", lambda: need(len(ug["u_paths"]) >= 1, "u_paths 비어 있음"))

    # ── 업로드 → 2K 내보내기(큰 소스) ─────────────────────────────────────
    page.evaluate("() => window.CFC.setRig({ film: 'kodak:portra400', process: 'ra4' })")
    step("upload large", lambda: page.set_input_files("#file-darkroom", str(sample_large)))
    step("source uploaded", lambda: page.wait_for_function(
        "() => window.CFC.state.source && window.CFC.state.source.captureSource === 'UPLOAD'", timeout=10000))
    page.wait_for_timeout(1200)
    shot(page, f"{name}-04-upload")

    # 2K 내보내기
    def export_2k():
        goto_tab("darkroom")
        page.evaluate("() => window.CFC.setRig({ film: 'kodak:trix400', process: 'silver' })")
        page.select_option("#export-size", "2048")
        before = len(downloads)
        page.click("#export-btn")
        t0 = time.time()
        while len(downloads) == before and time.time() - t0 < 180:
            page.wait_for_timeout(250)
        need(len(downloads) > before, "2K 내보내기 다운로드 없음")
        path = OUT_DIR / f"cfc-{name}-2k.png"
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        downloads[-1].save_as(str(path))
        return str(path)

    p2 = step("export 2K", export_2k)
    stats2 = check_export(p2, (2048, 2048), f"{name} 2K")
    result["checks"]["export_2k"] = stats2
    print(f"  · 2K mean={stats2['mean']} std={stats2['stddev']} seams={stats2['seam_ratios']} {stats2['bytes']/1024:.0f}KB")

    meta2 = png_text(p2)
    result["checks"]["png_text"] = {k: v for k, v in meta2.items() if k.startswith("cfc") or k in ("Software", "Comment")}
    step("PNG 출처 표기", lambda: need(
        meta2.get("cfc-capture-type") in ("REAL_CAPTURE", "UPLOAD", "AI_GENERATED", "PROCEDURAL", "UNKNOWN"),
        f"tEXt 출처 없음/이상: {meta2.get('cfc-capture-type')}",
    ))
    step("PNG output_px 기록", lambda: need(
        meta2.get("cfc-output-px") == "2048x2048",
        f"cfc-output-px={meta2.get('cfc-output-px')}",
    ))
    step("큰 소스 2K 는 확대 아님", lambda: need(
        "cfc-upscale-from" not in meta2,
        f"2600px 소스인데 확대 표기: {meta2.get('cfc-upscale-from')}",
    ))

    # Contact Sheet 재열람 — 썸네일이 아니라 원본으로
    def reopen_frame():
        page.evaluate("() => window.CFC.takeShot()")
        page.wait_for_function("() => window.CFC.state.roll.length >= 1", timeout=10000)
        idx = page.evaluate("() => window.CFC.state.roll.length - 1")
        asset_px = page.evaluate(f"() => window.CFC.state.roll[{idx}].assetPx")
        if mobile:
            open_sheet_modal()
            page.click("#roll-modal-grid .sheet-frame")
        else:
            page.click("#roll .sheet-frame")
        page.wait_for_timeout(1400)
        st = page.evaluate(
            """() => ({ w: window.CFC.state.source.width, h: window.CFC.state.source.height,
                        neg: window.CFC.state.redevelop, active: window.CFC.state.activeNegativeId,
                        backend: window.CFC.renderInfo().backend })"""
        )
        return {"assetPx": asset_px, "source": [st["w"], st["h"]], "redevelop": st["neg"], "backend": st["backend"]}

    rf = step("contact sheet 재열람", reopen_frame)
    step("재열람 원본 연결", lambda: need(
        rf["source"][0] and rf["source"][0] > 500,
        f"재열람 소스가 {rf['source']} — 썸네일(180px)로 보임",
    ))
    step("재열람 네거티브 연결", lambda: need(rf["redevelop"] is True, "네거티브 재현상으로 이어지지 않음"))
    shot(page, f"{name}-05-sheet")

    # ── 작은 소스(900px) → 4K ────────────────────────────────────────────
    step("upload small", lambda: page.set_input_files("#file-darkroom", str(sample_small)))
    step("small uploaded", lambda: page.wait_for_function(
        "() => window.CFC.state.source && Math.max(window.CFC.state.source.width, window.CFC.state.source.height) <= 1000",
        timeout=10000))
    page.wait_for_timeout(800)

    def export_4k_small():
        goto_tab("darkroom")
        page.select_option("#export-size", "4096")
        before = len(downloads)
        page.click("#export-btn")
        t0 = time.time()
        while len(downloads) == before and time.time() - t0 < 240:
            page.wait_for_timeout(300)
        need(len(downloads) > before, "4K 내보내기 다운로드 없음")
        path = OUT_DIR / f"cfc-{name}-4k-small.png"
        downloads[-1].save_as(str(path))
        return str(path)

    p4 = step("export 4K (900px 소스)", export_4k_small)
    stats4 = check_export(p4, (4096, 4096), f"{name} 4K-small", min_mean=15.0, min_std=5.0)
    result["checks"]["export_4k_small"] = stats4
    print(f"  · 4K(작은 소스) mean={stats4['mean']} std={stats4['stddev']} blocks={stats4['block_means'][:4]}…")
    meta4 = png_text(p4)
    step("4K upscale_from 기록", lambda: need(
        "cfc-upscale-from" in meta4, f"upscale_from 없음: {meta4.get('cfc-upscale-from')}"
    ))
    shot(page, f"{name}-06-export4k")

    # ── 내보내기 취소 ──────────────────────────────────────────────────────
    def export_cancel():
        goto_tab("darkroom")
        page.select_option("#export-size", "4096")
        before = len(downloads)
        page.click("#export-btn")
        page.wait_for_timeout(400)
        page.click("#export-cancel")
        page.wait_for_function("() => window.CFC.exportState().exporting === false", timeout=60000)
        page.wait_for_timeout(500)
        return {"downloads": len(downloads) - before, "cancelled": page.evaluate("() => window.CFC.exportState().cancelled")}

    cx = step("export cancel", export_cancel)
    step("취소 시 다운로드 없음", lambda: need(cx["downloads"] == 0, f"취소했는데 다운로드 {cx['downloads']}건"))

    # ── BYOK 실패 → 무동의 전송 없음 ─────────────────────────────────────
    def byok_consent():
        goto_tab("generate")
        page.evaluate(
            """() => { document.querySelector('#ai-key').value = 'sk-test-invalid-key';
                       document.querySelector('#ai-remember').checked = false; }"""
        )
        n0 = len(rec.blocked_requests)
        page.click("#ai-generate")
        page.wait_for_timeout(4000)
        visible = page.evaluate("() => !document.querySelector('#ai-fallback').hidden")
        n1 = len(rec.blocked_requests)
        # 무료 엔진으로 넘어가려면 사용자가 버튼을 눌러야 한다
        page.click("#ai-fallback-go")
        page.wait_for_timeout(2500)
        n2 = len(rec.blocked_requests)
        return {"fallback_visible": visible, "byok_calls": n1 - n0, "free_calls": n2 - n1}

    bc = step("BYOK 실패 → 동의 요청", byok_consent)
    step("무동의 폴백 없음", lambda: need(
        bc["fallback_visible"] is True, "BYOK 실패 후 폴백 동의 패널이 뜨지 않음"))
    step("BYOK 1회만 전송", lambda: need(bc["byok_calls"] <= 1, f"BYOK 요청 {bc['byok_calls']}건"))
    step("동의 후 무료 경로 시도", lambda: need(bc["free_calls"] >= 1, "동의 후에도 무료 경로 요청이 없음"))
    shot(page, f"{name}-07-byok")

    # ── 카메라 시작/정지 경합(가짜 장치) ────────────────────────────────
    def camera_race():
        goto_tab("camera")
        page.click("#live-toggle")
        page.wait_for_timeout(60)  # getUserMedia 가 끝나기 전에 정지
        page.click("#live-toggle")
        page.wait_for_timeout(1800)
        info = page.evaluate("() => window.CFC.live()")
        active = [t for t in info["tracks"] if t["state"] == "live"]
        return {"running": info["running"], "starting": info["starting"], "tracks": len(info["tracks"]),
                "live_tracks": len(active), "video": info["videoSrc"]}

    cam = step("camera start/stop race", camera_race)
    step("카메라 스트림 누수 없음", lambda: need(
        cam["live_tracks"] == 0 and cam["video"] is False and cam["running"] is False,
        f"스트림이 남음: {cam}",
    ))

    # 라이브 카메라 정상 경로(장치가 있으면) 한 번 확인
    def camera_start_stop():
        page.click("#live-toggle")
        page.wait_for_timeout(1500)
        on = page.evaluate("() => window.CFC.live()")
        page.click("#live-toggle")
        page.wait_for_timeout(800)
        off = page.evaluate("() => window.CFC.live()")
        return {"started": on["running"] or on["starting"], "tracks_on": len(on["tracks"]),
                "tracks_off": len(off["tracks"]), "off_running": off["running"]}

    cs = step("camera start → stop", camera_start_stop)
    step("카메라 정지 후 트랙 0", lambda: need(cs["tracks_off"] == 0, f"정지 후 트랙 {cs['tracks_off']}개"))
    shot(page, f"{name}-08-live")

    # 네거티브 재현상 내보내기
    def export_negative():
        goto_tab("darkroom")
        page.evaluate("() => window.CFC.setRig({ film: 'kodak:trix400', process: 'silver' })")
        page.wait_for_timeout(600)
        state = page.evaluate(
            """() => { const s = window.CFC.state;
                       if (!s.negatives.length) return { ok: false };
                       window.CFC.store.setActiveNegative(s.negatives[0].id);
                       window.CFC.store.patch({ redevelop: true }, 'redevelop');
                       return { ok: true, neg: s.negatives[0].id }; }"""
        )
        need(state.get("ok"), "보관된 네거티브가 없음")
        page.wait_for_timeout(900)
        backend = page.evaluate("() => window.CFC.renderInfo().backend")
        page.select_option("#export-size", "2048")
        before = len(downloads)
        page.click("#export-btn")
        t0 = time.time()
        while len(downloads) == before and time.time() - t0 < 180:
            page.wait_for_timeout(250)
        need(len(downloads) > before, "재현상 내보내기 다운로드 없음")
        path = OUT_DIR / f"cfc-{name}-2k-negative.png"
        downloads[-1].save_as(str(path))
        return {"path": str(path), "backend": backend}

    negx = step("export negative 2K", export_negative)
    step("재현상 백엔드", lambda: need(negx["backend"] == "negative", f"백엔드 {negx['backend']}"))
    nstats = check_export(negx["path"], (2048, 2048), f"{name} negative 2K", min_mean=12.0, min_std=4.0)
    result["checks"]["export_negative"] = nstats
    nmeta = png_text(negx["path"])
    step("네거티브 출처 기록", lambda: need(
        "cfc-negative-px" in nmeta and nmeta.get("cfc-capture-source") == "UPLOAD",
        f"메타데이터 이상: {nmeta.get('cfc-negative-px')} / {nmeta.get('cfc-capture-source')}",
    ))

    # 오류 수집
    errs = rec.summary()
    result["errors"] = errs
    result["console_all"] = rec.console_all[-60:]
    ctx.close()
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8765")
    ap.add_argument("--only", default="", help="desktop 또는 mobile (다른 값은 FAIL)")
    args = ap.parse_args()

    if args.only and args.only not in VIEWPORTS:
        print(f"--only '{args.only}' 는 없는 뷰포트입니다(가능: {', '.join(VIEWPORTS)}) — FAIL")
        return 2

    sample_large = make_sample_jpeg(ROOT / "tests" / "sample-scene.jpg", 2600, 2600)
    sample_small = make_sample_jpeg(ROOT / "tests" / "sample-small.jpg", 900, 600, seed=37)
    results = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            args=[
                "--enable-unsafe-swiftshader",
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--ignore-gpu-blocklist",
                "--use-fake-device-for-media-stream",
                "--use-fake-ui-for-media-stream",
            ]
        )
        viewports = [
            ("desktop", {"width": 1440, "height": 900}, False),
            ("mobile", {"width": 390, "height": 844}, True),
        ]
        for name, vp, mobile in viewports:
            if args.only and args.only != name:
                continue
            print(f"[{name} {vp['width']}×{vp['height']}]")
            results.append(run_viewport(browser, args.base, name, vp, mobile, sample_large, sample_small))
        browser.close()

    report = ROOT / "tests" / "verify-report.json"
    report.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nreport → {report.relative_to(ROOT)}")

    bad = 0
    for r in results:
        e = r["errors"]
        problems = []
        if e["console_errors"]:
            problems.append(f"콘솔 오류 {len(e['console_errors'])}: {e['console_errors'][:3]}")
        if e["page_errors"]:
            problems.append(f"페이지 오류 {len(e['page_errors'])}: {e['page_errors'][:3]}")
        if e["failed_requests"]:
            problems.append(f"요청 실패 {len(e['failed_requests'])}: {e['failed_requests'][:3]}")
        failed_steps = [s for s in r["steps"] if not s["ok"]]
        if failed_steps:
            problems.append(f"실패 단계: {[s['step'] for s in failed_steps]}")
        if problems:
            bad += 1
            print(f"\n[{r['viewport']}] FAIL")
            for p in problems:
                print("  -", p)

    print("\n결과:", "PASS" if bad == 0 and len(results) else f"FAIL ({bad})")
    if not results:
        return 2
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
