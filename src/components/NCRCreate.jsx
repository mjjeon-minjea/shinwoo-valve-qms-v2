import { useState, useEffect, useRef } from 'react';
import { FileText, Save, Send, AlertTriangle, ChevronDown, ChevronRight, Plus, Trash2, ImagePlus, File as FileIcon, FilePlus2, RotateCcw, Info, Users } from 'lucide-react';
import { api, supabase } from '../lib/api';
import { isNcrRouteStaff, filterNcrCandidates } from '../lib/ncrRoles';
import { codeError, dispositionLabel, isEtcCode } from '../lib/ncrFlow';
import { isNcrAttachmentRestoreReady } from '../lib/ncrAttachmentRestore';
import { notifyNcrTurn } from '../lib/ncrNotify';
import { nextNcrNo, normNcrNo, ncrKey } from '../lib/ncrNo';
import { S } from './ncrSkin';
import { F } from './ncrSkinForm';
/* v10.2 H-① 캡처 붙여넣기 복원 — 축소·용량제한·붙여넣기 규칙은 lib/attach.jsx 한 곳에만 둔다(중복 정의 금지).
   결재화면(NCRDetail 처리확인 증빙)이 같은 함수를 쓰므로 이 파일에 다시 정의하지 않는다. */
import { ATT_CAT, shrinkImage, processAnyFile, isImageAtt, useCapturePaste, PasteZone, attUrl, uploadAtt, withAttUrls } from '../lib/attach.jsx';

/* 부적합보고서(NCR) 작성 — v10.1 정통 복원 (v10.0 + Phase 3 첨부 + Phase 4 이어쓰기 전부 보존)
   v9.3 검증 로직 이관: 수량 분리(전체/부적합) + 파악중 + 대소 가드, NCR 번호 자동채번
   Phase 3: 첨부 3종(#1 사진대지 대비표 쌍 · #2 도면 · #3 관련자료) — canvas 축소 dataURL 보관
   Phase 4: 내 작성중·반려 문서 이어쓰기(같은 id UPSERT + 첨부 재등록), #2·#3 모든 파일 허용(비이미지 5MB 이하)
   v10.1: ① 부적합 코드 select(ncr_settings.codes — 그룹 optgroup) ② 기술 문의 필요 체크박스(특채 선택 시 자동+잠금)
          ③ 회람대상 부서·담당자 지정(ncr_settings.routing 기본값) → reviews 생성(wait/skip)
          ④ 발행 → '발행승인 요청(품질부서장)' = status '발행승인 대기' · flow_ver 'v10.1' · ncr_approvals action '발행요청'
          하드코딩 금지: 코드·처리방안·기본 회람부서는 전부 ncr_settings에서 로드 */

const ISSUE_STATUS = '발행승인 대기';   // v10.1 발행요청 착지 상태
const FLOW_VER = 'v10.1';
const CODE_GROUPS = [                   // 코드 접두 → optgroup 라벨 (코드 본문은 settings에서 로드)
    { key: 'A', label: 'A 주물' }, { key: 'B', label: 'B 가공' },
    { key: 'C', label: 'C 조립' }, { key: 'D', label: 'D 기타' }
];
/* 회람 담당자 판정 실측 결함(260829) — 직급 문자열로 걸렀더니 실제 명단에서 뒤집혔다.
   목록에 '이사'가 없어 최용석·황사빈 부서장이 담당자로 떴고,
   목록에 '차장'이 있어 정준길·황경빈 실무자가 빠졌다.
   판정은 role로만 한다(ncrRoles.isNcrRouteStaff — 스테이징과 동일 정본). */
const ROUTE_EXCLUDE = ['품질보증부', '시스템운영'];      // 주관 부서 · 메인 운영계정 부서(받을 사람 없어 문서가 멈춤)는 일반 회람 대상에서 제외
const QA_DEPT = '품질보증부';                             // 처리방안 마련 전속 부서
const CONCESSION = '특채(Concession)';                   // v9.3 onDispChange 규칙 대상 처리방안

/* 규약의 reviews 항목 1건 — 미선택 부서는 state:'skip'(회람 제외 행으로 인쇄) */
const makeReview = (state, staff) => ({
    state,
    staff_email: staff?.staff_email || null,
    staff_name: staff?.staff_name || null,
    opinion: null, staff_cmt: '', staff_at: null,
    head_name: null, head_cmt: '', head_at: null,
    deputy: false, remand_note: ''
});



/* 접이식 첨부 섹션 헤더 — 기본 접힘 + 건수 배지 */
const AttSectionHead = ({ open, onToggle, title, badge }) => (
    <button type="button" onClick={onToggle}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-[#0f172a] text-left hover:bg-[#f1f5f9] rounded-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0369a1]">
        <span className="flex items-center gap-2">
            {open ? <ChevronDown className="w-4 h-4 shrink-0 text-[#475569]" /> : <ChevronRight className="w-4 h-4 shrink-0 text-[#475569]" />}
            {title}
        </span>
        <span className={`${F.pillNeu} tabular-nums`}>{badge}</span>
    </button>
);

/* 업로드 칸(썸네일 4:3 가로형 · object-cover) — 사진대지 쌍의 한쪽
   H-①: 칸마다 pastezone을 달아 마우스를 올린 칸이 Ctrl+V 대상이 된다(시뮬레이터 v9.2 'pair:i:side'). */
const PairSlot = ({ att, kind, onPick, onClear, pasteKey, pz }) => (
    <div>
        <div className={`text-center text-xs font-medium py-1 mb-1.5 rounded-none ${kind === '정상' ? 'bg-[#d1fae5] text-[#047857]' : 'bg-[#ffe4e6] text-[#be123c]'}`}>
            {kind === '정상' ? '정상(양품) · 선택' : '불량 (부적합)'}
        </div>
        {att ? (
            <div className="relative group">
                <img src={attUrl(att)} alt={att.name} className={F.thumb} />
                <button type="button" onClick={onClear}
                    className={F.rmBtn}>
                    <Trash2 className="w-3.5 h-3.5" />
                </button>
                <div className="text-[11px] text-[#475569] truncate mt-1">{att.name}</div>
            </div>
        ) : (
            <label className={F.drop}>
                <ImagePlus className="w-6 h-6 mb-1" />
                사진 업로드
                <input type="file" accept="image/*" className="hidden" onChange={onPick} />
            </label>
        )}
        <PasteZone {...pz} target={pasteKey} tail="(또는 위 칸을 눌러 파일 선택)" className="mt-1.5" />
    </div>
);

/* #2 도면 · #3 관련자료 — 다중 파일 목록 (Phase 4: 모든 파일 허용, 비이미지는 아이콘+파일명)
   H-①: 목록 아래 pastezone — 마우스를 올리고 Ctrl+V 하면 이 목록에 캡처가 추가된다. */
const SimpleAttList = ({ list, onAdd, onRemove, pasteKey, pz }) => (
    <div className="px-4 pb-4 space-y-3">
        {list.length > 0 && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {list.map((a, i) => (
                    <div key={i} className="relative">
                        {isImageAtt(a) ? (
                            <img src={attUrl(a)} alt={a.name} className={F.thumb} />
                        ) : (
                            <div className={F.fileBox}>
                                <FileIcon className="w-7 h-7 text-[#94a3b8]" />
                                <span className={F.fileName}>{a.name}</span>
                            </div>
                        )}
                        <button type="button" onClick={() => onRemove(i)}
                            className={F.rmBtn}>
                            <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <div className="text-[11px] text-[#475569] truncate mt-1">{a.name}</div>
                    </div>
                ))}
            </div>
        )}
        <PasteZone {...pz} target={pasteKey} />
        <label className={F.btnSm}>
            <Plus className="w-3.5 h-3.5" /> 파일 추가
            <input type="file" multiple className="hidden" onChange={onAdd} />
        </label>
        <p className={F.help}>이미지는 자동 축소 저장, 이미지 외 파일은 20MB 이하만 첨부됩니다.</p>
    </div>
);

/* MES 연동 검색 선택 — 띄엄띄엄(공백 AND) 검색, %없이. 2글자↑ 입력 시 상위 20건.
   목록 선택 → onPick(행) / 직접 타이핑도 허용(onText) — "검색은 관대하게, 저장은 엄격하게" */
const SearchPick = ({ value, onText, onPick, table, placeholder, inputCls, badge }) => {
    const [open, setOpen] = useState(false);
    const [list, setList] = useState([]);
    const timer = useRef(null);
    const search = (q) => {
        const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        if (!tokens.length || q.trim().length < 2) { setList([]); setOpen(false); return; }
        /* api.fetch는 전표 동기화용(전체 재귀 수집)이라 검색엔 부적합 — supabase 클라이언트로 단발 질의 */
        let sq = supabase.from(table).select('*');
        tokens.forEach(t => { sq = sq.ilike('search_text', `%${t}%`); });
        sq.limit(20).then(({ data, error }) => {
            if (error) { setList([]); setOpen(false); return; }
            setList(Array.isArray(data) ? data : []); setOpen(true);
        });
    };
    const onChange = (v) => {
        onText(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => search(v), 250);
    };
    return (
        <div className="relative">
            <input type="text" className={inputCls} placeholder={placeholder} value={value}
                onChange={e => onChange(e.target.value)}
                onFocus={() => { if (list.length) setOpen(true); }}
                onBlur={() => setTimeout(() => setOpen(false), 150)} />
            {badge && <div className="mt-1 text-xs text-[#047857] tabular-nums">✓ 코드 {badge} 연결됨</div>}
            {open && (
                <div className="absolute z-30 mt-1 w-full max-h-72 overflow-y-auto bg-white border border-[#475569] rounded-none shadow-[0_4px_12px_rgba(0,0,0,0.08)]">
                    {list.length === 0 ? (
                        <div className="px-3 py-2.5 text-xs text-[#475569]">검색 결과 없음 — 직접 입력한 값 그대로 저장됩니다</div>
                    ) : list.map(row => (
                        <button key={row.id} type="button"
                            onMouseDown={e => { e.preventDefault(); onPick(row); setOpen(false); }}
                            className="w-full text-left px-3 py-2 hover:bg-[#e2e8f0] border-b border-[#cbd5e1] last:border-0">
                            <span className="tabular-nums text-xs text-[#475569] mr-2">{row.id}</span>
                            <span className="text-sm text-[#0f172a]">{row.name}</span>
                            {row.cls && <span className={`ml-2 ${F.pillMuted}`}>{row.cls}</span>}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

/* v10.1 폼 초기값 — 신규 필드: code · tech_flag · routing_depts */
/* 070 N9 — 수량은 0 이상 정수 1~9자리만(차장 결정 D9·D10). parseInt가 2.5→2·20자리 반올림으로 조용히 바꿔 저장하던 것을 입력에서 막는다 */
const QTY_RE = /^\d{1,9}$/;
const blankForm = () => ({
    occur_date: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),   // 070 ④ 서울 날짜(UTC로 자르면 00~09시에 전날)
    supplier: '', supplier_code: '', item_name: '', item_code: '', item_cls: '', drawing_no: '',
    /* 종이 부적합보고서(933-07) 머리 칸 — 발견장소 · 발견자 · 고객/공사 */
    found_place: '', finder: '', customer_project: '',
    qty_total: '', qty_unknown: false, qty_defect: '',
    defect_desc: '', disposition: '', dept: '',
    code: '', code_etc: '', tech_flag: false, routing_depts: [], concession_type: '',
    /* 933-07 「Recommended by」 — 처리방안 마련자. 발행 시점에 확정해야 회람 부서가 문의처를 안다. */
    disposition_by: ''
});

const NCRCreate = ({ user }) => {
    const [form, setForm] = useState(blankForm);
    const [depts, setDepts] = useState([]);
    const [nextNo, setNextNo] = useState('...');
    /* 병행 기간(테스트웹) — ncr_settings numbering.mode 'manual'이면 종이 대장 번호를 직접 입력. 행이 없으면 자동(메인웹).
       null = 설정을 아직 못 받음·조회 실패 — 번호 방식을 모르므로 신규 저장을 막는다(자동번호로 잘못 저장 방지). */
    const [manualNo, setManualNo] = useState(null);
    const [noInput, setNoInput] = useState('');
    const [legacyKeys, setLegacyKeys] = useState(new Set());
    const [reportKeys, setReportKeys] = useState(new Set());   // 입력 중 QMS 중복을 바로 빨갛게(저장 직전 재조회는 checkManualNo가 그대로 함)
    const [saving, setSaving] = useState(false);
    const [msg, setMsg] = useState(null);
    const [confirmOn, setConfirmOn] = useState(false);   // H-② 발행승인 요청 확인창(화면 안 모달)

    /* v10.1: ncr_settings(codes·dispositions·routing) + users 원본(부서별 담당자 select용) */
    const [codeMap, setCodeMap] = useState({});
    const [etcList, setEtcList] = useState([]);     // 전에 적은 기타 내용 — 같은 불량을 다른 말로 적지 않게 골라 쓴다
    const [dispList, setDispList] = useState([]);
    const [routingCfg, setRoutingCfg] = useState({ default_depts: [], reply_hours: 24 });
    const [concTypes, setConcTypes] = useState([]);   // v10.2 특채 하위유형(절차서 5.3.4·5.3.7)
    const [staffAll, setStaffAll] = useState([]);
    const [settingsReady, setSettingsReady] = useState(false);
    const routeSeeded = useRef(false); // 기본 회람부서 1회만 주입(사용자 선택·이어쓰기 값 보호)

    /* Phase 3 첨부 상태 — 폼 입력과 독립(삭제해도 다른 입력값 영향 없음) */
    const [pairs, setPairs] = useState([]);          // #1 사진대지: [{good:{name,dataurl}|null, bad:...}]
    const [drawings, setDrawings] = useState([]);    // #2 해당 도면
    const [refDocs, setRefDocs] = useState([]);      // #3 관련자료
    const [attOpen, setAttOpen] = useState({ 1: false, 2: false, 3: false }); // 기본 접힘

    /* Phase 4: 이어쓰기 — 내 작성중·반려 문서 목록 + 편집 모드 */
    const [drafts, setDrafts] = useState([]);
    const [draftOpen, setDraftOpen] = useState(false);
    const [editDoc, setEditDoc] = useState(null); // {id, ncr_no, status} — null이면 새 문서
    /* 이어쓰기 첨부는 기존 행의 keep-set을 만드는 기준이다. 복원이 끝나기 전에는
       빈 keep-set으로 기존 첨부를 삭제하지 않도록 ref로도 즉시 차단한다. */
    const [attachmentRestore, setAttachmentRestore] = useState({ status: 'idle', docId: null, draft: null, token: 0 });
    const attachmentRestoreRef = useRef({ status: 'idle', docId: null, draft: null, token: 0 });
    /* v10.2 G-⑤ — 이어쓰기로 연 시점의 처리방안 원본값.
       설정 목록에 없는 구용어(예: '특채(그대로 사용)')를 다른 값으로 한 번 바꾸면
       선택지에서 사라져 되돌릴 수 없었다(F #34 실측 — 영구 소실).
       원본값을 따로 기억해 두고 select 옵션에 계속 남긴다. */
    const [origDisp, setOrigDisp] = useState('');

    const toggleAtt = (n) => setAttOpen(o => ({ ...o, [n]: !o[n] }));

    const pickPairImage = async (idx, kind, e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const att = await shrinkImage(file);
            setPairs(ps => ps.map((p, i) => i === idx ? { ...p, [kind]: att } : p));
        } catch (err) { setMsg({ t: 'err', s: '이미지 처리 실패: ' + (err.message || err) }); }
    };

    const addSimpleFiles = async (setter, e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        try {
            const atts = await Promise.all(files.map(processAnyFile));
            setter(list => [...list, ...atts]);
        } catch (err) { setMsg({ t: 'err', s: '파일 처리 실패: ' + (err.message || err) }); }
    };

    /* ── H-① 캡처 붙여넣기(Ctrl+V) — 시뮬레이터 v7.1~v9.3 기능 복원 ──
       대상 3곳: 'pair:{쌍번호}:{good|bad}' · 'draw'(#2 도면) · 'ref'(#3 관련자료).
       ※ 붙여넣기도 파일 선택과 똑같이 processAnyFile을 통과시킨다 —
         붙여넣기만 다른 길로 새면 축소 없이 원본이 들어가 DB가 비대해진다. */
    const onCapturePaste = async (target, file) => {
        try {
            const att = await processAnyFile(file);
            if (target === 'draw') setDrawings(l => [...l, att]);
            else if (target === 'ref') setRefDocs(l => [...l, att]);
            else if (String(target).startsWith('pair:')) {
                const [, i, side] = String(target).split(':');
                setPairs(ps => ps.map((p, j) => j === Number(i) ? { ...p, [side]: att } : p));
            } else return;
            setMsg({ t: 'ok', s: `📸 캡처 첨부됨: ${att.name}` });
        } catch (err) { setMsg({ t: 'err', s: '캡처 처리 실패: ' + (err.message || err) }); }
    };
    const pz = useCapturePaste(onCapturePaste, (s) => setMsg({ t: 'err', s }));

    const pairCount = pairs.length;

    const yy = String(new Date().getFullYear()).slice(2);

    const loadNextNo = async () => {
        try {
            /* 종이 대장(ncr_legacy) 번호도 함께 본다 — 새 보고서만 세면 첫 건이 종이 26-001과 겹친다. 어느 쪽이든 조회 실패면 저장 차단(아래 catch) */
            const [res, leg] = await Promise.all([api.fetch('/ncr_reports'), api.fetch('/ncr_legacy')]);
            const legRows = (await leg.json()) || [];
            const repRows = (await res.json()) || [];
            setLegacyKeys(new Set(legRows.map(r => ncrKey(r.ncr_no))));   // 직접 입력 모드 경고용
            setReportKeys(new Set(repRows.map(r => ncrKey(r.ncr_no))));
            const no = nextNcrNo(yy, [...repRows, ...legRows].map(r => r.ncr_no));
            setNextNo(no);
            return no;   // 070 ② 저장 직전 재계산(submit)도 이 값을 쓴다 — 조회 실패면 undefined
        } catch { setNextNo(`NCR ${yy}-001`); }
    };

    /* 직접 입력 번호 — 형식 검사 후 저장 직전 ncr_reports 를 다시 조회해 같은 번호면 막는다(종이 대장 중복은 경고만 — 같은 건을 옮겨 적는 게 정상). */
    const checkManualNo = async () => {
        const no = normNcrNo(noInput);
        if (!no) throw new Error('NCR 번호 형식이 아닙니다 — 종이 부적합 대장 번호를 「26-075」처럼 입력해 주세요.');
        const rows = (await (await api.fetch('/ncr_reports')).json()) || [];
        if (rows.some(r => ncrKey(r.ncr_no) === ncrKey(no))) throw new Error(`${no} 은(는) QMS에 이미 있는 번호입니다 — 번호를 확인해 주세요.`);
        return no;
    };
    const manualNorm = normNcrNo(noInput);

    /* Phase 4: 내(author_email) 문서 중 작성중·반려 — 이어쓰기 후보 */
    const loadDrafts = async () => {
        try {
            const res = await api.fetch('/ncr_reports');
            const rows = await res.json();
            setEtcList([...new Set((rows || []).map(r => r.code_etc).filter(Boolean))].sort());
            setDrafts((rows || [])
                /* v10.1: 레거시 '반려' + 신규 '발행반려' 문서도 이어쓰기 후보로 유지 */
                .filter(r => r.author_email === user?.email && ['작성중', '반려', '발행반려'].includes(r.status))
                .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')));
        } catch { setDrafts([]); }
    };

    /* v10.1: ncr_settings 로드 — codes.map(30종) · dispositions.list(8종) · routing.default_depts */
    const loadSettings = async () => {
        try {
            const res = await api.fetch('/ncr_settings');
            const rows = (await res.json()) || [];
            const pick = (id) => rows.find(s => s.id === id) || {};
            setManualNo(pick('numbering').mode === 'manual');
            setCodeMap(pick('codes').map || {});
            const dispositions = Array.isArray(pick('dispositions').list) ? pick('dispositions').list : [];
            setDispList([...new Set(dispositions.map(dispositionLabel))]);
            setConcTypes(Array.isArray(pick('dispositions').concession_types) ? pick('dispositions').concession_types : []);
            const rt = pick('routing');
            setRoutingCfg({
                default_depts: Array.isArray(rt.default_depts) ? rt.default_depts : [],
                reply_hours: rt.reply_hours || 24
            });
        } catch { /* 설정 로드 실패 — 코드·처리방안 미선택 상태로 진행(발행은 codeError 가 막는다). manualNo 는 null 로 남아 신규 저장이 막힌다 */ }
        finally { setSettingsReady(true); }
    };

    useEffect(() => {
        loadNextNo();
        loadDrafts();
        loadSettings();
        api.fetch('/users').then(r => r.json()).then(d => {
            const rows = filterNcrCandidates(user, d || []);   // 087 실직원 작성자면 test_ 계정을 후보에서 뺀다(test_ 작성자는 전체)
            setStaffAll(rows);
            setDepts([...new Set(rows.map(u => u.company).filter(Boolean))].sort());
        }).catch(() => {});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

    /* v10.1 회람 지정 대상 부서 — 품질보증부만 제외. 응용기술팀은 일반 회람에도 선택 가능하다. */
    const routeDepts = depts.filter(d => !ROUTE_EXCLUDE.includes(d));
    const staffOf = (dept) => staffAll.filter(u => u.company === dept && isNcrRouteStaff(u)).sort((a, b) => (a.role === 'manager') - (b.role === 'manager'));   // 실무자 먼저 · 차석 뒤
    /* 처리방안 마련자는 품질보증부 전속(차장 확정) — 직급 제한 없음. 부서장도 마련자가 될 수 있다. */
    const qaStaff = staffAll.filter(u => u.company === QA_DEPT);
    const isRouted = (dept) => form.routing_depts.some(x => x.dept === dept);
    const routeOf = (dept) => form.routing_depts.find(x => x.dept === dept);

    /* 기본 회람부서(settings routing.default_depts) — 실제 존재하는 부서만 */
    const defaultRouting = () => routeDepts
        .filter(d => (routingCfg.default_depts || []).includes(d))
        .map(d => {
            const only = staffOf(d);
            return { dept: d, staff_email: only.length === 1 ? only[0].email : '', staff_name: only.length === 1 ? only[0].name : '' };
        });

    /* 설정·부서 목록이 모두 도착한 뒤 기본 회람부서 1회 주입 (편집 모드·사용자 선택은 건드리지 않음) */
    useEffect(() => {
        if (routeSeeded.current || !settingsReady || !routeDepts.length) return;
        routeSeeded.current = true;
        if (editDoc) return;
        setForm(f => (f.routing_depts.length ? f : { ...f, routing_depts: defaultRouting() }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settingsReady, depts, routingCfg]);

    const emptyForm = () => ({ ...blankForm(), routing_depts: defaultRouting() });

    /* 부서 체크 토글 — 담당자가 1명뿐이면 자동 지정 */
    const toggleRouteDept = (dept, on) => setForm(f => {
        const rest = f.routing_depts.filter(x => x.dept !== dept);
        if (!on) return { ...f, routing_depts: rest };
        const cand = staffOf(dept);
        const auto = cand.length === 1 ? { staff_email: cand[0].email, staff_name: cand[0].name } : { staff_email: '', staff_name: '' };
        return { ...f, routing_depts: [...rest, { dept, ...auto }] };
    });

    const setRouteStaff = (dept, email) => setForm(f => {
        const u = staffAll.find(s => s.email === email);
        return {
            ...f,
            routing_depts: f.routing_depts.map(x => x.dept === dept
                ? { ...x, staff_email: email || '', staff_name: email ? (u?.name || '') : '' } : x)
        };
    });

    /* v9.3 onDispChange 규칙: 특채(Concession) 선택 → 기술 문의 자동 체크 + 잠금 */
    /* v10.2 D-05 — 특채 판정 기준을 상세·인쇄와 동일하게 부분일치로 통일.
       레거시 '특채(그대로 사용)' 문서도 기술문의 트랙이 잠기도록 한다. */
    const techLocked = String(form.disposition || '').startsWith('특채');
    const onDispChange = (v) => { const isC = String(v || '').startsWith('특채'); setForm(f => ({ ...f, disposition: v, concession_type: isC ? f.concession_type : '', tech_flag: isC ? true : f.tech_flag })); };
    const onTechChange = (on) => { if (!techLocked) set('tech_flag', on); };

    /* Phase 4: 편집 이탈 → 새 문서 모드 */
    const resetToNew = () => {
        const restore = { status: 'idle', docId: null, draft: null, token: attachmentRestoreRef.current.token + 1 };
        attachmentRestoreRef.current = restore; // 진행 중인 이전 문서 복원 결과는 무효화
        setAttachmentRestore(restore);
        setEditDoc(null);
        setForm(emptyForm());
        setOrigDisp('');
        setPairs([]); setDrawings([]); setRefDocs([]);
        setAttOpen({ 1: false, 2: false, 3: false });
        setMsg(null);
        setNoInput('');
        loadNextNo();
    };

    /* Phase 4: 이어쓰기 — 문서 + 첨부를 폼에 로드 (ncr_no·id 유지) */
    const loadDraft = async (r) => {
        const restore = { status: 'loading', docId: r.id, draft: r, token: attachmentRestoreRef.current.token + 1 };
        attachmentRestoreRef.current = restore;
        setAttachmentRestore(restore);
        try {
            /* 복구 경고의 다시 불러오기는 이 객체를 다시 loadDraft에 넘긴다. 본문 문맥을 버리지 않는다. */
            setEditDoc({ ...r, reject_note: r.reject_note || '' });
            /* 다른 문서의 기존 화면값을 keep-set으로 오인하지 않도록 복원 전에는 비운다. */
            setPairs([]); setDrawings([]); setRefDocs([]); setAttOpen({ 1: false, 2: false, 3: false });
            setOrigDisp(r.disposition || '');   // G-⑤ 목록 밖 값 보존용 원본 기억
            routeSeeded.current = true; // 복원값 보호 — 기본 회람부서 주입 금지
            /* v10.1: reviews에서 회람 지정 복원. 레거시(reviews 비어있음 — v10.0 발행·반려 문서)는
               기본 회람부서 + 기존 처리부서로 씨딩해 재발행 경로가 막히지 않게 한다. */
            const restored = Object.entries(r.reviews || {})
                .filter(([, v]) => v && v.state !== 'skip')
                .map(([dept, v]) => ({ dept, staff_email: v.staff_email || '', staff_name: v.staff_name || '' }))
                .filter(x => routeDepts.length === 0 || routeDepts.includes(x.dept));
            let routing = restored;
            if (!routing.length && !r.tech_flag) {
                routing = defaultRouting();
                if (r.dept && routeDepts.includes(r.dept) && !routing.some(x => x.dept === r.dept)) {
                    const cand = staffOf(r.dept);
                    routing = [...routing, { dept: r.dept, staff_email: cand.length === 1 ? cand[0].email : '', staff_name: cand.length === 1 ? cand[0].name : '' }];
                }
            }
            setForm({
                occur_date: r.occur_date || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }),
                supplier: r.supplier || '', supplier_code: r.supplier_code || '', item_name: r.item_name || '', item_code: r.item_code || '', item_cls: r.item_cls || '', drawing_no: r.drawing_no || '',
                found_place: r.found_place || '', finder: r.finder || '', customer_project: r.customer_project || '',
                qty_total: r.qty_total == null ? '' : String(r.qty_total),
                qty_unknown: !!r.qty_unknown,
                qty_defect: r.qty_defect == null ? '' : String(r.qty_defect),
                defect_desc: r.defect_desc || '', disposition: r.disposition || '', concession_type: r.concession_type || '', dept: r.dept || '',
                disposition_by: r.disposition_by || '',
                code: r.code || '', code_etc: r.code_etc || '',
                /* A영역 회귀 실측(08-22) — 레거시 특채 문서(tech_flag=false)를 이어쓰기로 열면
                   techLocked는 켜지는데 체크는 꺼진 채라 「꺼진 상태로 잠김」이 됐다.
                   화면은 「특채 → 기술 문의 트랙 필수(잠금)」라고 말하면서 실제로는 켤 수도 끌 수도 없고,
                   그대로 발행하면 응용기술팀 선행회람을 건너뛰고 일반 회람으로 들어갔다.
                   잠금 판정(techLocked)과 값 설정이 서로 다른 경로여서 생긴 어긋남 —
                   불러오는 시점에도 같은 규칙(startsWith('특채'))을 적용해 맞춘다. */
                tech_flag: String(r.disposition || '').startsWith('특채') ? true : !!r.tech_flag,
                routing_depts: routing
            });
            const res = await api.fetch(`/ncr_attachments?report_id=eq.${encodeURIComponent(r.id)}`);
            /* v10.2 — 버킷에 있는 첨부는 서명 주소를 받아 화면에 건다.
               legacy=true 는 「예전 방식(dataurl)으로 이미 저장된 행」이라는 표시다.
               저장할 때 이 표시가 있으면 다시 올리지 않고 그대로 둔다. */
            const all = await withAttUrls(((await res.json()) || []).filter(a => a.report_id === r.id));
            const asForm = (a) => ({ id: a.id, name: a.name, path: a.path || null, url: a.url || '', dataurl: a.dataurl || '', legacy: !!a.dataurl });
            const map = new Map();
            all.filter(a => a.category === 1).forEach(a => {
                const no = a.pair_no || 1;
                if (!map.has(no)) map.set(no, { good: null, bad: null });
                /* G-⑥ — 기존 행의 id를 폼까지 들고 온다. 저장 때 「그대로인 첨부」를 알아보고 손대지 않기 위함. */
                map.get(no)[a.kind === '정상' ? 'good' : 'bad'] = asForm(a);
            });
            const loadedPairs = [...map.entries()].sort((x, y) => x[0] - y[0]).map(([, v]) => v);
            const loadedDrawings = all.filter(a => a.category === 2).map(asForm);
            const loadedRefs = all.filter(a => a.category === 3).map(asForm);
            /* 빠른 재선택·새 문서 전환 뒤 늦게 끝난 이전 요청은 현재 문서를 승인하지 못한다. */
            if (attachmentRestoreRef.current.token !== restore.token || String(attachmentRestoreRef.current.docId) !== String(r.id)) return;
            setPairs(loadedPairs); setDrawings(loadedDrawings); setRefDocs(loadedRefs);
            setAttOpen({ 1: loadedPairs.length > 0, 2: loadedDrawings.length > 0, 3: loadedRefs.length > 0 });
            const ready = { ...restore, status: 'ready' };
            attachmentRestoreRef.current = ready;
            setAttachmentRestore(ready);
            setDraftOpen(false);
            setMsg(null);
        } catch (e) {
            if (attachmentRestoreRef.current.token !== restore.token || String(attachmentRestoreRef.current.docId) !== String(r.id)) return;
            const failed = { ...restore, status: 'failed' };
            attachmentRestoreRef.current = failed;
            setAttachmentRestore(failed);
            setMsg({ t: 'err', s: '문서 불러오기 실패: ' + (e.message || e) });
        }
    };

    /* v9.3 수량 가드: 파악중이면 전체수량 비활성 / 확정이면 전체 필수 + 부적합 ≤ 전체 */
    /* 070 N9 — parseInt 대신 입력 글자를 QTY_RE로 그대로 검사한다(2.5·1e3·20자리가 통과해 다른 값으로 저장되던 것) */
    const qtyError = (() => {
        const d = Number(form.qty_defect);
        if (form.qty_defect === '' ) return null;
        if (!QTY_RE.test(form.qty_defect)) return '부적합 수량은 0 이상의 정수(최대 9자리)로 입력하세요.';
        if (!form.qty_unknown && form.qty_total !== '') {
            const t = Number(form.qty_total);
            if (!QTY_RE.test(form.qty_total)) return '전체 수량은 0 이상의 정수(최대 9자리)로 입력하세요.';
            if (d > t) return '부적합 수량이 전체 수량보다 클 수 없습니다.';
        }
        return null;
    })();

    /* v10.1: 선택 부서 wait · 미선택 부서 skip (규약 reviews 구조).
       기술트랙은 본회람 대상을 특채판단 단계에서 지정하므로 빈 객체로 둔다.
       임시저장('작성중')에도 같은 구조로 보관 — 이어쓰기 시 회람 지정 복원용(회람 활성 판정은 status로만 한다). */
    const buildReviews = () => {
        if (form.tech_flag) return {};
        const rv = {};
        /* 1차가 검토하는 처리방안을 찍어 둔다(ncrFlow blankReview의 disp·conc와 같은 키) */
        const plan = { disp: form.disposition || '', ...(form.concession_type ? { conc: form.concession_type } : {}) };
        routeDepts.forEach(d => { rv[d] = { ...makeReview(isRouted(d) ? 'wait' : 'skip', routeOf(d)), ...plan }; });
        return rv;
    };

    /* H-②: 필수값 검증을 submit에서 분리한다.
       확인창은 「검증을 다 통과했을 때만」 떠야 하므로(검증 실패인데 확인창부터 뜨면 안 된다)
       발행 버튼이 저장 전에 같은 규칙을 먼저 돌려볼 수 있어야 한다.
       실패 사유 문자열 반환 / 통과면 null — 규칙은 여기 한 곳에만 둔다(검증 중복 금지). */
    const validationError = (status) => {
        const issuing = status !== '작성중';
        if (manualNo === null && !editDoc) return '번호 방식 설정을 불러오지 못했습니다 — 새로고침(F5) 후 다시 저장해 주세요.';
        if (manualNo && !editDoc && !manualNorm) return 'NCR 번호를 입력하세요 — 종이 부적합 대장 번호 그대로(예: 26-075).';
        if (!form.supplier.trim() || !form.item_name.trim()) return '업체와 품명은 필수입니다.';
        /* 071 — 발생일은 달력에 있는 YYYY-MM-DD · 2000-01-01 ~ 오늘(서울)만. 비었거나 미래·아주 옛 날짜(2027·1900)·5자리 연도·없는 날(02-31)이 그대로 저장되던 것(069 극단값 시험) */
        const todayKst = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
        const occurMs = Date.parse(form.occur_date);   // 없는 날(2026-02-31)은 다음 달로 넘어가거나 NaN → 되돌린 글자가 달라짐(UTC 자정끼리 비교라 시간대 영향 없음)
        if (!/^\d{4}-\d{2}-\d{2}$/.test(form.occur_date) || Number.isNaN(occurMs) || new Date(occurMs).toISOString().slice(0, 10) !== form.occur_date || form.occur_date < '2000-01-01' || form.occur_date > todayKst) return '발생일을 확인하세요 (2000-01-01 ~ 오늘).';
        if (form.qty_defect === '') return '부적합 수량은 필수입니다.';
        if (!form.qty_unknown && form.qty_total === '') return '전체 수량을 입력하거나 [파악중]을 체크하세요.';
        if (qtyError) return qtyError;
        /* 261224 부적합 코드는 발행 필수(절차서 5.2.1) · 기타는 내용까지 — 모아서 새 코드를 만든다 */
        const codeErr = issuing && codeError(codeMap, form.code, form.code_etc);
        if (codeErr) return codeErr;
        /* P1-4: 부적합 내용은 발행 필수값 */
        if (issuing && !form.defect_desc.trim()) return '발행승인을 요청하려면 부적합 내용을 입력하세요.';
        /* v10.1: 회람 대상 1곳 이상 (기술트랙은 특채판단 단계에서 지정 — 검사 제외) */
        if (issuing && !form.tech_flag && form.routing_depts.length === 0) return '회람 대상 부서를 1곳 이상 선택하세요.';
        /* 261216 처리방안은 발행 필수(기술트랙 제외 — 특채판단 단계에서 확정) — 미정 발행 문서는 회람 뒤 정할 칸이 없어 빈 채 종결됐다(26-083). */
        if (issuing && !form.tech_flag && !form.disposition) return '처리방안을 선택하세요.';
        /* 처리방안 마련자는 발행 필수 — 회람 부서가 문의할 상대가 없으면 회신이 겉돈다. */
        if (issuing && !String(form.disposition_by || '').trim()) return '처리방안 마련자를 지정하세요 (품질보증부).';
        return null;
    };

    /* H-② 발행/재발행 버튼 → ①검증 먼저 ②통과했을 때만 확인창. 임시저장은 되돌릴 수 있으므로 확인창 없음. */
    const askIssue = () => {
        if (!isNcrAttachmentRestoreReady(editDoc, attachmentRestoreRef.current)) {
            setMsg({ t: 'err', s: '첨부 파일을 모두 불러온 뒤에 저장 또는 승인요청할 수 있습니다. 첨부 다시 불러오기를 시도하세요.' });
            setConfirmOn(false);
            return;
        }
        const e = validationError(ISSUE_STATUS);
        if (e) { setMsg({ t: 'err', s: e }); setConfirmOn(false); return; }
        setMsg(null);
        setConfirmOn(true);
    };

    const submit = async (status) => {
        if (!isNcrAttachmentRestoreReady(editDoc, attachmentRestoreRef.current)) {
            setMsg({ t: 'err', s: '첨부 파일을 모두 불러온 뒤에 저장 또는 승인요청할 수 있습니다. 첨부 다시 불러오기를 시도하세요.' });
            setConfirmOn(false);
            return;
        }
        const vErr = validationError(status);
        if (vErr) { setMsg({ t: 'err', s: vErr }); return; }
        const issuing = status !== '작성중';
        setSaving(true);
        try {
            /* 070 ② 새 문서 번호는 폼을 연 때가 아니라 저장 직전에 다시 센다. 조회 실패면 저장하지 않는다(대체값 NCR yy-001 저장 차단) */
            const docNo = editDoc ? editDoc.ncr_no : manualNo ? await checkManualNo() : await loadNextNo();
            if (!editDoc && !docNo) throw new Error('NCR 번호를 받지 못했습니다 — 잠시 후 다시 저장해 주세요.');
            /* ── 첨부 업로드는 문서 저장보다 먼저 한다 ──────────────────────────
               실측 결함(예림 050 V-4 · 2026-08-30): 종전 순서는 「문서 저장 → 첨부 업로드」였다.
               그래서 사진 업로드가 실패해도 문서 상태는 이미 다음 단계(발행승인 대기)로 넘어가 있었다.
               사진 없이 결재만 끝난 문서는 품질기록으로 성립하지 않는다.
               → 업로드를 먼저 끝낸다. 하나라도 실패하면 예외가 올라가 문서에는 손도 대지 않는다.

               세 갈래 — ①이미 경로가 있는 것: 그대로 ②예전 방식(legacy): 손대지 않음(재업로드 금지)
                          ③이번에 새로 고른 것: 지금 올리고 경로를 받는다

               저장 경로 앞자리는 편집이면 문서 id, 신규면 '_draft'다. 신규는 저장 전이라 id가 없다.
               문서와의 연결은 경로가 아니라 ncr_attachments.report_id 가 담당한다(경로는 사람이 찾아보기 위한 것).

               남는 위험 — 여러 첨부 중 일부만 올라간 뒤 실패하면 버킷에 참조 없는 파일이 남는다.
               문서·표는 전혀 바뀌지 않으므로 기록은 온전하다. 지우려면 삭제 권한이 필요한데,
               품질기록 보존을 위해 앱에 삭제 권한을 주지 않기로 했으므로 남겨 둔다. */
            const now = new Date().toISOString();
            const attKeyBase = editDoc?.id ?? '_draft';
            const toAttRow = async (a, extra) => {
                if (a.path) return { id: a.id, name: a.name, path: a.path, formAtt: a, ...extra };
                if (a.legacy) return { id: a.id, name: a.name, dataurl: a.dataurl, formAtt: a, ...extra };
                return { id: a.id, name: a.name, path: await uploadAtt(attKeyBase, a.name, a.dataurl), formAtt: a, ...extra };
            };
            /* 새 첨부는 서버가 발급한 id/path를 즉시 폼에도 반영해야 다음 수정 저장에서 다시 업로드하지 않는다. */
            const syncFormAttachment = (formAtt, stored) => {
                if (!stored?.id || (!stored.path && !stored.dataurl)) return false;
                const synced = { ...formAtt, id: stored.id, name: stored.name || formAtt.name,
                    path: stored.path || null, dataurl: stored.dataurl || formAtt.dataurl || '', legacy: !!stored.dataurl };
                setPairs(ps => ps.map(p => ({ good: p.good === formAtt ? synced : p.good, bad: p.bad === formAtt ? synced : p.bad })));
                setDrawings(ds => ds.map(a => a === formAtt ? synced : a));
                setRefDocs(rs => rs.map(a => a === formAtt ? synced : a));
                return true;
            };
            const attRows = [
                ...(await Promise.all(pairs.flatMap((p, i) => [
                    p.good && toAttRow(p.good, { category: 1, pair_no: i + 1, kind: '정상' }),
                    p.bad && toAttRow(p.bad, { category: 1, pair_no: i + 1, kind: '불량' })
                ].filter(Boolean)))),
                ...(await Promise.all(drawings.map(d => toAttRow(d, { category: 2 })))),
                ...(await Promise.all(refDocs.map(d => toAttRow(d, { category: 3 }))))
            ];

            /* Phase 4: 편집 모드면 같은 id로 POST(UPSERT→UPDATE) — ncr_no·id 유지 */
            const formCols = { ...form };
            delete formCols.routing_depts; // routing_depts는 UI 전용 상태 — reviews로 환산해 저장
            const body = {
                ncr_no: docNo, status,
                ...formCols,
                qty_total: form.qty_unknown ? null : Number(form.qty_total),
                qty_defect: Number(form.qty_defect),
                /* 261217 작성자가 고른 처리방안은 기술트랙이어도 그대로 저장한다(비우면 상세에 빈칸이 떠 발행 반려가 반복됨 — NCR 26-086).
                   최종 처리방안·특채 유형은 여전히 특채판단 → 특채승인이 덮어써 확정한다. */
                disposition: form.disposition,
                concession_type: form.tech_flag ? '' : (form.disposition === CONCESSION ? form.concession_type : ''),
                code: form.code || '',
                code_etc: form.code_etc.trim() || null,
                tech_flag: !!form.tech_flag,
                dept: form.dept || (form.tech_flag ? '' : (form.routing_depts[0]?.dept || '')),
                reviews: buildReviews(),
                flow_ver: FLOW_VER,
                author_name: user?.name || '', author_email: user?.email || '', author_company: user?.company || ''
            };
            if (editDoc) body.id = editDoc.id;
            else body.created_at = new Date().toISOString();
            const res = await api.fetch('/ncr_reports', { method: 'POST', body });
            const saved = await res.json();
            const reportId = saved?.id ?? editDoc?.id;

            /* Phase 3: 첨부 저장 — report_id 연결하여 ncr_attachments에 건별 POST.
               v10.2 G-⑥ — 종전에는 편집 저장 때마다 그 문서의 첨부 행을 전부 DELETE하고 다시 INSERT했다.
               첨부를 하나도 건드리지 않은 저장에서도 4행의 id가 전부 새 값으로 바뀌는 것이 실측됐다(F #65, 2회 재현).
               결재이력(ncr_approvals)은 누적 보존인데 첨부만 계보가 매번 끊겨, 첨부를 참조하는 링크·감사 추적이 무의미해진다.
               → 「변한 것만 반영」으로 바꾼다: 폼에서 빠진 것만 DELETE, 새로 추가된 것만 INSERT,
                 그대로인 것은 아예 손대지 않고(id·at 유지), 자리(pair_no)만 바뀐 것은 같은 id로 갱신한다. */
            const exMap = new Map();
            if (editDoc) {
                const exRes = await api.fetch(`/ncr_attachments?report_id=eq.${encodeURIComponent(editDoc.id)}`);
                const exRows = ((await exRes.json()) || []).filter(a => a.report_id === editDoc.id);
                exRows.forEach(a => exMap.set(String(a.id), a));
                /* 폼에 남아 있는 id만 살린다 — 사용자가 화면에서 뺀 것만 지워진다 */
                const keep = new Set(attRows.map(r => r.id).filter(v => v != null).map(String));
                for (const a of exRows) {
                    if (Number(a.category) >= ATT_CAT.CLOSED) continue; // 09-02: 처리확인 증빙(4)·특채 요청서(5)는 작성 폼에 없으므로 편집 저장이 지우지 않는다
                    if (!keep.has(String(a.id))) await api.fetch(`/ncr_attachments/${a.id}`, { method: 'DELETE' });
                }
            }
            /* 내용이 같으면 쓰기 자체를 하지 않는다(id·at 그대로) — 같은 저장을 여러 번 해도 중복이 쌓이지 않는다 */
            const attSame = (prev, row) =>
                Number(prev.category) === Number(row.category) &&
                (prev.pair_no ?? null) === (row.pair_no ?? null) &&
                (prev.kind ?? null) === (row.kind ?? null) &&
                (prev.name ?? '') === (row.name ?? '') &&
                (prev.path ?? '') === (row.path ?? '') &&
                (prev.dataurl ?? '') === (row.dataurl ?? '') &&
                String(prev.report_id) === String(reportId);
            let attachmentSyncFailed = false;
            for (const row of attRows) {
                const { formAtt, ...storedRow } = row;
                const prev = storedRow.id != null ? exMap.get(String(storedRow.id)) : null;
                if (prev && attSame(prev, row)) continue;                       // 변한 것 없음 → 손대지 않음
                if (prev) {
                    /* 자리·내용이 바뀐 기존 첨부: 같은 id로 갱신(UPSERT) — 계보 유지. at은 원본 등록 시각 그대로 둔다 */
                    await api.fetch('/ncr_attachments', { method: 'POST', body: { ...storedRow, report_id: reportId } });
                } else {
                    const { id: _drop, ...ins } = row;                          // 새 첨부: id는 서버가 발급
                    const { formAtt: _formAtt, ...insertBody } = ins;
                    const insRes = await api.fetch('/ncr_attachments', { method: 'POST', body: { report_id: reportId, ...insertBody, at: now } });
                    /* POST는 반영됐지만 응답 본문이 깨지거나 id/path가 없으면 완료를 롤백으로
                       오인하지 않는다. 재저장을 막고 첨부를 다시 불러오게 한다. */
                    try {
                        if (!syncFormAttachment(formAtt, await insRes.json())) attachmentSyncFailed = true;
                    } catch { attachmentSyncFailed = true; }
                }
            }
            /* P1-2 계보 보존: 반려 후 임시저장(작성중)을 경유해도 이력에 반려가 있으면 '재발행' 요청으로 표기.
               v10.1 — ncr_approvals.action은 '발행요청' 고정, 재발행 여부는 comment로 남긴다. */
            let redo = false;
            if (editDoc) {
                if (editDoc.status === '반려' || editDoc.status === '발행반려') redo = true;
                else {
                    try {
                        const hRes = await api.fetch('/ncr_approvals');
                        const hist = ((await hRes.json()) || []).filter(h => h.report_id === editDoc.id);
                        if (hist.some(h => ['반려', '발행반려'].includes(h.action))) redo = true;
                    } catch { /* 이력 조회 실패 시 신규 발행요청으로 간주 */ }
                }
            }
            if (issuing) {
                await api.fetch('/ncr_approvals', {
                    method: 'POST',
                    body: {
                        report_id: reportId, action: '발행요청',
                        actor_name: user?.name || '', actor_company: user?.company || '',
                        comment: [redo ? '반려 문서 수정 후 재발행 요청' : '', form.tech_flag ? '기술 문의 필요 — 응용기술팀 단독 선행회람' : '']
                            .filter(Boolean).join(' / '),
                        at: new Date().toISOString()
                    }
                });
                notifyNcrTurn(reportId);   // 261015 발행승인 요청 → 차례가 된 계정(품질부서장)에 알림 메일(기다리지 않음)
            }
            const doneLabel = status === '작성중'
                ? (editDoc ? '수정 저장' : '임시저장')
                : (redo ? '재발행 승인 요청' : '발행승인 요청');
            if (editDoc && status === '작성중') {
                setConfirmOn(false);
                if (attachmentSyncFailed) {
                    const failed = { status: 'failed', docId: editDoc.id, draft: { ...editDoc, ...body, ...saved, id: reportId }, token: attachmentRestoreRef.current.token + 1 };
                    attachmentRestoreRef.current = failed;
                    setAttachmentRestore(failed);
                    setMsg({ t: 'warn', s: `${docNo} ${doneLabel} 완료. 첨부 화면 동기화에 실패했습니다 — 첨부 다시 불러오기 후 재저장하세요.` });
                } else {
                    setMsg({ t: 'ok', s: `${docNo} ${doneLabel} 완료` });
                }
                loadDrafts();
                return;
            }
            setMsg({ t: 'ok', s: `${docNo} ${doneLabel} 완료` });
            const restore = { status: 'idle', docId: null, draft: null, token: attachmentRestoreRef.current.token + 1 };
            attachmentRestoreRef.current = restore;
            setAttachmentRestore(restore);
            setConfirmOn(false);           // H-② 저장이 끝났으면 확인창은 닫는다(실패 시엔 열어둔 채 오류만 표시)
            setEditDoc(null);
            setForm(emptyForm());
            setOrigDisp('');
            setPairs([]); setDrawings([]); setRefDocs([]); setAttOpen({ 1: false, 2: false, 3: false });
            setNoInput('');
            loadNextNo();
            loadDrafts();
        } catch (e) {
            /* 070 ② 같은 번호가 먼저 저장돼 DB 유일 인덱스가 막은 경우 — 다시 누르면 저장 직전에 새 번호를 센다 */
            if (e?.code === '23505' && /ncr_no/.test(e.message || '')) setMsg({ t: 'err', s: manualNo ? '같은 NCR 번호가 이미 저장돼 있습니다 — 번호를 확인해 주세요.' : '번호가 겹쳤습니다. [저장]을 다시 누르면 새 번호로 저장됩니다.' });
            else setMsg({ t: 'err', s: '저장 실패: ' + (e.message || e) });
        } finally { setSaving(false); }
    };

    const inputCls = F.input;

    /* v10.1 코드 select — settings codes.map을 A주물/B가공/C조립/D기타 그룹으로 분류(번호 오름차순) */
    const codeEntries = Object.entries(codeMap || {});
    const codeNo = (k) => parseInt(String(k).slice(1), 10) || 0;
    const groupedCodes = CODE_GROUPS.map(g => ({
        ...g,
        items: codeEntries.filter(([k]) => k.startsWith(g.key)).sort((a, b) => codeNo(a[0]) - codeNo(b[0]))
    }));
    const ungroupedCodes = codeEntries.filter(([k]) => !CODE_GROUPS.some(g => k.startsWith(g.key)));
    /* 처리방안 — v10.2: 4종(재작업·폐기·불채용(반송)·특채).
       G-⑤: 설정 목록 밖 값은 「(설정 외)」 라벨을 달아 계속 남긴다 — 부적합 코드 select와 같은 방식(일관성).
       현재 값뿐 아니라 「이어쓰기로 열었을 때의 원래 값(origDisp)」도 함께 남겨야
       다른 값으로 바꿨다가 원래대로 되돌릴 수 있다(종전에는 한 번 바꾸면 옵션에서 사라졌다). */
    const outOfListDisps = [...new Set([origDisp, form.disposition].filter(d => d && !dispList.includes(d)))];
    /* H-② 확인창 제목용 — 반려 문서를 이어쓰는 중이면 「재발행승인 요청」으로 부른다(버튼 분기와 같은 판정) */
    const isRedoDoc = ['반려', '발행반려'].includes(editDoc?.status) || !!editDoc?.reject_note;
    const attachmentRestoreBlocked = !isNcrAttachmentRestoreReady(editDoc, attachmentRestore);

    return (
        <div className={F.page}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                <h1 className={S.title}>
                    <FileText className={S.titleIcon} /> 부적합보고서 작성
                </h1>
                <div className="flex items-center gap-2">
                    {editDoc && (
                        <>
                            <span className={`${F.pillWarn} tabular-nums`}>
                                수정 중: {editDoc.ncr_no}
                            </span>
                            <button type="button" onClick={resetToNew}
                                className={F.btn}>
                                <FilePlus2 className="w-4 h-4 mr-1.5" /> 새 문서
                            </button>
                        </>
                    )}
                    {!editDoc && manualNo === false && (
                        <span className="h-8 inline-flex items-center px-3 rounded-none border border-[#cbd5e1] bg-[#f1f5f9] text-sm font-semibold tabular-nums text-[#0f172a] whitespace-nowrap">{nextNo}</span>
                    )}
                    {/* 번호 방식 설정을 못 읽었으면 자동번호를 보이지 않고 바로 알린다(저장도 validationError 에서 막힘) */}
                    {!editDoc && manualNo === null && settingsReady && (
                        <span className={F.pillNeg}>설정 불러오기 실패 — 새로고침(F5)</span>
                    )}
                    {!editDoc && manualNo && (
                        <input value={noInput} onChange={e => setNoInput(e.target.value)} placeholder="예) 26-075" aria-label="NCR 번호(종이 대장 번호)" required
                            title="종이 부적합 대장 번호를 그대로 입력"
                            className={`w-36 font-semibold tabular-nums ${noInput && !manualNorm ? F.inputErrBase : F.inputBase}`} />
                    )}
                </div>
            </div>

            {!editDoc && manualNo && (
                <div className="-mt-3 mb-4 text-xs text-right space-y-0.5">
                    <div className="text-[#475569]">NCR 번호(필수) — <b>종이 부적합 대장 번호를 그대로 입력</b>{manualNorm && <> · 저장 번호 <span className={F.docNo}>{manualNorm}</span></>}</div>
                    {noInput && !manualNorm && <div className="text-[#be123c]">번호 형식이 아닙니다 — 「26-075」처럼 입력</div>}
                    {manualNorm && reportKeys.has(ncrKey(manualNorm)) && <div className="text-[#be123c]">QMS에 이미 있는 번호 — 저장할 수 없습니다</div>}
                    {manualNorm && !reportKeys.has(ncrKey(manualNorm)) && legacyKeys.has(ncrKey(manualNorm)) && <div className="text-[#b45309]">⚠ 종이 대장(과거 부적합)에 이미 있는 번호 — 같은 건이 맞는지 확인</div>}
                </div>
            )}

            {/* ── Phase 4: 이어쓰기 — 내 작성중·반려 문서 (접이식) ── */}
            {drafts.length > 0 && (
                <div className={`mb-3 ${F.card}`}>
                    <button type="button" onClick={() => setDraftOpen(o => !o)}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-[#0f172a] text-left hover:bg-[#f1f5f9] rounded-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0369a1]">
                        <span className="flex items-center gap-2">
                            {draftOpen ? <ChevronDown className="w-4 h-4 shrink-0 text-[#475569]" /> : <ChevronRight className="w-4 h-4 shrink-0 text-[#475569]" />}
                            이어쓰기 — 내 작성중·반려 문서
                        </span>
                        <span className={`${F.pillWarn} tabular-nums`}>{drafts.length}건</span>
                    </button>
                    {draftOpen && (
                        <ul className="border-t border-[#cbd5e1] divide-y divide-[#cbd5e1]">
                            {drafts.map(d => (
                                <li key={d.id}>
                                    <button type="button" onClick={() => loadDraft(d)}
                                        className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-[#e2e8f0] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0369a1]">
                                        <span className="tabular-nums text-sm font-semibold text-[#0f172a] shrink-0 whitespace-nowrap">{d.ncr_no}</span>
                                        <span className={`shrink-0 ${['반려', '발행반려'].includes(d.status) ? F.pillNeg : F.pillNeu}`}>{d.status}</span>
                                        <span className="text-sm text-[#0f172a] truncate min-w-0">{d.item_name || '(품명 미입력)'}</span>
                                        <span className="ml-auto text-xs text-[#475569] shrink-0 tabular-nums">{d.occur_date}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            <div className={`${F.cardPad} space-y-5`}>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label className={F.label}>발생일 *</label>
                        <input type="date" className={inputCls} value={form.occur_date} onChange={e => set('occur_date', e.target.value)} />
                    </div>
                    <div>
                        <label className={F.label}>업체(발생처) *</label>
                        <SearchPick table="vendors" inputCls={inputCls} value={form.supplier}
                            placeholder="업체명·코드 검색 (예: 창대)" badge={form.supplier_code}
                            onText={v => setForm(f => ({ ...f, supplier: v, supplier_code: '' }))}
                            onPick={row => setForm(f => ({ ...f, supplier: row.name, supplier_code: row.id }))} />
                    </div>
                    <div>
                        <label className={F.label}>도면번호</label>
                        <input type="text" className={inputCls} placeholder="예: C902001" value={form.drawing_no} onChange={e => set('drawing_no', e.target.value)} />
                    </div>
                </div>

                <div>
                    <label className={F.label}>품명 *</label>
                    <SearchPick table="item_master" inputCls={inputCls} value={form.item_name}
                        placeholder="띄엄띄엄 검색 — 예: SFP NP22 SCPH2 80A (%불필요)" badge={form.item_code}
                        onText={v => setForm(f => ({ ...f, item_name: v, item_code: '', item_cls: '' }))}
                        onPick={row => setForm(f => ({ ...f, item_name: row.name, item_code: row.id, item_cls: row.cls || '' }))} />
                </div>

                {/* 종이 양식(933-07) 머리 칸 — 발견장소 목록은 종이 743건에서 많이 쓰인 값, 직접 입력도 된다 */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                        <label className={F.label}>발견장소</label>
                        <input type="text" list="ncr-found-places" className={inputCls} placeholder="골라서 또는 직접 입력" value={form.found_place} onChange={e => set('found_place', e.target.value)} />
                        <datalist id="ncr-found-places">
                            {['조립반', '인수검사', '출하반', '검사반', '가공반'].map(v => <option key={v} value={v} />)}
                        </datalist>
                    </div>
                    <div>
                        <label className={F.label}>발견자</label>
                        <input type="text" className={inputCls} placeholder="예: 홍길동" value={form.finder} onChange={e => set('finder', e.target.value)} />
                    </div>
                    <div>
                        <label className={F.label}>고객/공사</label>
                        <input type="text" className={inputCls} placeholder="예: 삼성엔지니어링 / ○○현장" value={form.customer_project} onChange={e => set('customer_project', e.target.value)} />
                    </div>
                </div>

                {/* 수량 블록 — v9.3 로직 이관 */}
                <div className={`${F.raised} p-4`}>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                        <div>
                            <label className={F.label}>전체 수량 {form.qty_unknown ? '' : '*'}</label>
                            <input type="number" min="0" className={inputCls} disabled={form.qty_unknown} placeholder={form.qty_unknown ? '파악중' : '예: 100'} value={form.qty_unknown ? '' : form.qty_total} onChange={e => set('qty_total', e.target.value)} />
                        </div>
                        <label className="flex items-center gap-2 text-sm text-[#0f172a] pb-2 cursor-pointer select-none">
                            <input type="checkbox" className={F.check} checked={form.qty_unknown} onChange={e => set('qty_unknown', e.target.checked)} />
                            파악중 <span className="text-xs text-[#475569]">(전체 수량 미정)</span>
                        </label>
                        <div>
                            <label className={F.label}>부적합 수량 *</label>
                            <input type="number" min="0" className={inputCls} placeholder="예: 6" value={form.qty_defect} onChange={e => set('qty_defect', e.target.value)} />
                        </div>
                    </div>
                    {qtyError && (
                        <p className="mt-2 text-xs text-[#be123c] flex items-center"><AlertTriangle className="w-3.5 h-3.5 mr-1" />{qtyError}</p>
                    )}
                </div>

                <div>
                    <label className={F.label}>부적합 내용 *</label>
                    <textarea rows={4} className={inputCls} placeholder="예: SEAT RING 내경 치수 상한 이탈 6EA" value={form.defect_desc} onChange={e => set('defect_desc', e.target.value)} />
                </div>

                {/* ── v10.1: 부적합 코드(설정 30종) + 기술 문의 필요 ── */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className={F.label}>부적합 코드 <span className={F.req}>*</span> <span className={F.opt}>(발행 필수)</span></label>
                        <select className={inputCls} value={form.code} onChange={e => { const v = e.target.value; setForm(f => ({ ...f, code: v, code_etc: isEtcCode(codeMap, v) ? f.code_etc : '' })); }}>
                            <option value="">— 선택 —</option>
                            {groupedCodes.map(g => g.items.length > 0 && (
                                <optgroup key={g.key} label={g.label}>
                                    {g.items.map(([k, v]) => <option key={k} value={k}>{`${k} — ${v}`}</option>)}
                                </optgroup>
                            ))}
                            {ungroupedCodes.length > 0 && (
                                <optgroup label="기타 코드">
                                    {ungroupedCodes.map(([k, v]) => <option key={k} value={k}>{`${k} — ${v}`}</option>)}
                                </optgroup>
                            )}
                            {/* 이어쓰기 시 설정에서 사라진 레거시 코드도 값 보존 */}
                            {form.code && !codeMap[form.code] && <option value={form.code}>{form.code} (설정 외)</option>}
                        </select>
                        {isEtcCode(codeMap, form.code) && (
                            <div className="mt-3">
                                <label className={F.label} htmlFor="ncr-code-etc">기타 내용 <span className={F.req}>*</span> <span className={F.opt}>(어떤 불량인지 2~30자)</span></label>
                                <input id="ncr-code-etc" className={inputCls} value={form.code_etc} onChange={e => set('code_etc', e.target.value)}
                                    maxLength={30} list="ncr-code-etc-list" autoComplete="off" placeholder="예: 버(BURR) 남음" />
                                <datalist id="ncr-code-etc-list">{etcList.map(t => <option key={t} value={t} />)}</datalist>
                            </div>
                        )}
                    </div>
                    <div className="flex items-end">
                        <label className={`w-full flex items-start gap-2 px-3 py-2 rounded-none border text-sm select-none ${form.tech_flag ? 'bg-[#e0f2fe] border-[#7dd3fc] text-[#0f172a]' : 'bg-white border-[#475569] text-[#0f172a]'} ${techLocked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                            <input type="checkbox" className={`${F.check} mt-0.5 shrink-0`} checked={form.tech_flag}
                                disabled={techLocked} onChange={e => onTechChange(e.target.checked)} />
                            <span>
                                기술 문의 필요
                                <span className="block text-xs text-[#475569]">특채 검토 대상 — 응용기술팀 단독 선행회람</span>
                                {techLocked && <span className="block text-xs font-medium text-[#0369a1]">처리방안 특채 선택 → 기술 문의 트랙 필수(잠금)</span>}
                            </span>
                        </label>
                    </div>
                </div>

                {form.tech_flag && (
                    <div className="flex items-start gap-2 text-sm px-4 py-3 rounded-none bg-[#e0f2fe] border border-[#7dd3fc] text-[#0f172a]">
                        <Info className="w-4 h-4 mt-0.5 shrink-0 text-[#0369a1]" />
                        <span>발행승인 후 응용기술팀 단독 선행회람 → 특채 판단 경로로 진행됩니다.
                            <span className="block text-xs text-[#475569]">처리방안·본회람 대상 부서는 특채판단 단계에서 확정되므로 작성 단계에서는 지정하지 않습니다.</span>
                        </span>
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className={F.label}>처리방안{!form.tech_flag && ' *'}</label>
                        <select className={inputCls} value={form.disposition} onChange={e => onDispChange(e.target.value)}>
                            <option value="">— 선택 —</option>
                            {/* G-⑤ 설정 목록 밖 값(구용어 등)은 라벨을 달아 맨 앞에 계속 노출 — 바꿔도 되돌릴 수 있다 */}
                            {outOfListDisps.map(d => <option key={d} value={d}>{dispositionLabel(d)} (설정 외 · 저장값 유지)</option>)}
                            {dispList.map(d => <option key={d} value={d}>{d}</option>)}
                        </select>
                        {form.tech_flag && <p className="mt-1 text-xs text-[#0369a1]">기술트랙 — 고른 처리방안은 그대로 저장되며, 최종 처리방안과 특채 유형은 기술 회신 뒤 특채판단 단계에서 확정됩니다.</p>}
                    </div>
                    <div>
                        <label className={F.label}>주관 처리부서 <span className={F.opt}>(선택 — 미지정 시 첫 회람부서)</span></label>
                        <select className={inputCls} value={form.dept} onChange={e => set('dept', e.target.value)}>
                            <option value="">— 선택 —</option>
                            {depts.map(d => <option key={d} value={d}>{d}</option>)}
                        </select>
                    </div>
                </div>

                {/* ── 처리방안 마련자 (933-07 Recommended by) ── */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className={F.label}>처리방안 마련자 <span className={F.req}>*</span> <span className={F.opt}>(품질보증부 — 발행 필수)</span></label>
                        <select className={inputCls} value={form.disposition_by} onChange={e => set('disposition_by', e.target.value)}>
                            <option value="">— 선택 —</option>
                            {qaStaff.map(u => <option key={u.email} value={u.name}>{u.name} {u.rank}</option>)}
                        </select>
                        <p className="mt-1 text-xs text-[#475569]">회람 부서가 처리방안을 문의할 상대입니다. 처리방안이 특채로 바뀌어도 마련자는 그대로 유지됩니다.</p>
                    </div>
                </div>

                {/* ── v10.1: 회람대상 지정 (기술트랙이면 숨김 — 특채판단 단계에서 지정) ── */}
                {!form.tech_flag && (
                    <div className={F.sub}>
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#cbd5e1]">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-[#0f172a]">
                                <Users className="w-4 h-4 shrink-0 text-[#475569]" /> 회람 대상 부서·담당자 선택
                                <span className="text-xs font-normal text-[#475569]">(문제 성격 따라 제외 — 미선택 부서는 회람 제외로 인쇄)</span>
                            </span>
                            <span className={`${F.pillNeu} tabular-nums`}>{form.routing_depts.length}개 부서</span>
                        </div>
                        <div className="p-4 space-y-2">
                            {routeDepts.length === 0 ? (
                                <p className="text-xs text-[#475569]">부서 목록을 불러오는 중입니다.</p>
                            ) : routeDepts.map(d => {
                                const on = isRouted(d);
                                const cand = staffOf(d);
                                const cur = routeOf(d);
                                return (
                                    <div key={d} className={`grid grid-cols-1 md:grid-cols-2 gap-2 items-center px-3 py-2 rounded-none border ${on ? 'bg-white border-[#475569]' : 'bg-[#f1f5f9] border-[#cbd5e1]'}`}>
                                        <label className="flex items-center gap-2 text-sm text-[#0f172a] cursor-pointer select-none">
                                            <input type="checkbox" className={F.check} checked={on} onChange={e => toggleRouteDept(d, e.target.checked)} />
                                            <span className="font-medium">{d}</span>
                                            {(routingCfg.default_depts || []).includes(d) && <span className="text-xs text-[#475569]">기본</span>}
                                        </label>
                                        <select className={inputCls} disabled={!on} value={cur?.staff_email || ''}
                                            onChange={e => setRouteStaff(d, e.target.value)}>
                                            <option value="">{cand.length ? '— 담당자 미지정 —' : '— 등록된 담당자 없음 —'}</option>
                                            {cand.map(u => <option key={u.email} value={u.email}>{`${u.name}${u.rank ? ` (${u.rank})` : ''}`}</option>)}
                                        </select>
                                    </div>
                                );
                            })}
                            <p className={F.help}>회신 기한 기준 {routingCfg.reply_hours}시간 — 발행승인 시점부터 기산됩니다.</p>
                        </div>
                    </div>
                )}

                {/* ── Phase 3: 첨부 3블록 (기본 접힘) ── */}
                <div className="space-y-3">
                    {/* #1 사진대지 — 대비표 쌍(정상|불량) */}
                    <div className={F.sub}>
                        <AttSectionHead open={attOpen[1]} onToggle={() => toggleAtt(1)}
                            title="첨부#1 — 사진대지 (정상·불량 대비표)" badge={`${pairCount}쌍`} />
                        {attOpen[1] && (
                            <div className="px-4 pb-4 space-y-4">
                                {pairs.map((p, i) => (
                                    <div key={i} className="relative rounded-none border border-[#cbd5e1] p-3">
                                        <div className="flex items-center justify-between mb-2">
                                            <span className="text-xs font-semibold text-[#475569]">쌍 {i + 1}</span>
                                            <button type="button" onClick={() => setPairs(ps => ps.filter((_, j) => j !== i))}
                                                className="text-xs font-medium text-[#be123c] hover:underline flex items-center gap-1">
                                                <Trash2 className="w-3.5 h-3.5" /> 삭제
                                            </button>
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <PairSlot att={p.good} kind="정상"
                                                onPick={e => pickPairImage(i, 'good', e)}
                                                onClear={() => setPairs(ps => ps.map((q, j) => j === i ? { ...q, good: null } : q))}
                                                pasteKey={`pair:${i}:good`} pz={pz} />
                                            <PairSlot att={p.bad} kind="불량"
                                                onPick={e => pickPairImage(i, 'bad', e)}
                                                onClear={() => setPairs(ps => ps.map((q, j) => j === i ? { ...q, bad: null } : q))}
                                                pasteKey={`pair:${i}:bad`} pz={pz} />
                                        </div>
                                    </div>
                                ))}
                                <button type="button" onClick={() => setPairs(ps => [...ps, { good: null, bad: null }])}
                                    className={F.btnSm}>
                                    <Plus className="w-3.5 h-3.5" /> 쌍 추가 (정상·불량)
                                </button>
                                <p className={F.help}>정상 사진은 비교 자료가 있을 때만 첨부하세요. 불량 사진만으로도 등록할 수 있습니다.</p>
                                <p className={F.help}>쌍 단위 관리 — 인쇄 시 1쪽에 3쌍(사진 6장)씩 출력됩니다.</p>
                            </div>
                        )}
                    </div>
                    {/* #2 해당 도면 */}
                    <div className={F.sub}>
                        <AttSectionHead open={attOpen[2]} onToggle={() => toggleAtt(2)}
                            title="첨부#2 — 해당 도면" badge={`${drawings.length}건`} />
                        {attOpen[2] && (
                            <SimpleAttList list={drawings}
                                onAdd={e => addSimpleFiles(setDrawings, e)}
                                onRemove={i => setDrawings(l => l.filter((_, j) => j !== i))}
                                pasteKey="draw" pz={pz} />
                        )}
                    </div>
                    {/* #3 관련자료 */}
                    <div className={F.sub}>
                        <AttSectionHead open={attOpen[3]} onToggle={() => toggleAtt(3)}
                            title="첨부#3 — 관련자료" badge={`${refDocs.length}건`} />
                        {attOpen[3] && (
                            <SimpleAttList list={refDocs}
                                onAdd={e => addSimpleFiles(setRefDocs, e)}
                                onRemove={i => setRefDocs(l => l.filter((_, j) => j !== i))}
                                pasteKey="ref" pz={pz} />
                        )}
                    </div>
                </div>

                {msg && (
                    <div className={msg.t === 'ok' ? F.ok : msg.t === 'warn' ? F.warn : F.alert}>{msg.s}</div>
                )}
                {attachmentRestore.status === 'failed' && attachmentRestore.draft && (
                    <button type="button" onClick={() => loadDraft(attachmentRestore.draft)}
                        className={F.btnDanger}>
                        첨부 다시 불러오기
                    </button>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-[#cbd5e1]">
                    {(['반려', '발행반려'].includes(editDoc?.status) || !!editDoc?.reject_note) ? (
                        /* Phase 4: 반려 문서 편집 — 수정 저장(작성중 유지) / 재발행 (v10.1: 발행승인 대기로 재진입) */
                        <>
                            <button onClick={() => submit('작성중')} disabled={saving || attachmentRestoreBlocked}
                                className={F.btn}>
                                <Save className="w-4 h-4 mr-1.5" /> 수정 저장 (작성중 유지)
                            </button>
                            {/* H-②: 바로 보내지 않고 검증 통과 후 확인창을 띄운다 */}
                            <button onClick={askIssue} disabled={saving || attachmentRestoreBlocked}
                                className={F.btnPrimary}>
                                <RotateCcw className="w-4 h-4 mr-1.5" /> 재발행승인 요청 (품질부서장)
                            </button>
                        </>
                    ) : (
                        <>
                            <button onClick={() => submit('작성중')} disabled={saving || attachmentRestoreBlocked}
                                className={F.btn}>
                                <Save className="w-4 h-4 mr-1.5" /> {editDoc ? '수정 저장' : '임시저장'}
                            </button>
                            {/* H-②: 바로 보내지 않고 검증 통과 후 확인창을 띄운다 */}
                            <button onClick={askIssue} disabled={saving || attachmentRestoreBlocked}
                                className={F.btnPrimary}>
                                <Send className="w-4 h-4 mr-1.5" /> 발행승인 요청 (품질부서장)
                            </button>
                        </>
                    )}
                </div>
            </div>
            <p className="mt-3 text-xs text-[#475569]">작성자: {user?.name} ({user?.company}) · 첨부 이미지는 최대 1280px JPEG로 자동 축소되어 저장됩니다.</p>

            {/* ── H-② 발행승인 요청 확인창 ──
                window.confirm이 아니라 화면 안 모달로 만든다(브라우저 확인창은 내용 요약을 못 보여준다).
                디자인은 결재 패널(NCRDetail Panel)과 맞춘다 — 회색 카드 + 우측 [취소][확정] 2버튼.
                취소하면 폼은 그대로 남는다(상태를 아무것도 건드리지 않음). */}
            {confirmOn && (
                <div className={F.scrim} onClick={() => setConfirmOn(false)}>
                    <div className={`${F.dialog} max-w-lg`} onClick={e => e.stopPropagation()}>
                        <div className="p-5">
                            <div className="space-y-4">
                                <div className="text-base font-semibold text-[#0f172a]">
                                    {isRedoDoc ? '재발행승인 요청' : '발행승인 요청'} — 이대로 승인요청 하시겠습니까?
                                </div>
                                <div className="rounded-none border border-[#cbd5e1] bg-white divide-y divide-[#cbd5e1] text-sm">
                                    {[
                                        ['NCR 번호', <span key="no" className={F.docNo}>{editDoc ? editDoc.ncr_no : manualNo ? (manualNorm || '—') : nextNo}</span>],
                                        ['업체', form.supplier || '—'],
                                        ['품명', form.item_name || '—'],
                                        ['부적합수량 / 전체', `${form.qty_defect || '—'} / ${form.qty_unknown ? '파악중' : (form.qty_total || '—')}`],
                                        ['부적합 코드', [form.code, codeMap[form.code], form.code_etc.trim()].filter(Boolean).join(' · ') || '—'],
                                        ['처리방안', form.tech_flag
                                            ? `${dispositionLabel(form.disposition) || '미지정'} — 기술 회신 뒤 특채판단에서 확정`
                                            : (dispositionLabel(form.disposition) || '미지정') + (form.disposition === CONCESSION && form.concession_type ? ` · ${form.concession_type}` : '')],
                                        ['회람 대상 부서', form.tech_flag
                                            ? '응용기술팀 (단독 선행회람)'
                                            : (form.routing_depts.length
                                                ? form.routing_depts.map(x => x.dept + (x.staff_name ? `(${x.staff_name})` : '')).join(' · ')
                                                : '없음')]
                                    ].map(([k, v]) => (
                                        <div key={k} className="flex gap-3 px-3 py-2">
                                            <span className="w-28 shrink-0 text-xs text-[#475569] pt-0.5">{k}</span>
                                            <span className="flex-1 min-w-0 text-[#0f172a] [overflow-wrap:anywhere]">{v}</span>
                                        </div>
                                    ))}
                                </div>
                                <p className="text-xs text-[#475569]">
                                    승인요청하면 문서 상태가 <b>{ISSUE_STATUS}</b>가 되어 품질부서장 결재함으로 넘어갑니다. 첨부 {pairCount}쌍 · 도면 {drawings.length}건 · 관련자료 {refDocs.length}건이 함께 저장됩니다.
                                </p>
                                {msg && msg.t === 'err' && (
                                    <div className={F.alert}>{msg.s}</div>
                                )}
                                <div className="flex justify-end gap-2">
                                    <button onClick={() => setConfirmOn(false)} disabled={saving}
                                        className={F.btn}>취소</button>
                                    <button onClick={() => submit(ISSUE_STATUS)} disabled={saving || attachmentRestoreBlocked}
                                        className={F.btnPrimary}>
                                        {saving ? '전송 중…' : '승인요청'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default NCRCreate;
