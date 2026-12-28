/* NCR 결재 흐름 세대 판정 — 단일 정의점 (v10.2 G-⑦)
   배경: `flow_ver === 'v10.1'` 정확일치가 NCRDetail·NCRPrint 두 곳에 독립 중복돼 있었다.
   F영역 회귀 실측(08-22, #44)에서 정상 문서의 flow_ver를 'v10.2'로 바꾸자
   ─ 상세: 「구 흐름 문서」로 재분류 → 5단계 게이트·부서 회람표·종합검토 블록 소실
   ─ 인쇄: 결재란 5칸 → 2칸, 「부적합 코드」 행 소실
   이 재현됐다. 즉 버전을 올리는 순간 정상 문서가 통째로 레거시로 떨어진다.

   그래서 판정 기준을 뒤집는다 — 「새 흐름을 열거」하지 않고 「레거시를 열거」한다.
   레거시 = flow_ver가 'v10.0' 이거나 값이 없는 문서(그 시절 문서는 값 자체가 없다).
   그 외(v10.1 · v10.2 · 앞으로 나올 v10.3 · v11 …)는 전부 새 흐름이다.
   앞으로 버전이 올라가도 이 파일을 고칠 필요가 없다.

   위치: NCRDetail은 NCRPrint를 import하므로(NCRDetail.jsx:4) 판정 함수를 NCRDetail에 두면
   NCRDetail↔NCRPrint 순환 import가 된다 — 이 코드베이스가 fetchPrintSettings에서
   이미 같은 이유로 피한 구조다(NCRPrint.jsx 주석). 그래서 의존이 없는 lib에 둔다.
   기존 호출 관례(`from './NCRDetail'`)를 위해 NCRDetail이 그대로 re-export한다. */

/* 레거시 흐름(v10.0 단선 결재) 문서인가 */
export const isLegacyFlow = (r) => {
    const v = String(r?.flow_ver ?? '').trim();
    return v === '' || v === 'v10.0';
};

/* 새 흐름(v10.1 이후 5단계 결재) 문서인가 */
export const isNewFlow = (r) => !isLegacyFlow(r);

/* ── v10.2 I-① 상태 이름표 (절차서 용어) ──
   차장 요청(08-23): 화면·인쇄물·대장·CSV에 절차서 용어가 보여야 한다.
   그런데 status 문자열은 NCRDetail·NCRPrint·NCRInbox·NCRLedger·NCRCreate 5개 파일에서
   60군데 넘게 === / includes() / switch-case로 비교된다(myTurnV101의 case 문이 대표적).
   저장값을 바꾸면 그 중 하나만 놓쳐도 그 문서는 「내 차례」에서 사라지고 결재 버튼이 영영 안 뜬다.
   → 저장값(status)은 그대로 두고 「보여줄 이름」만 이 표에서 갈아끼운다.
     비교·분기 로직은 저장값을 그대로 쓰므로 한 글자도 건드리지 않는다.

   배지 색상 맵(STATUS_BADGE)의 키도 저장값 그대로 둔다 — 색은 안 바뀌고 라벨만 바뀐다.

   ⚠ 이 표에 없는 값은 입력값을 그대로 돌려준다(폴백).
     새 상태가 생겨도, 레거시 값('발행'·'특채 판단')이 와도 화면이 비지 않는다. */
export const STATUS_LABEL = {
    '회람중': '처리방안-회람중',
    '종합검토': '처리방안-회신완료',
    '특채요청 결재 대기': '처리방안-특채요청결재대기',
    '특채판단': '처리방안-특채판단',
    '특채승인 대기': '처리방안-특채승인대기',
    '최종승인 대기': '처리방안-최종승인대기',
    '처리중': '처리확인',                    // 절차서 5.5.1 「처리확인·부서장 승인」
    '종결승인 대기': '처리확인-종결승인대기'
};

/* 저장값 → 보여줄 이름. 표에 없으면 입력값 그대로(폴백) */
export const statusLabel = (status) => {
    const s = status == null ? '' : String(status);
    return STATUS_LABEL[s] || s;
};

/* 처리방안 구용어는 저장값을 바꾸지 않고 화면·인쇄·CSV에서만 절차서 정본으로 표시한다. */
const LEGACY_DISPOSITION_LABELS = new Set(['반송', '불채용', '반품']);
export const dispositionLabel = (value) => {
    const s = value == null ? '' : String(value);
    return LEGACY_DISPOSITION_LABELS.has(s) ? '불채용(반송)' : s;
};

/* 261217 기술문의 건은 특채승인 전까지 처리방안이 작성자가 고른 잠정값이다(확정 = 특채승인이 덮어씀).
   화면 · 인쇄물 · 현황판 · 대장에서 확정값과 섞지 않는다. */
const PROVISIONAL_STATUSES = ['작성중', '발행승인 대기', '기술문의', '특채판단', '특채승인 대기'];
export const isProvisionalDisp = (r) => !!r?.tech_flag && PROVISIONAL_STATUSES.includes(r?.status || '');
/* 보여 줄 처리방안 — 잠정이면 「(잠정)」, 기술문의 빈칸은 「기술 회신 후 결정」, 그 밖 빈칸은 '' */
export const dispositionShown = (r) => {
    const d = dispositionLabel(r?.disposition);
    if (!isProvisionalDisp(r)) return d;
    return d ? `${d} (잠정)` : '기술 회신 후 결정';
};

/* 261217 상신자 = 지금 상태로 올린 마지막 이력 행. '처분방안 변경'은 상태를 올리지 않는 덧붙임 이력(B-20 수락 · 데이터 정정)이라 뺀다 */
export const lastSubmitRow = (history) => [...(history || [])].reverse().find(h => h.action !== '처분방안 변경');

const blankReview = (roundNo, history, state, plan) => ({
    round_no: roundNo,
    ...(history.length ? { review_rounds: history } : {}),
    /* 이 차수가 검토하는 처리방안 — 차수가 보존(review_rounds)되면 「몇 차가 어느 안에 대한 의견인지」의 근거.
       시작 시점에 찍는 이유: 보존 시점의 report.disposition은 경로마다 이미 바뀌었거나(기술트랙) 아직 안 바뀌어(품질판단) 믿을 수 없다. */
    ...(plan?.disp != null ? { disp: plan.disp } : {}),
    ...(plan?.conc ? { conc: plan.conc } : {}),
    state,
    staff_email: null,
    staff_name: null,
    opinion: null,
    staff_cmt: '',
    staff_at: null,
    head_name: null,
    head_cmt: '',
    head_at: null,
    deputy: false,
    remand_note: ''
});

/* 기존 회신을 부서 row 안에 보존하고 다음 회차만 비운다.
   기술문의 row는 본회람이 아니므로 그대로 둔다. */
export const startNextReviewRound = (reviews, selectedDepartments, allDepartments = [], plan = null) => {
    const src = reviews || {};
    const selected = new Set(selectedDepartments || []);
    const depts = new Set([
        ...Object.keys(src).filter(d => d !== '응용기술팀'),
        ...(allDepartments || []),
        ...selected
    ]);
    const next = {};

    if (src['응용기술팀']) next['응용기술팀'] = src['응용기술팀'];

    depts.forEach(dept => {
        const row = src[dept] || {};
        const history = Array.isArray(row.review_rounds) ? [...row.review_rounds] : [];
        const storedRound = row.round_no;
        const snapshot = { ...row };
        delete snapshot.review_rounds;
        delete snapshot.round_no;
        const hasRound = Object.keys(snapshot).length > 0;
        const roundNo = hasRound ? Number(storedRound || 1) : 0;
        if (hasRound) history.push({ round_no: roundNo, ...snapshot });
        next[dept] = blankReview(roundNo + 1, history, selected.has(dept) ? 'wait' : 'skip', plan);
    });

    return next;
};

/* 지난 회람 차수가 검토한 처리방안 이름.
   차수 시작 때 찍은 disp가 없으면(작성 화면이 만드는 1차 · 이 기능 전 문서) 문서의 첫 처리방안으로 폴백 —
   disposition_prev가 있으면 그것(값이 ''여도 「미정」), 없으면 disposition. */
export const reviewedDispLabel = (row, report) => {
    const stamped = row?.disp !== undefined && row?.disp !== null;
    const prev = report?.disposition_prev;
    const disp = stamped ? row.disp : (prev !== undefined && prev !== null ? prev : report?.disposition);
    const label = dispositionLabel(disp) || '미정';
    return stamped && row.conc ? `${label} · ${row.conc}` : label;
};

/* 품질비용 줄 합계 — 회수(recovery: 업체 감액·청구로 돌려받는 돈)는 비용이 아니므로 따로 센다 */
export const costTotals = (items) => (items || []).reduce((t, c) => {
    const n = Number(String(c?.amount ?? '').replace(/[^0-9]/g, '')) || 0;
    if (c?.recovery) t.recovery += n; else t.cost += n;
    return t;
}, { cost: 0, recovery: 0 });
/* 저장된 비용 줄 → 입력칸 줄(금액은 글자). 회수 표시를 버리면 회수가 비용으로 둔갑한다(부서 재회신 결함) */
export const costRowsForEdit = (items) => (items || []).map(c => ({ label: c?.label || '', amount: String(c?.amount ?? ''), ...(c?.recovery ? { recovery: true } : {}) }));

/* 최종반려 때 최신 보존 회차의 처리방안 요청을 다시 미해결로 연다. */
export const reopenLatestDispositionRequests = (reviews) => {
    const next = { ...(reviews || {}) };
    let count = 0;

    Object.entries(next).forEach(([dept, row]) => {
        if (dept === '응용기술팀' || row?.disp_req) return;
        const history = Array.isArray(row?.review_rounds) ? row.review_rounds : [];
        const archived = [...history].reverse().find(x => x?.disp_req?.resolved);
        if (!archived) return;
        const request = { ...archived.disp_req };
        delete request.resolved;
        delete request.resolved_by;
        delete request.resolved_at;
        next[dept] = { ...row, disp_req: request };
        count += 1;
    });

    return { reviews: next, count };
};

/* 261223 긴급회의 — 「특채 판단 승인」이 응용기술팀 반려 건에서도 「그 방법이 승인됐다」로 읽혀 가공 지시로 이어졌다(NCR 26-079).
   저장값(action · comment)은 그대로 두고 화면에 보여 줄 말만 바꾼다. */
export const judgeText = (plan) => (plan?.kind === 'special' ? `특채${plan.conc ? `(${concessionTypeLabel(plan.conc)})` : ''} 진행` : `${dispositionLabel(plan?.disp) || '처리방안'} 진행`);
/* 기술검토를 다시 맡기면 응용기술팀 칸만 비워지고 tech_reply는 옛 회신이 남는다 → 새 회신이 확정될 때까지 옛 회신으로 판정하지 않는다 */
export const techSettled = (report) => !!report?.tech_reply && !['wait', 'staffDone'].includes(report.reviews?.['응용기술팀']?.state);
export const techRejected = (report) => techSettled(report) && report.reviews?.['응용기술팀']?.opinion === 'reject';
/* 지금 판단안 — 유형 없이 상신된 옛 문서는 승인 때 고른 유형(concession_type)으로 채운다 */
const planOf = (report) => (report?.judge_plan ? { ...report.judge_plan, conc: report.judge_plan.conc || report.concession_type } : null);
/* 지금도 유효한 결정인지 — 이력 제목 · 체크 · 맨 위 상자가 모두 이 기준 하나를 쓴다.
   ① 뒤에 문서를 되돌리거나(회수 · 품질반려 · 발행요청) 다시 판단한(특채판단 상신 · 특채요청 채택) 이력이 있으면 옛 결정이다.
   ② 품질 결정(특채승인)은 정한 처리방안이 지금 문서의 처리방안과 같을 때만 유효하다 — 최종반려는 처리방안을 원래대로 돌릴 때도, 그대로 둘 때도 있다.
   ③ 특채 요청 판단은 최종반려가 그 요청을 다시 열고, 새 상신 · 처분방안 변경이 덮는다. */
const isLive = (rows, h, report) => {
    const later = rows.slice(rows.indexOf(h) + 1);
    if (later.some(x => /^(회수|품질반려|발행요청|특채판단 상신|특채요청 채택)/.test(x.action))) return false;
    if (h.action === '특채승인') return !report?.judge_plan?.disp || report.judge_plan.disp === report.disposition;
    return !later.some(x => /^(최종반려|특채요청 검토 상신|처분방안 변경)$/.test(x.action));
};
export const actionLabel = (h, report, rows = [h]) => {
    if (h?.action === '특채승인') return isLive(rows, h, report) ? `품질 결정 · ${judgeText(planOf(report))}` : '이전 품질 결정';
    /* 기술회신이 여러 번이면 지금 회신(tech_reply 시각 이후)에만 결과를 붙인다 */
    if (h?.action === '기술회신' && techRejected(report) && h.at >= report.tech_reply.at) return '기술회신 · 반려';
    return h?.action;
};
export const actionComment = (h) => String(h?.comment || '').replace('특채 판단 승인 — 본회람 발사', '이 결정으로 부서 회람 시작');
/* 이력 왼쪽 점의 표시 — no 반려 · ask 재질의 · ok 품질 결정. past = 이미 다시 올리거나 다시 회신해 끝난 일(회색) */
export const historyMark = (rows, i, report) => {
    const h = rows[i], later = rows.slice(i + 1), a = h?.action || '';
    const redone = (dept, re = /^(회수|품질반려|발행요청)$/) => later.some(x => re.test(x.action) || (x.action === '회람회신' && x.actor_company === dept));
    if (/반려/.test(a)) return { kind: 'no', past: later.length > 0 };                       // 문서를 되돌린 반려는 뒤 이력이 있으면 다시 진행된 것
    /* 기술 반려는 다시 회신하거나 회수할 때까지 살아 있다 — 발행반려 뒤 재발행은 옛 기술 회신을 그대로 쓴다 */
    if (/^\[기술 검토·반려 의견\]/.test(h?.comment || '')) return { kind: 'no', past: redone(h.actor_company, /^회수$/) };
    if (/검토·반려 의견\]/.test(h?.comment || '')) return { kind: 'no', past: redone(h.actor_company) };
    if (actionLabel(h, report) === '기술회신 · 반려') return { kind: 'no', past: false };
    if (a === '특채요청 승인불가') return { kind: 'no', past: !isLive(rows, h, report) };
    if (a === '재질의') return { kind: 'ask', past: redone(/재질의 → ([^\]]+)\]/.exec(h.comment || '')?.[1]) };
    /* 「채택·기술검토」는 결정이 아니라 기술검토를 시작한 것이라 체크를 붙이지 않는다 */
    if (/^(특채승인|특채요청 채택·품질판단)$/.test(a) && isLive(rows, h, report)) return { kind: 'ok', past: false };
    return null;
};

/* 특채 요청서(첨부#5)를 올린 이력 줄 — 파일은 회람회신 직전에 저장되므로, 올린 사람의 바로 다음 「회람회신」이 그 줄이다(261228 부장님 제안) */
export const requestDocsOf = (rows, h, docs) => docs.filter(a => rows.find(x => x.action === '회람회신' && x.actor_name === a.by && x.at >= a.at) === h);

/* 회람 받는 부서가 맨 위에서 먼저 볼 「앞에서 결정된 내용」 — 응용기술팀 회신과 그 뒤 품질 결정(회수 · 재발행 전 것은 뺀다) */
export const priorDecisions = (report, history) => {
    const out = [];
    const tech = report?.reviews?.['응용기술팀'];
    if (techSettled(report)) out.push({ dept: '응용기술팀', verdict: techRejected(report) ? '반려' : tech?.opinion === 'approve' ? '승인 의견' : '회신', no: techRejected(report), text: report.tech_reply.summary, by: tech?.head_name || tech?.staff_name || '', at: report.tech_reply.at });
    const rows = Array.isArray(history) ? history : [];
    const q = rows.filter(h => /^(특채승인|특채요청 (채택|승인불가))/.test(h.action) && isLive(rows, h, report)).pop();
    if (q) {
        const verdict = q.action === '특채승인' ? judgeText(planOf(report))
            : q.action === '특채요청 채택·품질판단' ? judgeText({ kind: 'special', conc: report.concession_type })
            : q.action === '특채요청 채택·기술검토' ? '특채 요청 채택 — 기술검토 뒤 결정' : '특채 요청 불가 — 원래 처리방안대로';
        out.push({ dept: '품질보증부', verdict, no: q.action === '특채요청 승인불가', text: q.action === '특채승인' ? (report.judge_plan?.note || '') : String(q.comment || '').replace(/^\[특채 유형: [^\]]*\]\s*/, ''), by: q.actor_name, at: q.at });
    }
    return out;
};

const SPECIAL_REQUEST_DECISIONS = new Set([
    '특채요청 채택·기술검토',
    '특채요청 채택·품질판단',
    '특채요청 승인불가',
    '특채요청 반려·담당자 재검토',
    '특채요청 반려·요청부서 보완'
]);

/* 마지막 담당자 상신 뒤의 결재만 같은 회차 결재로 본다. */
export const latestSpecialRequestApprovalCycle = (history) => {
    const rows = Array.isArray(history) ? history : [];
    let submitIndex = -1;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i]?.action === '특채요청 검토 상신') { submitIndex = i; break; }
    }
    if (submitIndex < 0) return { submit: null, decision: null };
    let decision = null;
    for (let i = rows.length - 1; i > submitIndex; i -= 1) {
        if (SPECIAL_REQUEST_DECISIONS.has(rows[i]?.action)) { decision = rows[i]; break; }
    }
    return { submit: rows[submitIndex], decision };
};

/* 비관리 사용자에게 /users 목록이 비어도 기존 회람 부서를 잃지 않는다. */
export const reviewDepartmentOptions = (reviews, knownDepartments = []) => [...new Set([
    ...(knownDepartments || []),
    ...Object.keys(reviews || {}).filter(dept => dept !== '응용기술팀')
])].sort();

export const activeReviewDepartments = (reviews, options) => (options || [])
    .filter(dept => reviews?.[dept] && reviews[dept].state !== 'skip');

/* 저장값은 유지하고 사용자에게 보이는 특채 하위유형만 구분한다. */
export const concessionTypeLabel = (value) => value === '수리' ? '특채-수리' : (value || '');

/* 073 — 회수: 회람 부서 지정(대상·제외)은 남기고 회신·결재 기록은 비운다.
   작성 화면 임시저장(buildReviews)과 같은 모양이라 이어쓰기가 부서 지정을 그대로 복원한다(기본 3부서로 덮지 않음 — 069 W3-D3).
   담당자 칸은 그 부서의 마지막 기록 — 회신이 있었으면 회신자(회신 때 덮어씀). 처음 지정자는 따로 보관하지 않음 · 이어쓰기에서 확인·변경.
   기술트랙은 본회람을 특채판단 때 정하므로 빈 객체(작성 화면 buildReviews와 같음). */
export const recallReviews = (report) => (report?.tech_flag ? {} : Object.fromEntries(
    Object.entries(report?.reviews || {}).map(([dept, row]) => [dept, {
        state: row?.state === 'skip' ? 'skip' : 'wait',
        staff_email: row?.staff_email || null,
        staff_name: row?.staff_name || null,
        opinion: null, staff_cmt: '', staff_at: null,
        head_name: null, head_cmt: '', head_at: null,
        deputy: false, remand_note: ''
    }])
));

/* 현상태 무효(12-04 · NCR 26-079) — 회수 없이 무효 상신할 수 있는 상태.
   회수는 기술 회신·회람 회신을 지우므로, 회람 중인 문서는 지금 모습 그대로 무효로 남길 수 있게 한다. */
export const VOIDABLE_STATUSES = ['작성중', '회람중'];
/* 무효 반려 때 돌아갈 상태 = 상신 때 적어 둔 상태(void_req.from). 이 기능 전 상신(from 없음)은 종전대로 작성중 */
export const voidReturnStatus = (report) => (VOIDABLE_STATUSES.includes(report?.void_req?.from) ? report.void_req.from : '작성중');
/* 진행 중에 무효가 된 문서 — 회신이 남아 있으므로 인쇄물이 2~5번 칸·별지를 그대로 찍는다 */
export const voidKeepsBody = (report) => report?.status === '무효' && voidReturnStatus(report) !== '작성중';

/* 261224 부적합 코드 「기타」 — 번호(A99 등)가 아니라 코드표 이름이 「기타」로 시작하는지로 본다(번호를 옮기기 전 · 후 같은 화면) */
export const isEtcCode = (codes, code) => /^기타/.test(codes?.[code] || '');
/* 이 말만 적으면 유형을 알 수 없다(과거 기타 198건 중 113건이 「가공 부적합」류) */
const VAGUE_ETC = /주물|가공|조립|기타|부적합|불량|이상|발생|및|[\s()·,./~-]/g;
/* 발행승인 요청 때의 부적합 코드 검사 — 통과면 null. 코드표를 못 읽었거나 표에 없는 코드는 통과시키지 않는다 */
export const codeError = (codes, code, etc) => {
    if (!Object.keys(codes || {}).length) return '부적합 코드표를 불러오지 못했습니다 — 새로고침(F5) 후 다시 시도해 주세요.';
    if (!code) return '부적합 코드를 선택하세요.';
    if (!codes[code]) return `부적합 코드 ${code}은(는) 지금 코드표에 없습니다 — 다시 선택해 주세요.`;
    if (!isEtcCode(codes, code)) return null;
    const t = String(etc || '').trim();
    if (t.length < 2 || t.length > 30) return '기타 내용을 2~30자로 입력하세요 — 어떤 불량인지(예: 버(BURR) 남음).';
    if (!t.replace(VAGUE_ETC, '')) return `기타 내용 「${t}」만으로는 어떤 불량인지 알 수 없습니다 — 예: 버(BURR) 남음.`;
    return null;
};
