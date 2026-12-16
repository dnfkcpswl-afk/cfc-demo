# CFC — 필름 시뮬레이션 · 현상 · 인화 (BIZ-002, v2.1)

필름 조합(바디·렌즈·필름·현상)으로 사진을 **비파괴 재현상**해 보는 브라우저 앱입니다.
사진은 서버로 올라가지 않습니다. 파일 선택 후의 현상·비교·저장은 전부 브라우저 안에서 계산됩니다.

- 배포: **라이브** — https://dnfkcpswl-afk.github.io/cfc-demo/ (GitHub Pages, 2026-12-16). 로컬 검수는 `bash tests/run-verify.sh` (48단계).
- 지출 0원: 정적 파일만 사용합니다. 외부 CDN·웹폰트·유료 LUT·클라우드 GPU 없음.
- 표기: 이 화면의 결과는 **SIMULATED**(실측 원본 아님), 프로파일 성격은 APPROXIMATION 입니다.

## 무엇을 할 수 있나

| 영역 | 내용 |
| --- | --- |
| 입력 | 절차적 장면, 내 사진(JPEG·PNG·HEIC 계열), 라이브 카메라(getUserMedia), AI 생성 |
| 조합 | 바디 7종 · 렌즈 6종 · 필름 23종 · 인화 공정 6종 · 조리개·셔터·초점(측광 연동) |
| 조절 | 노출 EV, 푸시/풀, 인화 대비, 입상성, 색온도, 틴트, 색수차 |
| 비교 | 버튼·롱프레스·키보드 B 로 원본 ↔ 현상 결과 |
| 근거 | 단계별 근거 등급 A(공식)·B(공인 2차)·C(추정)·U(미확인 · **수치 미적용**) |
| 네거티브 | 촬영·불러오기 시 밀도 버퍼 보관, 재현상 시 슬라이더만 재계산 |
| 저장 | PNG 내보내기(1K/2K/4K, 취소 가능) + **tEXt 청크에 출처·출력 픽셀 기록** |
| 증거물 | Shooting Record(JSON) 복사 |

## 구조 (계층 계약)

```
index.html                 셸(마크업·CSP·고지)
css/                       tokens·layout(모바일 단일 컬럼 / ≥1024px 3분할)·components·darkroom
js/data/                   레지스트리 — 다른 계층을 import 하지 않는다(R1). tools/gen_data.py 로 생성
js/engine/                 순수 계산·캔버스·GL·내보내기·매니페스트·PNG 메타데이터. ui 를 모른다(R2)
js/ui/                     화면. store 경유로만 서로를 안다(R3). app.js 만 전 계층을 안다
tests/verify.py            실브라우저 검증 하네스(주장 assert 형)
tests/run-verify.sh        로컬 서버 기동 → verify → 서버 종료(로그·포트 확인)
tools/build_bundle.py      전수 코드 번들 생성기(결정적 산출)
docs/V21_FIX_MATRIX.md     송이·귀리 지적사항 수정 대조표
```

## 내보내기와 정직성

- 내보낸 PNG 에는 `cfc-capture-type`, `cfc-capture-source`, `cfc-output-px`, `cfc-film`, `cfc-process`,
  `cfc-rig`, `cfc-source-px`, `cfc-upscale-from`, `cfc-negative-px`, `cfc-gps` 등 tEXt 청크가 들어갑니다.
  파일만 받아도 AI 생성/절차적/업로드/실촬영 여부를 구분할 수 있습니다.
- 출처를 알 수 없는 입력의 기본값은 **UNKNOWN** 입니다(업로드는 `UPLOAD` — 실촬영 여부는 파일로 판정 불가).
- 작은 소스를 큰 해상도로 내보내면 `cfc-upscale-from` 에 원본 픽셀이 남습니다 — 광학 디테일이 늘지 않았다는 표시입니다.
- 재현상 모드에서 내보내면 미리보기와 **같은 네거티브 밀도 버퍼**에서 렌더합니다(원본 재읽기 없음).

## 검증

```bash
cd work/cfc-v2
python3 tools/build_bundle.py            # 번들 생성 + 자기검증
python3 tools/build_bundle.py --check    # 현재 소스와 기존 번들의 일치 여부
bash tests/run-verify.sh                 # 두 뷰포트 전수 검증(로그: tests/verify-run-v2.1-20261215.log)
bash tests/run-verify.sh desktop         # 한 뷰포트만
```

검증 하네스는 "콘솔 오류 0" 만 보지 않습니다. 스키마·필름 23종·백엔드 일치, PNG 실제 크기/비검정/비크롭/
타일 이음매, tEXt 메타데이터, 재열람 원본 연결, 모바일 필름 선택, 카메라 시작·정지 경합, 롱프레스 비교,
BYOK 동의, 프리셋·blocked rig·U 등급 수치 미적용, 재현상 내보내기를 **assert** 합니다.
`--only` 값이 뷰포트 이름이 아니면 FAIL 입니다.

## 알려진 한계 (v2.1)

- 무료 Worker(Cloudflare) 서버 측 요청 제한·할당량·보존 정책은 **미확인** — 소스가 이 저장소에 없습니다.
- Contact Sheet 는 프리뷰 해상도 원본을 보관합니다. 재열람 후 4K 는 확대이며 PNG 메타데이터가 알립니다.
- 실기기(iOS Safari·Android Chrome) GPU·카메라·EXIF orientation 은 미검증(검증은 Chromium+SwiftShader).
- 필름 곡선·입상도·할레이션은 데이터시트 도해 근사(C). U 등급은 값을 쓰지 않고 경로만 표시합니다.
- BYOK 키는 사용자가 '저장' 을 체크한 경우 평문 localStorage 에 남습니다.

## 고지

- **개인정보**: 선택한 사진은 서버로 전송되지 않고 브라우저 안에서만 처리됩니다. EXIF/GPS 는 읽지도, 화면·저장 파일에 쓰지도 않습니다. AI 생성 경로에서는 장면 서술·조합 정보가 외부(Cloudflare Workers AI 또는 사용자가 고른 공급자)로 전송되며, 전송은 사용자가 생성을 누를 때만 일어납니다.
- **상표**: Kodak, Ilford, Fujifilm, Hasselblad, Nikon, Canon, Pentax, Mamiya, Rolleiflex, Wista 등은 각 소유자의 상표입니다. 이 앱은 제조사와 제휴·후원 관계가 없습니다.
- **정확성**: 결과는 SIMULATED(APPROXIMATION)이며 실제 필름·광학과 동일하지 않습니다.
- **라이선스**: © 목동AI청과(MOKDONG AI & CO.) BIZ-002. 라이브 데모로 공개되어 있으며 재판매·상업 재배포는 하지 않습니다.

---

BIZ-002 CFC v2.1 · Local/Zero-Cost · 데이터시트 기반 근사 모델(SIMULATED)
