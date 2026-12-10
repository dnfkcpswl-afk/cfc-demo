# CFC 암실 — 필름 시뮬레이터 (공개 데모)

필름 조합(카메라·렌즈·필름·현상)별로 사진을 **비파괴 재현상**해 보는 웹 데모입니다.
사진은 서버로 올라가지 않습니다. 파일 선택 후의 현상·비교·저장은 전부 브라우저 안에서 계산됩니다.

- 주소: https://dnfkcpswl-afk.github.io/cfc-demo/
- 지출 0원: GitHub Pages 정적 호스팅만 사용합니다. 외부 API·유료 LUT·클라우드 GPU 없음.

## 무엇을 할 수 있나

| 영역 | 내용 |
|---|---|
| 입력 | 테스트 차트(24색·21단 스텝웨지·그라데이션·채도 램프), 합성 장면, 내 사진(JPEG·PNG·HEIC 계열) |
| 조절 | 노출 EV, 푸시/풀, 인화 대비, 그레인 |
| 비교 | 좌우 분할 슬라이더(왼쪽 입력 / 오른쪽 현상) |
| 근거 | 단계별 근거 등급 A(공식) · B(공인 2차) · C(추정) · U(미확인) 표시 |
| 저장 | 현상 결과를 PNG로 내려받기, 최근 조합을 이 기기에 기억(localStorage) |

## 프로파일 10종

| # | 조합 | 필름 · 현상 |
|---|---|---|
| ① | Hasselblad 503CW + Planar CF 80mm f/2.8 | Portra 400 · C-41 |
| ② | Leica R5 + Summicron-R 50mm f/2 | Tri-X 400 · D-76 |
| ③ | Wista 45 + 150mm f/5.6 | HP5 Plus 400 · ID-11 |
| ④ | 35mm 표준 + 50mm | Velvia 50 · E-6 |
| ③ | Wista 45DX + Symmar-S 150mm f/5.6 (창립자 확정) | HP5 Plus 400 · ID-11 |
| ④ | Nikon FM2 + Nikkor 50mm f/1.4 AI-S (창립자 확정) | Velvia 50 · E-6 |
| ⑤ | Canon New F-1 + FD 50mm f/1.4 S.S.C. | Portra 400 · C-41 |
| ⑥ | Pentax 67 + SMC Takumar 105mm f/2.4 | Portra 400 · C-41 |
| ⑦ | Mamiya RB67 Pro-S + Sekor C 90mm f/3.8 | Tri-X 400 · D-76 |
| ⑧ | Rolleiflex 2.8F + Planar 80mm f/2.8 | Velvia 50 · E-6 |

## 한계

데이터시트 도해를 디지타이즈한 근사 모델입니다. Portra 400·Tri-X 400·HP5 Plus 곡선은 도해 직접 추적(A),
Velvia 50은 도해 앵커 근사(C)이며, 인화·스캐너 프로파일은 아직 실측 대조 전(U)입니다.
화면과 파일의 U 항목은 숨기지 않고 그대로 남깁니다.

## 배포 방법

`index.html`은 외부 요청이 하나도 없는 단일 파일입니다(스타일·스크립트·곡선 데이터 모두 인라인).

- `main`: 원본. 여기를 고친다.
- `gh-pages`: GitHub Pages가 실제로 서빙하는 브랜치(레거시 빌드, `.nojekyll` 포함).

```bash
# main을 고친 뒤 배포
 git push origin main && git push origin main:gh-pages
```

---

BIZ-002 CFC Prototype · Local/Zero-Cost Demo (데이터시트 기반 근사 모델, 실측 대조 전)
