# CFC 암실 — 필름 시뮬레이터 (공개 데모)

필름 조합(카메라·렌즈·필름·현상)별로 사진을 **비파괴 재현상**해 보는 웹 데모입니다.
사진은 서버로 올라가지 않습니다. 파일 선택 후의 현상·비교·저장은 전부 브라우저 안에서 계산됩니다.

- 주소: https://dnfkcpswl-afk.github.io/cfc-demo/
- 지출 0원: GitHub Pages 정적 호스팅만 사용합니다. 외부 API·유료 LUT·클라우드 GPU 없음.
- 표기: 이 화면의 결과는 **SIMULATED**(실측 원본 아님)이며, 프로파일 성격은 APPROXIMATION 입니다.

## 무엇을 할 수 있나

| 영역 | 내용 |
|---|---|
| 입력 | 테스트 차트(24색·21단 스텝웨지·그라데이션·채도 램프), 합성 장면, 내 사진(JPEG·PNG·HEIC 계열) |
| 조절 | 노출 EV, 푸시/풀, 인화 대비, 그레인 |
| 비교 | 좌우 분할 슬라이더(왼쪽 입력 / 오른쪽 현상) |
| 근거 | 단계별 근거 등급 A(공식) · B(공인 2차) · C(추정) · U(미확인) 표시, U 경로 펼침 |
| 증거물 | **근거 매니페스트 복사** — 이번 현상의 등급·파라미터·출처 표기(JSON)를 클립보드로 |
| 저장 | 현상 결과를 PNG로 내려받기, 최근 조합을 이 기기에 기억(localStorage) |

## 프로파일 10종

| # | 조합 | 필름 · 현상 |
|---|---|---|
| ① | Hasselblad 503CW + Planar CF 80mm f/2.8 | Portra 400 · C-41 |
| ② | Leica R5 + Summicron-R 50mm f/2 | Tri-X 400 · D-76 |
| ③ | Wista 45 + 150mm f/5.6 | HP5 Plus 400 · ID-11 |
| ④ | 35mm 표준 + 50mm | Velvia 50 · E-6 |
| ③′ | Wista 45DX + Symmar-S 150mm f/5.6 (창립자 확정) | HP5 Plus 400 · ID-11 |
| ④′ | Nikon FM2 + Nikkor 50mm f/1.4 AI-S (창립자 확정) | Velvia 50 · E-6 |
| ⑤ | Canon New F-1 + FD 50mm f/1.4 S.S.C. | Portra 400 · C-41 |
| ⑥ | Pentax 67 + SMC Takumar 105mm f/2.4 | Portra 400 · C-41 |
| ⑦ | Mamiya RB67 Pro-S + Sekor C 90mm f/3.8 | Tri-X 400 · D-76 |
| ⑧ | Rolleiflex 2.8F + Planar 80mm f/2.8 | Velvia 50 · E-6 |

## 한계 (v0.2, 2026-12-10)

데이터시트 도해를 디지타이즈한 근사 모델입니다. Portra 400·Tri-X 400·HP5 Plus 곡선은 도해 직접 추적(A),
Velvia 50은 도해 앵커 근사(C)이며, 인화·스캐너 프로파일은 아직 실측 대조 전(U)입니다.

- **등급은 v0.2 시드(단일 출처)에서 직접 읽습니다.** 엔진이 등급을 올려 붙이지 않습니다(H-1 해소).
  - RMS 입상도: Tri-X 17(A), Velvia 9(A), Portra 11(C, Print Grain Index 등가 추정), HP5 17.5(C, 화상 비교 추정)
  - 헐레이션: Portra 0.22(C), Tri-X 0.12(C), HP5 0.06(C — 제조사 서술은 A), Velvia 0.10(**U**, 미검증 추정치로만 사용)
- 화면과 파일의 U 항목은 숨기지 않고 경로까지 그대로 남깁니다.
- 입자 크기는 출력 폭에 비례합니다(해상도 독립, L-2).
- 브라우저 파일 선택 시 위치정보(EXIF/GPS)는 읽지도, 화면·저장 파일에 쓰지도 않습니다(`gps_stripped: true`).

## 배포 방법

`index.html`은 외부 요청이 하나도 없는 단일 파일입니다(스타일·스크립트·곡선 데이터 모두 인라인).
이 파일은 `work/cfc-demo-site` 원본에서 `work/cfc-mvp/tools/build_demo_site.py`(미니앱 빌드 + 공개용 껍데기)로 생성합니다.

- `main`: 원본. 여기를 고친다.
- `gh-pages`: GitHub Pages가 실제로 서빙하는 브랜치(레거시 빌드, `.nojekyll` 포함).

```bash
# main을 고친 뒤 배포
 git push origin main && git push origin main:gh-pages
```

---

BIZ-002 CFC Prototype · Local/Zero-Cost Demo (데이터시트 기반 근사 모델, 실측 대조 전)
