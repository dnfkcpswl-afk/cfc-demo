// layer: data
/**
 * 인화 공정 6종 레지스트리
 *
 * 출처: cfc-demo v0.3.5 `index.html` 의 `script#cfc-data` (커밋 4921e53) — 값 변경 없이 이관.
 * 생성: `tools/gen_data.py` (재생성 가능). 손으로 고치지 말고 생성기의 입력을 고친다.
 * 이 모듈은 다른 계층을 import 하지 않는다(DESIGN_v2 §2.2 R1).
 */

export const PROCESSES_SCHEMA = 'cfc.data/2';

/** 인화 공정 6종 — 대안 인화 캐러셀의 톤(shadow/paper)·대비. 전부 등급 C(문헌 서술 근사). */
export const PROCESSES = Object.freeze({"ra4": {"id": "ra4", "name": "RA-4 컬러 인화", "type": "color", "paper": "RC 광택 인화지(추정)", "contrast": 1.0, "tone": {"shadow": [0.0, 0.0, 0.0], "paper": [1.0, 1.0, 1.0]}, "grade": "C", "source": "인화지 스펙트럼·감마는 공개 데이터 부족 — 표시 정합 캘리브레이션(C)", "notes": "필름 색을 그대로 인화. 컬러 네거티브의 정상 경로."}, "silver": {"id": "silver", "name": "Silver Gelatin 흑백", "type": "mono", "paper": "베릴륨 은염 인화지 · 더스톨 현상(추정)", "contrast": 1.06, "tone": {"shadow": [0.055, 0.05, 0.043], "paper": [0.96, 0.945, 0.91]}, "grade": "C", "source": "인화지 톤은 문헌 서술 기반 근사(C), 지필·현상 로트 실측 U", "notes": "중성+약간 따뜻한 흑백. 음영이 살짝 갈색으로 뜬다."}, "cyanotype": {"id": "cyanotype", "name": "Cyanotype 청사진", "type": "mono", "paper": "시안오타입(구연산철암모늄 + 페리시안화칼륨)", "contrast": 0.92, "tone": {"shadow": [0.043, 0.11, 0.29], "paper": [0.9, 0.935, 0.955]}, "grade": "C", "source": "프러시안 블루 톤은 공정 서술 기반 근사(C), 도포·노광 편차 U", "notes": "짙은 프러시안 블루 → 종이 흰색. 대비가 낮고 하이라이트가 부드럽다."}, "vandyke": {"id": "vandyke", "name": "Vandyke Brown", "type": "mono", "paper": "반다이크 브라운(구연산철암모늄 + 은질산)", "contrast": 1.0, "tone": {"shadow": [0.115, 0.062, 0.028], "paper": [0.93, 0.88, 0.79]}, "grade": "C", "source": "반다이크 프린트 톤은 공정 서술 기반 근사(C). 도포·노광 편차 U.", "notes": "따뜻한 갈색 톤. 하이라이트가 크림색으로 뜨고 그림자가 적갈색."}, "platinum": {"id": "platinum", "name": "Platinum/Palladium", "type": "mono", "paper": "백금·팔라듐 인화지(추정)", "contrast": 1.08, "tone": {"shadow": [0.1, 0.1, 0.105], "paper": [0.95, 0.945, 0.925]}, "grade": "C", "source": "백금 인화 톤은 문헌 서술 기반 근사(C). 금속 비율·지질 실측 U.", "notes": "중성에 가까운 은회색, 긴 계조. 하이라이트가 부드럽다."}, "wetplate": {"id": "wetplate", "name": "Wet Plate", "type": "mono", "paper": "습판 콜로디온(유리/알루미늄)", "contrast": 1.16, "tone": {"shadow": [0.055, 0.065, 0.075], "paper": [0.87, 0.86, 0.83]}, "grade": "C", "source": "콜로디온 톤·에지 결함은 공정 서술 기반 근사(C). 실제 습판 촬영은 이 엔진 범위 밖.", "notes": "차가운 흑갈색, 높은 대비, 가장자리에 물리적 결함이 있는 듯한 톤. 인화가 아니라 판 자체의 룩을 흉내낸 근사."}});

export const PROCESS_IDS = Object.freeze(["ra4", "silver", "cyanotype", "vandyke", "platinum", "wetplate"]);

export function getProcess(id) {
  return PROCESSES[id] || null;
}

export function processList() {
  return PROCESS_IDS.map((id) => PROCESSES[id]);
}
