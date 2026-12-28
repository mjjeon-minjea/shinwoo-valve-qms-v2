import { useState, useEffect, useRef } from 'react';
import { X, Check, ChevronLeft, ChevronRight, CheckCircle2, XCircle, Printer, Undo2, Stamp, FlaskConical, Users, ClipboardCheck, Ban, Coins, Plus, Trash2, File as FileIcon } from 'lucide-react';
import { api, supabase } from '../lib/api';
import { actionComment, actionLabel, activeReviewDepartments, concessionTypeLabel, costRowsForEdit, costTotals, dispositionLabel, dispositionShown, historyMark, isLegacyFlow, isProvisionalDisp, isNewFlow, judgeText, lastSubmitRow, priorDecisions, recallReviews, reopenLatestDispositionRequests, requestDocsOf, reviewDepartmentOptions, reviewedDispLabel, startNextReviewRound, statusLabel, techRejected, techSettled, VOIDABLE_STATUSES, voidReturnStatus } from '../lib/ncrFlow';
import { roleOf, canApprove, techApprovalDecision, myTurnV101, filterNcrCandidates } from '../lib/ncrRoles';
import { notifyNcrTurn } from '../lib/ncrNotify';
import { loadReplyDraft, saveReplyDraft, clearReplyDrafts } from '../lib/ncrReplyDraft';
/* v10.2 H-③ 처리확인 증빙 첨부 — 작성화면과 「같은 규칙」(1280px 축소 · 비이미지 5MB)을 쓰려고
   lib/attach.jsx의 공용 함수를 그대로 가져다 쓴다(NCRCreate에 있던 것을 lib로 옮긴 것). */
import { ATT_CAT, processAnyFile, isImageAtt, isPdfAtt, useCapturePaste, PasteZone, attUrl, uploadAtt, withAttUrls } from '../lib/attach.jsx';
import NCRPrint, { fmtDT } from './NCRPrint';
import { F } from './ncrSkinForm';

/* v10.2 G-⑦ — 흐름 세대 판정은 lib/ncrFlow.js 한 곳에만 있다(중복 정의 금지).
   기존 호출부 관례(NCRInbox·NCRLedger·Dashboard가 './NCRDetail'에서 가져오는 형태)를 위해 여기서 re-export한다. */
export { isLegacyFlow, isNewFlow, statusLabel };

/* NCR 상세·결재 모달 — v10.1 정통 복원 (플랜 039)
   v9.3 결재 골격 이식: 발행승인 → [기술문의 → 특채판단 → 특채승인] → 부서회람(담당 의견 → 부서장 결재)
                        → 종합검토 → 최종승인 → 처리중(완료확인·품질비용·CAR) → 종결승인 → 종결 / 무효(상신→승인 2단)
   레거시(flow_ver v10.0) 문서는 구 게이트(canApprove 단선 결재) 그대로 열람·처리 — 새 흐름 강제 금지
   규약: qms-dev-tools/V10.1_규약.md · 사양 원본: v9.3 (audit/D_v9.2-9.3.md) */

/* I-① 상태 이름표: 이 맵의 키는 「저장값」 그대로다 — 색은 안 바뀐다.
   화면에 찍는 글자만 statusLabel()로 갈아끼운다(lib/ncrFlow.js).
   ACTION_DOT의 키는 status가 아니라 「이력 액션명」이라 이름표와 무관하다 — 건드리지 않는다. */
const STATUS_BADGE = {
    '작성중': F.pillNeu,
    '발행승인 대기': F.pillNeu,
    '기술문의': F.pillNeu,
    '특채판단': F.pillNeu,
    '특채승인 대기': F.pillNeu,
    '특채요청 결재 대기': F.pillNeu,
    '회람중': F.pillWarn,
    '종합검토': F.pillNeu,
    '최종승인 대기': F.pillNeu,
    '처리중': F.pillNeu,
    '종결승인 대기': F.pillNeu,
    '종결': F.pillPos,
    '무효승인 대기': F.pillNeu,
    '무효': F.pillMuted,
    /* 레거시 v10.0 */
    '발행': F.pillNeu,
    '특채 판단': F.pillNeu,
    '반려': F.pillNeg
};

const ACTION_DOT = {
    '발행요청': F.dot, '발행승인': F.dotKey, '발행반려': F.dotNeg,
    '기술회신': F.dot, '특채판단 상신': F.dot, '특채승인': F.dotKey, '특채반려': F.dotNeg,
    '회람회신': F.dot, '부서승인': F.dotKey, '부서내 재검토': F.dot, '품질반려': F.dotNeg,
    '재질의': F.dot, '종합검토 상신': F.dot, '최종승인': F.dotPos, '최종반려': F.dotNeg,
    '처분방안 변경': F.dot, '요청 반송': F.dot,
    '특채요청 검토 상신': F.dot, '특채요청 채택·기술검토': F.dot,
    '특채요청 채택·품질판단': F.dot, '특채요청 승인불가': F.dot,
    '특채요청 반려·담당자 재검토': F.dotNeg, '특채요청 반려·요청부서 보완': F.dotNeg,
    '완료확인': F.dot, '종결승인': F.dotPos, '종결반려': F.dotNeg,
    '회수': F.dot, '무효상신': F.dot, '무효승인': F.dotKey, '무효반려': F.dotNeg, '무효': F.dot,
    /* 레거시 */
    '발행': F.dot, '승인': F.dotPos, '재발행': F.dot,
    '특채 상신': F.dot, '특채 승인': F.dotPos, '특채 불가': F.dotNeg
};

/* 261223 이력에서 먼저 봐야 할 줄의 점 — 반려 · 재질의 · 품질 결정(끝난 일은 회색) */
const HISTORY_MARK = {
    no: { Icon: X, cls: 'bg-[#be123c] text-white', label: '반려' },
    ask: { Icon: Undo2, cls: 'bg-[#0369a1] text-white', label: '재질의' },
    ok: { Icon: Check, cls: 'bg-[#0f172a] text-white', label: '품질 결정' }
};

/* ── 설정 로드 ──
   결재 권한(allow_deputy)은 「명시적으로 true일 때만 허용」한다.
   C영역 회귀 재검증 실측(08-22): 로딩 중은 막았는데 ①조회 실패 ②approval 행 부재 두 경로에서
   폴백이 true라 allow_deputy=false를 우회해 차장이 부서장 결재를 완주했다.
   권한은 「모르면 막는다」가 맞다 — 반면 dispositions·codes 같은 표시용 값은
   폴백을 그대로 써야 화면이 비지 않으므로 둘을 분리한다.
   loaded/approval_row는 화면에 「설정을 못 읽었다」를 드러내기 위한 진단 플래그다(조용한 마비 방지). */
const SETTINGS_FALLBACK = {
    routing: { default_depts: ['생산부'], reply_hours: 24 }, codes: {},
    dispositions: ['재작업', '폐기', '불채용(반송)', '특채(Concession)'],
    concession_types: ['현상태 사용', '수리', '재등급 부여', '관련부품 수정']
};
export const fetchNcrSettings = async () => {
    try {
        const res = await api.fetch('/ncr_settings');
        const rows = (await res.json()) || [];
        if (!Array.isArray(rows)) throw new Error('ncr_settings 응답이 배열이 아닙니다');
        const by = {}; rows.forEach(r => { by[r.id] = r; });
        return {
            loaded: true,
            approval_row: !!by.approval,
            allow_deputy: by.approval?.allow_deputy === true,
            routing: by.routing || { default_depts: ['생산부'], reply_hours: 24 },
            codes: by.codes?.map || {},
            dispositions: [...new Set((by.dispositions?.list || ['재작업', '폐기', '불채용(반송)', '특채(Concession)']).map(dispositionLabel))],
            concession_types: by.dispositions?.concession_types || ['현상태 사용', '수리', '재등급 부여', '관련부품 수정']
        };
    } catch {
        return { loaded: false, approval_row: false, allow_deputy: false, ...SETTINGS_FALLBACK };
    }
};

/* ── 역할 판정 ──
   판정 정본은 src/lib/ncrRoles.js 한 곳이다(스테이징 staging@4553aa5과 동일 원문).
   과거 이 자리에 있던 직급(rank) 문자열 비교는 두 가지로 깨져 제거했다.
     ① 부서장이 '부장'이 아닌 경우(최용석 이사·황사빈 이사) 결재자가 사라짐
     ② 실무자가 '차장'인 경우(정준길) 결재자로 오인됨
   기존 import 호환을 위해 여기서 그대로 재export 한다. */
export { roleOf, canApprove, myTurnV101 };

/* 내 차례 판정(myTurnV101)은 서버 알림(api/ncr-notify.js)도 같은 규칙을 쓰도록 lib/ncrRoles.js 로 옮겼다(261015) — 위 export 로 기존 import 호환 */

/* 되돌림 표기 — 「부서장 재검토 지시」(부서 내·품질 미경유)와 「품질 반송」(특채요청 심사 결과)은
   담당자가 취해야 할 조치가 다르다. 접두어로 구분해 라벨을 분리한다(실측 결함 260829). */
/* 처분방안 변경 여부는 disposition_prev의 참·거짓이 아니라 「값이 있는가」로 본다.
   실측 결함(260829, 예림 독립검토): 처리방안 미정('')인 문서가 특채로 바뀌면 disposition_prev=''가 되는데,
   ''는 거짓값이라 최종반려해도 원복이 안 되고 요청만 다시 열려 상태가 어긋났다.
   개발웹 25건 중 미정 문서가 11건이라 실제로 자주 닿는 경로다. */
const hasDispChange = (r) => r?.disposition_prev !== null && r?.disposition_prev !== undefined;
const dispPrevLabel = (r) => dispositionLabel(r?.disposition_prev) || '미정';
const QA_REMAND = '[품질 반송]';
const remandLabel = (note) => String(note || '').startsWith(QA_REMAND) ? '품질 반송' : '부서장 재검토 지시';
const remandBody = (note) => String(note || '').replace(QA_REMAND, '').trim();
const nowIso = () => new Date().toISOString();
const fmtWon = (n) => '₩' + Number(n || 0).toLocaleString();

/* ── B-20 처분방안 변경 (안 쓰는 처리끼리만) ──
   폐기 ↔ 불채용(반송)만 허용한다. 둘 다 「물건을 안 쓰는」 처리라 변경해도 위험이 늘지 않는다.
   수리·현상태 사용 등 「쓰는 처리」로는 기술 검토가 선행되어야 하므로 기존대로 회수 → 특채 트랙. */
const UNUSED_DISPS = ['폐기', '불채용(반송)'];
const CONCESSION = '특채(Concession)';
/* 261218 특채요청 부서장 5갈래 — [키, 이름, 설명, 확인 상자에 보일 「다음 차례」] */
const REQ_DECISIONS = [
    ['tech', '채택 · 기술검토 필요', '응용기술팀 기술문의 후 기존 특채판단 경로', '문서가 응용기술팀으로 넘어가 기술검토를 받습니다.'],
    ['quality', '채택 · 품질 판단', '담당자 유형을 확정하고 2차 회람', '기술검토 없이 특채로 정하고, 부서 회람을 한 번 더 돌립니다.'],
    ['deny', '승인불가 · 원안 유지', '원 처리방안으로 종합검토 계속', '특채요청을 받아들이지 않고, 원래 처리방안대로 종합검토를 계속합니다.'],
    ['qa_rework', '반려 · 담당자 재검토', '품질보증부 내부 검토로 복귀', '품질보증부 담당자에게 되돌려 다시 검토하게 합니다.'],
    ['request_rework', '반려 · 요청 부서 보완', '요청 부서가 새 933-16을 첨부해 재회신', '요청 부서로 되돌려 특채 요청서(933-16)를 다시 받습니다.']
];
/* 특채 전환(차장 확정 260829) — 회수·재발행 없이 같은 문서에 이력으로 남긴다.
   위험이 큰 「쓰는 처리」이므로 안전장치를 둘로 둔다.
     ① 수락 시 특채 유형을 반드시 고른다 (절차서 5.3.4·5.3.7)
     ② 수락한 문서는 기존 흐름대로 최종승인 대기로 올라가 품질부서장 결재를 받는다
   마련 주체는 트랙과 무관하게 품질보증부다(disposition_by는 바뀌지 않는다). */
const dispChangeTargets = (cur) => {
    const t = UNUSED_DISPS.includes(cur) ? UNUSED_DISPS.filter(d => d !== cur) : [];
    if (cur !== CONCESSION) t.push(CONCESSION);
    return t;
};

/* ── B-21 품질비용 공통 검증(1차·2차 공용) ──
   기존 doCloseSubmit의 금액 검증 3종을 함수로 분리해 회람 검토 회신·종합검토·완료확인이 모두 같은 규칙을 쓴다. */
/* ── 금액 입력 정제 (차장 확정 08-22) ──
   금액칸 4곳(회람 검토 회신 · 종합검토 1차 · 완료확인 2차 · 1차 수정칸)이 같은 규칙을 쓴다.
   타이핑은 물론 「붙여넣기」까지 한 규칙으로 처리하는 것이 요점 —
   전에는 숫자가 아닌 글자만 지우고 나머지를 이어붙여 `1234.56` → `123456`(100배)이 됐다.
     ① 앞뒤 공백 · ₩ · + 제거, 끝의 「원」 제거   ② 천단위 쉼표 제거(붙여넣기 편의는 유지)
     ③ 맨 앞부터 연속된 숫자만 취함(첫 비숫자에서 중단)  ④ 선행 0 제거(전체가 0이면 "0" 유지)
     ⑤ 9자리 절삭 — 최대 999,999,999원              ⑥ 표시용 쉼표는 fmtAmt가 붙인다 */
const MAX_AMOUNT_DIGITS = 9;
const MAX_AMOUNT_TOTAL = 999999999;                        // 합계 상한 — 실무 최대 실적 5천만원의 20배 여유(차장 확인 08-22)
const MAX_AMOUNT_LABEL = '999,999,999';
const sanitizeAmount = (raw) => {
    const src = String(raw ?? '');
    let s = src.trim().replace(/^[₩\\+]+/, '').replace(/\s*원\s*$/, '').trim().replace(/,/g, '');
    let digits = (s.match(/^\d*/) || [''])[0];
    const cut = digits.length < s.length;                    // 숫자 뒤에 다른 글자가 있었다 = 잘렸다
    digits = digits.replace(/^0+(?=\d)/, '');                // 000123 → 123
    const over = digits.length > MAX_AMOUNT_DIGITS;
    if (over) digits = digits.slice(0, MAX_AMOUNT_DIGITS);
    const note = over ? `최대 ${MAX_AMOUNT_LABEL}원까지 입력할 수 있습니다.`
        : (cut && src.trim() ? '숫자만 입력됩니다 — 입력값의 숫자 앞부분만 반영했습니다.' : '');
    return { digits, note };
};
const fmtAmt = (d) => (String(d ?? '') === '' ? '' : Number(String(d).replace(/[^0-9]/g, '') || 0).toLocaleString());
const numOf = (v) => Number(String(v ?? '').replace(/[^0-9]/g, '').slice(0, MAX_AMOUNT_DIGITS) || 0);
const cleanCosts = (arr) => (arr || []).filter(c => String(c?.label ?? '').trim() || String(c?.amount ?? '').trim());
const validateCosts = (arr) => {
    for (const c of cleanCosts(arr)) {
        if (String(c.amount ?? '').trim() && !String(c.label ?? '').trim()) return '금액을 입력한 항목엔 항목명도 입력하세요.';
        if (String(c.label ?? '').trim() && !String(c.amount ?? '').trim()) return '항목명을 입력한 항목엔 금액도 입력하세요 (0원이면 0 입력).';
        if (/[^0-9]/.test(String(c.amount ?? '').replace(/[,\s]/g, ''))) return '금액은 숫자만 입력하세요 (소수점·음수 불가).';
        if (String(c.amount ?? '').replace(/[^0-9]/g, '').length > MAX_AMOUNT_DIGITS) return `금액은 항목당 최대 ${MAX_AMOUNT_LABEL}원까지 입력할 수 있습니다.`;
    }
    return null;
};
const costSum = (arr) => costTotals(cleanCosts(arr).map(c => ({ ...c, amount: numOf(c.amount) })));   // { cost, recovery }
const sumCosts = (arr) => costSum(arr).cost;                                                           // 비용만(회수 제외)
const recFlag = (c) => (c?.recovery ? { recovery: true } : {});
/* 회수(업체 감액·청구) 표시 — 0이면 아무것도 안 그려 회수 없는 문서는 종전 화면 그대로 */
const RecoveryTag = ({ n }) => (Number(n) > 0
    ? <span className="inline-block ml-1 px-1.5 py-0.5 rounded-none bg-[#e0f2fe] border border-[#7dd3fc] text-[11px] font-semibold text-[#0369a1]">회수 {fmtWon(n)}</span> : null);
const RecMark = ({ c }) => (c?.recovery ? <span className="text-[11px] font-semibold text-[#0369a1] mr-0.5">[회수]</span> : null);
const RecoveryCheck = ({ checked, onChange }) => (
    <label className="flex items-center gap-0.5 text-xs text-[#475569] shrink-0 whitespace-nowrap" title="업체 감액·청구 등 돌려받는 금액 — 비용 합계에서 빠지고 회수로 따로 집계">
        <input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} />회수
    </label>
);

/* 비용 항목 입력 줄 (회람 검토 회신 · 종합검토 1차 공용) — Panel과 같은 이유로 모듈 스코프 */
const CostRows = ({ rows, setRows, addLabel, placeholder, showDept, inputCls }) => (<>
    {rows.map((c, i) => (
        <div key={i} className="flex gap-2 items-center">
            {showDept && <span className="text-xs text-[#475569] w-16 shrink-0 truncate" title={c.dept || ''}>{c.dept || '직접입력'}</span>}
            <input className={inputCls} placeholder={placeholder} value={c.label}
                onChange={e => setRows(p => p.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
            <input className={inputCls + ' max-w-[150px] text-right'} placeholder="금액" inputMode="numeric" value={fmtAmt(c.amount)}
                onChange={e => setRows(p => p.map((x, j) => {
                    if (j !== i) return x;
                    const { digits, note } = sanitizeAmount(e.target.value);
                    return { ...x, amount: digits, note };
                }))} />
            <RecoveryCheck checked={c.recovery} onChange={v => setRows(p => p.map((x, j) => j === i ? { ...x, recovery: v } : x))} />
            <button type="button" onClick={() => setRows(p => p.filter((_, j) => j !== i))} className="text-[#475569] hover:text-[#be123c] px-1">✕</button>
        </div>
    ))}
    {rows.some(c => c.note) && <div className="text-xs text-[#b45309]">⚠ {rows.find(c => c.note).note}</div>}
    <div className="flex items-center justify-between">
        <button type="button" onClick={() => setRows(p => [...p, { label: '', amount: '', dept: '' }])} className="text-xs font-semibold text-[#0369a1]">{addLabel}</button>
        <div className="text-sm font-semibold text-[#0f172a]">합계 {fmtWon(sumCosts(rows))}<RecoveryTag n={costSum(rows).recovery} /></div>
    </div>
    <div className="text-xs text-[#475569]">숫자만 입력됩니다 · 항목당 최대 {MAX_AMOUNT_LABEL}원</div>
</>);

/* 결재 패널 공통 틀.
   ※ 모듈 스코프에 둔다 — 컴포넌트 본문 안에서 정의하면 렌더마다 함수 신원이 바뀌어 React가 패널을
     통째로 언마운트·재마운트하고, 그 결과 입력 한 글자마다 포커스가 날아가 한 글자만 남는다(실측). */
/* 10-07(080) 첨부 1건 보기 — 이름 링크(새 탭) + PDF 는 화면 안에 바로(브라우저 기본 details·iframe). open 이면 펼친 채, 그림도 보인다.
   <object> 는 쓰지 않는다(스테이징 CSP object-src 'none'). 모듈 스코프에 두는 이유는 아래 Panel 과 같다.
   10-07(080 B 보완) 주소 뒤 #toolbar=0&navpanes=0&view=FitH = 크롬 PDF 보기의 도구줄·옆 쪽그림 칸을 숨기고 폭에 맞춘다(없으면 100% 크기라 오른쪽이 잘린다).
   처음 주소에 붙어 있어야 먹는다. 이름 링크(새 탭)는 원래 주소 그대로. */
const AttView = ({ a, open, onView }) => (
    <div>
        <a href={attUrl(a)} target="_blank" rel="noreferrer" onClick={onView?.(a)} className={`block ${F.fileLink}`}>{a.name}</a>
        {isPdfAtt(a) && attUrl(a)   /* 주소가 비면 iframe 이 이 화면 자체를 불러오므로 그리지 않는다 */
            ? <details open={open} className="mt-1"><summary className="text-xs text-[#475569] cursor-pointer select-none">PDF 보기</summary>
                <iframe src={`${attUrl(a)}#toolbar=0&navpanes=0&view=FitH`} title={a.name} className="w-full rounded-none border border-[#cbd5e1] bg-white" style={{ height: '70vh', minHeight: 480 }} /></details>
            : open && isImageAtt(a) ? <img src={attUrl(a)} alt={a.name} className="mt-1 max-w-full rounded-none border border-[#cbd5e1]" /> : null}
    </div>
);

const Panel = ({ title, children, footer, onSubmit, submitLabel, color, needComment, commentLabel,
    comment, setComment, saving, onCancel, inputCls, btnO, btnP }) => (
    <div className={`${F.raised} p-4 space-y-3`}>
        <div className="text-sm font-semibold text-[#0f172a]">{title}</div>
        {children}
        <label className="block text-xs text-[#475569]">의견 {commentLabel || (needComment ? '(필수)' : '(선택)')}</label>
        <textarea rows={3} value={comment} onChange={e => setComment(e.target.value)} className={inputCls}
            placeholder={needComment ? '사유를 입력하세요 (필수)' : '의견을 입력하세요 (생략 가능)'} />
        <p className="text-xs text-[#475569]">쓰는 글은 이 PC 브라우저에 자동 저장됩니다. 창이 닫혀도 다시 열면 이어서 쓸 수 있습니다(첨부는 제외).</p>
        {footer}
        <div className="flex justify-end gap-2">
            <button onClick={onCancel} disabled={saving} className={btnO}>취소</button>
            <button onClick={onSubmit} disabled={saving} className={`${btnP} ${color || F.fill}`}>{submitLabel}</button>
        </div>
    </div>
);

const NCRDetail = ({ report, user, onClose, onChanged, readOnly = false, canProcess = false, onProcess }) => {
    const [history, setHistory] = useState(null);
    const [atts, setAtts] = useState([]);
    const [settings, setSettings] = useState(null);
    const [saving, setSaving] = useState(false);
    const [err, setErr] = useState(null);
    const [mode, setMode] = useState(null);
    const [comment, setComment] = useState('');
    const [showPrint, setShowPrint] = useState(false);
    const [opinion, setOpinion] = useState('approve');
    const [judgeKind, setJudgeKind] = useState('special');
    const [judgeDisp, setJudgeDisp] = useState('');
    const [judgeConc, setJudgeConc] = useState('');   // v10.2 특채 하위유형
    const [okConc, setOkConc] = useState('');        // v10.2 특채승인 시 유형 보정(구 상신분 대비)
    const [voidKind, setVoidKind] = useState('');    // v10.2 D-08 무효 구분
    const [judgeDepts, setJudgeDepts] = useState([]);
    const [requeryDept, setRequeryDept] = useState('');
    const [costItems, setCostItems] = useState([{ label: '', amount: '' }]);
    const [zeroWhy, setZeroWhy] = useState('');
    const [car, setCar] = useState('무');
    /* 12-01 옆 보기 칸 — 사진·PDF 를 그냥 누르면 새 탭 대신 팝업 옆에 크게 본다(차장 「ㄱㄱ」). { list, i } */
    const [view, setView] = useState(null);
    const canView = (a) => (isImageAtt(a) || isPdfAtt(a)) && !!attUrl(a);
    // 사진·PDF 가 아니면 undefined → 링크는 예전 그대로. Ctrl·Shift·Alt·Meta 클릭은 새 탭 그대로 둔다.
    const viewClick = (a, group = [a]) => canView(a) ? (e) => {
        if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        const list = group.filter(canView);
        setView({ list, i: Math.max(0, list.indexOf(a)) });
    } : undefined;
    useEffect(() => { setView(null); }, [report?.id]);
    useEffect(() => {
        if (!view) return;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setView(null); } };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [view]);
    const [carNo, setCarNo] = useState('');
    const [allDepts, setAllDepts] = useState([]);
    const [dispo, setDispo] = useState('');
    /* B-20 처분방안 변경 요청 */
    const [dispReqOn, setDispReqOn] = useState(false);      // 회람 담당: 변경 요청 체크
    const [dispReqTo, setDispReqTo] = useState('');         // 변경 목표 처리방안
    const [dispDecisions, setDispDecisions] = useState({}); // 종합검토: { [부서]: '수락'|'거절'|'반송' }
    const [concPick, setConcPick] = useState('');          // 특채 수락 시 특채 유형
    const [reqDecision, setReqDecision] = useState(''); // 특채요청 부서장 5갈래 — 070 ⑦ 미리 선택 없음(고르지 않으면 확정 불가)
    const [reqConfirm, setReqConfirm] = useState(false); // 261218 결재 확정 전 확인 상자 — 고른 결정과 다음 차례를 한 번 더 보여 준다(26-083 오선택)
    const reqPick = REQ_DECISIONS.findIndex(([k]) => k === reqDecision);
    /* B-21 품질비용 2단 산출 */
    const [deptCostOn, setDeptCostOn] = useState(false);                       // 회람 담당: 품질비용 있음 체크
    const [deptCosts, setDeptCosts] = useState([{ label: '', amount: '' }]);   // 회람 담당 입력 항목
    const [stage1Items, setStage1Items] = useState([]);                        // 종합검토 1차 항목 [{label, amount, dept}]
    const [s1Edits, setS1Edits] = useState({});                                // 완료확인 1차 수정 { [idx]: {on, amount, why} }
    /* H-③ 처리확인 증빙(첨부#4) — 완료확인 상신 때 함께 올리는 증거 파일. 선택(필수 아님) */
    const [closedAtts, setClosedAtts] = useState([]);                          // [{name, dataurl}] — 아직 저장 전(상신 시 POST)
    const [attErr, setAttErr] = useState(null);                                // 파일 처리 실패 안내(패널 안에서만 표시)
    /* 09-02 특채 요청서(933-16, 첨부#5) — 회람 담당이 특채 요청을 올릴 때 함께 올리는 서명본. 특채 요청이면 필수 */
    const [reqAtts, setReqAtts] = useState([]);                                // [{name, dataurl}] — 아직 저장 전(회신 시 POST)
    const [reqErr, setReqErr] = useState(null);                                // 파일 처리·필수 누락 안내(패널 안에서만 표시)
    const [techAtts, setTechAtts] = useState([]);                              // 10-07(080) 기술 검토 증거자료(첨부#6) — 아직 저장 전(회신 시 POST)

    useEffect(() => {
        fetchNcrSettings().then(setSettings);
        /* v10.2 (260829) — 조건을 서버로 넘겨 이 문서 것만 받는다. 화면 필터는 그대로 두어
           (조건을 못 쓰는 환경에서도) 결과가 달라지지 않게 한다. */
        const rid = encodeURIComponent(report.id);
        api.fetch(`/ncr_approvals?report_id=eq.${rid}`).then(r => r.json())
            .then(d => setHistory((d || []).filter(h => h.report_id === report.id).sort((a, b) => (a.at || '').localeCompare(b.at || ''))))
            .catch(() => setHistory([]));
        api.fetch(`/ncr_attachments?report_id=eq.${rid}`).then(r => r.json())
            /* v10.2 — 버킷에 있는 첨부(path)는 비공개라 서명 주소를 받아야 화면에 걸린다.
               예전 방식(dataurl)으로 저장된 행은 그대로 쓴다. */
            .then(d => withAttUrls((d || []).filter(a => a.report_id === report.id)))
            .then(setAtts)
            .catch(() => setAtts([]));
        api.fetch('/users').then(r => r.json())
            /* 087 — 실직원 처리자면 test_ 계정만 있는 부서를 회람 부서 목록에 넣지 않는다(test_ 처리자는 전체) */
            .then(d => setAllDepts([...new Set(filterNcrCandidates(user, d || []).map(u => u.company).filter(c => c && !['품질보증부', '응용기술팀', '시스템운영'].includes(c)))].sort()))
            .catch(() => setAllDepts([]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [report.id]);

    /* v10.2 G-⑦ — 「v10.1인가」가 아니라 「레거시가 아닌가」로 판정한다(lib/ncrFlow.js 단일 정의).
       flow_ver가 v10.2·v10.3으로 올라가도 정상 문서가 레거시로 재분류되지 않는다. */
    const newFlow = isNewFlow(report);
    const ro = roleOf(user, settings);
    const reviews = report.reviews || {};
    const isAuthor = !!report.author_email && report.author_email === user?.email;

    /* extra: 같은 처리에서 별도 이력 1건을 더 남겨야 할 때(B-20 '처분방안 변경') — [{action, comment}]
       pre : 본 처리 직전에 끝내야 하는 부수 작업(H-③ 처리확인 증빙 첨부 저장) — 실패하면 상신 자체를 하지 않는다.
             (첨부만 빠진 채 상태가 넘어가면 되돌릴 방법이 없다) */
    /* 09-03 057 E-10 — 빠른 2회 클릭이면 두 번째 호출이 첫 렌더보다 먼저 들어와 이력이 2행 생겼다(스테이징 재현).
       saving(state)은 다음 렌더에야 버튼을 잠그므로, 렌더와 무관한 동기 ref로 진입 자체를 먼저 막는다.
       성공하면 onClose로 창이 닫히므로 잠금을 풀지 않고, 실패했을 때만 풀어 재시도를 허용한다. */
    /* 070 N1 — 창을 연 뒤 다른 사람이 먼저 상태를 바꿨으면(동시 조작) 저장하지 않고 이 안내를 띄운다 */
    const STALE_MSG = '다른 사람이 먼저 처리해 문서 상태가 바뀌었습니다. 창을 닫고 새로고침한 뒤 다시 확인하세요.';
    const actLock = useRef(false);
    const scrimDown = useRef(false);   // 바깥 바탕에서 누르기 시작했는가
    const act = async (action, patch, cmt, extra, pre) => {
        if (actLock.current) return;
        actLock.current = true;
        setSaving(true); setErr(null);
        try {
            if (pre) {
                /* 070 N1 — 첨부 업로드·행 저장(pre) 전에 상태를 한 번 다시 읽는다. 이미 바뀌었으면 아무것도 쓰지 않고 멈춘다(남는 몇 ms 창은 수용) */
                const { data: cur, error: curErr } = await supabase.from('ncr_reports').select('status').eq('id', report.id).single();
                if (curErr) throw curErr;
                if (cur?.status !== (patch?.expectedStatus || report.status)) throw new Error(STALE_MSG);
                await pre();
            }
            /* 09-03 058-B — reviews는 부서별 칸(jsonb 최상위 키)이다. 창을 연 시점의 전체 객체를 PATCH하면
               그 사이 다른 부서가 저장한 칸을 덮어쓴다(057 B-01 실측). 그래서 「내가 바꾼 칸」만 골라
               나머지 열과 함께 DB 함수(ncr_patch_report) 한 번으로 원자 갱신한다.
               열을 통째로 바꾸는 처리(회수 — 073부터 회람 지정만 남긴 새 객체, replaceReviews로 표시)는 병합으로 표현이 안 되므로 종전 PATCH 그대로. */
            const { statusIfAllDone, expectedStatus, replaceReviews, ...patch0 } = patch || {};
            const mergeableReviews = !replaceReviews && patch0.reviews && Object.keys(patch0.reviews).length
                && Object.keys(reviews).every(k => k in patch0.reviews);
            if (expectedStatus || mergeableReviews) {
                const changed = patch0.reviews ? Object.fromEntries(Object.entries(patch0.reviews)
                    .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(reviews[k]))) : null;
                const cols = { ...patch0 };
                delete cols.reviews;
                await api.rpc('ncr_patch_report', {
                    p_id: report.id,
                    p_reviews: changed && Object.keys(changed).length ? changed : null,
                    p_cols: Object.keys(cols).length ? cols : null,
                    p_status_if_all_done: statusIfAllDone || null,
                    p_expected_status: expectedStatus || report.status   // 070 N1 기대 상태를 안 넘긴 호출은 창을 열 때 본 상태로 확인
                });
            } else if (Object.keys(patch0).length) {
                /* 070 N1 — 상태가 창을 열 때 그대로일 때만 바꾼다(조건 id+status). 0행이면 그 사이 다른 사람이 먼저 처리한 것 */
                const { data: hit, error: upErr } = await supabase.from('ncr_reports').update(patch0).eq('id', report.id).eq('status', report.status).select('id');
                if (upErr) throw upErr;
                if (!hit?.length) throw new Error(STALE_MSG);
            }
            for (const x of (extra || [])) {
                await api.fetch('/ncr_approvals', {
                    method: 'POST',
                    body: { report_id: report.id, action: x.action, actor_name: user?.name || '', actor_company: user?.company || '', comment: x.comment || '', at: nowIso() }
                });
            }
            await api.fetch('/ncr_approvals', {
                method: 'POST',
                body: { report_id: report.id, action, actor_name: user?.name || '', actor_company: user?.company || '', comment: cmt || '', at: nowIso() }
            });
            notifyNcrTurn(report.id, { status: report.status, reviews: report.reviews, reject_note: report.reject_note });   // 261015 차례가 새로 된 계정에 알림 메일(기다리지 않음)
            clearReplyDrafts(user?.email, report.id);   // 261202 처리가 끝났으니 자동 저장해 둔 글을 지운다
            onChanged?.(); onClose?.();
        } catch (e) { const m = String(e?.message || e); setErr(m === STALE_MSG || m.startsWith('ncr_patch_report: expected status') ? STALE_MSG : '처리 실패: ' + m); setSaving(false); actLock.current = false; }
    };

    /* ── B-20/B-21 파생값 ── */
    const dispTargets = dispChangeTargets(report.disposition || '');          // 변경 가능한 처리방안(없으면 UI 자체를 렌더하지 않음)
    const pendingDispReqs = Object.entries(reviews)                            // 종합검토에서 판단해야 할 미해결 변경 요청
        .filter(([, rv]) => rv?.disp_req && !rv.disp_req.resolved)
        .map(([dept, rv]) => ({ dept, req: rv.disp_req }));
    const pendingConcReqs = pendingDispReqs.filter(({ req }) => req.to === CONCESSION);
    const provisionalConc = Object.values(reviews).find(rv => rv?.disp_req?.qa_review?.concession_type)?.disp_req.qa_review.concession_type || '';
    const judgeRouteDepts = reviewDepartmentOptions(reviews, allDepts);
    const dispRemandOn = pendingDispReqs.some(({ dept }) => dispDecisions[dept] === '반송');
    const dispConcOn = pendingDispReqs.some(({ dept, req }) => dispDecisions[dept] === '수락' && req.to === CONCESSION);
    const collectDeptCosts = () => Object.entries(reviews)                     // 부서가 회람에서 올린 비용 항목 → 1차 미리채움
        .flatMap(([dept, rv]) => (rv?.cost_items || []).map(c => ({ label: c.label || '', amount: String(c.amount ?? ''), dept, ...recFlag(c) })));
    const seedStage1 = () => {
        const saved = report.cost_stage1?.items;                               // 최종반려로 되돌아온 경우 직전 1차 입력을 되살린다
        /* 「0원으로 확정」한 판단도 저장된 판단이다 — 빈 배열이 falsy라 부서 입력이 되살아나던 것을 막는다 */
        if (Array.isArray(saved)) return saved.map(c => ({ label: c.label || '', amount: String(c.amount ?? ''), dept: c.dept || '', ...recFlag(c) }));
        return collectDeptCosts();
    };
    const hasStage1 = !!report.cost_stage1;                                    // 없으면(기존 문서) 완료확인은 종전 검증 그대로
    const stage1Locked = (report.cost_stage1?.items || []).map(c => ({ label: c.label || '', amount: Number(c.amount || 0), dept: c.dept || '', ...recFlag(c) }));
    const s1Amount = (i) => (s1Edits[i]?.on ? numOf(s1Edits[i].amount) : Number(stage1Locked[i]?.amount || 0));
    const s1Totals = costTotals(stage1Locked.map((c, i) => ({ ...c, amount: s1Amount(i) })));
    const s1Sum = s1Totals.cost;                                               // 비용만 — 회수는 s1Totals.recovery
    const addSum = sumCosts(costItems);

    /* ── v10.1 게이트 핸들러 (v9.3 이식) ── */

    /* v10.2 D-1 — 품질 결재도 「차석이 대결했는가」를 이력에 남긴다.
       실측 결함(260829 스테이징 044 검증): 대결 표기가 부서승인·기술회신 2곳에만 있고
       품질 결재에는 없어, 차석이 부서장 대신 결재해도 이력에 그 사실이 남지 않았다.
       결재 기록은 「누가 어떤 자격으로 처리했는가」가 남아야 하므로 승인·반려 모두에 붙인다.
       판정 규칙은 deptHeadGate와 같다 — 부서장은 설정과 무관, 차석은 allow_deputy=true일 때만(fail-closed). */
    const qaGate = () => {
        if (ro.isQaHead) return { ok: true, deputy: false };
        if (!settings) return { ok: false, msg: '결재 설정을 불러오는 중입니다 — 잠시 후 다시 시도해 주십시오.' };
        if (ro.isQaDeputy) {
            /* 261216 본인이 상신한 단계는 차석이 대결하지 못한다(11-23 회신 규칙과 같음) — 상신 = 지금 상태로 올린 마지막 이력 행.
               shortcut: 이력에 이메일이 없어 이름+부서로 대조한다 — 동명이인이 생기면 이력에 actor_email을 남겨 그걸로 바꾼다. */
            const last = lastSubmitRow(history);   // 261217 덧붙임 이력('처분방안 변경')은 상신자가 아니다
            if (!last) return { ok: false, msg: '처리 이력을 불러오는 중입니다 — 잠시 후 다시 시도해 주십시오.' };
            if (last.actor_name === user?.name && last.actor_company === user?.company) return { ok: false, msg: '본인이 상신한 건은 차석 대결로 결재할 수 없습니다 — 품질부서장이 결재합니다.' };
            return { ok: true, deputy: true };
        }
        return { ok: false, msg: '품질 결재 권한이 없습니다 — 이 시스템은 차석 대결을 허용하지 않도록 설정돼 있습니다.' };
    };
    const dTag = (deputy) => (deputy ? ' (차석 대결)' : '');

    const doIssueApprove = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (report.tech_flag) {
            if (report.tech_reply) return act('발행승인', { status: '특채판단' }, `${comment || '(기존 기술 회신 재사용 — 재문의 생략)'}${dTag(g.deputy)}`.trim());
            const rv = { ...reviews, '응용기술팀': { state: 'wait', staff_email: null, staff_name: null, opinion: null, staff_cmt: '', staff_at: null, head_name: null, head_cmt: '', head_at: null, deputy: false, remand_note: '' } };
            return act('발행승인', { status: '기술문의', reviews: rv }, `${comment}${dTag(g.deputy)}`.trim());
        }
        act('발행승인', { status: '회람중' }, `${comment}${dTag(g.deputy)}`.trim());
    };
    const doIssueReject = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('반려 사유는 필수입니다.');
        act('발행반려', { status: '작성중', reject_note: `[발행반려 · ${user?.name}] ${comment.trim()}` }, `${comment}${dTag(g.deputy)}`);
    };
    /* 10-07(080) 기술 검토 증거자료(첨부#6) 저장 — 특채 요청서 saveReq 와 같은 pre 패턴(버킷 업로드 → 행 INSERT).
       건별 성공 직후 담아둔 목록에서 빼서 중간 실패 시 재시도해도 같은 파일이 두 번 올라가지 않게 한다. */
    const saveTech = () => (techAtts.length > 0 ? async () => {
        const at = nowIso();
        for (const a of techAtts) {
            const p = await uploadAtt(report.id, a.name, a.dataurl);
            await api.fetch('/ncr_attachments', {
                method: 'POST',
                body: { report_id: report.id, category: ATT_CAT.TECH, name: a.name, path: p, at, by: user?.name || '' }
            });
            setTechAtts(prev => prev.filter(x => x !== a));
        }
    } : undefined);
    const doTechStaff = () => {
        if (!comment.trim()) return setErr('검토 의견은 필수입니다.');
        // 261202 차장 결정: 증거자료 첨부는 선택이다(10-07 「승인 의견이면 필수」를 바꿈 — 파일이 없는 검토가 실제로 있다). 근거는 필수인 검토 의견에 적는다.
        const t = { ...(reviews['응용기술팀'] || {}), state: 'staffDone', staff_email: user?.email, staff_name: user?.name, staff_role: user?.role || null, opinion, staff_cmt: comment.trim(), staff_at: nowIso() };
        act('회람회신', { reviews: { ...reviews, '응용기술팀': t } }, `[기술 검토·${opinion === 'approve' ? '승인 의견' : '반려 의견'}] ${comment.trim()}`, undefined, saveTech());
    };
    /* 기술 회신 확정 자격 — 부서장 결재(deptHeadGate)와 같은 원칙으로 쓰기 직전 다시 판정한다.
       렌더 가드만 두면 화면이 잘못 뜨는 순간에 확정이 실제로 완주된다. 설정을 못 읽었으면 대결은 막는다. */
    const doTechHead = () => {
        const g = techApprovalDecision(user, settings);
        if (!g.allowed) return setErr(settings
            ? '기술 회신을 확정할 권한이 없습니다 — 이 시스템은 차석 대결을 허용하지 않도록 설정돼 있습니다.'
            : '결재 설정을 불러오는 중입니다 — 잠시 후 다시 시도해 주십시오.');
        const t = reviews['응용기술팀'] || {};
        if (g.deputy && (t.staff_role === 'manager' || t.staff_email === user?.email)) return setErr('차석이 작성한 회신은 기술부서장이 확정합니다.');   // 261123
        const upd = { ...t, state: 'done', head_name: user?.name, head_cmt: comment.trim(), head_at: nowIso(), deputy: g.deputy };
        act('기술회신', { status: '특채판단', reviews: { ...reviews, '응용기술팀': upd }, tech_reply: { summary: t.staff_cmt || comment.trim(), at: nowIso() } }, `${comment || '기술 회신 확정'}${g.deputy ? ' (차석 대결)' : ''}`, undefined, saveTech());
    };
    const doJudgeSubmit = () => {
        if (!comment.trim()) return setErr('판단 사유는 필수입니다.');
        if (judgeKind === 'normal' && !judgeDisp) return setErr('일반 전환 시 처리방안을 선택하세요.');
        if (judgeKind === 'special' && !judgeConc) return setErr('특채 유형을 선택하세요 (현상태 사용·수리·재등급 부여·관련부품 수정).');
        if (judgeDepts.length === 0) return setErr('본회람 대상 부서를 1곳 이상 선택하세요.');
        act('특채판단 상신', { status: '특채승인 대기', judge_plan: { kind: judgeKind, disp: judgeKind === 'special' ? '특채(Concession)' : judgeDisp, conc: judgeKind === 'special' ? judgeConc : '', note: comment.trim(), depts: judgeDepts } }, comment);
    };
    const doSpecialApprove = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        const p = report.judge_plan || { depts: [], disp: '특채(Concession)', conc: '' };
        /* v10.2 가드 — 특채는 유형(현상태 사용·수리·재등급 부여·관련부품 수정) 없이 확정될 수 없다 (절차서 5.3.4·5.3.7).
           구 버전에서 상신되어 conc가 없는 문서는 승인 패널에서 보정 선택을 받는다. */
        const conc = p.conc || okConc;
        if (String(p.disp || '').startsWith('특채') && !conc) return setErr('특채 유형을 선택하세요 — 유형 없이는 특채를 확정할 수 없습니다.');
        const rv = startNextReviewRound(reviews, p.depts, allDepts, { disp: p.disp, conc });   // 새 차수가 검토할 안 = 이번 patch의 처리방안
        const base = comment || `${judgeText({ ...p, conc })} 결정 — 부서 회람 시작 (${p.depts.join('·')})`;
        act('특채승인', { status: '회람중', reviews: rv, disposition: p.disp, concession_type: conc }, `${base}${dTag(g.deputy)}`);
    };
    const doSpecialReject = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('반려 사유는 필수입니다.');
        act('특채반려', { status: '특채판단' }, `${comment}${dTag(g.deputy)}`);
    };
    const doDeptStaff = () => {
        if (!comment.trim()) return setErr('검토 의견은 필수입니다.');
        /* B-20 처분방안 변경 요청 (선택) — 안 쓰는 처리끼리만 열려 있으므로 목표값 검증만 한다 */
        if (dispReqOn && !dispTargets.includes(dispReqTo)) return setErr('변경할 처분방안을 선택하세요.');
        /* B-21 품질비용 (선택) — 금액 검증은 완료확인과 동일 규칙 */
        if (deptCostOn) { const e = validateCosts(deptCosts); if (e) return setErr(e); }
        const items = deptCostOn ? cleanCosts(deptCosts).map(c => ({ label: String(c.label).trim(), amount: numOf(c.amount), ...recFlag(c) })) : null;
        /* 재질의·부서 내 재검토로 다시 회신할 때: 아직 판단 전인 요청은 이번 회신으로 갈아끼우되,
           이미 종합검토에서 수락/거절된 요청 기록은 절대 지우지 않는다(감사 근거 보존). */
        const prevReq = reviews[ro.company]?.disp_req;
        /* 이미 수락·거절이 끝난 요청 위에 새 요청을 덮어쓰면 결재 근거가 통째로 사라진다.
           과거 기록은 disp_req_prev로 밀어 보존하고, 현재 요청 칸에는 새 요청만 담는다(화면·인쇄는 현재 요청만 표시). */
        const prevArchive = reviews[ro.company]?.disp_req_prev;
        const archive = (dispReqOn && (prevReq?.resolved || prevReq?.remanded_at)) ? [...(prevArchive || []), prevReq] : prevArchive;
        const mine = {
            ...(reviews[ro.company] || {}), state: 'staffDone', staff_email: user?.email, staff_name: user?.name, staff_role: user?.role || null,
            opinion, staff_cmt: comment.trim(), staff_at: nowIso(), remand_note: '',
            disp_req: dispReqOn ? { to: dispReqTo, note: comment.trim(), by: user?.name || '', at: nowIso() } : (prevReq?.resolved ? prevReq : null),
            ...(archive && archive.length ? { disp_req_prev: archive } : {}),
            cost_items: items && items.length ? items : null
        };
        const tag = dispReqOn ? `[처분방안 변경 요청 → ${dispReqTo}] ` : '';
        /* 09-02 특채 요청서(933-16, 첨부#5) — 특채 요청이면 서명본 첨부가 필수다(차장 확정).
           이미 올라간 #5가 있거나 이번에 담은 것이 있으면 통과. 저장은 H-③ saveEvid와 같은 pre 패턴(버킷 업로드 → 행 INSERT)으로,
           건별 성공 직후 담아둔 목록에서 빼서 중간 실패 시 재시도해도 같은 파일이 두 번 올라가지 않게 한다. */
        const concReq = dispReqOn && dispReqTo === CONCESSION;
        const needsFreshReq = concReq && prevReq?.remand_kind === 'request_dept';
        if (concReq && ((needsFreshReq && reqAtts.length === 0) || (!needsFreshReq && reqDocs.length === 0 && reqAtts.length === 0))) {
            setReqErr(needsFreshReq ? '요청 부서 보완 건은 새 특채 요청서(933-16)를 첨부해야 합니다.' : '특채 요청에는 특채 요청서(933-16) 첨부가 필요합니다.');
            return;
        }
        const saveReq = (concReq && reqAtts.length > 0) ? async () => {
            const at = nowIso();
            for (const a of reqAtts) {
                const p = await uploadAtt(report.id, a.name, a.dataurl);
                await api.fetch('/ncr_attachments', {
                    method: 'POST',
                    body: { report_id: report.id, category: ATT_CAT.REQUEST, name: a.name, path: p, at, by: user?.name || '' }
                });
                setReqAtts(prev => prev.filter(x => x !== a));
            }
        } : undefined;
        act('회람회신', { reviews: { ...reviews, [ro.company]: mine } }, `${tag}[${ro.company} 검토·${opinion === 'approve' ? '승인 의견' : '반려 의견'}] ${comment.trim()}`, undefined, saveReq);
    };
    /* 부서장 결재 자격 — 쓰기 직전 다시 판정한다.
       B-20 #1의 교훈: 렌더 가드만 두면 화면이 잠깐 잘못 뜨는 순간에 결재가 실제로 완주된다.
       설정을 아직 못 읽었으면 「모른다」이므로 통과시키지 않는다(director는 설정과 무관하므로 그대로 통과). */
    const deptHeadGate = () => {
        if (ro.isDeptHead(ro.company)) return { ok: true, deputy: false };
        if (reviews[ro.company]?.staff_role === 'manager' || reviews[ro.company]?.staff_email === user?.email) return { ok: false, msg: '차석이 작성한 회신은 부서장이 승인합니다.' };   // 261123
        if (!settings) return { ok: false, msg: '결재 설정을 불러오는 중입니다 — 잠시 후 다시 시도해 주십시오.' };
        if (ro.isDeptDeputy(ro.company)) return { ok: true, deputy: true };
        return { ok: false, msg: '부서장 결재 권한이 없습니다 — 이 시스템은 차석 대결을 허용하지 않도록 설정돼 있습니다.' };
    };
    const doDeptHead = () => {
        const g = deptHeadGate();
        if (!g.ok) return setErr(g.msg);
        const deputy = g.deputy;
        /* B-20: 담당이 올린 처분방안 변경 요청은 그대로 보존한다 — 부서 공식 의견으로 확정되는 지점 */
        const mine = { ...(reviews[ro.company] || {}), state: 'done', head_name: user?.name, head_cmt: comment.trim() || '승인.', head_at: nowIso(), deputy };
        const rv = { ...reviews, [ro.company]: mine };
        const dispTag = (mine.disp_req && !mine.disp_req.resolved) ? ' (처분방안 변경 요청 포함)' : '';
        act('부서승인', { reviews: rv, statusIfAllDone: '종합검토' /* 09-03 058-B — 전 부서 완료 판정은 DB 병합 결과로(ncr_patch_report) */ }, `${comment.trim() || '승인.'}${deputy ? ' (차석 대결)' : ''}${dispTag}`);
    };
    const doDeptRemand = () => {
        const g = deptHeadGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('재검토 지시 사유는 필수입니다.');
        const mine = { ...(reviews[ro.company] || {}), state: 'wait', remand_note: comment.trim() };
        act('부서내 재검토', { reviews: { ...reviews, [ro.company]: mine } }, `${comment.trim()} (품질 미경유)`);
    };
    const doDeptRejectQa = () => {
        const g = deptHeadGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('반려 사유는 필수입니다 — 문서 자체 문제일 때만 사용하세요.');
        act('품질반려', { status: '작성중', reject_note: `[품질 반려 · ${ro.company} ${user?.name}] ${comment.trim()}` }, comment);
    };
    const doQaSubmit = () => {
        if (!comment.trim()) return setErr('종합검토 의견은 필수입니다 (부서 회신 요약 + 처리방안 판단 사유).');
        /* B-20 — 미해결 변경 요청은 수락·거절·반송 중 하나를 반드시 정하고 넘어간다 */
        for (const p of pendingDispReqs) {
            if (!dispDecisions[p.dept]) return setErr(`처분방안 변경 요청(${p.dept})에 대해 수락·거절·반송 중 하나를 선택하세요.`);
        }
        /* 반송(차장 확정 260829) — 요청을 판단하지 않고 요청 부서로 되돌린다.
           문서는 회람중으로 돌아가고 해당 부서만 다시 회신한다. 다른 부서 회신은 그대로 둔다.
           상신이 아니므로 비용 확정 절차를 타지 않는다. */
        const remandList = pendingDispReqs.filter(({ dept }) => dispDecisions[dept] === '반송');
        if (remandList.length) {
            if (remandList.length !== pendingDispReqs.length) return setErr('반송은 다른 판단과 섞을 수 없습니다 — 전부 반송하거나, 반송을 빼고 수락·거절로 정하세요.');
            const rvR = { ...reviews };
            remandList.forEach(({ dept, req }) => {
                rvR[dept] = { ...(rvR[dept] || {}), state: 'wait', remand_note: `${QA_REMAND} ${comment.trim()}`, disp_req: { ...req, remanded_by: user?.name || '', remanded_at: nowIso() } };
            });
            act('요청 반송', { status: '회람중', reviews: rvR }, `[처분방안 변경 요청 반송 → ${remandList.map(r => r.dept).join('·')}] ${comment.trim()}`);
            return;
        }

        /* 수락 측 범위 재검증 — 외부 주입·구버전 요청도 저장 직전에 막는다. */
        const cur = report.disposition || '';
        const allowedTo = dispChangeTargets(cur);
        const acceptList = pendingDispReqs.filter(({ dept }) => dispDecisions[dept] === '수락');
        for (const { req } of acceptList) {
            if (!allowedTo.includes(req.to)) return setErr(`허용되지 않는 처리방안 전환입니다 (${cur} → ${req.to}).`);
        }
        const acceptTargets = [...new Set(acceptList.map(({ req }) => req.to))];
        if (acceptTargets.length > 1) return setErr(`서로 다른 처리방안 변경 요청(${acceptTargets.join(' · ')})을 동시에 수락할 수 없습니다 — 하나만 수락하고 나머지는 거절하세요.`);
        const concAccepted = acceptList.some(({ req }) => req.to === CONCESSION);

        /* 회람 중 특채 요청은 담당자가 유형까지 판단한 뒤 별도 부서장 결재로 올린다.
           처리방안 비용은 부서장 결정과 2차 회람 뒤의 최종 종합검토에서 확정한다. */
        if (concAccepted) {
            if (!concPick) return setErr('특채요청서 검토 단계에서 특채 유형을 선택하세요 (현상태 사용·수리·재등급 부여·관련부품 수정).');
            const at = nowIso();
            const rvR = { ...reviews };
            pendingDispReqs.forEach(({ dept, req }) => {
                const accepted = req.to === CONCESSION;
                rvR[dept] = {
                    ...(rvR[dept] || {}),
                    disp_req: accepted
                        ? { ...req, qa_review: { concession_type: concPick, note: comment.trim(), by: user?.name || '', at } }
                        : { ...req, resolved: dispDecisions[dept], resolved_by: user?.name || '', resolved_at: at }
                };
            });
            act('특채요청 검토 상신', {
                status: '특채요청 결재 대기', reviews: rvR, expectedStatus: '종합검토'
            }, `[특채 유형: ${concPick}] ${comment.trim()}`);
            return;
        }

        /* B-21 1차 — 일반 처리방안 비용 확정 (합계 0원이면 사유 필수) */
        const cerr = validateCosts(stage1Items); if (cerr) return setErr(cerr);
        const items = cleanCosts(stage1Items).map(c => ({ label: String(c.label).trim(), amount: numOf(c.amount), dept: c.dept || '', ...recFlag(c) }));
        const total = costTotals(items).cost;   // cost_stage1.total = 비용만(회수 제외)
        if (total === 0 && !zeroWhy.trim()) return setErr('처리방안 비용 합계 0원은 사유를 기입해야 합니다.');
        if (total > MAX_AMOUNT_TOTAL) return setErr(`처리방안 비용 합계가 ${MAX_AMOUNT_LABEL}원을 넘을 수 없습니다 (현재 ${fmtWon(total)}). 금액을 확인해 주십시오.`);

        const rv = { ...reviews };
        const accepted = acceptTargets.length === 1;
        const disp = accepted ? acceptTargets[0] : cur;
        const prev = accepted ? cur : (report.disposition_prev || '');
        const extra = [];
        const acceptedDepts = [];
        pendingDispReqs.forEach(({ dept, req }) => {
            const dec = (accepted && req.to === disp) ? '수락' : dispDecisions[dept];
            if (dec === '수락') acceptedDepts.push(`${dept}${req.by ? ' ' + req.by : ''}`);
            rv[dept] = { ...(rv[dept] || {}), disp_req: { ...req, resolved: dec, resolved_by: user?.name || '', resolved_at: nowIso() } };
        });
        if (accepted) extra.push({ action: '처분방안 변경', comment: `${prev} → ${disp} · 요청 ${acceptedDepts.join('·')} · 수락 품질담당 ${user?.name || ''}` });
        const patch = {
            status: '최종승인 대기',
            qa_summary: { text: comment.trim(), at: nowIso(), by: user?.name },
            reviews: rv,
            cost_stage1: { items, total, zero_why: total === 0 ? zeroWhy.trim() : '', at: nowIso(), by: user?.name || '' }
        };
        if (accepted) {
            patch.disposition = disp;
            patch.disposition_prev = prev;
            patch.concession_type = '';
        }
        act('종합검토 상신', patch, comment, extra);
    };

    const doSpecialRequestDecision = (confirmed) => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (!reqDecision) return setErr('5갈래 중 하나를 고르세요.');   // 070 ⑦
        const requests = pendingDispReqs.filter(({ req }) => req.to === CONCESSION && req.qa_review?.concession_type);
        if (!requests.length) return setErr('담당자가 상신한 특채요청 검토값을 찾을 수 없습니다.');
        const types = [...new Set(requests.map(({ req }) => req.qa_review.concession_type))];
        if (types.length !== 1) return setErr('동시에 상신된 특채 유형이 서로 다릅니다 — 담당자 재검토가 필요합니다.');
        if (['deny', 'qa_rework', 'request_rework'].includes(reqDecision) && !comment.trim()) return setErr('불가·반려 사유는 필수입니다.');
        if (confirmed !== true) { setErr(null); return setReqConfirm(true); }   // 261218 「결재 확정」은 확인 상자만 띄운다 · 저장은 상자 안 「이대로 확정」(자리가 달라 두 번 눌러도 저장 안 됨)

        const at = nowIso();
        const type = types[0];
        const rv = { ...reviews };
        const resolve = (value) => requests.forEach(({ dept, req }) => {
            rv[dept] = { ...(rv[dept] || {}), disp_req: { ...req, resolved: value, resolved_by: user?.name || '', resolved_at: at } };
        });
        const baseComment = `[특채 유형: ${type}] ${comment.trim()}`.trim();
        const previous = hasDispChange(report) ? report.disposition_prev : (report.disposition || '');

        if (reqDecision === 'tech') {
            resolve('수락');
            rv['응용기술팀'] = { state: 'wait', staff_email: null, staff_name: null, opinion: null, staff_cmt: '', staff_at: null, head_name: null, head_cmt: '', head_at: null, deputy: false, remand_note: '' };
            act('특채요청 채택·기술검토', {
                status: '기술문의', reviews: rv, disposition: CONCESSION, disposition_prev: previous,
                concession_type: '', tech_flag: true, expectedStatus: '특채요청 결재 대기'
            }, `${baseComment}${dTag(g.deputy)}`);
            return;
        }

        if (reqDecision === 'quality') {
            resolve('수락');
            const active = Object.entries(reviews)
                .filter(([dept, row]) => dept !== '응용기술팀' && row?.state !== 'skip')
                .map(([dept]) => dept);
            const nextRound = startNextReviewRound(rv, active, allDepts, { disp: CONCESSION, conc: type });
            act('특채요청 채택·품질판단', {
                status: '회람중', reviews: nextRound, disposition: CONCESSION, disposition_prev: previous,
                concession_type: type, expectedStatus: '특채요청 결재 대기'
            }, `${baseComment}${dTag(g.deputy)}`);
            return;
        }

        if (reqDecision === 'deny') {
            resolve('거절');
            act('특채요청 승인불가', {
                status: '종합검토', reviews: rv, expectedStatus: '특채요청 결재 대기'
            }, `${baseComment}${dTag(g.deputy)}`);
            return;
        }

        if (reqDecision === 'qa_rework') {
            requests.forEach(({ dept, req }) => {
                rv[dept] = {
                    ...(rv[dept] || {}),
                    disp_req: { ...req, qa_remanded_by: user?.name || '', qa_remanded_at: at, qa_remand_note: comment.trim() }
                };
            });
            act('특채요청 반려·담당자 재검토', {
                status: '종합검토', reviews: rv, expectedStatus: '특채요청 결재 대기'
            }, `${baseComment}${dTag(g.deputy)}`);
            return;
        }

        requests.forEach(({ dept, req }) => {
            rv[dept] = {
                ...(rv[dept] || {}), state: 'wait', remand_note: `${QA_REMAND} ${comment.trim()}`,
                disp_req: { ...req, remanded_by: user?.name || '', remanded_at: at, remand_kind: 'request_dept' }
            };
        });
        act('특채요청 반려·요청부서 보완', {
            status: '회람중', reviews: rv, expectedStatus: '특채요청 결재 대기'
        }, `${baseComment}${dTag(g.deputy)}`);
    };
    const doRequery = () => {
        if (!requeryDept) return setErr('재질의할 부서를 선택하세요.');
        if (!comment.trim()) return setErr('재질의 사유는 필수입니다.');
        /* C영역 회귀 실측(08-22) — 드롭다운이 state==='done'만 걸러 「부서」를 안 걸렀다.
           그 결과 기술문의 트랙의 응용기술팀이 재질의 후보로 떴고, 선택하면 회신이 회람 트랙으로 들어가
           tech_reply.summary가 갱신되지 않아 상세 카드·인쇄물(FORM 933-07)이 낡은 기술 회신을 계속 표시했다.
           기술 회신을 다시 받으려면 회수 후 발행 승인을 새로 받아 선행회람을 재발사해야 한다. */
        if (requeryDept === '응용기술팀') return setErr('응용기술팀은 이 기능으로 재질의할 수 없습니다 — 기술 회신을 다시 받으려면 회수 후 발행 승인을 새로 받으십시오.');
        const cur = reviews[requeryDept];
        if (!cur || cur.state !== 'done') return setErr('회신이 끝난 부서만 재질의할 수 있습니다.');
        const mine = { ...cur, state: 'wait', remand_note: '' };
        act('재질의', { status: '회람중', reviews: { ...reviews, [requeryDept]: mine } }, `[재질의 → ${requeryDept}] ${comment.trim()}`);
    };
    const doFinalApprove = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        const base = comment || (g.deputy ? '최종 승인' : '최종 승인 (품질부서장 전결)');
        act('최종승인', { status: '처리중' }, `${base}${dTag(g.deputy)}`);
    };
    /* 최종반려 = 「종합검토를 다시 하라」.
       실측 결함(260829): 종합검토 상신 시점에 처분방안 변경이 이미 적용되므로, 부서장이
       「특채 근거 불충분」으로 반려해도 처리방안은 특채인 채로 남고 요청은 수락 처리된 상태라
       담당이 되돌릴 수단이 없었다. 특채인 채로 재상신하는 것 말고는 길이 없다.
       그래서 반려 시 ①변경된 처분방안을 원래 값으로 되돌리고 ②판단이 끝난 요청을 다시 미해결로 열어
       담당이 처음부터 다시 판단하게 한다. 폐기↔불채용(반송) 변경(B-20)에도 같은 규칙이 적용된다. */
    const doFinalReject = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('반려 사유는 필수입니다.');
        const patch = { status: '종합검토', qa_summary: null };
        if (hasDispChange(report)) {
            patch.disposition = report.disposition_prev;
            patch.disposition_prev = null;
            patch.concession_type = '';
        }
        let rv = { ...reviews };
        const archived = reopenLatestDispositionRequests(rv);
        rv = archived.reviews;
        let reopened = archived.count;
        Object.keys(rv).forEach(k => {
            const q = rv[k]?.disp_req;
            if (q && q.resolved) {
                const rest = { ...q };
                delete rest.resolved;
                delete rest.resolved_by;
                delete rest.resolved_at;
                rv[k] = { ...rv[k], disp_req: rest };
                reopened += 1;
            }
        });
        if (reopened) patch.reviews = rv;
        const tag = patch.disposition ? ` (처리방안 ${dispositionLabel(report.disposition)} → ${dispositionLabel(patch.disposition)} 원복)` : '';
        act('최종반려', patch, `${comment}${tag}${dTag(g.deputy)}`);
    };
    const doCloseSubmit = () => {
        const items = cleanCosts(costItems);
        /* B-21 — 「1건 이상 필수」는 1차(종합검토)로 이동. 1차가 있으면 추가분 0건도 허용한다.
           1차가 없는 기존 문서는 종전 검증(1건 이상 + 0원 사유)을 그대로 유지한다. */
        if (!hasStage1 && items.length === 0) return setErr('품질비용 항목을 1건 이상 입력하세요 (없으면 0원 + 사유).');
        const cerr = validateCosts(costItems); if (cerr) return setErr(cerr);
        /* 1차 확정분 수정 — 금액 검증 + 수정 사유 필수 */
        for (let i = 0; i < stage1Locked.length; i++) {
            const e = s1Edits[i];
            if (!e?.on) continue;
            if (!String(e.amount ?? '').trim()) return setErr('수정한 처리방안 비용 항목의 금액을 입력하세요 (0원이면 0 입력).');
            if (/[^0-9]/.test(String(e.amount).replace(/[,\s]/g, ''))) return setErr('금액은 숫자만 입력하세요 (소수점·음수 불가).');
            if (!String(e.why ?? '').trim()) return setErr('처리방안 비용을 수정하려면 수정 사유가 필요합니다.');
        }
        const s1Rows = stage1Locked.map((c, i) => s1Edits[i]?.on
            ? { label: c.label, amount: numOf(s1Edits[i].amount), dept: c.dept, stage: '수정', edit_why: String(s1Edits[i].why).trim(), ...recFlag(c) }
            : { label: c.label, amount: Number(c.amount || 0), dept: c.dept, stage: '처리방안', ...recFlag(c) });
        const addRows = items.map(c => ({ label: String(c.label).trim(), amount: numOf(c.amount), stage: '완료확인', ...recFlag(c) }));
        const s1Total = costTotals(s1Rows).cost;                          // 비용만 — 회수는 recovery_total로 따로
        const allTotals = costTotals([...s1Rows, ...addRows]);
        const total = allTotals.cost;
        /* 2차(추가 발생분)는 0원이어도 사유가 필요 없다 — 0원 사유는 1차 없는 기존 문서에서만 유지 */
        if (!hasStage1 && total === 0 && !zeroWhy.trim()) return setErr('품질비용 0원은 사유를 기입해야 합니다.');
        if (total > MAX_AMOUNT_TOTAL) return setErr(`품질비용 합계가 ${MAX_AMOUNT_LABEL}원을 넘을 수 없습니다 (현재 ${fmtWon(total)}). 금액을 확인해 주십시오.`);
        if (car === '유' && !carNo.trim()) return setErr('시정조치 유 선택 시 CAR 번호는 필수입니다.');
        const closed = {
            note: comment.trim() || '부적합품 처리 결과 확인 완료.',
            cost_items: [...s1Rows, ...addRows], cost_total: total,
            zero_why: (!hasStage1 && total === 0) ? zeroWhy.trim() : '',
            car, car_no: car === '유' ? carNo.trim() : '', at: nowIso(), by: user?.name
        };
        if (hasStage1) closed.cost_stage1_total = s1Total;
        if (allTotals.recovery > 0) closed.recovery_total = allTotals.recovery;
        /* H-③ 처리확인 증빙 — 기존 첨부와 같은 저장소(ncr_attachments), category 4로 구분해 건별 INSERT.
           작성화면 첨부(1·2·3)와 겹치지 않으므로 기존 화면·인쇄 로직이 영향받지 않는다.
           by(올린 사람)는 여기서만 남긴다 — 1~3은 작성자가 올린 것이라 인쇄 목록에서 author_name으로 대신한다. */
        const saveEvid = closedAtts.length === 0 ? null : async () => {
            const at = nowIso();
            for (const a of closedAtts) {
                /* v10.2 — 실파일은 버킷에 올리고 표에는 경로만 남긴다.
                   업로드가 실패하면 예외가 올라가 act()의 pre 단계에서 상신이 중단된다. */
                const p = await uploadAtt(report.id, a.name, a.dataurl);
                await api.fetch('/ncr_attachments', {
                    method: 'POST',
                    body: { report_id: report.id, category: ATT_CAT.CLOSED, name: a.name, path: p, at, by: user?.name || '' }
                });
            }
        };
        act('완료확인', { status: '종결승인 대기', closed },
            `완료확인 · 품질비용 ${fmtWon(total)}${car === '유' ? ' · CAR ' + carNo : ''}${closedAtts.length ? ` · 증빙 ${closedAtts.length}건` : ''}`,
            undefined, saveEvid);
    };
    const doCloseApprove = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        act('종결승인', { status: '종결' }, `${comment || '종결 승인'}${dTag(g.deputy)}`);
    };
    const doCloseReject = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('반려 사유는 필수입니다 (예: 품질비용 재산정).');
        act('종결반려', { status: '처리중', closed: null }, `${comment}${dTag(g.deputy)}`);
    };
    const doVoidApprove = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        const q = report.void_req || {};
        const base = comment || `무효 승인 — ${q.kind || ''}`;
        act('무효승인', { status: '무효', void_note: `[${q.kind || '기타'}] ${q.note || ''}`.trim() }, `${base}${dTag(g.deputy)}`);
    };
    const doVoidReject = () => {
        const g = qaGate();
        if (!g.ok) return setErr(g.msg);
        if (!comment.trim()) return setErr('무효 반려 사유는 필수입니다.');
        act('무효반려', { status: voidReturnStatus(report), void_req: null }, `${comment}${dTag(g.deputy)}`);
    };
    /* v10.2 D-06 — 회수 시 이전 회차 회람 기록도 초기화(재발행 시 오염 방지) */
    /* 073 — 회람 부서 지정(대상·제외)은 남긴다 → 이어쓰기가 그대로 복원(기본 3부서로 덮이던 것 · 069 W3-D3). 회신·결재 기록은 D-06대로 비움.
       담당자 칸은 마지막 기록(회신했으면 회신자) — 처음 지정자는 따로 보관하지 않음.
       replaceReviews: 병합(ncr_patch_report)이 아니라 종전처럼 열 전체 PATCH — 그 함수는 judge_plan 열을 받지 않는다 */
    const doWithdraw = () => act('회수', { status: '작성중', tech_reply: null, judge_plan: null, reviews: recallReviews(report), replaceReviews: true }, comment || '회수');
    /* v10.2 D-08 — 무효 2단 결재: 품질담당 상신 → 품질부서장 승인.
       절차서 5.5.1(품질보증부서장 승인으로 완결) 정신 적용. 무효는 되돌릴 수 없고 통계에서 제외되므로
       상신자·승인자·구분·사유를 모두 실명으로 남긴다. */
    const doVoid = () => {
        if (!voidKind) return setErr('무효 구분을 선택하세요 (중복 발행 · 오기재/착오 발행 · 부적합 아님으로 판명 · 기타).');
        if (!comment.trim()) return setErr('즉시종결(무효) 사유는 필수입니다.');
        act('무효상신', { status: '무효승인 대기', void_req: { kind: voidKind, note: comment.trim(), by: user?.name, company: ro.company, at: nowIso(), from: report.status } }, `[${voidKind}] ${comment.trim()}`);
    };

    /* ── 레거시(v10.0) 단선 결재 — 기존 로직 보존 ── */
    /* v10.2 D-04 — 레거시 문서도 절차서 5.3.4 용어로 통일. 구 용어(반품·특채(그대로 사용))는
       기존 문서 값 표시용으로만 남기고 신규 선택지에서는 제외한다. */
    const DISPS_LEGACY = ['재작업', '수리', '폐기', '불채용(반송)', '특채(Concession)'];
    const legacyApprovable = !newFlow && canApprove(user, report, settings);
    /* v10.2 G-① 미아 문서 방지 — 작성자 회수 판정을 「이력 기반」에서 「현재 상태 기반」으로 바꾼다.
       종전: 이력에 '승인'·'특채 상신'·'특채 승인'·'특채 불가' 중 하나라도 있으면 영구 false.
       F영역 실측(08-22 #23·#49): 레거시 특채 문서가 [특채 불가]로 '발행'에 떨어지면
       ─ 그 문서의 dept(구매부)에 결재 자격자(부장·차장·admin)가 0명이라 아무도 결재할 수 없고
       ─ 이력에 '특채 상신'이 남아 있어 작성자 회수도 영구 차단 → DB를 직접 고치는 것 외에 복구 경로가 없었다.
       「과거에 무슨 일이 있었나」가 아니라 「지금 어떤 상태인가」로 판정한다(신규-1과 같은 원칙).
       진행 중 상태(발행·특채 판단)면 작성자는 언제든 회수해 작성중으로 되돌릴 수 있고,
       이미 끝난 문서(종결·무효·반려)는 목록에 없으므로 되살아나지 않는다. */
    const LEGACY_WITHDRAWABLE = ['발행', '특채 판단'];
    const legacyWithdraw = !newFlow && isAuthor && LEGACY_WITHDRAWABLE.includes(report.status);
    const doLegacy = (action, nextStatus, cmt, patch) => act(action, { status: nextStatus, ...(patch || {}) }, cmt);
    const submitLegacy = () => {
        /* 레거시(v10.0) 단선 결재도 쓰기 직전 재판정한다 — 현재는 canApprove가 fail-closed라
           버튼이 뜨지 않지만, 렌더 가드 하나에만 의존하지 않는다(B-20 #1의 교훈). */
        /* 회수는 작성자 권한이라 결재 설정과 무관하다 — 게이트 두 줄 모두에서 면제해야 한다.
           재검증 실측(08-22): 첫 줄에서 면제를 빠뜨려 설정 지연창에 회수가 거부됐다(v10.1 회수는 정상). */
        if (mode !== 'lg_withdraw') {
            if (!settings) return setErr('결재 설정을 불러오는 중입니다 — 잠시 후 다시 시도해 주십시오.');
            if (!canApprove(user, report, settings)) return setErr('이 문서를 결재할 권한이 없습니다.');
        }
        const cmt = comment.trim();
        if (mode === 'lg_approve') {
            if (!dispo) { setErr('처리방안을 선택하세요.'); return; }
            if (dispo.startsWith('특채')) doLegacy('특채 상신', '특채 판단', cmt, { disposition: dispo });
            else doLegacy('승인', '종결', cmt, { disposition: dispo });
        }
        else if (mode === 'lg_reject') { if (!cmt) return setErr('반려 시 의견은 필수입니다.'); doLegacy('반려', '반려', cmt); }
        /* v10.2 G-③ — 레거시 특채 승인에도 유형 가드를 건다.
           종전에는 이 경로만 유형 없이 '종결'로 직행해, v10.1 경로(doSpecialApprove)에는 있는
           「유형 없는 특채 확정 금지」(절차서 5.3.4·5.3.7) 기준이 레거시에서만 뚫려 있었다.
           에러 문구·유형 목록(settings.concession_types)은 v10.1 경로와 같은 것을 쓴다.
           ※ 이미 유형 없이 종결된 과거 문서는 건드리지 않는다(소급 수정 금지) — 이 가드는 새 확정에만 적용된다. */
        else if (mode === 'lg_tokOk') {
            if (!okConc) return setErr('특채 유형을 선택하세요 — 유형 없이는 특채를 확정할 수 없습니다.');
            doLegacy('특채 승인', '종결', cmt, { concession_type: okConc });
        }
        else if (mode === 'lg_tokNo') { if (!cmt) return setErr('특채 불가 시 사유는 필수입니다.'); doLegacy('특채 불가', '발행', cmt); }
        /* G-① — 회수는 이력에 「어느 상태에서 되돌렸는지」가 남아야 나중에 경위를 읽을 수 있다 */
        else if (mode === 'lg_withdraw') doLegacy('회수', '작성중', cmt || `작성자 회수 — ${report.status} → 작성중 (내용 보완 후 재발행)`);
    };

    const myTurn = myTurnV101(user, report, settings);
    /* 설정 미로딩·조회실패로 차석 대결이 잠겼고, 하필 manager의 대결 차례인 경우에만 안내한다. */
    const deputyLockNotice = ro.role === 'manager' && settings && (!settings.loaded || !settings.approval_row) && (
        newFlow
            ? (report.status === '회람중' && reviews[ro.company]?.state === 'staffDone')
            : ((report.status === '발행' && ro.company === report.dept) || (report.status === '특채 판단' && ro.isQa))
    );
    const canWithdrawV101 = newFlow && isAuthor && ['발행승인 대기', '기술문의', '특채판단', '특채승인 대기', '특채요청 결재 대기', '회람중'].includes(report.status);
    const canVoid = newFlow && ro.isQaStaff && VOIDABLE_STATUSES.includes(report.status);   // 12-04 현상태 무효 — 회람중에서도 회수 없이 상신
    const reviewDisplayRows = Object.entries(reviews).flatMap(([dept, row]) => [
        ...(Array.isArray(row?.review_rounds) ? row.review_rounds.map((r, i) => ({ dept, row: r, round: Number(r.round_no || i + 1), archived: true })) : []),
        { dept, row: row || {}, round: Number(row?.round_no || 1), archived: false }
    ]);

    const pairs = (() => { const m = new Map(); atts.filter(a => a.category === 1).forEach(a => { const k = a.pair_no || 1; if (!m.has(k)) m.set(k, {}); m.get(k)[a.kind === '정상' ? 'good' : 'bad'] = a; }); return [...m.entries()].sort((x, y) => x[0] - y[0]).map(e => e[1]); })();
    const drawings = atts.filter(a => a.category === 2);
    const refDocs = atts.filter(a => a.category === 3);
    const closedEvid = atts.filter(a => Number(a.category) === ATT_CAT.CLOSED);   // H-③ 첨부#4 처리확인 증빙
    const reqDocs = atts.filter(a => Number(a.category) === ATT_CAT.REQUEST);     // 09-02 첨부#5 특채 요청서(933-16)
    const techDocs = atts.filter(a => Number(a.category) === ATT_CAT.TECH);       // 10-07(080) 첨부#6 기술 검토 증거자료
    /* 11-17 상세 QA — 표시 전용 파생값 */
    const isClosedDone = newFlow && report.status === '종결' && !!report.closed;
    const hasClosed = newFlow && !!report.closed;                                            // 완료확인 상신됨(종결반려 땐 closed=null)
    const costTotal = hasClosed ? report.closed.cost_total : report.cost_stage1?.total;      // ③ 상신·종결=최종 합계, 그 전=처리방안 1차
    const costRecovery = hasClosed ? report.closed.recovery_total : costTotals(report.cost_stage1?.items).recovery;
    const techSummary = newFlow ? (report.tech_reply?.summary || '') : '';                    // ② 전문은 보라 상자 한 곳에만
    const TECH_REF = '(위 기술 회신 참조)';
    const shortTech = (s) => (techSummary && String(s || '').includes(techSummary) ? String(s).replace(techSummary, TECH_REF) : s);
    const noDeptCosts = (report.cost_stage1?.items || []).filter(c => !c.dept);               // ③ 회람 표에 안 잡히는 비용
    const keyEvid = [...pairs.map(p => p.bad).filter(Boolean).map(a => ['불량 사진', a]), ...reqDocs.map(a => ['특채 요청서', a]),
        ...techDocs.map(a => ['기술 증거', a]), ...closedEvid.map(a => ['처리확인 증빙', a])];   // ⑤ 머리 근처 바로가기
    const decided = newFlow && !isClosedDone ? priorDecisions(report, history) : [];         // 261223 맨 위 「앞에서 결정된 내용」
    const closedAt = (history || []).filter(h => h.action === '종결승인').pop()?.at || report.closed?.at;

    /* ── H-③ 처리확인 증빙 담기 (완료확인 패널 전용) ──
       사진·파일 둘 다 받는다. 작성화면과 같은 processAnyFile을 통과시켜
       이미지는 1280px JPEG로 축소되고, 비이미지는 5MB를 넘으면 거절된다. */
    const addClosedFiles = async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        setAttErr(null);
        try {
            const rows = await Promise.all(files.map(processAnyFile));
            setClosedAtts(l => [...l, ...rows]);
        } catch (er) { setAttErr('파일 처리 실패: ' + (er.message || er)); }
    };
    /* 09-02 특채 요청서(933-16) 담기 (회람 검토 회신 패널 전용) — addClosedFiles와 같은 규칙(processAnyFile) */
    const addReqFiles = async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        setReqErr(null);
        // 차장 결정 2: 특채 요청서는 PDF·사진만 받는다(워드·엑셀은 화면·인쇄에 본문을 못 싣는다). 형식 제한을 풀려면 아래 줄과 파일 입력의 accept 를 지운다.
        if (files.some(f => !(f.type === 'application/pdf' || f.type.startsWith('image/') || /\.pdf$/i.test(f.name)))) return setReqErr('특채 요청서는 서명된 PDF 또는 사진 파일로 올려 주세요.');
        try {
            const rows = await Promise.all(files.map(processAnyFile));
            setReqAtts(l => [...l, ...rows]);
        } catch (er) { setReqErr('파일 처리 실패: ' + (er.message || er)); }
    };
    /* 10-07(080) 기술 검토 증거자료 담기 (기술 회신 패널 전용) — addReqFiles 와 같은 규칙. 형식 제한 없음(9/30 「자유양식」) */
    const addTechFiles = async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        setErr(null);
        try {
            const rows = await Promise.all(files.map(processAnyFile));
            setTechAtts(l => [...l, ...rows]);
        } catch (er) { setErr('파일 처리 실패: ' + (er.message || er)); }
    };
    /* H-① 캡처 붙여넣기 — 대상은 'closed'(시뮬레이터 pendClosed와 같은 자리) · 09-02 'req'(특채 요청서) 추가 */
    const pz = useCapturePaste(async (target, file) => {
        if (target === 'req') {
            setReqErr(null);
            try {
                const row = await processAnyFile(file);
                setReqAtts(l => [...l, row]);
            } catch (er) { setReqErr('캡처 처리 실패: ' + (er.message || er)); }
            return;
        }
        if (target === 'tech') {   // 10-07(080) 기술 검토 증거자료
            setErr(null);
            try {
                const row = await processAnyFile(file);
                setTechAtts(l => [...l, row]);
            } catch (er) { setErr('캡처 처리 실패: ' + (er.message || er)); }
            return;
        }
        if (target !== 'closed') return;
        setAttErr(null);
        try {
            const row = await processAnyFile(file);
            setClosedAtts(l => [...l, row]);
        } catch (er) { setAttErr('캡처 처리 실패: ' + (er.message || er)); }
    });

    /* 261202 패널이 열려 있는 동안 의견 글을 쓰는 대로 이 브라우저에 저장한다([취소]·창 닫힘 때는 mode 가 비어 저장분을 건드리지 않는다) */
    useEffect(() => { if (mode) saveReplyDraft(user?.email, report.id, mode, comment); }, [comment, mode]);
    const openPanel = (m) => {
        setMode(m); setComment(loadReplyDraft(user?.email, report.id, m)); setErr(null);   // 261202 쓰던 글이 있으면 되살린다
        /* G-③ — 레거시 특채 승인 패널은 열 때마다 유형 선택을 비운다(직전 문서 값이 남아 잘못 확정되는 것 방지) */
        if (m === 'lg_tokOk') setOkConc('');
        /* B-20/B-21 패널 상태 시딩 — 새 필드가 없는 기존 문서에서도 안전한 기본값으로 시작한다 */
        if (m === 'deptStaff') {
            /* 부서 내 재검토·재질의로 다시 회신할 때 직전 회신의 비용·변경 요청을 되살린다.
               담당이 의도적으로 지우면 지워지고, 방치하면 그대로 유지된다(소리 없는 유실 방지). */
            const mineRv = reviews[ro.company] || {};
            const prevItems = Array.isArray(mineRv.cost_items) ? mineRv.cost_items : [];
            setDeptCostOn(prevItems.length > 0);
            setDeptCosts(prevItems.length > 0 ? costRowsForEdit(prevItems) : [{ label: '', amount: '' }]);
            const openReq = (mineRv.disp_req && !mineRv.disp_req.resolved) ? mineRv.disp_req : null;   // 미해결분만
            setDispReqOn(!!openReq && dispTargets.length > 0);
            setDispReqTo(openReq && dispTargets.includes(openReq.to) ? openReq.to : (dispTargets[0] || ''));
            /* 09-02: 특채 요청서 담아둔 것도 비운다 — H-③ close 패널과 같은 이유(직전 문서 파일이 남아 잘못 올라가는 것 방지) */
            setReqAtts([]); setReqErr(null); pz.setHover(null); pz.pin(null);
        }
        if (m === 'qaSubmit') { setDispDecisions({}); setConcPick(provisionalConc); setStage1Items(seedStage1()); setZeroWhy(report.cost_stage1?.zero_why || ''); }
        if (m === 'requestDecision') { setReqDecision(''); setReqConfirm(false); }
        /* H-③: 패널을 열 때 증빙 담아둔 것도 비운다 — 직전에 열었다 닫은 문서의 사진이 남아 잘못 올라가는 것 방지 */
        if (m === 'close') { setS1Edits({}); setCostItems([{ label: '', amount: '' }]); setZeroWhy(''); setClosedAtts([]); setAttErr(null); pz.setHover(null); pz.pin(null); }
    };
    const inputCls = F.input;
    const btnP = F.btnP;
    const btnO = F.btn;

    /* 모듈 스코프 Panel에 넘길 공통 props — 렌더마다 값만 바뀌고 컴포넌트 신원은 고정된다(포커스 유지) */
    const panelBase = {
        comment, setComment, saving, inputCls, btnO, btnP,
        onCancel: () => { setMode(null); setComment(''); setErr(null); setReqAtts([]); setReqErr(null); setTechAtts([]); }   // 09-02: 특채 요청서 담아둔 것도 비운다 · 10-07: 기술 증거자료도
    };
    /* 10-07(080) 기술 검토 증거자료(첨부#6) 칸 — 담당·부서장 패널 공용. 특채 요청서(#5) 칸과 같은 UI·같은 저장소(ncr_attachments, category 6).
       부서장 패널에서는 담당이 올린 것이 「기존 첨부」로 보이고 PDF 는 펼쳐 볼 수 있다. */
    const techBox = (
        <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-2" data-tech-att>
            <div className="text-xs font-semibold text-[#0f172a]">기술 검토 증거자료 첨부 <span className="font-normal text-[#475569]">— 선택 (자료가 없으면 검토 의견에 근거를 적어 주세요)</span></div>
            <p className="text-xs text-[#475569]">시험·검토 근거 자료. 형식 제한 없음, 파일당 20MB(이미지는 자동 축소). PDF 는 화면에서 바로 볼 수 있습니다.</p>
            {techDocs.length > 0 && (
                <div className="space-y-1">
                    <div className="text-xs font-semibold text-[#475569]">기존 첨부 {techDocs.length}건</div>
                    {techDocs.map((a, i) => <AttView key={a.id ?? i} a={a} />)}
                </div>
            )}
            {techAtts.length > 0 && (
                <div className="grid grid-cols-3 md:grid-cols-4 gap-2">
                    {techAtts.map((a, i) => (
                        <div key={i} className="relative">
                            {isImageAtt(a)
                                ? <img src={attUrl(a)} alt={a.name} className={F.thumb} />
                                : <div className="w-full aspect-[4/3] flex flex-col items-center justify-center gap-1 rounded-none border border-[#cbd5e1] bg-[#f1f5f9] px-1">
                                    <FileIcon className="w-6 h-6 text-[#475569]" />
                                    <span className="text-[11px] text-[#475569] tabular-nums truncate max-w-full">{a.name}</span>
                                </div>}
                            <button type="button" onClick={() => setTechAtts(l => l.filter((_, j) => j !== i))}
                                className={F.rmBtn}>
                                <Trash2 className="w-3 h-3" />
                            </button>
                            <div className="text-[11px] text-[#475569] tabular-nums truncate mt-0.5">{a.name}</div>
                        </div>
                    ))}
                </div>
            )}
            <PasteZone {...pz} target="tech" />
            <label className={F.btnSm}>
                <Plus className="w-3.5 h-3.5" /> 파일 추가
                <input type="file" multiple className="hidden" onChange={addTechFiles} />
            </label>
        </div>
    );

    /* ── B-20/B-21 · 회람 검토 회신 패널 하단 (검토 의견 입력칸 아래) ── */
    const deptStaffExtra = (
        <div className="space-y-3">
            {dispTargets.length > 0 && (
                <div className="rounded-none border border-[#f59e0b] bg-[#fef3c7] p-3 space-y-2">
                    <label className="flex items-center gap-2 text-sm font-semibold text-[#b45309]">
                        <input type="checkbox" checked={dispReqOn}
                            onChange={e => { setDispReqOn(e.target.checked); if (e.target.checked && !dispReqTo) setDispReqTo(dispTargets[0]); }} />
                        처분방안 변경 · 특채 요청
                    </label>
                    {dispReqOn && (<>
                        <select value={dispReqTo} onChange={e => setDispReqTo(e.target.value)} className={inputCls} aria-label="변경할 처분방안">
                            <option value="">— 선택 —</option>
                            {dispTargets.map(d => <option key={d} value={d}>{d}</option>)}
                        </select>
                        <p className="text-xs text-[#b45309]">현재 <b>{dispositionLabel(report.disposition) || '미정'}</b> → 변경 요청. 위 검토 의견이 변경 사유로 함께 전달됩니다.</p>
                        {dispReqTo === CONCESSION && <p className="text-xs font-semibold text-[#334155]">특채 요청입니다 — 특채 유형은 품질보증부가 수락하면서 정합니다. 요청 사유(불량 정도·사용 가능 판단 근거)를 검토 의견에 구체적으로 적어 주십시오.</p>}
                        {/* ── 09-02 특채 요청서(933-16, 첨부#5) — 특채 요청이면 서명본 첨부 필수(차장 확정).
                            H-③ 처리확인 증빙(#4) 칸과 같은 UI·같은 저장소(ncr_attachments, category 5). ── */}
                        {dispReqTo === CONCESSION && (
                            <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-2" data-req-att>
                                <div className="text-xs font-semibold text-[#0f172a]">특채 요청서(933-16) 첨부 — 필수</div>
                                <p className="text-xs text-[#475569]">서명 완료본 스캔 — PDF 또는 사진만(PDF 권장), 파일당 20MB(이미지는 자동 축소)</p>
                                {reqDocs.length > 0 && (
                                    <div className="space-y-1">
                                        <div className="text-xs font-semibold text-[#475569]">기존 첨부 {reqDocs.length}건</div>
                                        {reqDocs.map((a, i) => (
                                            <a key={a.id ?? i} href={attUrl(a)} target="_blank" rel="noreferrer" onClick={viewClick(a, reqDocs)} className={`block ${F.fileLink}`}>{a.name}</a>
                                        ))}
                                    </div>
                                )}
                                {reqAtts.length > 0 && (
                                    <div className="grid grid-cols-3 md:grid-cols-4 gap-2">
                                        {reqAtts.map((a, i) => (
                                            <div key={i} className="relative">
                                                {isImageAtt(a)
                                                    ? <img src={attUrl(a)} alt={a.name} className={F.thumb} />
                                                    : <div className="w-full aspect-[4/3] flex flex-col items-center justify-center gap-1 rounded-none border border-[#cbd5e1] bg-[#f1f5f9] px-1">
                                                        <FileIcon className="w-6 h-6 text-[#475569]" />
                                                        <span className="text-[11px] text-[#475569] tabular-nums truncate max-w-full">{a.name}</span>
                                                    </div>}
                                                <button type="button" onClick={() => setReqAtts(l => l.filter((_, j) => j !== i))}
                                                    className={F.rmBtn}>
                                                    <Trash2 className="w-3 h-3" />
                                                </button>
                                                <div className="text-[11px] text-[#475569] tabular-nums truncate mt-0.5">{a.name}</div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <PasteZone {...pz} target="req" />
                                <label className={F.btnSm}>
                                    <Plus className="w-3.5 h-3.5" /> 파일 추가
                                    <input type="file" multiple accept="application/pdf,image/*" className="hidden" onChange={addReqFiles} />
                                </label>
                                {reqErr && <div className="text-xs text-[#be123c]">{reqErr}</div>}
                            </div>
                        )}
                    </>)}
                    <p className="text-xs text-[#475569]">부서장이 승인하면 부서 공식 의견으로 품질보증부에 전달됩니다. 품질보증부는 <b>수락 · 거절 · 반송</b> 중 하나로 판단하며, 특채로 수락된 건은 품질부서장 최종승인을 받습니다. 회수·재발행 없이 이 문서에 이력으로 남습니다.</p>
                </div>
            )}
            <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-2">
                <label className="flex items-center gap-2 text-sm font-semibold text-[#0f172a]">
                    <input type="checkbox" checked={deptCostOn} onChange={e => setDeptCostOn(e.target.checked)} />
                    품질비용 있음
                </label>
                <p className="text-xs text-[#475569]">강제가 아닙니다 — 검토 의견에 적으셔도 됩니다</p>
                {deptCostOn && <CostRows rows={deptCosts} setRows={setDeptCosts} addLabel="＋ 항목 추가" placeholder="항목명 (예: 주물비)" inputCls={inputCls} />}
            </div>
        </div>
    );

    /* ── B-20/B-21 · 종합검토 패널 상단 ── */
    const qaExtra = (
        <div className="space-y-3">
            {pendingDispReqs.map(({ dept, req }) => (
                <div key={dept} className="rounded-none border border-[#f59e0b] bg-[#fef3c7] p-3 space-y-1.5">
                    <div className="text-sm font-semibold text-[#b45309]">⚠ 처분방안 변경 요청 — {dept} {req.by}</div>
                    <div className="text-sm font-semibold text-[#0f172a]">{dispositionLabel(report.disposition) || '—'}&nbsp; → &nbsp;{dispositionLabel(req.to)}</div>
                    <div className="text-sm text-[#334155] whitespace-pre-wrap">&ldquo;{req.note}&rdquo;</div>
                    <div className="flex gap-5 text-sm pt-0.5">
                        {['수락', '거절', '반송'].map(v => (
                            <label key={v} className="flex items-center gap-1.5">
                                <input type="radio" name={`dispdec-${dept}`} checked={dispDecisions[dept] === v}
                                    onChange={() => setDispDecisions(p => ({ ...p, [dept]: v }))} />{v}
                            </label>
                        ))}
                    </div>
                    {dispDecisions[dept] === '거절' && <p className="text-xs text-[#be123c]">거절 — 처리방안은 그대로 두고 회람을 계속합니다. 거절 사유를 아래 종합검토 의견에 반드시 적어 주세요.</p>}
                    {dispDecisions[dept] === '반송' && <p className="text-xs text-[#b45309]">반송 — {dept}로 되돌려 다시 회신받습니다. 문서는 회람중으로 돌아가며 다른 부서 회신은 그대로 유지됩니다.</p>}
                </div>
            ))}
            {/* 특채요청서 검토 — 담당자가 유형을 판단해 부서장 5갈래 결재로 상신 */}
            {dispConcOn && (
                <div className="rounded-none border border-[#cbd5e1] bg-[#f1f5f9] p-3 space-y-1.5">
                    <div className="text-sm font-semibold text-[#334155]">특채요청서 검토 — 특채 유형 판단 (필수)</div>
                    <select value={concPick} onChange={e => setConcPick(e.target.value)} className={inputCls} aria-label="특채 유형">
                        <option value="">— 선택 —</option>
                        {(settings?.concession_types || []).map(c => <option key={c} value={c}>{concessionTypeLabel(c)}</option>)}
                    </select>
                    <p className="text-xs text-[#334155]">담당자가 요청서와 근거를 검토해 유형을 판단합니다. 상신 뒤 품질부서장이 기술검토·품질판단·승인불가·내부 재검토·요청 부서 보완 중 하나로 결재합니다.</p>
                </div>
            )}
            {!dispConcOn && (
                <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-2">
                    <div className="text-xs font-semibold text-[#0f172a]">★ 1차 · 처리방안 비용 확정</div>
                    <p className="text-xs text-[#475569]">부서·항목별로 나눠 입력하면 합계가 자동 산출됩니다</p>
                    <CostRows rows={stage1Items} setRows={setStage1Items} addLabel="＋ 항목 추가" placeholder="항목명 (예: 주물비)" showDept inputCls={inputCls} />
                    {sumCosts(stage1Items) === 0 && (
                        <input className={inputCls} placeholder="0원 사유 (예: 불채용(반송) — 당사 비용 발생 없음) — 필수" value={zeroWhy} onChange={e => setZeroWhy(e.target.value)} />
                    )}
                </div>
            )}
            {/* 09-02 특채 요청서(933-16, 첨부#5) — 종합검토가 요청서를 바로 열어볼 수 있게 목록만 보인다(차단 없음).
                시공 전에 올라온 특채 요청은 요청서가 없으므로 회색 안내만 남긴다. */}
            {(reqDocs.length > 0 || pendingDispReqs.some(({ req }) => req.to === CONCESSION)) && (
                <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-1">
                    <div className="text-xs font-semibold text-[#0f172a]">특채 요청서(933-16) {reqDocs.length > 0 && <span className="font-normal text-[#475569]">{reqDocs.length}건</span>}</div>
                    {reqDocs.length === 0
                        ? <p className="text-xs text-[#475569]">특채 요청서 없음(시공 전 요청)</p>
                        : reqDocs.map((a, i) => <AttView key={a.id ?? i} a={a} open onView={x => viewClick(x, reqDocs)} />) /* 10-07(080) PDF·사진은 링크 아래에 바로 펼쳐 보인다 */}
                </div>
            )}
        </div>
    );

    return (
        <div className={view ? `${F.scrim} 2xl:justify-start 2xl:gap-4` : F.scrim} style={view ? { zIndex: 51 } : undefined /* 보기 칸이 열린 동안은 떠 있는 채팅 버튼(z-50)이 사진·PDF 를 가리지 않게 */}
            /* 261201 바깥 바탕을 「누르고 떼기」 둘 다 했을 때만 닫는다 — 글을 끌어 고르다 창 밖에서 손을 떼면 닫혀서 쓰던 회신이 사라졌다 */
            onMouseDown={e => { scrimDown.current = e.target === e.currentTarget; }}
            onMouseUp={e => { if (e.target !== e.currentTarget) scrimDown.current = false; }}
            onClick={e => { if (scrimDown.current && e.target === e.currentTarget) onClose(); scrimDown.current = false; }}>
            <div className={view ? `${F.dialog} max-w-3xl 2xl:shrink-0` : `${F.dialog} max-w-3xl`} onClick={e => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-3 border-b border-[#cbd5e1] sticky top-0 bg-white z-10">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className={`${F.docNo} text-base`}>{report.ncr_no}</span>
                        <span className={`${STATUS_BADGE[report.status] || STATUS_BADGE['작성중']}`}>{statusLabel(report.status)}</span>
                        {report.tech_flag && <span className={F.pillHue}>기술문의</span>}
                        {newFlow && techRejected(report) && <span className={F.pillNeg}>기술 반려</span>}
                        {report.status === '무효승인 대기' && report.void_req && <span className={F.pillNeu}>무효 상신 · {report.void_req.kind}</span>}
                        {(report.disposition || '').startsWith('특채') && !isProvisionalDisp(report) && <span className={F.pillHue}>특채</span>}
                        {!newFlow && <span className={F.pillMuted}>구 흐름 문서</span>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <button onClick={() => setShowPrint(true)} disabled={history === null} className={`${F.btn} disabled:cursor-wait`}>
                            <Printer className="w-3.5 h-3.5 mr-1.5" /> 인쇄
                        </button>
                        <button onClick={onClose} className={F.iconBtn}><X className="w-5 h-5" /></button>
                    </div>
                </div>

                <div className="p-4 sm:p-6 space-y-5">
                    {newFlow && report.reject_note && report.status === '작성중' && (
                        <div className={`${F.alert} whitespace-pre-wrap`}>↩ {report.reject_note} — 작성 화면(이어쓰기)에서 보완 후 재상신하세요.</div>
                    )}
                    {/* v10.2 G-⑧ — 종전 문구는 「통계 제외」라고 단언했으나 무효를 빼는 집계 코드는 어디에도 없다.
                        결재함 「완료」 탭에도 그대로 포함된다(F #72 실측). 사실대로 「직접 걸러내야 한다」로 고친다. */}
                    {newFlow && report.status === '무효' && (
                        <div className={F.info}>
                            즉시종결(무효) — <span className="whitespace-pre-wrap">{report.void_note || '사유 미기재'}</span> · 넘버링 유지
                            <span className="block text-xs text-[#475569]">통계에서 자동으로 빠지지는 않습니다 — 집계할 때 부적합 대장(엑셀)의 「상태」 열에서 <b>무효</b>를 직접 걸러내십시오.</span>
                        </div>
                    )}

                    {/* 261223 긴급회의 — 회람 받는 부서가 앞 단계 결정을 제목처럼 먼저 보게 한다 */}
                    {decided.length > 0 && (
                        <div className="rounded-none bg-[#fef3c7] border border-[#f59e0b] px-4 py-3 space-y-2.5">
                            <div className="text-xs font-semibold text-[#334155]">앞에서 결정된 내용</div>
                            {decided.map(d => (
                                <div key={d.dept}>
                                    <div className="flex flex-wrap items-baseline gap-x-2">
                                        <span className="text-sm font-semibold text-[#334155]">{d.dept}</span>
                                        <span className={`text-xl font-bold ${d.no ? 'text-[#be123c]' : 'text-[#0f172a]'}`}>{d.verdict}</span>
                                        <span className="text-xs text-[#334155]">{d.by} · {fmtDT(d.at)}</span>
                                    </div>
                                    {d.text && <div className="text-sm text-[#0f172a] whitespace-pre-wrap">{d.text}</div>}
                                </div>
                            ))}
                            {techRejected(report) && <div className="text-sm font-semibold text-[#be123c]">⚠ 응용기술팀이 반려한 방법은 승인된 것이 아닙니다.</div>}
                        </div>
                    )}
                    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-3 text-sm">
                        <div><div className={F.k}>발생일</div><div className={F.v}>{report.occur_date || report.date || '—'}</div></div>
                        <div><div className={F.k}>업체(발생처)</div><div className={F.v}>{report.supplier}{report.supplier_code ? <span className="ml-1 text-[11px] tabular-nums text-[#475569]">{report.supplier_code}</span> : null}</div></div>
                        <div><div className={F.k}>도면번호</div><div className={F.v}>{report.drawing_no || '—'}</div></div>
                        <div className="col-span-2"><div className={F.k}>품명</div><div className={F.v}>{report.item_name}{report.item_code ? <span className="ml-1 text-[11px] tabular-nums text-[#475569]">{report.item_code}</span> : null}</div></div>
                        <div><div className={F.k}>수량 (부적합/전체)</div><div className="text-sm text-[#0f172a] tabular-nums"><span className="text-[#be123c] font-semibold">{report.qty_defect}</span> / {report.qty_unknown ? '파악중' : report.qty_total}</div></div>
                        <div><div className={F.k}>부적합 코드</div><div className={F.v}>{[report.code, settings?.codes?.[report.code], report.code_etc].filter(Boolean).join(' — ') || '—'}</div></div>
                        <div><div className={F.k}>처리방안</div><div className={F.v}>{dispositionShown(report) || '—'}{report.concession_type ? ` (${report.concession_type})` : ''}{hasDispChange(report) ? <span className="ml-1 text-xs font-normal text-[#475569]">({dispPrevLabel(report)}에서 변경)</span> : null}</div></div>
                        {/* 933-07 Recommended by — 회람 부서가 처리방안을 문의할 상대 */}
                        <div><div className={F.k}>처리방안 마련자</div><div className={F.v}>{report.disposition_by || '— 미지정 —'}<span className="ml-1 text-xs font-normal text-[#475569]">(품질보증부)</span></div></div>
                        <div><div className={F.k}>작성자</div><div className={F.v}>{report.author_name} ({report.author_company})</div></div>
                        {/* 11-17 ⑦ 종이 보고서 칸 — 작성 화면과 같은 이름(found_place · finder · customer_project) */}
                        <div><div className={F.k}>발견장소</div><div className={F.v}>{report.found_place || '—'}</div></div>
                        <div><div className={F.k}>발견자</div><div className={F.v}>{report.finder || '—'}</div></div>
                        <div><div className={F.k}>고객/공사</div><div className={F.v}>{report.customer_project || '—'}</div></div>
                        {/* 11-17 ③ 품질비용 한 칸 — 종결이면 최종 합계, 그 전이면 처리방안(1차) 합계 */}
                        <div><div className={F.k}>품질비용 합계</div><div className={F.v}>{costTotal != null ? <b>{fmtWon(costTotal)}</b> : '—'}{costTotal != null && <span className="ml-1 text-xs font-normal text-[#475569]">({isClosedDone ? '종결 확정' : hasClosed ? '완료확인 상신' : '처리방안 1차'})</span>}<RecoveryTag n={costRecovery} /></div></div>
                    </div>

                    {/* 11-17 ⑥ 결론 요약 — 종결 건은 결론을 머리 바로 아래에 */}
                    {isClosedDone && (
                        <div className="text-sm px-4 py-3 rounded-none bg-[#d1fae5] border border-[#059669]">
                            <div className="text-xs font-semibold text-[#047857] mb-1 flex items-center"><CheckCircle2 className="w-3.5 h-3.5 mr-1" /> 결론 요약</div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1 text-[13px] mb-1.5">
                                <div><span className="text-[#475569]">최종 처리 </span><b className="text-[#0f172a]">{dispositionLabel(report.disposition) || '—'}{report.concession_type ? ` (${report.concession_type})` : ''}</b></div>
                                <div><span className="text-[#475569]">시정조치 </span><b className="text-[#0f172a]">{report.closed.car === '유' ? (report.closed.car_no || '유') : (report.closed.car || '—')}</b></div>
                                <div><span className="text-[#475569]">종결일 </span><b className="text-[#0f172a]">{closedAt ? fmtDT(closedAt) : '—'}</b></div>
                            </div>
                            <div className="text-[#0f172a] whitespace-pre-wrap">{report.closed.note || '—'}</div>
                        </div>
                    )}
                    {/* 11-17 ⑤ 핵심 증거 — 맨 아래 첨부까지 내려가지 않고 바로 열어 본다 */}
                    {keyEvid.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-[#475569]">핵심 증거</span>
                            {keyEvid.map(([lbl, a], i) => (
                                <a key={a.id ?? i} href={attUrl(a)} target="_blank" rel="noreferrer" onClick={viewClick(a, keyEvid.map(k => k[1]))} className="flex items-center gap-1 max-w-full px-2 py-1 rounded-none border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] text-[#0369a1]">
                                    {isImageAtt(a) && attUrl(a) ? <img src={attUrl(a)} alt="" className="w-8 h-6 object-cover rounded-none" /> : <FileIcon className="w-3.5 h-3.5 shrink-0" />}
                                    <span className="text-[#475569]">{lbl}</span><span className="tabular-nums truncate">{a.name}</span>
                                </a>
                            ))}
                        </div>
                    )}
                    <div>
                        <div className="text-xs text-[#475569] mb-1">부적합 내용</div>
                        <div className="text-sm text-[#0f172a] bg-[#f1f5f9] border border-[#cbd5e1] rounded-none px-4 py-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{report.defect_desc || '—'}</div>
                    </div>

                    {newFlow && report.tech_reply && (!decided.some(d => d.dept === '응용기술팀') || techDocs.length > 0) && (
                        <div className="text-sm px-4 py-3 rounded-none bg-white border border-[#cbd5e1]">
                            <div className="text-xs font-semibold text-[#0f172a] mb-1 flex items-center"><FlaskConical className="w-3.5 h-3.5 mr-1" /> {techSettled(report) ? '응용기술팀 회신 (자동 첨부)' : '이전 응용기술팀 회신 — 지금 다시 검토 중입니다'}</div>
                            <div className="text-[#0f172a] whitespace-pre-wrap">{report.tech_reply.summary}</div>
                            {techDocs.length > 0 && <div className="mt-2 space-y-1"><div className="text-xs font-semibold text-[#334155]">증거자료 {techDocs.length}건 (첨부#6)</div>{techDocs.map((a, i) => <AttView key={a.id ?? i} a={a} />)}</div>}
                        </div>
                    )}
                    {newFlow && report.judge_plan && report.status === '특채승인 대기' && (
                        <div className="text-sm px-4 py-3 rounded-none bg-white border border-[#cbd5e1]">
                            <div className="text-xs font-semibold text-[#0f172a] mb-1">특채 판단 상신 내용</div>
                            <div className="text-[#0f172a]">{report.judge_plan.kind === 'special' ? `특채(Concession)로 진행${report.judge_plan.conc ? ` — ${report.judge_plan.conc}` : ''}` : `일반 처리로 전환 — ${dispositionLabel(report.judge_plan.disp)}`} · 본회람: {(report.judge_plan.depts || []).join('·')}</div>
                            <div className="text-[#334155] mt-1 whitespace-pre-wrap">&ldquo;{report.judge_plan.note}&rdquo;</div>
                        </div>
                    )}

                    {newFlow && Object.keys(reviews).length > 0 && (
                        <div>
                            <div className="text-xs font-semibold text-[#0f172a] mb-2 flex items-center"><Users className="w-3.5 h-3.5 mr-1" /> 부서 회람 현황</div>
                            {/* 11-17 16:22 차장 지적 — 4칸 표로 「부서장 결재」를 오른쪽 끝에 몰아넣어 글이 끝없이 꺾였다.
                                회차·부서는 왼쪽, 오른쪽에 의견 배지 → 담당 → 부서장을 위아래로 쌓아 글이 넓게 흐르게 한다(좁은 화면은 위아래로). */}
                            <div className="border border-[#cbd5e1] rounded-none divide-y divide-[#cbd5e1] text-xs">
                                {reviewDisplayRows.map(({ dept: d, row: rv, round, archived }, rowIndex) => (
                                    <div key={`${d}-${round}-${archived ? 'old' : 'now'}-${rowIndex}`} className={`flex flex-col sm:flex-row gap-2 sm:gap-4 px-3 py-3 ${archived ? 'bg-[#f1f5f9]' : ''}`}>
                                        <div className="flex sm:flex-col items-center sm:items-start gap-1.5 sm:w-28 shrink-0">
                                            <span className={`inline-block px-1.5 py-0.5 rounded-none text-[11px] font-semibold ${archived ? 'bg-[#e2e8f0] text-[#334155]' : 'bg-[#e0f2fe] text-[#0369a1]'}`}>{round}차</span>
                                            <span className="font-semibold text-[#0f172a] whitespace-nowrap">{d}</span>
                                            {!archived && rv.state === 'wait' && rv.staff_at && <span className="text-[11px] font-semibold text-[#be123c] whitespace-nowrap">다시 회신 대기</span>}
                                        </div>
                                        <div className="flex-1 min-w-0 space-y-1.5">
                                            {rv.state === 'skip' ? <span className="text-[#94a3b8] tracking-widest">회 람 제 외</span> : (<>
                                                {rv.staff_at && (
                                                    <div className="flex flex-wrap gap-y-1">
                                                        <span className={`inline-block px-1.5 py-0.5 rounded-none text-[11px] font-semibold mr-1 ${rv.opinion === 'reject' ? 'bg-[#ffe4e6] text-[#be123c]' : 'bg-[#d1fae5] text-[#047857]'}`}>{rv.opinion === 'reject' ? '반려 의견' : '승인 의견'}</span>
                                                            {/* B-20 — 처분방안 변경 요청 배지 (수락·거절 결과까지 표시) */}
                                                            {rv.disp_req && (
                                                                <span className={`inline-block px-1.5 py-0.5 rounded-none text-[11px] font-semibold mr-1 border ${rv.disp_req.resolved === '수락' ? 'bg-[#d1fae5] text-[#047857] border-[#059669]' : rv.disp_req.resolved === '거절' ? 'bg-[#e2e8f0] text-[#475569] border-[#475569]' : 'bg-[#fef3c7] text-[#b45309] border-[#f59e0b]'}`}>
                                                                    {rv.disp_req.resolved === '수락' ? '변경 수락' : rv.disp_req.resolved === '거절' ? '변경 거절' : '처분방안 변경 요청'}
                                                                </span>
                                                            )}
                                                            {rv.disp_req?.qa_review?.concession_type && (
                                                                <span className="inline-block px-1.5 py-0.5 rounded-none text-[11px] font-semibold mr-1 border bg-[#f1f5f9] text-[#334155] border-[#cbd5e1]">
                                                                    특채 유형 {concessionTypeLabel(rv.disp_req.qa_review.concession_type)}{report.concession_type ? '' : ' (잠정)'}
                                                                </span>
                                                            )}
                                                            {/* 11-17 ④ 몇 차 회람이 어느 처리방안 안에 대한 의견인지 — 지난 차수는 차수 시작 때 찍은 disp, 없으면(1차·옛 문서) 첫 처리방안 폴백.
                                                                현 차수도 차수 시작 때 찍은 disp/conc 가 있으면 그것(최종반려 뒤 2차 특채 의견에 「현 안 폐기」가 붙던 것), 없으면 report.disposition */}
                                                            {(archived || rv.review_rounds?.length > 0) && (
                                                                <span className={`inline-block px-1.5 py-0.5 rounded-none text-[11px] font-semibold mr-1 border ${archived ? 'bg-[#e2e8f0] text-[#334155] border-[#475569]' : 'bg-[#e0f2fe] text-[#0369a1] border-[#7dd3fc]'}`}>
                                                                    {archived ? `이전 안 「${reviewedDispLabel(rv, report)}」에 대한 의견`
                                                                        : `현 안 「${rv.disp != null ? reviewedDispLabel(rv, report) : `${dispositionLabel(report.disposition) || '미정'}${report.concession_type ? ` · ${report.concession_type}` : ''}`}」에 대한 의견`}
                                                                </span>
                                                            )}
                                                    </div>
                                                )}
                                                <div className="flex gap-2">
                                                    <span className="w-20 shrink-0 font-semibold text-[#475569] whitespace-nowrap">{rv.staff_name || '담당'}</span>
                                                    <div className="flex-1 min-w-0 text-[#0f172a] leading-relaxed">
                                                        {rv.staff_at ? (<>
                                                            {techSummary && rv.staff_cmt === techSummary ? <span className="text-[#334155]">{TECH_REF}</span> : <span className="whitespace-pre-wrap">{rv.staff_cmt}</span>}
                                                            {/* 11-17 ⑤ 「특채 요청서 첨부」 글에 실제 첨부 링크 — 올린 담당이 맞는 것 우선, 없으면 전부 */}
                                                            {rv.disp_req?.to === CONCESSION && reqDocs.length > 0 && (
                                                                <span className="block mt-1">{(reqDocs.some(a => a.by === rv.staff_name) ? reqDocs.filter(a => a.by === rv.staff_name) : reqDocs).map((a, i) => (
                                                                    <a key={a.id ?? i} href={attUrl(a)} target="_blank" rel="noreferrer" onClick={viewClick(a, reqDocs)} className="inline-flex items-center mr-2 text-xs text-[#0369a1] hover:underline tabular-nums"><FileIcon className="w-3 h-3 mr-0.5" />{a.name}</a>
                                                                ))}</span>
                                                            )}
                                                            {rv.remand_note ? <span className="text-[#b45309] ml-1 whitespace-pre-wrap">({remandLabel(rv.remand_note)}: {remandBody(rv.remand_note)})</span> : null}
                                                            {/* 09-04 059 B-12 — 이전 처분방안 변경 요청(disp_req_prev)도 보이게 한다. 08-22부터 데이터는 보존돼 있었고 표시만 없었다(057 B-12) */}
                                                            {Array.isArray(rv.disp_req_prev) && rv.disp_req_prev.length > 0 && (
                                                                <span className="block mt-1 text-xs text-[#475569]">
                                                                    <span className="inline-block px-1.5 py-0.5 rounded-none bg-[#f1f5f9] border border-[#cbd5e1] font-semibold mr-1">이전 요청 {rv.disp_req_prev.length}건</span>
                                                                    {rv.disp_req_prev.map((q, i) => <span key={i} className="mr-2">→ {dispositionLabel(q.to)} ({q.resolved || '미판정'}{q.resolved_by ? ` · ${q.resolved_by}` : ''}{q.resolved_at ? ` · ${fmtDT(q.resolved_at)}` : ''})</span>)}
                                                                </span>
                                                            )}
                                                            {/* B-21 — 부서가 올린 품질비용을 부서장이 보고 결재할 수 있게 표시 */}
                                                            {Array.isArray(rv.cost_items) && rv.cost_items.length > 0 && (
                                                                <span className="block mt-1 text-xs text-[#334155]">
                                                                    <span className="inline-block px-1.5 py-0.5 rounded-none bg-[#f1f5f9] border border-[#cbd5e1] font-semibold mr-1">품질비용</span>
                                                                    {rv.cost_items.map((c, i) => <span key={i} className="mr-2"><RecMark c={c} />{c.label} {fmtWon(numOf(c.amount))}</span>)}
                                                                    <b className="text-[#334155]">소계 {fmtWon(sumCosts(rv.cost_items))}</b><RecoveryTag n={costSum(rv.cost_items).recovery} />
                                                                </span>
                                                            )}
                                                        </>) : rv.remand_note ? <span className="text-[#b45309] whitespace-pre-wrap">{remandLabel(rv.remand_note)} — {remandBody(rv.remand_note)}</span>
                                                                : <span className="text-[#475569]">미회신</span>}
                                                    </div>
                                                </div>
                                                <div className="flex gap-2">
                                                    <span className="w-20 shrink-0 font-semibold text-[#475569] whitespace-nowrap">부서장</span>
                                                    <div className="flex-1 min-w-0 leading-relaxed">
                                                        {rv.state === 'done' ? <span className="text-[#0369a1] font-semibold whitespace-pre-wrap">{rv.head_name}{rv.deputy ? ' (대결)' : ''} · {rv.head_cmt}</span>
                                                            : <span className="text-[#475569]">{report.status === '무효' ? '미결재' : '대기'}</span>}
                                                    </div>
                                                </div>
                                            </>)}
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {/* 11-17 ③ 부서 칸이 빈 비용(종합검토에서 품질이 넣은 항목)은 위 표에 안 잡히므로 따로 보인다 */}
                            {noDeptCosts.length > 0 && (
                                <div className="mt-1 text-xs text-[#334155]">
                                    <span className="inline-block px-1.5 py-0.5 rounded-none bg-[#f1f5f9] border border-[#cbd5e1] font-semibold mr-1">부서 미지정 비용</span>
                                    {noDeptCosts.map((c, i) => <span key={i} className="mr-2"><RecMark c={c} />{c.label} {fmtWon(c.amount)}</span>)}
                                    <span className="text-[#475569]">(종합검토에서 입력)</span>
                                </div>
                            )}
                        </div>
                    )}

                    {newFlow && report.qa_summary && (
                        <div className="text-sm px-4 py-3 rounded-none bg-white border border-[#cbd5e1]">
                            <div className="text-xs font-semibold text-[#0f172a] mb-1 flex items-center"><ClipboardCheck className="w-3.5 h-3.5 mr-1" /> 품질담당자 종합검토</div>
                            <div className="text-[#0f172a] whitespace-pre-wrap">{report.qa_summary.text}</div>
                            {/* B-21 1차 — 최종승인 시 확정되는 처리방안 비용 */}
                            {report.cost_stage1 && (
                                <div className="mt-1.5 text-xs text-[#334155]">
                                    <span className="font-semibold text-[#334155]">처리방안 비용</span>{' '}
                                    {(report.cost_stage1.items || []).map((c, i) => <span key={i} className="mr-2"><RecMark c={c} />{c.dept ? `${c.dept} · ` : '부서 미지정 · '}{c.label} {fmtWon(c.amount)}</span>)}
                                    <b className="text-[#0f172a]">소계 {fmtWon(report.cost_stage1.total)}</b><RecoveryTag n={costTotals(report.cost_stage1.items).recovery} />
                                    {Number(report.cost_stage1.total || 0) === 0 && report.cost_stage1.zero_why ? ` (0원 사유: ${report.cost_stage1.zero_why})` : ''}
                                </div>
                            )}
                        </div>
                    )}
                    {newFlow && report.closed && (
                        <div className="text-sm px-4 py-3 rounded-none bg-white border border-[#cbd5e1]">
                            <div className="text-xs font-semibold text-[#0f172a] mb-1 flex items-center"><Coins className="w-3.5 h-3.5 mr-1" /> 처리 완료확인 · 품질비용</div>
                            <div className="text-[#0f172a] whitespace-pre-wrap">{isClosedDone ? <span className="text-[#475569]">종결 내용은 위 「결론 요약」 참조</span> : report.closed.note}</div>
                            <div className="mt-1 text-[#334155]">
                                {(report.closed.cost_items || []).map((c, i) => (
                                    <span key={i} className="mr-3">
                                        {report.closed.cost_stage1_total != null && c.stage ? <span className="text-[11px] font-semibold text-[#475569] mr-0.5">[{c.stage}]</span> : null}
                                        <RecMark c={c} />{c.label} {fmtWon(c.amount)}
                                        {c.edit_why ? <span className="text-[11px] text-[#475569]"> (수정 사유: {c.edit_why})</span> : null}
                                    </span>
                                ))}
                                <b className="text-[#0f172a]">합계 {fmtWon(report.closed.cost_total)}</b><RecoveryTag n={report.closed.recovery_total} />{/* 2단 문서는 closed.zero_why가 비어 있으므로 1차 사유로 폴백(인쇄물과 동일) */}{Number(report.closed.cost_total || 0) === 0 && (report.closed.zero_why || report.cost_stage1?.zero_why) ? ` (0원 사유: ${report.closed.zero_why || report.cost_stage1?.zero_why})` : ''}
                            </div>
                            {report.closed.cost_stage1_total != null && (
                                <div className="mt-0.5 text-xs text-[#475569]">
                                    처리방안 {fmtWon(report.closed.cost_stage1_total)} ＋ 추가 {fmtWon(Number(report.closed.cost_total || 0) - Number(report.closed.cost_stage1_total || 0))} ＝ 합계 {fmtWon(report.closed.cost_total)}
                                </div>
                            )}
                            <div className="text-[#334155] mt-0.5">시정조치 {report.closed.car}{report.closed.car === '유' ? ` · CAR ${report.closed.car_no}` : ''}</div>
                        </div>
                    )}

                    {pairs.length > 0 && (
                        <div>
                            <div className="text-xs font-semibold text-[#0f172a] mb-2">첨부#1 — 사진대지 (정상·불량 대비표) {pairs.length}쌍</div>
                            <div className="space-y-3">{pairs.map((p, i) => (
                                <div key={i} className="grid grid-cols-2 gap-3">
                                    {['good', 'bad'].map(side => (
                                        <div key={side}>
                                            <div className={`text-center text-[11px] font-semibold tracking-widest py-0.5 mb-1 rounded-none ${side === 'good' ? 'bg-[#d1fae5] text-[#047857]' : 'bg-[#ffe4e6] text-[#be123c]'}`}>{side === 'good' ? '정상(양품) · 선택' : '불량 (부적합)'}</div>
                                            {p[side] ? <a href={attUrl(p[side])} target="_blank" rel="noreferrer" onClick={viewClick(p[side], [p.good, p.bad].filter(Boolean))}><img src={attUrl(p[side])} alt="" className={F.thumb} /></a> : <div className="w-full aspect-[4/3] rounded-none border border-dashed border-[#cbd5e1] flex items-center justify-center text-xs text-[#94a3b8]">사진 없음</div>}
                                        </div>
                                    ))}
                                </div>
                            ))}</div>
                        </div>
                    )}
                    {/* H-③: 처리확인 증빙(#4)도 같은 방식으로 카드에 보여준다 — 올라간 증거를 상세에서 바로 확인 */}
                    {[[drawings, '첨부#2 — 해당 도면'], [refDocs, '첨부#3 — 관련자료'], [closedEvid, '첨부#4 — 처리확인 증빙'], [reqDocs, '첨부#5 — 특채 요청서(933-16)'], [techDocs, '첨부#6 — 기술 검토 증거자료']].map(([list, title]) => list.length > 0 && (
                        <div key={title}>
                            <div className="text-xs font-semibold text-[#0f172a] mb-2">{title} {list.length}건</div>
                            <div className="grid grid-cols-3 md:grid-cols-4 gap-2">{list.map((a, i) => (
                                isImageAtt(a)
                                    ? <a key={i} href={attUrl(a)} target="_blank" rel="noreferrer" onClick={viewClick(a, list)}><img src={attUrl(a)} alt={a.name} className={F.thumb} /></a>
                                    : isPdfAtt(a) ? <div key={i} className="col-span-full"><AttView a={a} onView={x => viewClick(x, list)} /></div>   /* 10-07(080) PDF 는 접힌 채, 펴면 화면 안에서 보인다 */
                                    : <a key={i} href={attUrl(a)} download={a.name} className="flex items-center justify-center aspect-[4/3] rounded-none border border-[#cbd5e1] bg-[#f1f5f9] text-[11px] text-[#475569] tabular-nums px-2 text-center break-all">{a.name}</a>
                            ))}</div>
                        </div>
                    ))}

                    <div>
                        <div className="text-xs font-semibold text-[#0f172a] mb-2">결재 이력</div>
                        {history === null ? <div className="text-xs text-[#475569]">이력을 불러오는 중...</div> : history.length === 0 ? <div className="text-xs text-[#475569]">이력이 없습니다.</div> : (
                            <ol className="relative border-l border-[#cbd5e1] ml-1.5 space-y-3">
                                {history.map((h, i) => { const m = historyMark(history, i, report), M = m && HISTORY_MARK[m.kind], req = requestDocsOf(history, h, reqDocs); return (
                                    <li key={i} className="ml-[22px]">
                                        {m ? <span role="img" aria-label={M.label + (m.past ? ' (처리됨)' : '')} className={`absolute -left-[11px] w-[22px] h-[22px] rounded-full ring-[3px] ring-white flex items-center justify-center ${m.past ? 'bg-[#cbd5e1] text-[#475569]' : M.cls}`}><M.Icon className="w-3 h-3" strokeWidth={3} /></span>
                                            : <span className={`absolute -left-[5px] mt-1.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${ACTION_DOT[h.action] || F.dot}`} />}
                                        <div className="text-sm"><b className={!m || m.past ? 'font-medium text-[#334155]' : m.kind === 'no' ? 'text-[#be123c]' : 'text-[#0f172a]'}>{actionLabel(h, report, history)}</b> <span className="text-[#475569]">{h.actor_name} ({h.actor_company})</span>
                                            {req.length > 0 && <a href={attUrl(req[0])} target="_blank" rel="noreferrer" onClick={viewClick(req[0], req)} className="inline-flex items-center align-middle ml-1.5 px-1.5 py-0.5 rounded-none bg-[#e0f2fe] border border-[#7dd3fc] text-[11px] font-semibold text-[#0369a1] whitespace-nowrap hover:underline"><FileIcon className="w-3 h-3 mr-1" />특채요청서 등록</a>}</div>
                                        {h.comment && <div className="text-xs text-[#334155] mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">“{shortTech(actionComment(h))}”</div>}
                                        <div className="text-xs text-[#475569] mt-0.5">{fmtDT(h.at)}</div>
                                    </li>
                                ); })}
                            </ol>
                        )}
                    </div>

                    {err && <div className={F.alert}>{err}</div>}

                    {readOnly ? (
                        canProcess && onProcess ? (
                            <div className="flex justify-end pt-4 border-t border-[#cbd5e1]">
                                <button onClick={() => onProcess(report.id)} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>결재함에서 처리</button>
                            </div>
                        ) : null
                    ) : mode ? (
                        mode === 'issueOk' ? <Panel {...panelBase} title={`발행 승인 — ${report.tech_flag ? (report.tech_reply ? '기존 기술 회신 재사용 → 특채 판단으로' : '응용기술팀 단독 선행회람 발사') : '부서 회람 발사'}`} onSubmit={doIssueApprove} submitLabel="발행 승인 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" /> :
                        mode === 'issueNo' ? <Panel {...panelBase} title="발행 반려 — 작성자에게 되돌립니다" onSubmit={doIssueReject} submitLabel="반려 확정" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment /> :
                        mode === 'techStaff' ? <Panel {...panelBase} title="기술 검토 회신" onSubmit={doTechStaff} submitLabel="검토 회신" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" needComment commentLabel="(검토 의견 — 필수)">
                            <div className="flex gap-4 text-sm">{['approve', 'reject'].map(o => (
                                <label key={o} className="flex items-center gap-1.5"><input type="radio" name="opn" checked={opinion === o} onChange={() => setOpinion(o)} />{o === 'approve' ? '승인 의견' : '반려 의견'}</label>
                            ))}</div>
                            {techBox}
                        </Panel> :
                        mode === 'techHead' ? <Panel {...panelBase} title={`기술 회신 확정 (${ro.isTechDeputy && !ro.isTechHead ? '차석 대결' : '기술부서장'}) — 특채 판단으로 회신`} onSubmit={doTechHead} submitLabel="회신 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]">{techBox}</Panel> :
                        mode === 'judge' ? <Panel {...panelBase} title="특채 여부 판단 상신 (품질부서장 승인 요청)" onSubmit={doJudgeSubmit} submitLabel="판단 상신" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" needComment commentLabel="(판단 사유 — 필수)">
                            <div className="space-y-2 text-sm">
                                <div className="flex gap-4">{[['special', '특채(Concession)로 진행'], ['normal', '일반 처리로 전환']].map(([k, l]) => (
                                    <label key={k} className="flex items-center gap-1.5"><input type="radio" name="jk" checked={judgeKind === k} onChange={() => setJudgeKind(k)} />{l}</label>
                                ))}</div>
                                {judgeKind === 'special' && (
                                    <select value={judgeConc} onChange={e => setJudgeConc(e.target.value)} className={inputCls}>
                                        <option value="">— 특채 유형 선택 (필수) —</option>
                                        {(settings?.concession_types || ['현상태 사용', '수리', '재등급 부여', '관련부품 수정']).map(c => <option key={c} value={c}>{concessionTypeLabel(c)}</option>)}
                                    </select>
                                )}
                                {judgeKind === 'normal' && (
                                    <select value={judgeDisp} onChange={e => setJudgeDisp(e.target.value)} className={inputCls}>
                                        <option value="">— 전환 처리방안 선택 —</option>
                                        {(settings?.dispositions || []).filter(d => !d.startsWith('특채')).map(d => <option key={d}>{d}</option>)}
                                    </select>
                                )}
                                <div>
                                    <div className="text-xs font-semibold text-[#334155] mb-1">본회람 대상 (응용기술팀 제외 고정 — 선행 문의 완료)</div>
                                    <div className="flex flex-wrap gap-3">{judgeRouteDepts.map(d => (
                                        <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={judgeDepts.includes(d)} onChange={e => setJudgeDepts(p => e.target.checked ? [...p, d] : p.filter(x => x !== d))} />{d}</label>
                                    ))}</div>
                                </div>
                            </div>
                        </Panel> :
                        mode === 'specialOk' ? <Panel {...panelBase} title={`품질 결정 · ${judgeText(report.judge_plan)} — 부서 회람을 시작합니다`} onSubmit={doSpecialApprove} submitLabel="결정 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]">
                            {String(report.judge_plan?.disp || '').startsWith('특채') && !report.judge_plan?.conc && (
                                <div className="space-y-1">
                                    <div className="text-xs font-semibold text-[#b45309]">특채 유형 * <span className="font-normal text-[#475569]">(구 버전 상신 문서 — 확정 전 지정 필요)</span></div>
                                    <select value={okConc} onChange={e => setOkConc(e.target.value)} className={inputCls}>
                                        <option value="">— 선택 —</option>
                                        {(settings?.concession_types || ['현상태 사용', '수리', '재등급 부여', '관련부품 수정']).map(c => <option key={c} value={c}>{concessionTypeLabel(c)}</option>)}
                                    </select>
                                </div>
                            )}
                            {report.judge_plan?.conc && <div className="text-xs text-[#334155]">특채 유형: <b className="text-[#b45309]">{concessionTypeLabel(report.judge_plan.conc)}</b></div>}
                        </Panel> :
                        mode === 'specialNo' ? <Panel {...panelBase} title="특채 판단 반려 — 품질담당 재판단" onSubmit={doSpecialReject} submitLabel="반려 확정" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment /> :
                        mode === 'deptStaff' ? <Panel {...panelBase} footer={deptStaffExtra} title={`${ro.company} 담당 검토 회신 — 의견은 부서장이 검토 후 결정합니다`} onSubmit={doDeptStaff} submitLabel="검토 회신" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" needComment commentLabel="(검토 의견 — 필수)">
                            <div className="flex gap-4 text-sm">{['approve', 'reject'].map(o => (
                                <label key={o} className="flex items-center gap-1.5"><input type="radio" name="opn2" checked={opinion === o} onChange={() => setOpinion(o)} />{o === 'approve' ? '승인 의견' : '반려 의견'}</label>
                            ))}</div>
                            {reviews[ro.company]?.remand_note && <div className="text-xs text-[#b45309] whitespace-pre-wrap">{remandLabel(reviews[ro.company].remand_note)}: {remandBody(reviews[ro.company].remand_note)}</div>}
                        </Panel> :
                        mode === 'deptHead' ? <Panel {...panelBase} title={`${ro.company} 부서장 결재 — 승인${ro.isDeptDeputy(ro.company) && !ro.isDeptHead(ro.company) ? ' (차석 대결)' : ''}`} onSubmit={doDeptHead} submitLabel="부서 승인 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]">
                            {reviews[ro.company]?.opinion === 'reject' && <div className="text-xs text-[#be123c]">⚠ 담당자가 반려 의견입니다 — 검토 후 결정하세요 (승인 시 의견 기각으로 기록됩니다)</div>}
                        </Panel> :
                        mode === 'deptRemand' ? <Panel {...panelBase} title="담당자 재검토 지시 (부서 내 — 품질 미경유)" onSubmit={doDeptRemand} submitLabel="재검토 지시" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" needComment /> :
                        mode === 'deptRejQa' ? <Panel {...panelBase} title="품질로 반려 — 문서 자체 문제일 때만" onSubmit={doDeptRejectQa} submitLabel="품질로 반려" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment /> :
                        mode === 'qaSubmit' ? <Panel {...panelBase}
                            title={dispRemandOn ? '처분방안 변경 요청 반송 — 요청 부서로 되돌립니다' : dispConcOn ? '특채요청서 검토 — 유형 판단 후 품질부서장 상신' : '종합검토 상신 — 품질부서장 최종승인 요청'}
                            onSubmit={doQaSubmit}
                            submitLabel={dispRemandOn ? '요청 부서로 반송' : dispConcOn ? '검토 완료 · 상신' : '종합검토 상신'}
                            color={dispRemandOn ? 'text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]' : dispConcOn ? 'text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]' : 'text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]'}
                            needComment commentLabel={dispRemandOn ? '(반송 사유 — 필수)' : dispConcOn ? '(특채요청서 검토·유형 판단 사유 — 필수)' : '(부서 회신 요약 + 처리방안 확정 사유 — 필수)'}>{qaExtra}</Panel> :
                        mode === 'requestDecision' ? <Panel {...panelBase}
                            title={`특채요청서 결재 — 품질부서장 5갈래${ro.isQaDeputy && !ro.isQaHead ? ' (차석 대결)' : ''}`}
                            onSubmit={doSpecialRequestDecision}
                            submitLabel={reqConfirm ? '위 상자에서 확인' : '결재 확정'}
                            color={reqConfirm ? 'text-[#64748b] bg-[#e2e8f0] border-[#cbd5e1]' : 'text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]'}
                            footer={reqConfirm && reqPick >= 0 && (
                                <div role="alert" className="rounded-none border-2 border-[#0f172a] bg-[#fef3c7] p-3 text-sm">
                                    <div className="font-semibold text-[#0f172a]">이대로 결재할까요? — {'①②③④⑤'[reqPick]} {REQ_DECISIONS[reqPick][1]}</div>
                                    <div className="mt-1 text-[#0f172a]">→ {REQ_DECISIONS[reqPick][3]}</div>
                                    <div className="mt-2 flex items-center gap-2">
                                        <button type="button" onClick={() => doSpecialRequestDecision(true)} disabled={saving} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>이대로 확정</button>
                                        <button type="button" onClick={() => setReqConfirm(false)} disabled={saving} className={btnO}>다시 선택</button>
                                    </div>
                                </div>
                            )}
                            commentLabel="(채택은 선택 · 승인불가/반려는 필수)">
                            <div className="space-y-3 text-sm">
                                {pendingConcReqs.map(({ dept, req }) => (
                                    <div key={dept} className="rounded-none border border-[#cbd5e1] bg-[#f1f5f9] p-3">
                                        <div className="font-semibold text-[#334155]">{dept} 특채요청 · 잠정 유형 {concessionTypeLabel(req.qa_review?.concession_type) || '미지정'}</div>
                                        <div className="text-xs text-[#334155] mt-1 whitespace-pre-wrap">담당 검토: {req.qa_review?.by || '—'} · {req.qa_review?.note || '—'}</div>
                                    </div>
                                ))}
                                <div className="space-y-2">
                                    {REQ_DECISIONS.map(([key, label, help], i) => (
                                        <label key={key} className={`block rounded-none border p-3 cursor-pointer ${reqDecision === key ? 'border-[#f59e0b] bg-[#fef3c7]' : 'border-[#cbd5e1] bg-white'}`}>
                                            <span className="flex items-center gap-2 font-semibold text-[#0f172a]"><input type="radio" name="req-decision" checked={reqDecision === key} onChange={() => { setReqDecision(key); setReqConfirm(false); }} />{'①②③④⑤'[i]} {label}</span>
                                            <span className="block ml-5 mt-1 text-xs text-[#475569]">{help}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        </Panel> :
                        mode === 'requery' ? <Panel {...panelBase} title="해당 부서만 재질의 — 그 부서만 회람으로 되돌립니다" onSubmit={doRequery} submitLabel="재질의" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" needComment>
                            <select value={requeryDept} onChange={e => setRequeryDept(e.target.value)} className={inputCls}>
                                <option value="">— 재질의 부서 선택 —</option>
                                {Object.entries(reviews).filter(([d, v]) => v.state === 'done' && d !== '응용기술팀').map(([d]) => <option key={d}>{d}</option>)}
                            </select>
                        </Panel> :
                        mode === 'finalOk' ? <Panel {...panelBase} title="최종 승인 (품질부서장 전결) — 처리·마감 단계로" onSubmit={doFinalApprove} submitLabel="최종 승인 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" /> :
                        mode === 'finalNo' ? <Panel {...panelBase} title={`최종 반려 — ${statusLabel('종합검토')}로 되돌립니다`} onSubmit={doFinalReject} submitLabel="반려 확정" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment /> :
                        mode === 'close' ? <Panel {...panelBase} title="처리 완료확인 · 품질비용 마감 — 품질부서장 종결승인 요청" onSubmit={doCloseSubmit} submitLabel="완료확인 상신" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" commentLabel="(완료확인 코멘트 — 생략 시 기본문구)">
                            <div className="space-y-2">
                                {/* B-21 ★ 2차 — 상단: 최종승인으로 확정된 1차(처리방안) 비용, 각 줄 수정 가능(사유 필수) */}
                                {hasStage1 && (
                                    <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-1.5">
                                        <div className="text-xs font-semibold text-[#0f172a]">처리방안 비용 (최종승인 확정)</div>
                                        {stage1Locked.length === 0 && <div className="text-xs text-[#475569]">확정된 처리방안 비용 항목이 없습니다 (0원).</div>}
                                        {stage1Locked.map((c, i) => (
                                            <div key={i} className="space-y-1">
                                                <div className="flex gap-2 items-center text-sm">
                                                    <span className="text-xs text-[#475569] w-16 shrink-0 truncate" title={c.dept}>{c.dept || '—'}</span>
                                                    <span className="flex-1 text-[#0f172a] truncate"><RecMark c={c} />{c.label}</span>
                                                    {s1Edits[i]?.on
                                                        ? <input className={inputCls + ' max-w-[140px] text-right'} placeholder="금액" inputMode="numeric" value={fmtAmt(s1Edits[i].amount)}
                                                            onChange={e => setS1Edits(p => ({ ...p, [i]: { ...p[i], ...(({ digits, note }) => ({ amount: digits, note }))(sanitizeAmount(e.target.value)) } }))} />
                                                        : <span className="tabular-nums text-[#0f172a]">{fmtWon(c.amount)}</span>}
                                                    <button type="button" className={`text-xs font-semibold px-1 ${s1Edits[i]?.on ? 'text-[#475569]' : 'text-[#0369a1]'}`}
                                                        onClick={() => setS1Edits(p => p[i]?.on ? { ...p, [i]: { on: false, amount: '', why: '' } } : { ...p, [i]: { on: true, amount: String(c.amount), why: '' } })}>
                                                        {s1Edits[i]?.on ? '되돌리기' : '수정'}
                                                    </button>
                                                </div>
                                                {s1Edits[i]?.on && (
                                                    <input className={inputCls} placeholder={`「${c.label}」 수정 사유 (필수)`} value={s1Edits[i].why}
                                                        onChange={e => setS1Edits(p => ({ ...p, [i]: { ...p[i], why: e.target.value } }))} />
                                                )}
                                            </div>
                                        ))}
                                        <div className="text-right text-sm font-semibold text-[#0f172a]">처리방안 소계 {fmtWon(s1Sum)}<RecoveryTag n={s1Totals.recovery} /></div>
                                    </div>
                                )}
                                <div className="text-xs font-semibold text-[#334155]">{hasStage1 ? '추가 발생 비용 (실제 처리 중 발생분 — 없으면 비워두셔도 됩니다)' : '품질비용 (항목별 입력 — 자동 합산)'}</div>
                                {costItems.map((c, i) => (
                                    <div key={i} className="flex gap-2">
                                        <input className={inputCls} placeholder="항목명 (예: 생산부 재작업비)" value={c.label} onChange={e => setCostItems(p => p.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
                                        <input className={inputCls + ' max-w-[150px] text-right'} placeholder="금액" inputMode="numeric" value={fmtAmt(c.amount)} onChange={e => setCostItems(p => p.map((x, j) => {
                                            if (j !== i) return x;
                                            const { digits, note } = sanitizeAmount(e.target.value);
                                            return { ...x, amount: digits, note };
                                        }))} />
                                        <RecoveryCheck checked={c.recovery} onChange={v => setCostItems(p => p.map((x, j) => j === i ? { ...x, recovery: v } : x))} />
                                        {costItems.length > 1 && <button type="button" onClick={() => setCostItems(p => p.filter((_, j) => j !== i))} className="text-[#475569] hover:text-[#be123c] px-1">✕</button>}
                                    </div>
                                ))}
                                {(costItems.some(c => c.note) || Object.values(s1Edits).some(e => e?.note)) &&
                                    <div className="text-xs text-[#b45309]">⚠ {(costItems.find(c => c.note) || Object.values(s1Edits).find(e => e?.note)).note}</div>}
                                <div className="flex items-center justify-between">
                                    <button type="button" onClick={() => setCostItems(p => [...p, { label: '', amount: '' }])} className="text-xs font-semibold text-[#0369a1]">＋ 비용 항목 추가</button>
                                    <div className="text-sm font-semibold text-[#0f172a]">{hasStage1 ? '추가 소계 ' : '합계 '}{fmtWon(addSum)}<RecoveryTag n={costSum(costItems).recovery} /></div>
                                </div>
                                <div className="text-xs text-[#475569]">숫자만 입력됩니다 · 항목당 최대 {MAX_AMOUNT_LABEL}원</div>
                                {/* 2차(추가 발생분)는 0원이어도 사유 불필요 — 0원 사유는 1차가 없는 기존 문서에서만 요구 */}
                                {!hasStage1 && addSum === 0 && (
                                    <input className={inputCls} placeholder="0원 사유 (예: 업체 전액 부담 / 협의 결과 무상 수리) — 필수" value={zeroWhy} onChange={e => setZeroWhy(e.target.value)} />
                                )}
                                {hasStage1 && (
                                    <div className="text-sm font-semibold text-[#0f172a] border-t border-[#cbd5e1] pt-2 text-right">
                                        처리방안 {Number(s1Sum).toLocaleString()} ＋ 추가 {Number(addSum).toLocaleString()} ＝ 품질비용 합계 {Number(s1Sum + addSum).toLocaleString()}
                                    </div>
                                )}
                                <div className="flex items-center gap-4 text-sm">
                                    <span className="text-xs font-semibold text-[#334155]">시정조치</span>
                                    {['무', '유'].map(v => <label key={v} className="flex items-center gap-1"><input type="radio" name="car" checked={car === v} onChange={() => setCar(v)} />{v}</label>)}
                                    {car === '유' && <input className={inputCls + ' max-w-[160px]'} placeholder="CAR 번호 (필수)" value={carNo} onChange={e => setCarNo(e.target.value)} />}
                                </div>

                                {/* ── H-③ 처리확인 증빙 (첨부#4) — 실제로 처리했다는 증거. 선택 사항 ──
                                    사상 처리 사진 · 재검사 성적서 · 반송 인수증 등. 사진·파일 둘 다 받는다.
                                    작성화면과 같은 저장소(ncr_attachments)에 category 4로 들어간다. */}
                                <div className="rounded-none border border-[#cbd5e1] bg-white p-3 space-y-2" data-closed-att>
                                    <div className="text-xs font-semibold text-[#0f172a]">처리확인 증빙 첨부 <span className="font-normal text-[#475569]">(선택 · 사진·파일 모두 가능)</span></div>
                                    {closedAtts.length > 0 && (
                                        <div className="grid grid-cols-3 md:grid-cols-4 gap-2">
                                            {closedAtts.map((a, i) => (
                                                <div key={i} className="relative">
                                                    {isImageAtt(a)
                                                        ? <img src={attUrl(a)} alt={a.name} className={F.thumb} />
                                                        : <div className="w-full aspect-[4/3] flex flex-col items-center justify-center gap-1 rounded-none border border-[#cbd5e1] bg-[#f1f5f9] px-1">
                                                            <FileIcon className="w-6 h-6 text-[#475569]" />
                                                            <span className="text-[11px] text-[#475569] tabular-nums truncate max-w-full">{a.name}</span>
                                                        </div>}
                                                    <button type="button" onClick={() => setClosedAtts(l => l.filter((_, j) => j !== i))}
                                                        className={F.rmBtn}>
                                                        <Trash2 className="w-3 h-3" />
                                                    </button>
                                                    <div className="text-[11px] text-[#475569] tabular-nums truncate mt-0.5">{a.name}</div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    <PasteZone {...pz} target="closed" />
                                    <label className={F.btnSm}>
                                        <Plus className="w-3.5 h-3.5" /> 파일 추가
                                        <input type="file" multiple className="hidden" onChange={addClosedFiles} />
                                    </label>
                                    <p className="text-xs text-[#475569]">사상 처리 사진 · 재검사 성적서 · 반송 인수증 등 — 이미지는 자동 축소, 이미지 외 파일은 20MB 이하.</p>
                                    {attErr && <div className="text-xs text-[#be123c]">{attErr}</div>}
                                </div>
                            </div>
                        </Panel> :
                        mode === 'closeOk' ? <Panel {...panelBase} title="종결 승인 — 문서를 종결합니다" onSubmit={doCloseApprove} submitLabel="종결 승인 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" /> :
                        mode === 'closeNo' ? <Panel {...panelBase} title="종결 반려 — 처리·마감으로 되돌립니다 (완료확인 재작성)" onSubmit={doCloseReject} submitLabel="반려 확정" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment /> :
                        mode === 'withdraw' ? <Panel {...panelBase} title="회수 — 문서가 작성중으로 되돌아갑니다 (기술 회신·판단 상신은 무효화)" onSubmit={doWithdraw} submitLabel="회수 확정" color="text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]" /> :
                        mode === 'void' ? <Panel {...panelBase} title="즉시종결(무효) 상신 — 품질부서장 승인 요청" onSubmit={doVoid} submitLabel="무효 상신" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment commentLabel="(무효 사유 — 필수)">
                            <div className="space-y-1">
                                <div className="text-xs font-semibold text-[#334155]">무효 구분 *</div>
                                <select value={voidKind} onChange={e => setVoidKind(e.target.value)} className={inputCls}>
                                    <option value="">— 선택 —</option>
                                    {['중복 발행', '오기재 · 착오 발행', '부적합 아님으로 판명', '기타'].map(k => <option key={k}>{k}</option>)}
                                </select>
                                {/* G-⑧ — 「통계에서만 제외됩니다」는 사실이 아니었다(자동 제외 코드 없음). 실제 절차대로 적는다. */}
                                <p className="text-xs text-[#475569]">넘버링은 유지됩니다. 통계는 자동으로 제외되지 않으므로 집계 시 부적합 대장(엑셀)의 「상태」 열에서 무효를 걸러내야 합니다. 승인 후에는 되돌릴 수 없습니다.</p>
                                {report.status !== '작성중' && <p className="text-xs text-[#b45309]">회수 없이 지금 상태 그대로 무효로 남깁니다 — 기술 회신 · 부서 회신 · 처리방안은 지워지지 않고, 진행 중이던 회람은 멈춥니다.</p>}
                            </div>
                        </Panel> :
                        mode === 'voidOk' ? <Panel {...panelBase} title="무효 승인 — 되돌릴 수 없습니다" onSubmit={doVoidApprove} submitLabel="무효 승인 확정" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]">
                            <div className="text-xs text-[#334155] space-y-0.5">
                                <div>구분: <b>{report.void_req?.kind || '—'}</b></div>
                                <div>사유: {report.void_req?.note || '—'}</div>
                                <div className="text-[#475569]">상신: {report.void_req?.by} ({report.void_req?.company}) · {fmtDT(report.void_req?.at)}</div>
                            </div>
                        </Panel> :
                        mode === 'voidNo' ? <Panel {...panelBase} title={`무효 반려 — ${statusLabel(voidReturnStatus(report))}(으)로 되돌립니다`} onSubmit={doVoidReject} submitLabel="반려 확정" color="text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239]" needComment /> :
                        ['lg_approve', 'lg_reject', 'lg_tokOk', 'lg_tokNo', 'lg_withdraw'].includes(mode) ? (
                            <div className={`${F.raised} p-4 space-y-3`}>
                                {mode === 'lg_withdraw' && <p className="text-xs text-[#b45309] bg-[#fef3c7] border border-[#f59e0b] rounded-none px-3 py-2">회수하면 문서가 <b>작성중</b> 상태로 되돌아갑니다. 내용을 보완한 뒤 [보고서 작성] → 이어쓰기에서 다시 올리십시오.</p>}
                                {/* v10.2 G-③ — 레거시 특채 승인도 유형 없이 확정할 수 없다(v10.1 경로와 동일 기준) */}
                                {mode === 'lg_tokOk' && (
                                    <div>
                                        <label className={F.label}>특채 유형 * <span className="font-normal text-[#475569]">(구 흐름 문서 — 확정 전 지정 필요)</span></label>
                                        <select value={okConc} onChange={e => setOkConc(e.target.value)} className={inputCls}>
                                            <option value="">— 선택 —</option>
                                            {(settings?.concession_types || ['현상태 사용', '수리', '재등급 부여', '관련부품 수정']).map(c => <option key={c} value={c}>{concessionTypeLabel(c)}</option>)}
                                        </select>
                                        {report.disposition && <p className="mt-1 text-xs text-[#475569]">처리방안: <b className="text-[#b45309]">{dispositionLabel(report.disposition)}</b> (그대로 유지됩니다)</p>}
                                    </div>
                                )}
                                {mode === 'lg_approve' && (
                                    <div>
                                        <label className={F.label}>처리방안 확정 *</label>
                                        <select value={dispo} onChange={e => setDispo(e.target.value)} className={inputCls}>
                                            <option value="">— 선택 —</option>
                                            {(report.disposition && !DISPS_LEGACY.includes(report.disposition) ? [report.disposition, ...DISPS_LEGACY] : DISPS_LEGACY).map(d => <option key={d} value={d}>{dispositionLabel(d)}</option>)}
                                        </select>
                                    </div>
                                )}
                                <label className="block text-xs text-[#475569]">의견</label>
                                <textarea rows={3} value={comment} onChange={e => setComment(e.target.value)} className={inputCls} />
                                <div className="flex justify-end gap-2">
                                    {/* v10.2 G-② — 종전에는 setErr(null)이 빠져 있어 [취소] 후에도 빨간 에러 배너가
                                        버튼 목록 화면에 그대로 남았다(F #25 실측). v10.1 Panel.onCancel과 같은 핸들러를 그대로 쓴다. */}
                                    <button onClick={panelBase.onCancel} disabled={saving} className={btnO}>취소</button>
                                    <button onClick={submitLegacy} disabled={saving} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>확정</button>
                                </div>
                            </div>
                        ) : null
                    ) : (
                        <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-[#cbd5e1]">
                            {/* 설정을 못 읽으면 차석 대결이 막힌다(fail-closed). 조용히 마비되면 원인을 못 찾으므로
                                해당되는 사람(차장)에게만 이유를 드러낸다 — 부장·담당자는 영향이 없어 표시하지 않는다.
                                재검증 지적: 「차장」만으로 걸면 종결·레거시 등 대결이 걸리지도 않는 문서에까지 떠서
                                경고가 흔해지고 무뎌진다 — 지금 이 문서에서 실제로 대결 차례일 때만 띄운다. */}
                            {deputyLockNotice && (
                                <div className={`w-full mb-1 ${F.warn}`}>
                                    ⚠ 결재 설정을 읽지 못했습니다{settings.loaded ? ' (차석 대결 설정 항목 없음)' : ' (설정 조회 실패)'} — 안전을 위해 <b>차석 대결이 잠겨</b> 있습니다. 새로고침 후에도 같으면 전산실에 문의하십시오.
                                </div>
                            )}
                            {canWithdrawV101 && <button onClick={() => openPanel('withdraw')} title="작성 단계로 되돌립니다 — 받아 둔 기술 회신 · 부서 회신은 지워집니다" className={`${btnO} ${canVoid ? '' : 'mr-auto'} flex items-center`}><Undo2 className="w-4 h-4 mr-1.5" /> 회수</button>}
                            {canVoid && <button onClick={() => openPanel('void')} title={report.status === '작성중' ? '이 문서를 무효로 끝냅니다 (품질부서장 승인 필요)' : '회수 없이 지금 상태 그대로 무효로 끝냅니다 — 회신 · 처리방안은 남습니다 (품질부서장 승인 필요)'} className={`${btnO} mr-auto flex items-center`}><Ban className="w-4 h-4 mr-1.5" /> 즉시종결(무효)</button>}
                            {newFlow && myTurn && report.status === '무효승인 대기' && ro.isQaApprover && (<>
                                <button onClick={() => openPanel('voidNo')} className={F.btnDanger}>반려</button>
                                <button onClick={() => openPanel('voidOk')} className={`${btnP} text-white bg-[#be123c] border-[#be123c] hover:bg-[#9f1239] flex items-center`}><Ban className="w-4 h-4 mr-1.5" /> 무효 승인</button>
                            </>)}
                            {newFlow && myTurn && report.status === '발행승인 대기' && ro.isQaApprover && (<>
                                <button onClick={() => openPanel('issueNo')} className={F.btnDanger}>반려</button>
                                <button onClick={() => openPanel('issueOk')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><Stamp className="w-4 h-4 mr-1.5" /> 발행 승인</button>
                            </>)}
                            {newFlow && myTurn && report.status === '기술문의' && reviews['응용기술팀']?.state === 'wait' && ro.isTechStaff && <button onClick={() => openPanel('techStaff')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>기술 검토 회신</button>}
                            {newFlow && myTurn && report.status === '기술문의' && reviews['응용기술팀']?.state === 'staffDone' && ro.isTechApprover && <button onClick={() => openPanel('techHead')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>{`회신 확정 (${ro.isTechDeputy && !ro.isTechHead ? '차석 대결' : '기술부서장'})`}</button>}
                            {newFlow && myTurn && report.status === '특채판단' && (<button onClick={() => { const prior = activeReviewDepartments(reviews, judgeRouteDepts); openPanel('judge'); setJudgeConc(provisionalConc); setJudgeDepts(prior.length ? prior : (settings?.routing?.default_depts || []).filter(d => judgeRouteDepts.includes(d))); }} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>특채 여부 판단 상신</button>)}
                            {newFlow && myTurn && report.status === '특채승인 대기' && ro.isQaApprover && (<>
                                <button onClick={() => openPanel('specialNo')} className={F.btnDanger}>반려</button>
                                <button onClick={() => openPanel('specialOk')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><Stamp className="w-4 h-4 mr-1.5" /> {judgeText(report.judge_plan)} 결정 · 부서 회람 시작</button>
                            </>)}
                            {newFlow && myTurn && report.status === '특채요청 결재 대기' && ro.isQaApprover && (
                                <button onClick={() => openPanel('requestDecision')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><Stamp className="w-4 h-4 mr-1.5" /> 특채요청서 결재</button>
                            )}
                            {newFlow && myTurn && report.status === '회람중' && reviews[ro.company]?.state === 'wait' && <button onClick={() => openPanel('deptStaff')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>검토 회신 ({ro.company})</button>}
                            {newFlow && myTurn && report.status === '회람중' && reviews[ro.company]?.state === 'staffDone' && (<>
                                <button onClick={() => openPanel('deptRejQa')} className={F.btnDanger}>품질로 반려</button>
                                <button onClick={() => openPanel('deptRemand')} className={btnO}>부서 내 재검토</button>
                                <button onClick={() => openPanel('deptHead')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><Stamp className="w-4 h-4 mr-1.5" /> 부서 승인</button>
                            </>)}
                            {newFlow && myTurn && report.status === '종합검토' && (<>
                                <button onClick={() => openPanel('requery')} className={btnO}>해당 부서만 재질의</button>
                                <button onClick={() => openPanel('qaSubmit')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>{pendingConcReqs.length ? '특채요청서 검토' : '종합검토 상신'}</button>
                            </>)}
                            {newFlow && myTurn && report.status === '최종승인 대기' && ro.isQaApprover && (<>
                                <button onClick={() => openPanel('finalNo')} className={F.btnDanger}>반려</button>
                                <button onClick={() => openPanel('finalOk')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><Stamp className="w-4 h-4 mr-1.5" /> 최종 승인 (전결)</button>
                            </>)}
                            {newFlow && myTurn && report.status === '처리중' && <button onClick={() => openPanel('close')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><Coins className="w-4 h-4 mr-1.5" /> 완료확인 · 비용 마감</button>}
                            {newFlow && myTurn && report.status === '종결승인 대기' && ro.isQaApprover && (<>
                                <button onClick={() => openPanel('closeNo')} className={F.btnDanger}>반려</button>
                                <button onClick={() => openPanel('closeOk')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><CheckCircle2 className="w-4 h-4 mr-1.5" /> 종결 승인</button>
                            </>)}
                            {legacyWithdraw && <button onClick={() => openPanel('lg_withdraw')} className={`${btnO} mr-auto flex items-center`}><Undo2 className="w-4 h-4 mr-1.5" /> 회수</button>}
                            {legacyApprovable && report.status === '발행' && (<>
                                <button onClick={() => openPanel('lg_reject')} className={F.btnDanger}><XCircle className="w-4 h-4 mr-1.5" /> 반려</button>
                                <button onClick={() => openPanel('lg_approve')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b] flex items-center`}><CheckCircle2 className="w-4 h-4 mr-1.5" /> 승인</button>
                            </>)}
                            {legacyApprovable && report.status === '특채 판단' && (<>
                                <button onClick={() => openPanel('lg_tokNo')} className={F.btnDanger}>특채 불가</button>
                                <button onClick={() => openPanel('lg_tokOk')} className={`${btnP} text-white bg-[#0f172a] border-[#0f172a] hover:bg-[#1e293b]`}>특채 승인</button>
                            </>)}
                            {/* v10.2 G-④ — 상세의 [재발행] 버튼을 제거했다.
                                종전 동작: act('재발행', {status:'발행'}) — 내용을 한 글자도 못 고친 채 상태만 되돌리고
                                flow_ver도 'v10.0'에 머물렀다. 같은 문서·같은 작성자에게 이어쓰기 [재발행승인 요청]
                                (→ '발행승인 대기' · flow_ver 'v10.1' 승격 · 이력 '발행요청')이 동시에 열려 있어
                                어느 버튼을 눌렀는지에 따라 문서의 결재 흐름 버전 자체가 갈렸다(F #63·#66 실측).
                                ⓐ 반려 문서는 내용을 고쳐서 다시 올리는 것이 절차이고 ⓑ 경로가 둘이면 계보가 갈라지므로
                                재발행 경로를 이어쓰기 하나로 모으고, 여기에는 길 안내만 남긴다. */}
                            {!newFlow && isAuthor && report.status === '반려' && (
                                <div className={`w-full ${F.info}`}>
                                    다시 올리려면 <b>[보고서 작성] → 이어쓰기</b>에서 이 문서를 열어 내용을 수정한 뒤 재발행하십시오.
                                    <span className="block text-xs text-[#0369a1]">반려된 문서는 내용을 보완해 다시 올리는 것이 절차입니다 — 상세 화면의 즉시 재발행은 제거됐습니다.</span>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
            {view && (() => {   /* 12-01 옆 보기 칸 — 넓은 화면(2xl = 1536 이상)은 팝업 오른쪽에 나란히, 그보다 좁으면 옆 자리가 작아 팝업 위에 크게 겹쳐 뜬다 */
                const a = view.list[view.i], n = view.list.length;
                const go = (d) => setView(v => ({ ...v, i: (v.i + d + n) % n }));
                return (
                    <div role="dialog" aria-label="첨부 보기" onClick={e => e.stopPropagation()}
                        className="fixed inset-2 z-[60] 2xl:static 2xl:z-auto 2xl:flex-1 2xl:min-w-0 2xl:h-[88vh] flex flex-col bg-white rounded-none border border-[#cbd5e1] print:hidden">
                        <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2 border-b border-[#cbd5e1]">
                            <span className="basis-full sm:basis-0 sm:flex-1 min-w-0 truncate text-sm font-semibold text-[#0f172a]" title={a.name}>{a.name}</span>
                            {n > 1 && (<>
                                <button onClick={() => go(-1)} className={F.iconBtn} aria-label="이전 첨부" title="이전"><ChevronLeft className="w-4 h-4" /></button>
                                <span className="text-xs text-[#475569] tabular-nums">{view.i + 1} / {n}</span>
                                <button onClick={() => go(1)} className={F.iconBtn} aria-label="다음 첨부" title="다음"><ChevronRight className="w-4 h-4" /></button>
                            </>)}
                            <a href={attUrl(a)} target="_blank" rel="noreferrer" className={`${F.btn} shrink-0`}>새 탭으로 열기</a>
                            <button onClick={() => setView(null)} className={F.iconBtn} aria-label="보기 닫기" title="닫기 (Esc)"><X className="w-5 h-5" /></button>
                        </div>
                        <div className="flex-1 min-h-0 bg-[#f1f5f9] rounded-none overflow-hidden">
                            {isImageAtt(a)
                                ? <img src={attUrl(a)} alt={a.name} className="w-full h-full object-contain p-2" />
                                : <iframe key={attUrl(a)} src={`${attUrl(a)}#toolbar=0&navpanes=0&view=FitH`} title={a.name} className="w-full h-full bg-white" />}
                        </div>
                    </div>
                );
            })()}
            {showPrint && <NCRPrint report={report} history={history} attachments={atts} onClose={() => setShowPrint(false)} />}
        </div>
    );
};

export default NCRDetail;
