# CFC v2 — 실브라우저 검증 하네스

`work/cfc-v2/` 를 로컬 정적 서버로 띄우고 **실제 Chromium** 으로 전수 검증한다. 배포·외부 서비스 없음.

## 무엇을 검증하나

| 단계 | 내용 | 판정 |
| --- | --- | --- |
| boot | ES 모듈 로딩, 데이터 스키마(`cfc.data/2`), 진단 API(`window.CFC`) | 오류 0 |
| 탭 | `LIVE CAMERA` / `GENERATE` / `DARKROOM` 전환 | 패널 표시 일치 |
| 생성 | 실제 `이미지 생성하기` 호출 → 무료 엔진 또는 절차적 폴백 | 캡처 유형 기록 |
| 촬영 | 셔터 → Contact Sheet 1컷 추가, Negative Vault 보관 | 상태 확인 |
| 업로드 | 샘플 JPEG(EXIF 없음) 투입 → 현상 | `REAL_CAPTURE` |
| 현상 | 슬라이더(노출·색온도·입상성) 변경 | 렌더 갱신 |
| 인화 | 인화 공정 6종 카드·썸네일·차단 표시 | 6/6 |
| 재현상 | Negative Vault 토글 + 슬라이더 | backend `negative` |
| 비교 | Before/After 토글 | 원본 표시 |
| 내보내기 | 2K·4K(4096) PNG 실제 다운로드 → **PIL 로 픽셀 크기 확인** | 크기 일치 |
| 라이브 | 카메라 없는 환경에서 배너 폴백 | 무크래시 |
| 모달·프리셋 | Contact Sheet 모달, 데이터시트 프리셋 적용 | 상태 확인 |
| 오류 | 콘솔 오류·페이지 예외·모듈 404 | **0건** |

두 뷰포트를 돈다: **desktop 1440×900**, **mobile 390×844**(`is_mobile`, touch).

## 실행

```bash
cd work/cfc-v2
bash tests/run-verify.sh        # 서버 기동 → verify.py → 서버 종료까지 한 번에(권장)
python3 -m http.server 8765 --bind 127.0.0.1 &   # 또는 직접
python3 tests/verify.py                          # 두 뷰포트 전수 (약 2~3분, 4K 내보내기 포함)
python3 tests/verify.py --only desktop            # 한 뷰포트만
kill %1                                           # 서버 종료(검증 후 반드시)
```

`tests/run-verify.sh` 는 이 컨테이너용 환경 변수(`PLAYWRIGHT_BROWSERS_PATH=/workspace/.browsers`,
`LD_LIBRARY_PATH=/workspace/.libs/…`, `TMPDIR`)를 잡고, 끝나면 서버를 종료한 뒤 포트가 닫혔는지까지
확인한다(서버가 살아 있으면 `WARNING` 을 남긴다). 실행 로그는 `tests/verify-run-20261215.log`.

산출물
- `tests/screens/desktop-01…16.png`, `tests/screens/mobile-01…16.png` — 단계별 스크린샷
- `tests/out/cfc-desktop-2k.png`, `cfc-desktop-4k.png`, `cfc-mobile-2k.png` — 실제 내보내기 산출물
- `tests/verify-report.json` — 단계별 성공·소요시간·오류 목록·내보내기 픽셀 크기

## 환경 준비(검증 도구, 제품 의존성 아님)

이 컨테이너에는 브라우저가 없다. Playwright + Chromium 을 **검증용으로만** 설치했다(제품 번들에는 없음).

```bash
python3 -m pip install --user playwright
export PLAYWRIGHT_BROWSERS_PATH=/workspace/.browsers TMPDIR=/workspace/.tmp
playwright install chromium
# 최소 이미지에 없는 공유 라이브러리 13종을 deb 에서 풀어 LD_LIBRARY_PATH 로 연결
export LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu:/workspace/.libs/lib/x86_64-linux-gnu
```

앱은 WebGL2 를 시도하고 **패리티 게이트**(32×32 GL vs CPU 비교)를 통과할 때만 GL 경로를 쓴다.
이 컨테이너의 소프트웨어 래스터라이저(SwiftShader)에서는 게이트가 실패해 Canvas2D 로 내려간다
(`render_backend: canvas2d`). 실기기 GPU 에서는 GL 경로가 그대로 쓰인다 — `tests/verify-report.json` 의
`render_backend` 로 확인할 수 있다.
