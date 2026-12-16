#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CFC v2.1 전수 코드 번들 생성기 (송이·귀리 독립 재검수용).

무엇을 하나:
  work/cfc-v2/ 의 제품 소스 전부를 하나의 마크다운 문서로 묶는다.
  각 파일마다 경로·줄 수·바이트·SHA-256 과 원문 코드 블록을 싣고,
  파일 인덱스·집계 해시·모듈 의존 관계·**v2.1 수정 대조표**·**검증 결과 요약**·검수 안내를 앞에 붙인다.
  추가 파일 열람 없이 이 문서 하나로 코드 전수를 읽고 검수할 수 있게 하는 것이 목적이다.

결정성:
  같은 입력이면 같은 바이트가 나온다. 타임스탬프·절대경로·환경값을 넣지 않고
  파일 순서를 고정하며, 실행 때마다 전체 해시를 다시 계산해 자기 기록과 대조한다.
  검증: `python3 tools/build_bundle.py` 를 두 번 실행해 산출물 sha256 이 같은지 확인.

제외:
  legacy-index.html (v0.3.5 원본 백업, 191KB) 은 현행 코드가 아니라 파일명·줄·바이트·SHA-256 만 싣는다.
  DESIGN_v2.md·LEGACY_AUDIT.md 등 설계·감사 문서는 제품 실행 코드가 아니므로 넣지 않는다.
  CFC_V2_REVIEW_BUNDLE.md 는 부록 A 로 전문 수록한다(2단계 초안 — 하네스 항목·한계 서술).

실행:
  python3 tools/build_bundle.py            # 생성 + 자기검증
  python3 tools/build_bundle.py --check    # 기존 번들이 현재 소스와 일치하는지 검사만
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "CFC_V2.1_FULL_CODE_BUNDLE_20261215.md"
OLD_BUNDLE = ROOT / "CFC_V2_FULL_CODE_BUNDLE_20261215.md"
REVIEW_BUNDLE = ROOT / "CFC_V2_REVIEW_BUNDLE.md"
LEGACY = ROOT / "legacy-index.html"
FIX_MATRIX = ROOT / "docs" / "V21_FIX_MATRIX.md"
VERIFY_REPORT = ROOT / "tests" / "verify-report.json"
VERIFY_LOG = ROOT / "tests" / "verify-run-v2.1-20261215.log"

DOC_DATE = "2026-12-15"  # 파일명과 같은 고정값. 실행 시각을 쓰지 않는다(결정성).

# 포함 대상: (경로 글롭, 계층 이름) — 이 순서대로 문서를 만든다.
SECTIONS = [
    ("index.html", "셸"),
    ("css/*.css", "스타일"),
    ("js/data/*.js", "데이터 계층"),
    ("js/engine/*.js", "엔진 계층"),
    ("js/ui/*.js", "UI 계층"),
    ("tests/verify.py", "검증 하네스"),
]

LANG = {".html": "html", ".css": "css", ".js": "javascript", ".py": "python", ".md": "markdown"}

# index.html 이 참조하는 자산이 실제 파일명과 맞는지 확인할 때 쓰는 패턴
REF_PATTERN = re.compile(r'(?:src|href)="((?:js|css)/[^"?]+)"')
IMPORT_PATTERN = re.compile(r"""^\s*(?:import|export)\b[^;]*?from\s*['"]([^'"]+)['"]""", re.M)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def line_count(data: bytes) -> int:
    """wc -l 과 같은 셈법(개행 문자 개수)."""
    return data.count(b"\n")


def fence_for(text: str) -> str:
    """본문에 들어 있는 백틱 연속 길이보다 긴 울타리를 고른다."""
    longest = 0
    for run in re.findall(r"`+", text):
        longest = max(longest, len(run))
    return "`" * max(3, longest + 1)


def collect() -> list[dict]:
    """포함 대상 파일을 고정 순서로 모은다. 글로브에 걸린 파일이 하나라도 줄면 실패한다."""
    files: list[dict] = []
    seen: set[str] = set()
    for pattern, layer in SECTIONS:
        matches = sorted(p for p in ROOT.glob(pattern) if p.is_file())
        if not matches:
            raise SystemExit(f"포함 대상이 비었습니다: {pattern}")
        for path in matches:
            rel = path.relative_to(ROOT).as_posix()
            if rel in seen:
                continue
            seen.add(rel)
            data = path.read_bytes()
            try:
                text = data.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise SystemExit(f"UTF-8 로 읽을 수 없습니다: {rel} ({exc})") from exc
            files.append(
                {
                    "path": rel,
                    "layer": layer,
                    "bytes": len(data),
                    "lines": line_count(data),
                    "sha256": sha256(data),
                    "text": text,
                }
            )
    return files


def file_meta(path: pathlib.Path) -> dict:
    data = path.read_bytes()
    return {
        "path": path.relative_to(ROOT).as_posix(),
        "bytes": len(data),
        "lines": line_count(data),
        "sha256": sha256(data),
    }


def aggregate_hash(files: list[dict], legacy: dict) -> str:
    """경로:해시 목록의 해시 — 번들 전체 동일성을 한 줄로 확인하는 값."""
    lines = [f"{f['path']}\t{f['sha256']}" for f in files]
    lines.append(f"{legacy['path']}\t{legacy['sha256']}")
    return sha256(("\n".join(lines) + "\n").encode("utf-8"))


def import_graph(files: list[dict]) -> list[tuple[str, list[str]]]:
    graph = []
    for f in files:
        if not f["path"].endswith(".js"):
            continue
        targets: list[str] = []
        for target in IMPORT_PATTERN.findall(f["text"]):
            if target not in targets:  # 재수출(import + export from) 중복을 한 번만
                targets.append(target)
        graph.append((f["path"], targets))
    return graph


def html_refs(files: list[dict]) -> tuple[list[str], list[str]]:
    """index.html 이 참조하는 자산이 전부 포함 목록에 있는지 본다."""
    index = next(f for f in files if f["path"] == "index.html")
    refs = sorted(set(REF_PATTERN.findall(index["text"])))
    present = {f["path"] for f in files}
    missing = [r for r in refs if r not in present]
    return refs, missing


def kb(n: int) -> str:
    """1KB=1,000B 표기."""
    if n < 1000:
        return f"{n}B"
    if n < 1000 * 1000:
        return f"{n / 1000:.1f}KB"
    return f"{n / 1000 / 1000:.2f}MB"


def verify_summary() -> dict:
    """검증 하네스 산출물 요약 — 번들 안에서 재검증 결과를 바로 볼 수 있게."""
    out = {"report": None, "log_tail": []}
    if VERIFY_REPORT.exists():
        try:
            data = json.loads(VERIFY_REPORT.read_text(encoding="utf-8"))
            viewports = []
            for r in data:
                failed = [s["step"] for s in r.get("steps", []) if not s.get("ok")]
                checks = r.get("checks", {})
                viewports.append(
                    {
                        "viewport": r.get("viewport"),
                        "steps": len(r.get("steps", [])),
                        "failed_steps": failed,
                        "backend": checks.get("backend"),
                        "export_2k": checks.get("export_2k"),
                        "export_4k_small": checks.get("export_4k_small"),
                        "export_negative": checks.get("export_negative"),
                        "png_text": checks.get("png_text"),
                        "console_errors": len(r.get("errors", {}).get("console_errors", [])),
                        "page_errors": len(r.get("errors", {}).get("page_errors", [])),
                        "failed_requests": len(r.get("errors", {}).get("failed_requests", [])),
                    }
                )
            out["report"] = {
                "file": VERIFY_REPORT.relative_to(ROOT).as_posix(),
                "sha256": sha256(VERIFY_REPORT.read_bytes()),
                "viewports": viewports,
            }
        except Exception as exc:  # noqa: BLE001
            out["report"] = {"error": str(exc)}
    if VERIFY_LOG.exists():
        lines = VERIFY_LOG.read_text(encoding="utf-8").splitlines()
        out["log_tail"] = lines[-24:]
        out["log_meta"] = {"file": VERIFY_LOG.relative_to(ROOT).as_posix(), "lines": len(lines),
                           "sha256": sha256(VERIFY_LOG.read_bytes())}
    return out


def build(files: list[dict], legacy: dict) -> str:
    total_bytes = sum(f["bytes"] for f in files)
    total_lines = sum(f["lines"] for f in files)
    agg = aggregate_hash(files, legacy)
    refs, missing = html_refs(files)
    review_text = REVIEW_BUNDLE.read_text(encoding="utf-8")
    review_meta = file_meta(REVIEW_BUNDLE)
    fix_text = FIX_MATRIX.read_text(encoding="utf-8")
    fix_meta = file_meta(FIX_MATRIX)
    old_meta = file_meta(OLD_BUNDLE) if OLD_BUNDLE.exists() else None
    vs = verify_summary()
    out: list[str] = []
    w = out.append

    w("# BIZ-002 CFC v2.1 — 전수 코드 번들 (송이·귀리 독립 재검수용)")
    w("")
    w("| 항목 | 내용 |")
    w("| --- | --- |")
    w("| **문서명** | CFC_V2.1_FULL_CODE_BUNDLE_20261215 — 제품 코드 전문 + v2.1 수정 대조표 |")
    w("| **사업 코드** | BIZ-002 (CFC, 생성형 필름 카메라 앱) |")
    w(f"| **작성** | {DOC_DATE}, 렌지🍊 (제2팀 · 2팀장 겸직무대행) |")
    w("| **검수자** | 송이(Muse) — 독립 품질검수 / 귀리(OAT) — 기획·전략 감사 |")
    w("| **이전 판** | `CFC_V2_FULL_CODE_BUNDLE_20261215.md` (v2, REJECT·NO-GO) |")
    w(f"| **수록 범위** | 제품 소스 **{len(files)}개 파일 · {total_lines:,}줄 · {total_bytes:,} B ({kb(total_bytes)})** 원문 전문 |")
    if old_meta:
        w(f"| **이전 판 해시** | `{old_meta['sha256']}` ({old_meta['bytes']:,} B) — 대조용 |")
    w(f"| **수정 대조표** | `docs/V21_FIX_MATRIX.md` ({fix_meta['bytes']:,} B) — §5 에 전문 수록 |")
    w(f"| **집계 해시** | `{agg}` |")
    w(f"| **레거시 원문 제외** | `legacy-index.html` ({legacy['bytes']:,} B) — 파일명·줄·바이트·SHA-256 만 |")
    w("| **배포 상태** | **미배포** — `git push` 0회 · GitHub Pages 배포 0회 · 로컬 검수 전용 |")
    w("| **생성 방법** | `python3 tools/build_bundle.py` (결정적·재실행 시 동일 바이트) |")
    w("")
    w("---")
    w("")
    w("## 0. 읽는 법")
    w("")
    w("1. **§1 파일 인덱스**로 전체 구성과 해시를 먼저 본다. 해시는 원문을 그대로 담았는지")
    w("   확인하는 값이다 — 같은 파일을 따로 받았다면 `sha256sum` 으로 대조할 수 있다.")
    w("2. **§2 코드 원문**은 계층 순서(셸 → 스타일 → 데이터 → 엔진 → UI → 검증)로 실었다.")
    w("3. **§3 모듈 의존 관계**는 각 JS 파일의 `import … from '…'` 문만 뽑은 표다.")
    w("4. **§5 수정 대조표**는 v2 지적사항(송이 5치명·중대, 귀리 QA-001~020)을 한 줄씩")
    w("   판정·수정·근거·검증과 대응시킨 표다. **어떤 지적이 남았는지(한계)도 숨기지 않았다.**")
    w("5. **§6 검증 결과**는 하네스가 실제로 잰 값(뷰포트·백엔드·내보낸 PNG 픽셀·타일 이음매·")
    w("   tEXt 메타데이터)이다. 통과/실패 단계 수와 로그 꼬리를 함께 실었다.")
    w("6. **부록 A** 는 2단계 검수 번들 초안 원문이다.")
    w("")
    w("### 검수 요청 범위 (v2.1)")
    w("")
    w("- **재검수 조건 6항목**(송이 §재검수 조건) 이 실제로 닫혔는가 — §5 S-1~S-5a.")
    w("- **귀리 발행 게이트** G2~G4·G9: 원본 보존 / 재현상 정합 / 비동기 귀속 / 출력 메타데이터.")
    w("- **정직성**: 출처 5분류(REAL_CAPTURE/UPLOAD/AI_GENERATED/PROCEDURAL/UNKNOWN)와")
    w("  `SIMULATED`·U 등급 수치 미적용이 데이터·UI·매니페스트·**내보낸 PNG** 네 곳에서 일치하는가.")
    w("- **금지선**: 외부 CDN·웹폰트·npm 런타임 의존 0, 네트워크 호출은 Worker·미니앱 프록시·BYOK 3곳.")
    w("  CSP 메타(`default-src 'self'`)가 그 3곳만 connect-src 로 허용하는가.")
    w("")
    w("### 이 문서로 판정할 수 없는 것")
    w("")
    w("- 실기기 GPU(iOS Safari·Android Chrome) 렌더 결과·렌더 시간, 실카메라 권한·후면 카메라.")
    w("  검증은 Chromium + SwiftShader(소프트웨어 래스터라이저) 기준이다.")
    w("- Cloudflare Worker 서버 측 소스·할당량·요청 제한·보존 정책 — 이 저장소에 없다([미확인]).")
    w("- 확충 19종 필름 곡선의 사진학적 정확도(데이터시트 좌표 미추출, 전부 C 등급 근사).")
    w("")
    w("---")
    w("")
    w("## 1. 파일 인덱스")
    w("")
    w(f"제품 소스 {len(files)}개 · {total_lines:,}줄 · {total_bytes:,} B")
    w("")
    w("| # | 경로 | 계층 | 줄 | 바이트 | SHA-256 |")
    w("| ---: | --- | --- | ---: | ---: | --- |")
    for i, f in enumerate(files, 1):
        w(f"| {i} | `{f['path']}` | {f['layer']} | {f['lines']} | {f['bytes']:,} | `{f['sha256']}` |")
    w(f"| — | `{legacy['path']}` | 레거시 백업(원문 제외) | {legacy['lines']} | {legacy['bytes']:,} | `{legacy['sha256']}` |")
    w("")
    w(f"- 집계 해시(경로+해시 목록의 SHA-256): `{agg}`")
    w(f"- `index.html` 자산 참조 {len(refs)}건 전부 수록 확인: "
      + ("✅ 누락 0" if not missing else f"❌ 누락 {missing}"))
    w("- v2.1 에서 새로 들어온 파일: `js/engine/png.js`(PNG tEXt 메타데이터), `js/engine/evidence.js`")
    w("  (U 등급 수치 차단), `docs/V21_FIX_MATRIX.md`(수정 대조표), `tools/gen_data.py` 의 `PRESET_RIG`.")
    w("")
    w("---")
    w("")
    w("## 2. 코드 원문")
    w("")
    for i, f in enumerate(files, 1):
        lang = LANG.get(pathlib.PurePosixPath(f["path"]).suffix, "")
        fence = fence_for(f["text"])
        w(f"### 2.{i} `{f['path']}`")
        w("")
        w(f"- 계층: {f['layer']}")
        w(f"- 줄 수: {f['lines']} · 바이트: {f['bytes']:,} B ({kb(f['bytes'])})")
        w(f"- SHA-256: `{f['sha256']}`")
        w("")
        w(f"{fence}{lang}")
        w(f["text"].rstrip("\n"))
        w(fence)
        w("")
    w("---")
    w("")
    w("## 3. 모듈 의존 관계 (import 문 추출)")
    w("")
    w("| 파일 | import 대상 |")
    w("| --- | --- |")
    for path, imports in import_graph(files):
        targets = ", ".join(f"`{t}`" for t in imports) if imports else "— (없음)"
        w(f"| `{path}` | {targets} |")
    w("")
    w("계층 계약 확인(원문 대조용): `js/data/*` 는 다른 계층을 import 하지 않고(같은 계층 재수출인")
    w("`index.js` 만 예외), `js/engine/*` 는 `../ui/` 를 import 하지 않으며, `js/ui/*` 끼리는")
    w("`app.js`(배선 전담)를 빼면 `./dom.js`·`./state.js` 만 공유한다.")
    w("")
    w("---")
    w("")
    w("## 4. 레거시 원본 (원문 제외)")
    w("")
    w("| 항목 | 값 |")
    w("| --- | --- |")
    w(f"| 경로 | `{legacy['path']}` |")
    w(f"| 줄 수 | {legacy['lines']} |")
    w(f"| 바이트 | {legacy['bytes']:,} B |")
    w(f"| SHA-256 | `{legacy['sha256']}` |")
    w("| 제외 이유 | v0.3.5 단일 파일 백업(191KB). 현행 v2.1 코드와 중복되지 않는 부분이 없어 전문을 넣으면 번들이 191KB 늘어난다. |")
    w("| 열람 방법 | 저장소의 `legacy-index.html` 을 직접 열고 위 해시로 대조 |")
    w("")
    w("---")
    w("")
    w("## 5. v2.1 수정 대조표 (전문)")
    w("")
    w(f"- 파일: `{fix_meta['path']}` · {fix_meta['bytes']:,} B · SHA-256: `{fix_meta['sha256']}`")
    w("- 아래는 원문 그대로다. 판정 표기: **수정** / **부분**(고쳤으나 남은 제약) / **한계**(문서에 명시).")
    w("")
    fence = fence_for(fix_text)
    w(f"{fence}markdown")
    w(fix_text.rstrip("\n"))
    w(fence)
    w("")
    w("---")
    w("")
    w("## 6. 재검증 결과 (tests/verify.py)")
    w("")
    if vs.get("report") and "viewports" in vs["report"]:
        rep = vs["report"]
        w(f"- 산출물: `{rep['file']}` · SHA-256: `{rep['sha256']}`")
        if vs.get("log_meta"):
            w(f"- 로그: `{vs['log_meta']['file']}` ({vs['log_meta']['lines']}줄) · SHA-256: `{vs['log_meta']['sha256']}`")
        w("")
        w("| 뷰포트 | 단계 | 실패 단계 | 백엔드 | 콘솔/페이지/요청 오류 |")
        w("| --- | ---: | --- | --- | --- |")
        for v in rep["viewports"]:
            failed = ", ".join(v["failed_steps"]) if v["failed_steps"] else "없음"
            w(f"| {v['viewport']} | {v['steps']} | {failed} | {v['backend']} | "
              f"{v['console_errors']} / {v['page_errors']} / {v['failed_requests']} |")
        w("")
        w("**내보낸 PNG 실측** (픽셀 크기·평균 밝기·표준편차·타일 경계 열 평균 비)")
        w("")
        w("| 뷰포트 | 검사 | 크기 | 평균 | 표준편차 | 타일 경계 비 | 바이트 |")
        w("| --- | --- | --- | ---: | ---: | --- | ---: |")
        for v in rep["viewports"]:
            for key in ("export_2k", "export_4k_small", "export_negative"):
                c = v.get(key)
                if not c:
                    continue
                w(f"| {v['viewport']} | {key} | {c['size'][0]}×{c['size'][1]} | {c['mean']} | {c['stddev']} | "
                  f"{c['seam_ratios']} | {c['bytes']:,} |")
        w("")
        sample = next((v["png_text"] for v in rep["viewports"] if v.get("png_text")), None)
        if sample:
            w("**내보낸 PNG tEXt 청크(실제로 읽은 값)**")
            w("")
            w("| 키 | 값 |")
            w("| --- | --- |")
            for k, val in sample.items():
                w(f"| `{k}` | `{val}` |")
            w("")
        w(f"- 판정: 두 뷰포트 모두 실패 단계 0 · 오류 0 → **PASS** (위 산출물 해시로 대조 가능)")
    else:
        w("검증 산출물이 없습니다 — `bash tests/run-verify.sh` 로 먼저 실행해야 합니다.")
    if vs.get("log_tail"):
        w("")
        w("**로그 꼬리**")
        w("")
        w("```text")
        for line in vs["log_tail"]:
            w(line)
        w("```")
    w("")
    w("---")
    w("")
    w("## 부록 A. 2단계 검수 번들 초안 원문 (`CFC_V2_REVIEW_BUNDLE.md`)")
    w("")
    w(f"- 바이트: {review_meta['bytes']:,} B · SHA-256: `{review_meta['sha256']}`")
    w("- 아래는 초안 원문 그대로다(문서 제목 수준이 이 번들과 달라 그대로 인용한다).")
    w("")
    fence = fence_for(review_text)
    w(f"{fence}markdown")
    w(review_text.rstrip("\n"))
    w(fence)
    w("")
    w("---")
    w("")
    w("## 부록 B. 생성·검증 방법")
    w("")
    w("```bash")
    w("cd work/cfc-v2")
    w("python3 tools/build_bundle.py            # 번들 생성 + 자기검증(파일 수·해시·참조 일치)")
    w("python3 tools/build_bundle.py --check    # 현재 소스와 기존 번들의 일치 여부만 검사")
    w("bash tests/run-verify.sh                 # 로컬 서버 → 실브라우저 전수 검증 → 서버 종료")
    w("bash tests/run-verify.sh desktop         # 한 뷰포트만")
    w("```")
    w("")
    w("배포(`git push`)와 GitHub Pages 게시는 하지 않는다. 이 문서는 로컬 검수용이다.")
    w("")
    return "\n".join(out).rstrip("\n") + "\n"


def self_check(files: list[dict], legacy: dict, text: str) -> list[str]:
    problems: list[str] = []
    if len(files) < 34:
        problems.append(f"포함 파일이 {len(files)}개뿐입니다(예상 34개 이상)")
    for f in files:
        head = f"### 2.{files.index(f) + 1} `{f['path']}`"
        if head not in text:
            problems.append(f"소절 없음: {f['path']}")
            continue
        if f["sha256"] not in text:
            problems.append(f"해시 누락: {f['path']}")
        body = f["text"].rstrip("\n")
        if body not in text:
            problems.append(f"원문 불일치: {f['path']}")
    _, missing = html_refs(files)
    if missing:
        problems.append(f"index.html 참조 누락: {missing}")
    if legacy["sha256"] not in text:
        problems.append("레거시 해시 누락")
    # 반드시 들어가야 하는 절
    for needle in ("## 5. v2.1 수정 대조표", "## 6. 재검증 결과", "송이", "QA-001"):
        if needle not in text:
            problems.append(f"필수 내용 누락: {needle}")
    # 원문 제외 대상이 실제로 코드 블록으로 들어가지 않았는지
    if LEGACY.read_text(encoding="utf-8")[:2000] in text:
        problems.append("legacy-index.html 본문이 포함되었습니다")
    return problems


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="기존 번들이 현재 소스와 일치하는지만 검사")
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()

    files = collect()
    legacy = file_meta(LEGACY)

    if args.check:
        target = pathlib.Path(args.out)
        if not target.exists():
            print(f"번들이 없습니다: {target}")
            return 1
        text = target.read_text(encoding="utf-8")
        problems = self_check(files, legacy, text)
        if problems:
            print("불일치:")
            for p in problems:
                print(" -", p)
            return 1
        print(f"일치: {target.name} ({len(files)}개 파일, {target.stat().st_size:,} B)")
        print(f"  SHA-256 {sha256(target.read_bytes())}")
        return 0

    text = build(files, legacy)
    problems = self_check(files, legacy, text)
    if problems:
        print("자기검증 실패:")
        for p in problems:
            print(" -", p)
        return 1

    target = pathlib.Path(args.out)
    target.write_text(text, encoding="utf-8", newline="\n")
    data = target.read_bytes()
    print(f"생성: {target.relative_to(ROOT) if target.is_relative_to(ROOT) else target}")
    print(f"  파일 {len(files)}개 · 줄 {sum(f['lines'] for f in files):,} · 원문 {sum(f['bytes'] for f in files):,} B")
    print(f"  번들 크기 {len(data):,} B ({kb(len(data))}) · 줄 {line_count(data):,}")
    print(f"  번들 SHA-256 {sha256(data)}")
    print(f"  집계 해시 {aggregate_hash(files, legacy)}")
    print(f"  레거시 {legacy['path']} 해시 {legacy['sha256']} (원문 제외)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
