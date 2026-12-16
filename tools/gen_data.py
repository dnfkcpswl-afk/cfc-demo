#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CFC v2 data module generator (provenance: cfc-demo v0.3.5 @ 4921e53).

읽기: legacy-index.html 의 <script id="cfc-data" type="application/json"> 블록
쓰기: js/data/{films,cameras,lenses,formats,processes,presets}.js

원칙
- 값은 변경하지 않는다(LEGACY_AUDIT §2). 유일한 예외는 HP5 Plus 곡선의 비단조 구간 보정이며,
  원본 값은 `lut_original` 로 보존하고 `curve_note`/`curve_repaired` 에 근거를 남긴다(DESIGN_v2 §3.3).
- 각 모듈은 `// layer: data` 헤더를 갖고 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
"""
import json
import re
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEGACY = ROOT / "legacy-index.html"
OUT = ROOT / "js" / "data"

# --------------------------------------------------------------------------- load
html = LEGACY.read_text(encoding="utf-8")
m = re.search(r'<script id="cfc-data" type="application/json">(.*?)</script>', html, re.S)
DATA = json.loads(m.group(1))
CAM = DATA["camera"]


def js(value, indent=0):
    """JSON -> JS literal (UTF-8 그대로, NaN 없음)."""
    s = json.dumps(value, ensure_ascii=False, separators=(", ", ": "))
    return s


def write(name, header, body):
    OUT.mkdir(parents=True, exist_ok=True)
    text = header.rstrip() + "\n\n" + body.rstrip() + "\n"
    (OUT / name).write_text(text, encoding="utf-8")
    print(f"wrote js/data/{name} ({len(text)} bytes)")


HEAD = """\
// layer: data
/**
 * {title}
 *
 * 출처: cfc-demo v0.3.5 `index.html` 의 `script#cfc-data` (커밋 4921e53) — 값 변경 없이 이관.
 * 생성: `tools/gen_data.py` (재생성 가능). 손으로 고치지 말고 생성기의 입력을 고친다.
 * 이 모듈은 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
 */"""

# --------------------------------------------------------------------------- films
MONO_DIRECTION = {"C41": "up", "BW": "up", "E6": "down"}
TOL = 0.003          # 래스터 추적 잡음 허용 오차 (밀도 단위)
JUMP = 0.01          # 이보다 큰 역행은 실제 결함으로 본다


def repair_lut(lut, kind):
    """국소 이상치(스파이크) 구간을 이웃 값 사이 선형 보간으로 평활.

    검출: 3점 중앙값 예측에서 JUMP 이상 벗어난 점을 이상치로 보고, 연속 구간을 하나로 묶는다.
    보정: 이상치 구간의 앞(마지막 정상)과 뒤(첫 정상) 사이를 선형 보간.
    반환: (보정 lut, 결함 구간 목록).
    """
    direction = MONO_DIRECTION[kind]
    out = list(lut)
    n = len(out)
    flags = [False] * n
    for i in range(1, n - 1):
        pred = (out[i - 1] + out[i + 1]) / 2.0
        if abs(out[i] - pred) > JUMP:
            flags[i] = True
    defects = []
    i = 0
    while i < n:
        if not flags[i]:
            i += 1
            continue
        j = i
        while j + 1 < n and flags[j + 1]:
            j += 1
        # i 가 0/n-1 에 걸리지 않도록 보정 경계를 안쪽으로 물린다
        a_i, b_i = i - 1, j + 1
        if a_i < 0 or b_i > n - 1:
            i = j + 1
            continue
        a, b = out[a_i], out[b_i]
        span = b_i - a_i
        for k in range(i, j + 1):
            t = (k - a_i) / span
            out[k] = a + (b - a) * t
        defects.append({
            "start": i, "end": j,
            "original": lut[i:j + 1],
            "from": round(lut[a_i], 4), "to": round(lut[b_i], 4),
            "jump": round(max(abs(lut[k] - (lut[a_i] + (lut[b_i] - lut[a_i]) * (k - a_i) / span)) for k in range(i, j + 1)), 4),
        })
        i = j + 1
    return out, defects


films_js = {}
film_meta = []

# ---------------------------------------------------------------- 스톡 확충 (S1+클래식)
# 1팀 S1 확장 후보 6종 + 클래식·시네마·특수 필름군. 파라메트릭 곡선 근사(등급 C)로 생성한다.
# 근거 등급 원칙: ISO·공정·타입은 B(제조사 공표 2차 문헌), 곡선·입상성·해일레이션 수치는 C(추정).
# A 등급은 레거시에서 공식 데이터시트 좌표를 추출한 4종에만 붙어 있다(허위 A 금지).
PARAM_SPECS = [
    # --- 컬러 네거티브 (C-41) -------------------------------------------------
    dict(id='kodak:portra160', name='Kodak Portra 160', short='Portra 160', kind='C41', iso=160,
         gamma=2.05, dmin=(0.84, 0.62, 0.20), dmax=(2.72, 2.16, 1.80), sat=0.92, warm=0.020,
         halation=0.16, rms=8.5, resolving=100, family='color-negative', s1=False,
         tone='가장 부드러운 하이라이트와 낮은 채도. 피부톤이 밝고 매끈하게 올라와 인물·웨딩 정착.',
         latitude='관용도 매우 넓음(–1~+3 EV 실용). 그늘에서도 피부톤이 무너지지 않는다.',
         push=[(200, 0.5, '반스톱 증감 — 대비만 살짝 올라간다.'), (400, 1, '가능하나 하이라이트가 빨리 조여든다.')],
         devs=[('C-41 표준(3:15, 38°C)', 160, '표준. 편차가 가장 작은 경로.'), ('C-41 푸시 1스톱', 400, '노광 부족을 현상으로 보충.')]),
    dict(id='kodak:portra800', name='Kodak Portra 800', short='Portra 800', kind='C41', iso=800,
         gamma=2.20, dmin=(0.86, 0.62, 0.21), dmax=(2.94, 2.34, 1.96), sat=0.96, warm=0.015,
         halation=0.26, rms=12.5, resolving=80, family='color-negative', s1=True,
         tone='Portra 계열 중 가장 거친 입자와 따뜻한 그늘. 저조도 인물·결혼식 리셉션의 표준.',
         latitude='광범위(–2~+2 EV). ISO 1600 로 한 스톱 밀어도 색이 유지된다.',
         push=[(1600, 1, '1스톱 증감. 입자가 커지고 그늘이 따뜻해진다.'), (3200, 2, '2스톱은 색 분리 저하 — 비상용.')],
         devs=[('C-41 표준', 800, '표준.'), ('C-41 푸시 1', 1600, '저조도 대응.'), ('C-41 푸시 2', 3200, '비상. 색순도 저하 감수.')]),
    dict(id='kodak:ektar100', name='Kodak Ektar 100', short='Ektar 100', kind='C41', iso=100,
         gamma=2.25, dmin=(0.82, 0.60, 0.18), dmax=(2.90, 2.28, 1.88), sat=1.28, warm=0.004,
         halation=0.14, rms=7.5, resolving=125, family='color-negative', s1=True,
         tone='컬러 네거티브 중 최고 채도·최미세 입자. 풍경·정물에서 슬라이드에 가까운 선명함.',
         latitude='좁음(–0.5~+1.5 EV). 노광은 정확히, 대신 결과물의 밀도가 촘촘하다.',
         push=[(200, 1, '1스톱 증감 — 대비가 강해져 그림자가 막힌다.'), (400, 2, '권장하지 않음(색 이동).')],
         devs=[('C-41 표준', 100, '표준. 채도를 살리려면 노광 과다를 피한다.')]),
    dict(id='kodak:gold200', name='Kodak Gold 200', short='Gold 200', kind='C41', iso=200,
         gamma=2.10, dmin=(0.85, 0.63, 0.21), dmax=(2.84, 2.24, 1.86), sat=1.12, warm=0.030,
         halation=0.20, rms=10.0, resolving=100, family='color-negative', s1=True,
         tone='노란기 도는 따뜻한 중채도. 일상 스냅·필름 카메라 입문의 기준점.',
         latitude='넓음(–1~+2 EV). 노광이 조금 넘쳐도 따뜻하게 감싼다.',
         push=[(400, 1, '1스톱 증감. 그늘이 갈색으로 기운다.'), (800, 2, '2스톱은 색이 흐려진다.')],
         devs=[('C-41 표준', 200, '표준.'), ('C-41 푸시 1', 400, '실내 대응.')]),
    dict(id='fujifilm:pro400h', name='Fujifilm Pro 400H', short='Pro 400H', kind='C41', iso=400,
         gamma=1.95, dmin=(0.83, 0.63, 0.24), dmax=(2.66, 2.14, 1.86), sat=1.05, warm=0.006,
         halation=0.16, rms=9.5, resolving=100, family='color-negative', s1=True,
         tone='낮은 대비의 파스텔 팔레트, 초록·청록이 살아 있다. 흐린 날·실내 인물에 강하다.',
         latitude='매우 넓음(–1~+3 EV). 하이라이트가 부드럽게 날아간다.',
         push=[(800, 1, '1스톱 증감 — 대비가 서서히 올라간다.'), (1600, 2, '2스톱까지 색이 버틴다.')],
         devs=[('C-41 표준', 400, '표준.'), ('C-41 푸시 1', 800, '저조도.')]),
    dict(id='cinestill:800t', name='CineStill 800T', short='800T', kind='C41', iso=800,
         gamma=2.30, dmin=(0.60, 0.60, 0.62), dmax=(2.86, 2.30, 1.94), sat=0.98, warm=-0.060,
         halation=0.45, rms=13.0, resolving=80, family='color-negative', s1=True,
         tone='텅스텐 균형 시네마 필름(레무젯 제거). 밤의 등·네온에서 붉은 할레이션이 크게 번진다.',
         latitude='넓음(–1~+2 EV). 텅스텐 광원에서 중성, 주광에서는 강하게 푸르다.',
         push=[(1600, 1, '1스톱 증감 — 야간 촬영 표준.'), (3200, 2, '2스톱은 입자가 거칠고 색이 무너진다.')],
         devs=[('C-41 표준', 800, '표준.'), ('C-41 푸시 1', 1600, '야간. 할레이션이 더 번진다.')]),
    dict(id='cinestill:50d', name='CineStill 50D', short='50D', kind='C41', iso=50,
         gamma=2.20, dmin=(0.58, 0.58, 0.58), dmax=(2.80, 2.24, 1.88), sat=1.10, warm=0.010,
         halation=0.35, rms=8.0, resolving=125, family='color-negative', s1=False,
         tone='주광 균형 시네마 필름. 미세 입자와 영화적 하이라이트, 강한 할레이션.',
         latitude='좁음(0~+1.5 EV). ISO 50 — 밝은 야외 전용.',
         push=[(100, 1, '1스톱 증감.'), (200, 2, '2스톱 — 대비 강화, 그림자 막힘.')],
         devs=[('C-41 표준', 50, '표준. 노광 과다에 강하다.')]),
    dict(id='fujifilm:superia400', name='Fujifilm Superia X-TRA 400', short='Superia 400', kind='C41', iso=400,
         gamma=2.15, dmin=(0.84, 0.62, 0.22), dmax=(2.82, 2.22, 1.88), sat=1.18, warm=0.008,
         halation=0.20, rms=11.0, resolving=90, family='color-negative', s1=False,
         tone='선명한 청록·마젠타 성향의 대중용 컬러 네거티브. 스냅·여행 사진의 실용 기준.',
         latitude='넓음(–1~+2 EV).',
         push=[(800, 1, '1스톱 증감.'), (1600, 2, '2스톱 — 색 이동 큼.')],
         devs=[('C-41 표준', 400, '표준.')]),
    # --- 흑백 ------------------------------------------------------------------
    dict(id='ilford:fp4plus', name='Ilford FP4 Plus', short='FP4 Plus', kind='BW', iso=125,
         gamma=2.10, dmin=(0.16, 0.16, 0.16), dmax=(2.14, 2.14, 2.14), sat=0.0, warm=0.0,
         halation=0.08, rms=9.0, resolving=125, family='bw', s1=False,
         tone='전통적 흑백의 표준. 긴 계조와 부드러운 하이라이트, 중형에서 특히 매끈하다.',
         latitude='넓음(–1~+2 EV).',
         push=[(200, 0.5, '반스톱 — 대비 상승.'), (400, 1.5, '1.5스톱까지 실용.')],
         devs=[('ID-11 1+1', 125, '표준. 계조가 고르다.'), ('Rodinal 1+50', 125, '입자 강조, 대비 상승.')]),
    dict(id='ilford:delta100', name='Ilford Delta 100', short='Delta 100', kind='BW', iso=100,
         gamma=2.08, dmin=(0.14, 0.14, 0.14), dmax=(2.20, 2.20, 2.20), sat=0.0, warm=0.0,
         halation=0.07, rms=8.0, resolving=160, family='bw', s1=False,
         tone='코어-셸 입자 기술의 미세 입자. 해상력이 높고 계조가 곧다.',
         latitude='보통(–0.5~+1.5 EV).',
         push=[(200, 1, '1스톱 증감.'), (400, 2, '2스톱 — 대비 강함.')],
         devs=[('ID-11 1+1', 100, '표준.'), ('DD-X 1+4', 100, '입자와 계조의 균형.')]),
    dict(id='ilford:delta3200', name='Ilford Delta 3200', short='Delta 3200', kind='BW', iso=3200,
         gamma=2.40, dmin=(0.22, 0.22, 0.22), dmax=(2.30, 2.30, 2.30), sat=0.0, warm=0.0,
         halation=0.10, rms=22.0, resolving=65, family='bw', s1=True,
         tone='초고감도 흑백. 굵은 입자가 곧 표현이며, 저조도·실내 스포츠의 유일한 선택지.',
         latitude='넓음(–1~+2 EV). 실제 EI 1000~1600 구간의 계조가 가장 좋다.',
         push=[(6400, 1, '1스톱 증감 — 대비 상승.'), (12500, 2, '2스톱 — 입자가 판면이 된다.'), (25600, 3, '한계. 기록용.')],
         devs=[('DD-X 1+4', 3200, '표준. 입자 억제.'), ('Microphen stock', 3200, '증감 현상 표준.'), ('Rodinal 1+25', 3200, '입자 강조.')]),
    dict(id='kodak:tmax100', name='Kodak T-Max 100', short='T-Max 100', kind='BW', iso=100,
         gamma=2.12, dmin=(0.13, 0.13, 0.13), dmax=(2.24, 2.24, 2.24), sat=0.0, warm=0.0,
         halation=0.06, rms=7.0, resolving=200, family='bw', s1=False,
         tone='T-입자. 35mm 흑백 중 최고 해상력급. 풍경·건축의 디테일용.',
         latitude='보통(–0.5~+1.5 EV). 노광 부족에 민감.',
         push=[(200, 1, '1스톱 증감.'), (400, 2, '2스톱 — 대비 급상승.')],
         devs=[('D-76 1+1', 100, '표준.'), ('T-Max Developer', 100, '입자 최소.')]),
    dict(id='kodak:tmaxp3200', name='Kodak T-Max P3200', short='P3200', kind='BW', iso=3200,
         gamma=2.35, dmin=(0.20, 0.20, 0.20), dmax=(2.26, 2.26, 2.26), sat=0.0, warm=0.0,
         halation=0.10, rms=20.0, resolving=70, family='bw', s1=False,
         tone='푸시 설계된 고감도 T-입자. Delta 3200 대비 입자가 고르다.',
         latitude='넓음(–1~+2 EV). EI 800~1600 구간이 가장 깨끗하다.',
         push=[(6400, 1, '1스톱 증감.'), (12500, 2, '2스톱.')],
         devs=[('T-Max Developer', 3200, '표준.'), ('D-76 stock', 3200, '증감.')]),
    dict(id='ilford:panf50', name='Ilford Pan F Plus 50', short='Pan F+', kind='BW', iso=50,
         gamma=2.22, dmin=(0.12, 0.12, 0.12), dmax=(2.18, 2.18, 2.18), sat=0.0, warm=0.0,
         halation=0.05, rms=7.0, resolving=200, family='bw', s1=False,
         tone='초미세 입자·초고해상. 삼각대가 전제인 필름. 계조는 가파르다.',
         latitude='매우 좁음(±0.5 EV). 잠상 유지가 짧아 촬영 후 바로 현상.',
         push=[(100, 1, '1스톱 — 대비 급상승.')],
         devs=[('ID-11 1+1', 50, '표준. 노광 정확도가 관건.'), ('Rodinal 1+25', 50, '입자 강조.')]),
    dict(id='rollei:ir400', name='Rollei Infrared 400', short='IR 400', kind='BW', iso=400,
         gamma=2.28, dmin=(0.18, 0.18, 0.18), dmax=(2.20, 2.20, 2.20), sat=0.0, warm=0.0,
         halation=0.55, rms=16.0, resolving=90, family='bw-special', s1=False,
         tone='적외선 감광 특수 필름(R72 필터 사용). 나뭇잎이 하얗게, 하늘은 검게 — 할레이션(우드 효과)이 상징.',
         latitude='보통(–1~+1 EV). 필터 감광 보정이 필수.',
         push=[(800, 1, '1스톱 증감.'), (1600, 2, '2스톱 — 대비 강화.')],
         devs=[('Rodinal 1+50', 400, '표준. 우드 효과 강조.'), ('ID-11 1+1', 400, '부드러운 계조.')]),
    dict(id='fomapan:400', name='Fomapan 400 Action', short='Fomapan 400', kind='BW', iso=400,
         gamma=2.18, dmin=(0.19, 0.19, 0.19), dmax=(2.12, 2.12, 2.12), sat=0.0, warm=0.0,
         halation=0.12, rms=17.0, resolving=80, family='bw', s1=False,
         tone='체코 전통 흑백. 거친 입자와 클래식한 대비, 저렴한 가격의 실험용.',
         latitude='보통(–1~+1.5 EV).',
         push=[(800, 1, '1스톱 증감.'), (1600, 2, '2스톱.')],
         devs=[('Fomadon R09 1+40', 400, '표준.'), ('D-76 stock', 400, '입자 억제.')]),
    # --- 슬라이드 (E-6) -------------------------------------------------------
    dict(id='fujifilm:velvia100', name='Fujifilm Velvia 100', short='Velvia 100', kind='E6', iso=100,
         gamma=1.78, dmin=(0.06, 0.10, 0.08), dmax=(3.30, 3.10, 2.90), sat=1.35, warm=0.004,
         halation=0.12, rms=8.0, resolving=140, family='slide', s1=False,
         tone='Velvia 계열의 초고채도. 풍경의 노을·단풍을 가장 강하게 밀어붙인다.',
         latitude='매우 좁음(±0.3 EV). 노광 실패가 곧 결과 실패.',
         push=[(200, 1, '1스톱 증감 — 대비·채도 폭발.'), (400, 2, '2스톱은 색 분리 붕괴.')],
         devs=[('E-6 표준(6:15, 38°C)', 100, '표준.'), ('E-6 푸시 1', 200, '대비 강조.')]),
    dict(id='fujifilm:provia100f', name='Fujifilm Provia 100F', short='Provia 100F', kind='E6', iso=100,
         gamma=1.70, dmin=(0.05, 0.08, 0.07), dmax=(3.10, 2.95, 2.80), sat=1.05, warm=0.002,
         halation=0.10, rms=8.0, resolving=140, family='slide', s1=False,
         tone='중립적이고 정직한 슬라이드. 채도보다 정확성 — 상품·건축 촬영의 기준.',
         latitude='좁음(±0.5 EV).',
         push=[(200, 1, '1스톱 증감.'), (400, 2, '2스톱 — 대비 강화.')],
         devs=[('E-6 표준', 100, '표준.')]),
    dict(id='kodak:ektachrome100', name='Kodak Ektachrome E100', short='E100', kind='E6', iso=100,
         gamma=1.72, dmin=(0.05, 0.07, 0.09), dmax=(3.15, 2.98, 2.82), sat=1.02, warm=0.004,
         halation=0.11, rms=8.0, resolving=140, family='slide', s1=False,
         tone='차가운 중성의 현대 슬라이드. 하늘·물색이 맑고 계조가 곧다.',
         latitude='좁음(±0.5 EV).',
         push=[(200, 1, '1스톱 증감.'), (400, 2, '2스톱.')],
         devs=[('E-6 표준', 100, '표준.'), ('E-6 푸시 1', 200, '차가움이 강해진다.')]),
]


def parametric_lut(spec):
    """특성곡선 파라메트릭 근사(등급 C). x0=-3.6, lut_dx=0.015232…, n=280 — 레거시 Portra 좌표계.

    네거티브/흑백: D = dmin + (dmax-dmin)/(1+10^(-γ(x-xmid)))  → x 증가 시 밀도 증가
    슬라이드(E-6):  D = dmin + (dmax-dmin)/(1+10^(+γ(x-xmid)))  → x 증가 시 밀도 감소(양화)
    """
    x0 = -3.6
    lut_dx = 0.015232974910394265
    n = 280
    xmid = -1.2
    sign = 1 if spec['kind'] == 'E6' else -1
    luts = []
    for c in range(3):
        lo = spec['dmin'][c]
        hi = spec['dmax'][c]
        ch = []
        for i in range(n):
            x = x0 + i * lut_dx
            d = lo + (hi - lo) / (1.0 + 10 ** (-sign * spec['gamma'] * (x - xmid)))
            ch.append(round(d, 5))
        luts.append(ch)
    dmin = [round(spec['dmin'][c], 4) for c in range(3)]
    dmax = [round(spec['dmax'][c], 4) for c in range(3)]
    dmid = [round((spec['dmin'][c] + spec['dmax'][c]) / 2, 4) for c in range(3)]
    span = [round((spec['dmax'][c] - spec['dmin'][c]) * 0.58, 4) for c in range(3)]
    return dict(x0=x0, lut_dx=lut_dx, lut_n=n, xmid=xmid, lut=luts, dmin=dmin, dmax=dmax, dmid=dmid, span=span)


for spec in PARAM_SPECS:
    geo = parametric_lut(spec)
    kind = spec['kind']
    processes = {
        'ra4': 'blocked' if kind == 'BW' else ('native' if kind == 'C41' else 'possible'),
        'silver': 'native' if kind == 'BW' else 'possible',
        'cyanotype': 'native' if kind == 'BW' else 'possible',
        'vandyke': 'native' if kind == 'BW' else 'possible',
        'platinum': 'native' if kind == 'BW' else 'possible',
        'wetplate': 'possible',
    }
    proc_notes = {
        'C41': 'C-41 컬러 네거티브. RA-4가 정상 경로. 흑백 인화지는 색정보를 버리는 단색 변환(C).',
        'BW': '흑백 네거티브에는 색정보가 없어 RA-4 컬러 인화는 성립하지 않는다(차단).',
        'E6': 'E-6 슬라이드. RA-4는 인터네거티브 공정이 필요하고 대비 손실이 있다.',
    }[kind]
    u_paths = []
    if spec['family'] == 'bw-special':
        u_paths.append(f"registry.films.{spec['id']}.ir_spectral_response")
    entry = {
        'id': spec['id'], 'name': spec['name'], 'short': spec['short'],
        'kind': kind, 'mono': kind == 'BW', 'iso': spec['iso'],
        'family': spec['family'], 's1_candidate': spec['s1'],
        'processes': processes, 'process_notes': proc_notes,
        'gamma': spec['gamma'], 'sat': spec['sat'], 'warm': spec['warm'],
        'halation': spec['halation'], 'halation_grade': 'C',
        'rms': spec['rms'], 'rms_grade': 'C',
        'rms_note': '제조사 RMS 공표값과 대조하지 않은 파라메트릭 추정(C).',
        'resolving_lpmm': spec['resolving'], 'resolving_grade': 'C',
        'curve_grade': 'C',
        'curve_method': '파라메트릭 특성곡선 근사(toe/shoulder 로지스틱, γ·dmin·dmax 지정) — 데이터시트 좌표 미추출',
        'curve_note': '공식 데이터시트 곡선 좌표를 추출하지 않았다. 감도·계조 서술을 바탕으로 한 근사이므로 A/B로 올리지 않는다.',
        'curve_repaired': False,
        'simulation_class': 'APPROXIMATION',
        'source_ids': ['S1'] if spec['s1'] else [],
        'u_paths': u_paths,
        'estimates': ['curve', 'rms', 'halation', 'resolving'],
        'dmin': geo['dmin'], 'dmax': geo['dmax'], 'dmid': geo['dmid'], 'span': geo['span'],
        'x0': geo['x0'], 'dx': 0.007871198568872988, 'n': 560, 'xmid': geo['xmid'],
        'lut_n': geo['lut_n'], 'lut_dx': geo['lut_dx'], 'lut': geo['lut'],
        'tone_note': spec['tone'], 'latitude_note': spec['latitude'],
        'push_table': [{'ei': ei, 'push_stops': p, 'note': note} for ei, p, note in spec['push']],
        'developers': [{'name': name, 'ei': ei, 'note': note} for name, ei, note in spec['devs']],
        'manufacturer': spec['name'].split(' ')[0],
    }
    films_js[spec['id']] = entry
    film_meta.append(spec['id'])

for fid, f in DATA["films"].items():
    reg = next(x for x in CAM["films"] if x["id"] == fid)
    entry = {
        "id": fid,
        "name": reg["name"],
        "short": reg["name"].replace("Kodak ", "").replace("Ilford ", "").replace("Fujichrome ", ""),
        "kind": f["kind"],
        "mono": f["mono"],
        "iso": reg["iso"],
        "family": {"C41": "color-negative", "BW": "bw", "E6": "slide"}[f["kind"]],
        "s1_candidate": False,
        "processes": reg["processes"],
        "process_notes": reg["process_notes"],
        "gamma": f["gamma"],
        "sat": f["sat"],
        "warm": f["warm"],
        "halation": f["halation"],
        "halation_grade": f["halation_grade"],
        "rms": f["rms"],
        "rms_grade": f["rms_grade"],
        "rms_note": f.get("rms_note"),
        "resolving_lpmm": None,
        "resolving_grade": None,
        "curve_grade": f["curve_grade"],
        "curve_method": f["curve_method"],
        "simulation_class": f["simulation_class"],
        "source_ids": f["source_ids"],
        "u_paths": f["u_paths"],
        "estimates": f.get("estimates", []),
        "x0": f["x0"],
        "dx": f["dx"],
        "n": f["n"],
        "xmid": f["xmid"],
        "dmin": f["dmin"],
        "dmax": f["dmax"],
        "dmid": f["dmid"],
        "span": f["span"],
        "lut_n": f["lut_n"],
        "lut_dx": f["lut_dx"],
    }
    repaired = []
    defects_all = []
    for c, ch_lut in enumerate(f["lut"]):
        fixed, defects = repair_lut(ch_lut, f["kind"])
        repaired.append(fixed)
        for d in defects:
            d["channel"] = c
            defects_all.append(d)
    entry["lut"] = repaired
    entry["curve_repaired"] = bool(defects_all)
    if defects_all:
        entry["lut_original"] = f["lut"]
        entry["curve_defects"] = defects_all
        span_txt = ", ".join(f"ch{d['channel']} {d['start']}–{d['end']}" for d in defects_all[:3])
        entry["curve_note"] = (
            f"래스터 격자 자동 검출 잡음(비단조 {span_txt})을 이웃 값 선형 보간으로 평활 — 2026-12 보정. "
            "보정 전 값은 lut_original 에 보존."
        )
    else:
        entry["curve_note"] = None
    films_js[fid] = entry
    film_meta.append(fid)

# 레거시 4종의 사진학 해설·현상액 참고값 (정성 서술: 문헌·현장 통용, 등급 C 표기)
LEGACY_PROSE = {
    "kodak:portra400": dict(
        tone="따뜻한 피부톤과 부드러운 하이라이트. 인물·웨딩의 사실상 표준이며 계조가 넓다.",
        latitude="매우 넓음(–1~+3 EV). 노광 과다에서도 피부톤이 유지된다.",
        push=[(800, 1, "1스톱 증감 — 대비 소폭 상승."), (1600, 2, "2스톱 — 입자가 커지고 그늘이 따뜻해진다.")],
        devs=[("C-41 표준", 400, "표준 경로."), ("C-41 푸시 1", 800, "저조도 대응.")]),
    "kodak:trix400": dict(
        tone="거칠고 단단한 흑백. 계조가 깊고 하이라이트가 잘 버틴다 — 보도·스트리트의 고전.",
        latitude="매우 넓음(–2~+2 EV). 푸시에 강한 대표 필름.",
        push=[(800, 1, "1스톱 증감."), (1600, 2, "2스톱 — 입자 강조, 대비 상승."), (3200, 3, "3스톱 — 표현으로 쓰는 입자.")],
        devs=[("D-76 1+1", 400, "표준. 계조 균형."), ("HC-110 B", 400, "대비 상승."), ("Rodinal 1+50", 400, "입자 강조.")]),
    "ilford:hp5plus": dict(
        tone="관용도 큰 중간 입자 흑백. 그림자 디테일이 살아 있어 실내·역광에 강하다.",
        latitude="매우 넓음(–2~+2 EV). EI 1600까지 무리 없음.",
        push=[(800, 1, "1스톱 증감."), (1600, 2, "2스톱 — 표준적 푸시."), (3200, 3, "3스톱 — 거친 결과.")],
        devs=[("ID-11 1+1", 400, "표준."), ("Microphen stock", 400, "증감 현상."), ("Rodinal 1+50", 400, "입자 강조.")]),
    "fujifilm:velvia50": dict(
        tone="초고채도 슬라이드. 붉은색과 녹색이 강하게 분리되고 하이라이트가 빨리 조인다.",
        latitude="매우 좁음(±0.3 EV). 노광 정밀도가 결과를 결정한다.",
        push=[(100, 1, "1스톱 증감 — 대비·채도 폭발."), (200, 2, "2스톱 — 색 분리 저하.")],
        devs=[("E-6 표준", 50, "표준."), ("E-6 푸 시 1", 100, "대비 강조.")]),
}
for fid, prose in LEGACY_PROSE.items():
    e = films_js[fid]
    e["tone_note"] = prose["tone"]
    e["latitude_note"] = prose["latitude"]
    e["push_table"] = [{"ei": ei, "push_stops": p, "note": note} for ei, p, note in prose["push"]]
    e["developers"] = [{"name": name, "ei": ei, "note": note} for name, ei, note in prose["devs"]]
    e["manufacturer"] = e["name"].split(" ")[0]

# films.js 의 메타 목록(UI 그룹·통계용)
FAMILY_LABEL = {
    "color-negative": "컬러 네거티브 (C-41)",
    "bw": "흑백 (전통·T-입자)",
    "bw-special": "특수 흑백 (적외선)",
    "slide": "슬라이드 (E-6)",
}

# 정렬: 레거시 4종 → 확충 스톡(스펙 선언 순서). UI 기본 선택이 Portra 400 이 되도록.
_legacy_ids = set(DATA["films"].keys())
film_meta.sort(key=lambda i: 0 if i in _legacy_ids else 1)

films_body = f"""\
export const FILMS_SCHEMA = 'cfc.data/2';

/**
 * 필름 스톡 라이브러리 — 레거시 4종(공식 데이터시트 곡선, A/C) + 확충 18종(파라메트릭 근사, C).
 * HP5 Plus 만 비단조 구간 보정됨(curve_repaired, lut_original 보존).
 * 등급은 필드별로 따로 실린다: curve_grade / rms_grade / halation_grade / resolving_grade.
 */
const RAW = {js(films_js)};

/** LUT 을 Float32Array 로 승격하고 나머지는 동결한다(Float32Array 원소는 복사본이라 호출자가 못 바꾼다). */
function hydrate(f) {{
  const out = Object.assign({{}}, f);
  out.lut = f.lut.map((ch) => Float32Array.from(ch));
  if (f.lut_original) out.lut_original = f.lut_original.map((ch) => Float32Array.from(ch));
  return Object.freeze(out);
}}

export const FILMS = Object.freeze(
  Object.fromEntries(Object.entries(RAW).map(([id, f]) => [id, hydrate(f)])),
);

export const FILM_IDS = Object.freeze({js(film_meta)});

export const FILM_LIST = Object.freeze(FILM_IDS.map((id) => FILMS[id]));

/** 계열 — UI 필름 스톡 캐러셀의 그룹. */
export const FILM_FAMILIES = Object.freeze({js([{"id": k, "label": v} for k, v in FAMILY_LABEL.items()])});

/** 확륭 통계 — 화면 상태바·인스펙터 상단에 쓴다. */
export const FILM_STATS = Object.freeze({js({
    "total": len(film_meta),
    "families": len(FAMILY_LABEL),
    "s1_candidates": len([s for s in PARAM_SPECS if s['s1']]),
    "datasheet_curves": len([f for f in films_js.values() if f['curve_grade'] in ('A',)]),
})});

export function getFilm(id) {{
  return FILMS[id] || null;
}}

export function filmsByFamily(family) {{
  return FILM_LIST.filter((f) => f.family === family);
}}

/** 곡선 샘플 — x 는 log10 노출, 반환은 밀도. LUT 선형 보간(레거시 curveAt 과 동일). */
export function curveAt(film, channel, x) {{
  const lut = film.lut[channel];
  const n = lut.length;
  const t = (x - film.x0) / film.lut_dx;
  if (t <= 0) return lut[0];
  if (t >= n - 1) return lut[n - 1];
  const i = t | 0;
  const fr = t - i;
  return lut[i] * (1 - fr) + lut[i + 1] * fr;
}}

/** 필름 계수로 곡선 방향 판정 — 네거티브/흑백은 증가, E-6 슬라이드는 감소. */
export function curveDirection(film) {{
  return film.kind === 'E6' ? 'down' : 'up';
}}
"""
write("films.js", HEAD.format(title="필름 스톡 라이브러리 (레거시 4종 + 확충 18종)"), films_body)

# --------------------------------------------------------------------------- formats
formats = {}
for key, fm in CAM["formats"].items():
    formats[key] = {
        "id": key,
        "label": fm["label"],
        "frame_mm": fm["frame_mm"],
        "aspect": fm["aspect"],
        "coc_mm": fm["coc_mm"],
        "mask": fm["mask"],
        "grade": fm["grade"],
        "source": fm["source"],
        "note": fm["note"],
    }
formats_body = f"""\
export const FORMATS_SCHEMA = 'cfc.data/2';

/** 판형 4종 — 프레임 mm·화면비·허용착란원·마스크. 135 / 6×6 / 6×7 / 4×5. */
export const FORMATS = Object.freeze({js(formats)});

export const FORMAT_IDS = Object.freeze({js(list(formats))});

export function getFormat(id) {{
  return FORMATS[id] || null;
}}

/** 판형 이름으로 화면비와 마스크만 얻는다(오버레이·크롭 계산용). */
export function formatAspect(id) {{
  const f = FORMATS[id];
  return f ? f.aspect : 1.5;
}}

/** 커버리지 서열 — 큰 판형이 뒤(숫자가 큼). */
export const COVERAGE_RANK = Object.freeze({js(CAM["compat"]["coverage_rank"])});
"""
write("formats.js", HEAD.format(title="판형 4종 레지스트리"), formats_body)

# --------------------------------------------------------------------------- cameras
bodies = []
for b in CAM["bodies"]:
    bodies.append({k: b[k] for k in (
        "id", "name", "format", "mount", "fixed_lens_id", "shutter_speeds",
        "shutter_min_s", "weight_g", "grade", "source", "notes",
    )})
cameras_body = f"""\
export const CAMERAS_SCHEMA = 'cfc.data/2';

/** 바디 7종 — 판형·마운트·셔터 단(제조사 공개 사양 2차 문헌, 등급 B). */
export const BODIES = Object.freeze({js({b["id"]: b for b in bodies})});

export const BODY_IDS = Object.freeze({js([b["id"] for b in bodies])});

export const SHUTTER_DEFAULT = {js(CAM["shutter_default"])};

export function getBody(id) {{
  return BODIES[id] || null;
}}

export function bodyList() {{
  return BODY_IDS.map((id) => BODIES[id]);
}}
"""
write("cameras.js", HEAD.format(title="카메라 바디 7종 레지스트리"), cameras_body)

# --------------------------------------------------------------------------- lenses
lenses = []
for l in CAM["lenses"]:
    lenses.append({k: l[k] for k in (
        "id", "name", "focal_mm", "max_aperture", "min_aperture",
        "coverage_format", "mounts", "native_mounts", "grade", "coverage_grade",
        "source", "notes",
    )})
lenses_body = f"""\
export const LENSES_SCHEMA = 'cfc.data/2';

/** 렌즈 6종 — 초점거리·조리개 범위·이미지서클 판형·마운트(화각 B, 이미지서클 C 추정). */
export const LENSES = Object.freeze({js({l["id"]: l for l in lenses})});

export const LENS_IDS = Object.freeze({js([l["id"] for l in lenses])});

/** 조리개 11단 — 렌즈 범위 안에서 스냅한다. */
export const APERTURES = Object.freeze({js(CAM["apertures"])});

export function getLens(id) {{
  return LENSES[id] || null;
}}

export function lensList() {{
  return LENS_IDS.map((id) => LENSES[id]);
}}
"""
write("lenses.js", HEAD.format(title="렌즈 6종 레지스트리"), lenses_body)

# --------------------------------------------------------------------------- processes
processes = {}
for p in CAM["processes"]:
    processes[p["id"]] = {k: p[k] for k in (
        "id", "name", "type", "paper", "contrast", "tone", "grade", "source", "notes",
    )}
processes_body = f"""\
export const PROCESSES_SCHEMA = 'cfc.data/2';

/** 인화 공정 6종 — 대안 인화 캐러셀의 톤(shadow/paper)·대비. 전부 등급 C(문헌 서술 근사). */
export const PROCESSES = Object.freeze({js(processes)});

export const PROCESS_IDS = Object.freeze({js(list(processes))});

export function getProcess(id) {{
  return PROCESSES[id] || null;
}}

export function processList() {{
  return PROCESS_IDS.map((id) => PROCESSES[id]);
}}
"""
write("processes.js", HEAD.format(title="인화 공정 6종 레지스트리"), processes_body)

# --------------------------------------------------------------------------- presets
# 레거시 프리셋은 필름 계수를 중복 보유했다(D-07). v2 는 filmId/processId 참조만 남긴다.
PRESET_PROCESS = {
    "cfs:hasselblad-503cw_zeiss-planar-cf80_kodak-portra400_c41@0.2.0": "ra4",
    "cfs:leica-r5_leica-summicron-r50_kodak-trix400_d76@0.2.0": "silver",
    "cfs:wista-field45_wistar-w150_ilford-hp5plus_id11@0.2.0": "silver",
    "cfs:generic-135_standard50_fujifilm-velvia50_e6@0.2.0": "ra4",
    "cfs:wista-45dx_schneider-symmar-s150_ilford-hp5plus_id11@0.1.0": "silver",
    "cfs:nikon-fm2_nikkor-50f14-ais_fujifilm-velvia50_e6@0.1.0": "ra4",
    "cfs:canon-new-f1_fd-50f14-ssc_kodak-portra400_c41@0.1.0": "ra4",
    "cfs:pentax-67_takumar-105f24_kodak-portra400_c41@0.1.0": "ra4",
    "cfs:mamiya-rb67-pro-s_sekor-c90f38_kodak-trix400_d76@0.1.0": "silver",
    "cfs:rolleiflex-28f_planar-80f28_fujifilm-velvia50_e6@0.1.0": "ra4",
}
nums = ["①", "②", "③", "④", "③′", "④′", "⑤", "⑥", "⑦", "⑧"]

# v2.1: 프리셋이 실제로 조합을 복원하도록 레지스트리 id 를 붙인다(검수 지적: bodyId/lensId/shutter 없음,
# format "120" 은 레지스트리에 없는 어휘). 레지스트리에 같은 기종이 없으면 null 로 두고 rig_note 에 이유를 남긴다.
PRESET_RIG = {
    "cfs:hasselblad-503cw_zeiss-planar-cf80_kodak-portra400_c41@0.2.0": {
        "bodyId": "hasselblad-503cw", "lensId": "lens-distagon50", "shutter": "1/125", "formatId": "6x6",
        "rigNote": "레지스트리에 Planar CF 80mm 가 없어 Distagon 50mm 로 근사했습니다.",
    },
    "cfs:leica-r5_leica-summicron-r50_kodak-trix400_d76@0.2.0": {
        "bodyId": None, "lensId": "lens-50f14", "shutter": "1/125", "formatId": "135",
        "rigNote": "레지스트리에 Leica R5 바디가 없어 바디는 그대로 두고 렌즈·필름·공정만 적용합니다.",
    },
    "cfs:wista-field45_wistar-w150_ilford-hp5plus_id11@0.2.0": {
        "bodyId": "wista-45dx", "lensId": "lens-150f56", "shutter": "1/125", "formatId": "4x5",
        "rigNote": "Wistar 150mm 는 레지스트리의 150mm f/5.6 으로 근사했습니다.",
    },
    "cfs:generic-135_standard50_fujifilm-velvia50_e6@0.2.0": {
        "bodyId": "nikon-fm2", "lensId": "lens-50f14", "shutter": "1/125", "formatId": "135",
        "rigNote": "‘35mm 표준’ 조합은 레지스트리의 Nikon FM2 + 50mm f/1.4 로 구현했습니다.",
    },
    "cfs:wista-45dx_schneider-symmar-s150_ilford-hp5plus_id11@0.1.0": {
        "bodyId": "wista-45dx", "lensId": "lens-150f56", "shutter": "1/125", "formatId": "4x5",
        "rigNote": None,
    },
    "cfs:nikon-fm2_nikkor-50f14-ais_fujifilm-velvia50_e6@0.1.0": {
        "bodyId": "nikon-fm2", "lensId": "lens-50f14", "shutter": "1/125", "formatId": "135",
        "rigNote": None,
    },
    "cfs:canon-new-f1_fd-50f14-ssc_kodak-portra400_c41@0.1.0": {
        "bodyId": "canon-f1", "lensId": "lens-50f14", "shutter": "1/125", "formatId": "135",
        "rigNote": None,
    },
    "cfs:pentax-67_takumar-105f24_kodak-portra400_c41@0.1.0": {
        "bodyId": "pentax-67", "lensId": "lens-105f24", "shutter": "1/125", "formatId": "6x7",
        "rigNote": None,
    },
    "cfs:mamiya-rb67-pro-s_sekor-c90f38_kodak-trix400_d76@0.1.0": {
        "bodyId": "mamiya-rb67-pros", "lensId": "lens-105f24", "shutter": "1/125", "formatId": "6x7",
        "rigNote": "레지스트리에 Sekor 90mm 가 없어 105mm f/2.4 로 근사했습니다(어댑터 조합).",
    },
    "cfs:rolleiflex-28f_planar-80f28_fujifilm-velvia50_e6@0.1.0": {
        "bodyId": "rolleiflex-28f", "lensId": "lens-80f28", "shutter": "1/125", "formatId": "6x6",
        "rigNote": None,
    },
}
presets = []
for idx, p in enumerate(DATA["profiles"]):
    presets.append({
        "index": idx,
        "num": nums[idx],
        "id": p["id"],
        "title": p["title"],
        "short": p["short"],
        "filmId": p["film"],
        "processId": PRESET_PROCESS[p["id"]],
        "format": p["format"],
        "formatId": PRESET_RIG[p["id"]]["formatId"],
        "bodyId": PRESET_RIG[p["id"]]["bodyId"],
        "lensId": PRESET_RIG[p["id"]]["lensId"],
        "shutter": PRESET_RIG[p["id"]]["shutter"],
        "rigNote": PRESET_RIG[p["id"]]["rigNote"],
        "frameW": p["frameW"],
        "frameH": p["frameH"],
        "focal": p["focal"],
        "focal_estimated": p.get("focal_estimated", False),
        "fnum": p["fnum"],
        "fmax": p["fmax"],
        "iso": p["iso"],
        "capture_type": p["capture_type"],
        "evidence": p["evidence"],
        "evidence_scoped": p["evidence_scoped"],
        "unknowns_count": p["unknowns_count"],
        "seeded": p.get("seed", False),
    })
presets_body = f"""\
export const PRESETS_SCHEMA = 'cfc.data/2';

/**
 * v0.2 데이터시트 프리셋 10조합 — 참고 모드.
 * D-07 정규화: 필름 계수는 films.js 를 참조하고, 프리셋은 조합별 기하값만 보유한다.
 */
export const PRESETS = Object.freeze({js(presets)});

export function getPreset(index) {{
  return PRESETS.find((p) => p.index === Number(index)) || PRESETS[0];
}}
"""
write("presets.js", HEAD.format(title="v0.2 데이터시트 프리셋 10조합"), presets_body)

# --------------------------------------------------------------------------- index (loader)
index_body = """\
// layer: data
/**
 * 데이터 계층 진입점 — 스키마 검사와 조회를 한 곳에 모은다.
 * 개별 모듈은 서로를 import 하지 않으므로 순환 참조가 생기지 않는다(DESIGN_v2 §2.2 R1).
 */
export { FILMS, FILM_IDS, FILM_LIST, FILMS_SCHEMA, getFilm, curveAt, curveDirection } from './films.js';
export { FORMATS, FORMAT_IDS, FORMATS_SCHEMA, COVERAGE_RANK, getFormat, formatAspect } from './formats.js';
export { BODIES, BODY_IDS, CAMERAS_SCHEMA, SHUTTER_DEFAULT, getBody, bodyList } from './cameras.js';
export { LENSES, LENS_IDS, LENSES_SCHEMA, APERTURES, getLens, lensList } from './lenses.js';
export { PROCESSES, PROCESS_IDS, PROCESSES_SCHEMA, getProcess, processList } from './processes.js';
export { PRESETS, PRESETS_SCHEMA, getPreset } from './presets.js';

import { FILMS, FILMS_SCHEMA } from './films.js';
import { FORMATS, FORMATS_SCHEMA } from './formats.js';
import { BODIES, CAMERAS_SCHEMA } from './cameras.js';
import { LENSES, LENSES_SCHEMA } from './lenses.js';
import { PROCESSES, PROCESSES_SCHEMA } from './processes.js';
import { PRESETS, PRESETS_SCHEMA } from './presets.js';

export const DATA_SCHEMA = 'cfc.data/2';

/** 스키마 버전 확인 — 로더가 첫 로드에서 한 번 부른다(DESIGN_v2 §3.1). */
export function checkDataSchema() {
  const modules = [
    ['films', FILMS_SCHEMA, Object.keys(FILMS).length],
    ['formats', FORMATS_SCHEMA, Object.keys(FORMATS).length],
    ['cameras', CAMERAS_SCHEMA, Object.keys(BODIES).length],
    ['lenses', LENSES_SCHEMA, Object.keys(LENSES).length],
    ['processes', PROCESSES_SCHEMA, Object.keys(PROCESSES).length],
    ['presets', PRESETS_SCHEMA, PRESETS.length],
  ];
  const problems = [];
  for (const [name, schema, count] of modules) {
    if (schema !== DATA_SCHEMA) problems.push(`${name}: schema ${schema}`);
    if (!count) problems.push(`${name}: empty`);
  }
  return { ok: problems.length === 0, problems };
}

export const DATA = Object.freeze({ FILMS, FORMATS, BODIES, LENSES, PROCESSES, PRESETS });
"""
write("index.js", HEAD.format(title="데이터 계층 진입점 (js/data)"), index_body)

print("films:", list(films_js))
print("HP5 defects:", films_js["ilford:hp5plus"].get("curve_defects"))
