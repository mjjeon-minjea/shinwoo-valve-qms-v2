/* 부적합 현황판 R3 — 실제 부적합 문서(ncr_reports + 결재 이력 ncr_approvals)를 현황판 행 모양으로 바꾸고,
   주간 보고 「원본 같이 인쇄」 묶음(발생 · 진행 중 · 종결)을 고른다. 집계는 ncrDashboardDummy.js 의 summarize 를 그대로 쓴다.
   QMS 에 칸이 없는 항목(생산부 특채 공수 · 재평가 · 페널티 · 시정조치 회신 상태)은 null 로 두고 지어내지 않는다. */
import { dispositionLabel, isProvisionalDisp } from '../lib/ncrFlow.js';

const kstDay = (iso) => (iso ? new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) : '');
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

/* 지금 차례인 부서 — 상태별 담당(myTurnV101 과 같은 갈래를 부서 이름으로만) */
const QA_TURN = ['발행승인 대기', '특채판단', '특채 판단', '종합검토', '특채요청 결재 대기', '특채승인 대기', '최종승인 대기', '처리중', '종결승인 대기', '무효승인 대기'];
const turnDept = (r) => {
    if (r.status === '회람중') return Object.entries(r.reviews || {}).filter(([, v]) => ['wait', 'staffDone'].includes(v?.state)).map(([k]) => k).join('·') || '품질보증부';
    if (r.status === '기술문의') return '응용기술팀';
    if (QA_TURN.includes(r.status)) return '품질보증부';
    if (r.status === '발행') return r.dept || '';          // 구 흐름: 발행 → 해당 부서 승인
    return r.author_company || '';                         // 작성중 · 반려 → 작성자
};

/* 진행 중 단계의 순서(현황판 「지금 진행 중인 문서」 칸) — 실제 문서에 있는 상태만 이 순서로 보인다 */
export const FLOW_ORDER = ['작성중', '반려', '발행승인 대기', '발행', '기술문의', '특채판단', '특채 판단', '회람중', '종합검토', '특채요청 결재 대기', '특채승인 대기', '최종승인 대기', '처리중', '종결승인 대기', '무효승인 대기'];

/* 문서 한 건 → 현황판 행. hist = 그 문서의 결재 이력(시각순), codes = 부적합 코드표 */
export const toDashRow = (r, hist, codes, today) => {
    const last = hist[hist.length - 1];
    const finished = r.status === '종결' || r.status === '무효';
    /* 끝난 날 = 종결승인(구 흐름은 승인 · 무효는 무효승인) 기록의 날, 없으면 마지막 결재 기록의 날 */
    const doneRec = [...hist].reverse().find(h => ['종결승인', '승인', '무효승인', '무효'].includes(h.action)) || last;
    const done = finished ? (kstDay(doneRec?.at) || kstDay(r.closed?.at)) : '';
    /* 발생일이 비면 문서 작성일(date → created_at)로 센다 */
    const occur = r.occur_date || r.date || kstDay(r.created_at);
    const d = dispositionLabel(r.disposition);
    const cost = r.closed ? Number(r.closed.cost_total || 0) : r.cost_stage1 ? Number(r.cost_stage1.total || 0) : null;
    return {
        id: r.id, ncr_no: r.ncr_no, occur_date: occur, occur_guess: !r.occur_date,
        supplier: r.supplier || '(업체 미기재)', item_name: r.item_name || '',
        defect: r.code ? (codes?.[r.code] ? `${r.code} ${codes[r.code]}` : r.code) : '유형 미기재',
        source: r.found_place || '발견장소 미기재',
        disposition: isProvisionalDisp(r) || !d ? '확정 전' : d.startsWith('특채') ? '특채' : d,   // 261217 기술문의 잠정값 · 빈칸은 특채로 세지 않는다
        qty_defect: Number(r.qty_defect) || 0,
        hours: null,                                        // 생산부 특채 공수 — 입력하는 칸 없음
        cost_total: cost,
        car: r.closed?.car === '유' ? (r.closed.car_no || '발행') : null,   // 종결 때 적는 시정조치 요구서 유무 · 번호
        status: r.status, void: r.status === '무효', done_date: done,
        lead_days: r.status === '종결' && done ? days(occur, done) : null,
        stage_days: finished ? null : days(kstDay(last?.at || r.created_at) || today, today),
        stage_dept: finished ? null : turnDept(r),
        report: r,
    };
};

/* 보고 묶음 — p = periodOf(...) 의 기간. 진행 중인 기간이면 오늘까지.
   발생 = 발생일이 기간 안 · 진행 중 = 기간 끝날 기준 아직 안 끝남(이전 발생 포함) · 종결 = 종결일이 기간 안. 무효 문서는 넣지 않는다 */
export const bundlesOf = (rows, p, today) => {
    const end = p.current ? today : p.end;
    const live = rows.filter(r => !r.void);
    return {
        end,
        occurred: live.filter(r => r.occur_date >= p.start && r.occur_date <= end),
        open: live.filter(r => r.occur_date <= end && !(r.done_date && r.done_date <= end)),
        closed: live.filter(r => r.status === '종결' && r.done_date >= p.start && r.done_date <= end),
    };
};

/* 고른 묶음을 이어 붙여 원본 순서를 매긴다 — 겹치는 문서는 처음 나온 자리에 한 번만 */
export const originalOrder = (b, pick) => {
    const seen = new Map();
    for (const k of ['occurred', 'open', 'closed']) if (pick[k]) for (const r of b[k]) if (!seen.has(r.id)) seen.set(r.id, seen.size + 1);
    return seen;   // id → 몇 번째 원본(1부터)
};
