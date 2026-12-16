#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""빠른 진단 — 페이지를 열고 콘솔·예외를 그대로 출력한다(개발 루프용)."""
import sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765"

with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    ctx = b.new_context(viewport={"width": 1440, "height": 900})
    page = ctx.new_page()
    page.on("console", lambda m: print(f"[{m.type}] {m.text}"))
    page.on("pageerror", lambda e: print(f"[pageerror] {e}\n{e.stack if hasattr(e,'stack') else ''}"))
    page.on("requestfailed", lambda r: print(f"[reqfail] {r.url} {r.failure}"))
    page.on(
        "response",
        lambda r: print(f"[{r.status}] {r.url}") if r.status >= 400 else None,
    )
    page.goto(f"{BASE}/index.html", wait_until="load")
    page.wait_for_timeout(3500)
    print("CFC present:", page.evaluate("() => !!window.CFC"))
    print("webgl2:", page.evaluate("() => !!document.createElement('canvas').getContext('webgl2')"))
    print(
        "diag:",
        page.evaluate(
            """() => {
              try { return { backend: window.CFC?.backend, info: window.CFC?.renderInfo?.() }; }
              catch (e) { return String(e); }
            }"""
        ),
    )
    page.screenshot(path="tests/screens/diag.png", full_page=False)
    b.close()
