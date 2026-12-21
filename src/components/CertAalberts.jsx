import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Printer, RefreshCw } from 'lucide-react';
import { api, supabase } from '../lib/api';
import '../styles/cert.css';

/* 성적서 관리 > Aalberts (261218 r1 · 보기 전용).
   화면 짜임은 인수검사 「협력업체」와 같다 — 제목 + 용어 풀이 → 화면 안 탭 → 빠른기간
   → 표(열 머리 정렬 · 줄 선택 → 상세) → 쪽 넘김 → 주석. 같은 뜻의 조작부가 화면마다 다르면 안 된다.
   탭 = 대시보드(종합현황: 숫자 4칸 · 지금 어디에 몇 건 · 최근 발급 · 월별 발급) / 보증서 현황 / 부동태 성적서. TV 현황판은 두지 않는다(차장 12-18).
   한 줄 = 보증서 1부. 표 cert_ledger(customer = 'aalberts')를 읽기만 한다(줄을 올리는 쪽은 헤르메스, 발급 뒤 1줄).
   「진행 4단계」는 새 칸 없이 있는 값으로 센다: 통보일 · 성적서 번호 · 보증서 파일 · 고객 송부 확인.
   원본 PDF = 비공개 저장소(cert-docs)에서 5분짜리 주소를 받아 새 창으로 연다(부적합 첨부와 같은 방식).
   shortcut: 모양은 이 화면 전용 cert.css 로 맞췄다, 인수검사 새 디자인(tokens.css · inbound/ui.jsx)이 스테이징에 올라오면 그 공용 부품으로 갈아탄다. */
const BUCKET = 'cert-docs';
const PAGE = 10;
const TABS = [['dash', '대시보드'], ['coc', '보증서 현황'], ['report', '부동태 성적서']];
const PERIODS = [['all', '전체'], ['year', '연도'], ['month', '월']];
const STEPS = ['출하지시서', '부동태 성적서', '품질보증서', '고객 송부'];
const SEND = { matched: ['확인됨', 'ok'], recorded: ['기록 있음', 'warn'], unknown: ['미확인', 'rest'] };
const sendOf = (r) => SEND[r.customer_check] || SEND.unknown;
const stepsOf = (r) => [r.notice_date ? 'ok' : 'rest', (r.report_nos || []).length ? 'ok' : 'rest', r.coc_file ? 'ok' : 'rest', sendOf(r)[1]];
/* 번호가 아직 없는 줄 = 「발급 전」(헤르메스가 출하지시서 단계부터 올린다) — 화면엔 번호 자리에 이 말을, 키·선택은 id 로 */
const noOf = (r) => r.coc_no || '발급 전';
const doneOf = (r) => stepsOf(r).filter((s) => s === 'ok').length;
/* 지금 멈춰 있는 자리 — 네 단계 중 아직 안 끝난 첫 단계(1~3), 다 끝났으면 4 */
const STAGES = [null, '성적서 기다림', '보증서 발급 대기', '송부 확인 대기', '다 마침'];
const stageOf = (r) => { const i = stepsOf(r).findIndex((s) => s !== 'ok'); return i < 0 ? 4 : Math.max(i, 1); };
const SORT = {
    qty: (r) => Number(r.qty) || 0,
    step: doneOf,
    send: (r) => Object.keys(SEND).indexOf(r.customer_check),
};
/* 인쇄 — 틀(위 띠 · 왼쪽 메뉴 · 채팅 버튼) 숨기기는 이 화면이 떠 있을 때만 건다(부적합 현황판과 같은 방식) */
const PRINT_CSS = `@media print{@page{size:A4 landscape;margin:10mm;}
  body{-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff!important;}
  .fixed,footer{display:none!important;} main{margin:0!important;padding:0!important;min-height:0!important;}
  div:has(>main>.cert){background:#fff!important;padding-top:0!important;min-height:0!important;}}`;   /* 종이엔 회색 바탕 · 위 띠 자리 없이 */

const stamp = (iso) => {
    const d = new Date(iso);
    if (!iso || Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

const openFile = async (path) => {
    const w = window.open('about:blank', '_blank');   // 주소를 받기 전에 먼저 연다(팝업 차단을 피하려고)
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
        w?.close();
        alert('파일을 열지 못했습니다. 잠시 뒤 다시 눌러 주세요.');
        return;
    }
    if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
};

const SortTh = ({ k, sort, onSort, right, children }) => {
    const on = sort[0] === k;
    const Icon = !on ? ArrowUpDown : sort[1] > 0 ? ArrowUp : ArrowDown;
    return (
        <th className={right ? 'r' : undefined} aria-sort={on ? (sort[1] > 0 ? 'ascending' : 'descending') : 'none'}>
            <button type="button" className={on ? 'on' : undefined} onClick={() => onSort(k)}>{children}<Icon aria-hidden="true" /></button>
        </th>
    );
};

/* shortcut: 쪽 번호를 전부 늘어놓는다(지금 3쪽), 수십 쪽이 되면 인수검사 Pager 의 줄임표 방식으로 바꾼다 */
const Pager = ({ page, last, total, unit, onGo }) => (last <= 1 ? (
    <div className="pager"><span className="num">{total}{unit} 전부</span></div>
) : (
    <div className="pager noprint">
        <span className="num">{total}{unit} 중 {(page - 1) * PAGE + 1}~{Math.min(page * PAGE, total)}</span>
        <span className="grow" />
        <button type="button" onClick={() => onGo(page - 1)} disabled={page <= 1} aria-label="이전 쪽"><ChevronLeft aria-hidden="true" /></button>
        {Array.from({ length: last }, (_, i) => i + 1).map((p) => (
            <button key={p} type="button" className="num" aria-current={p === page ? 'page' : undefined} onClick={() => onGo(p)}>{p}</button>
        ))}
        <button type="button" onClick={() => onGo(page + 1)} disabled={page >= last} aria-label="다음 쪽"><ChevronRight aria-hidden="true" /></button>
    </div>
));

/* 고른 보증서 한 부 — 출하 한 건이 네 단계 중 어디까지 왔는지. 사내 메모는 여기에만 둔다(인쇄에서 빠진다). */
const Detail = ({ r }) => {
    const st = stepsOf(r);
    const [label, tone] = sendOf(r);
    return (
        <section className="plate detail noprint" aria-label={`${noOf(r)} 상세`}>
            <div className="card-head"><div><h2 className="num">{noOf(r)} 상세</h2><span className="hint">이 출하 한 건이 네 단계 중 어디까지 왔는지</span></div></div>
            <ol className="flow">
                <li className={st[0]}>
                    <h3>출하지시서</h3><b className="num">{r.notice_date || '아직 없음'}</b>
                    {r.basis_doc && r.basis_doc !== '출하지시서' && <span>근거 {r.basis_doc}</span>}
                    <span className="num">고객 PO {r.po}, 당사 수주 {r.order_no}</span>
                </li>
                <li className={st[1]}>
                    <h3>부동태 성적서</h3><b className="num">{(r.report_nos || []).join(', ') || '아직 없음'}</b>
                    {r.report_note && <span>{r.report_note}</span>}
                    {r.report_file && <button type="button" className="link" onClick={() => openFile(r.report_file)}>성적서 원본 열기</button>}
                </li>
                <li className={st[2]}>
                    <h3>품질보증서</h3><b className="num">{noOf(r)} {r.rev}</b>
                    <span>{r.item} {r.flow}, {Number(r.qty).toLocaleString()}개</span>
                    {r.coc_file ? <button type="button" className="link" onClick={() => openFile(r.coc_file)}>보증서 원본 열기</button> : r.coc_no && <span>아직 발급 전</span>}
                </li>
                <li className={st[3]}>
                    <h3>고객 송부</h3><b><span className={`tag ${tone}`}>{label}</span>{r.customer_ref && <span className="ref num">{r.customer_ref}</span>}</b>
                    {r.customer_note && <span>{r.customer_note}</span>}
                </li>
            </ol>
            {r.memo && <p className="memo"><b>사내 메모</b>{r.memo}</p>}
        </section>
    );
};

const CertAalberts = () => {
    const [rows, setRows] = useState(null);     // null = 읽는 중
    const [failed, setFailed] = useState(false);
    const [tick, setTick] = useState(0);
    const [tab, setTab] = useState('dash');
    const [period, setPeriod] = useState(['all', '']);          // [묶음, 값] — 값은 '2026' 또는 '2026-11'
    const [q, setQ] = useState('');
    const [sort, setSort] = useState(['notice_date', -1]);      // [열, 방향]
    const [page, setPage] = useState(1);
    const [selId, setSelId] = useState(null);
    const [selNo, setSelNo] = useState(null);
    const [stage, setStage] = useState(0);                      // 대시보드에서 누른 단계로 걸러 보기(0 = 안 거름)
    const [printing, setPrinting] = useState(false);            // 인쇄할 때는 쪽 나눔 없이 전부

    useEffect(() => {
        let alive = true;
        setRows(null); setFailed(false);
        api.fetch('/cert_ledger?customer=eq.aalberts')
            .then((r) => r.json())
            .then((data) => { if (alive) setRows(data || []); })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [tick]);

    useEffect(() => {
        const on = () => flushSync(() => setPrinting(true));
        const off = () => setPrinting(false);
        window.addEventListener('beforeprint', on); window.addEventListener('afterprint', off);
        return () => { window.removeEventListener('beforeprint', on); window.removeEventListener('afterprint', off); };
    }, []);

    const all = useMemo(() => rows || [], [rows]);
    const opts = useMemo(() => ({
        year: [...new Set(all.map((r) => (r.notice_date || '').slice(0, 4)).filter(Boolean))].sort().reverse(),
        month: [...new Set(all.map((r) => (r.notice_date || '').slice(0, 7)).filter(Boolean))].sort().reverse(),
    }), [all]);
    const inP = useMemo(() => all.filter((r) => period[0] === 'all' || (r.notice_date || '').startsWith(period[1])), [all, period]);
    const kpi = useMemo(() => {
        const sum = (list) => list.reduce((s, r) => s + (Number(r.qty) || 0), 0);
        const iss = inP.filter((r) => r.coc_no);   // 숫자 카드는 발급된 줄만 센다(단계 막대는 전체)
        const n = (k) => iss.filter((r) => r.customer_check === k).length;
        const days = inP.map((r) => r.notice_date).filter(Boolean).sort();
        return {
            count: iss.length, qty: sum(iss), orders: new Set(iss.map((r) => r.po)).size,
            ssac: sum(iss.filter((r) => String(r.item).startsWith('SSAC'))), snac: sum(iss.filter((r) => String(r.item).startsWith('SNAC'))),
            matched: n('matched'), recorded: n('recorded'), todo: iss.length - n('matched'),
            from: days[0], to: days[days.length - 1],
            last: stamp(all.map((r) => r.updated_at).filter(Boolean).sort().pop()),
        };
    }, [all, inP]);
    const key = q.trim().toLowerCase();
    const sorted = useMemo(() => {
        const [k, d] = sort;
        const v = SORT[k] || ((r) => String(r[k] ?? ''));
        return inP
            .filter((r) => !stage || stageOf(r) === stage)
            .filter((r) => !key || [r.coc_no, r.po, r.order_no, r.item, r.flow, ...(r.report_nos || []), r.customer_ref].join(' ').toLowerCase().includes(key))
            .sort((a, b) => { const x = v(a), y = v(b); return (!!a.coc_no - !!b.coc_no) || (x < y ? -1 : x > y ? 1 : String(a.coc_no ?? '').localeCompare(String(b.coc_no ?? ''))) * d; });   // 발급 전 줄은 정렬과 상관없이 맨 위
    }, [inP, key, sort, stage]);
    /* 성적서 한 장이 어느 보증서에 쓰였는지 — 보증서 줄에서 뒤집어 센다(성적서 표를 따로 두지 않는다) */
    const reports = useMemo(() => {
        const m = new Map();
        inP.forEach((r) => (r.report_nos || []).forEach((no) => {
            const x = m.get(no) || { no, certs: [], items: new Set(), first: r.notice_date, last: r.notice_date, file: null };
            x.certs.push(noOf(r)); x.items.add(r.item); x.file = x.file || r.report_file;
            if (r.notice_date < x.first) x.first = r.notice_date;
            if (r.notice_date > x.last) x.last = r.notice_date;
            m.set(no, x);
        }));
        return [...m.values()]
            .filter((x) => !key || [x.no, ...x.certs, ...x.items].join(' ').toLowerCase().includes(key))
            .sort((a, b) => b.no.localeCompare(a.no));
    }, [inP, key]);

    /* 대시보드 — 단계별 건수 · 최근 5부 · 월별 부수(사이에 빈 달은 0으로 채운다) */
    const dash = useMemo(() => {
        const by = {};
        const iss = inP.filter((r) => r.coc_no);   // 월별 · 최근 발급은 발급된 줄만
        iss.forEach((r) => { const m = (r.notice_date || '').slice(0, 7); if (m) by[m] = (by[m] || 0) + 1; });
        const keys = Object.keys(by).sort();
        const months = [];
        if (keys.length) {
            let [y, m] = keys[0].split('-').map(Number);
            for (;;) {
                const k = `${y}-${String(m).padStart(2, '0')}`;
                months.push([k, by[k] || 0]);
                if (k >= keys[keys.length - 1]) break;
                m += 1; if (m > 12) { m = 1; y += 1; }
            }
        }
        return {
            stages: [1, 2, 3, 4].map((s) => [s, inP.filter((r) => stageOf(r) === s).length]),
            recent: [...iss].sort((a, b) => `${b.notice_date}${b.coc_no}`.localeCompare(`${a.notice_date}${a.coc_no}`)).slice(0, 5),
            months, top: Math.max(1, ...months.map((x) => x[1])),
        };
    }, [inP]);

    const list = tab === 'report' ? reports : sorted;
    const last = Math.max(1, Math.ceil(list.length / PAGE));
    const pg = Math.min(page, last);
    const cut = (l) => (printing ? l : l.slice((pg - 1) * PAGE, pg * PAGE));
    const sel = sorted.find((r) => r.id === selId) || sorted[0];
    const rsel = reports.find((x) => x.no === selNo) || reports[0];
    const first = (fn) => (...a) => { fn(...a); setPage(1); };          // 조건이 바뀌면 1쪽으로
    const pickPeriod = first((k) => setPeriod([k, k === 'all' ? '' : opts[k][0]]));
    const onSort = first((k) => setSort(([k0, d]) => (k0 === k ? [k, -d] : [k, k in SORT || k === 'notice_date' ? -1 : 1])));
    const clear = first(() => { setQ(''); setPeriod(['all', '']); setStage(0); });
    const noMatch = (
        <div className="state flat">
            <p><b>찾는 조건에 맞는 줄이 없다.</b></p>
            <button type="button" className="btn" onClick={clear}>조건 지우기</button>
        </div>
    );

    return (
        <div className="cert">
            <style>{PRINT_CSS}</style>
            <header className="cert-head">
                <div>
                    <h1>Aalberts 품질보증서</h1>
                    <div className="meta">
                        <span>품질보증서 = 출하 한 건에 한 부, 번호는 G로 시작</span>
                        <span>부동태 성적서 = 협력업체의 부동태 처리 검사 결과, 번호는 KEP로 시작</span>
                        {kpi.last && <span className="num">마지막 반영 {kpi.last}</span>}
                    </div>
                </div>
                <div className="acts noprint">
                    <button type="button" className="btn" onClick={() => setTick((n) => n + 1)}><RefreshCw aria-hidden="true" />새로고침</button>
                    <button type="button" className="btn" onClick={() => window.print()} disabled={!all.length}><Printer aria-hidden="true" />인쇄</button>
                </div>
            </header>

            {failed ? (
                <div className="state" role="alert">
                    <p><b>자료를 불러오지 못했다.</b> 서버 연결이 잠시 끊겼을 수 있다.</p>
                    <button type="button" className="btn" onClick={() => setTick((n) => n + 1)}>다시 불러오기</button>
                </div>
            ) : rows === null ? (
                <div className="state skeleton" aria-busy="true" aria-label="자료를 불러오는 중">
                    {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} />)}
                </div>
            ) : all.length === 0 ? (
                <div className="state">
                    <p><b>아직 올라온 발급 건이 없다.</b> 품질보증서가 발급되면 이 화면에 한 줄씩 붙는다.</p>
                </div>
            ) : (
                <>
                    <div className="tabs noprint" role="tablist" aria-label="Aalberts 화면">
                        {TABS.map(([k, label]) => (
                            <button key={k} type="button" role="tab" id={`cert-tab-${k}`} aria-selected={tab === k} aria-controls="cert-panel"
                                onClick={first(() => setTab(k))}>{label}</button>
                        ))}
                    </div>

                    <div className="plate bar noprint">
                        <b>빠른기간</b>
                        <div className="seg" role="group" aria-label="기간 묶음">
                            {PERIODS.map(([k, label]) => (
                                <button key={k} type="button" aria-pressed={period[0] === k} onClick={() => pickPeriod(k)}>{label}</button>
                            ))}
                        </div>
                        {period[0] !== 'all' && (
                            <select aria-label={period[0] === 'year' ? '연도 고르기' : '월 고르기'} value={period[1]}
                                onChange={first((e) => setPeriod([period[0], e.target.value]))}>
                                {opts[period[0]].map((o) => <option key={o}>{o}</option>)}
                            </select>
                        )}
                        <span className="picked num">선택 <b>{period[0] === 'all' ? '전체' : period[1]}</b>{kpi.from && <span>{kpi.from} ~ {kpi.to}</span>}</span>
                        {tab !== 'dash' && (
                            <label className="search">
                                <span className="sr">찾기</span>
                                <input type="search" name="cert-q" autoComplete="off" value={q} onChange={first((e) => setQ(e.target.value))} placeholder="번호나 품목으로 찾기" />
                            </label>
                        )}
                    </div>
                    <p className="print-only cond">
                        기간 {period[0] === 'all' ? '전체' : period[1]}{kpi.from ? ` (${kpi.from} ~ ${kpi.to})` : ''}{tab === 'dash' ? '' : `${stage ? `, ${STAGES[stage]}` : ''}${key ? `, 찾은 말 「${q.trim()}」` : ''}, ${list.length}줄`}
                        <span>신우밸브 품질보증부, {stamp(new Date().toISOString())} 인쇄</span>   {/* 맨 끝에 두면 이 한 줄만 다음 쪽으로 넘어간다 */}
                    </p>


                    {tab === 'dash' ? (
                        <div id="cert-panel" role="tabpanel" aria-labelledby="cert-tab-dash">
                        <dl className="kpis">
                            <div className="plate"><dt>발급한 보증서</dt><dd className="num">{kpi.count}<small>부</small></dd><p className="num">고객 주문 {kpi.orders}건</p></div>
                            <div className="plate"><dt>보증한 수량</dt><dd className="num">{kpi.qty.toLocaleString()}<small>개</small></dd><p className="num">SSAC {kpi.ssac.toLocaleString()}개, SNAC {kpi.snac.toLocaleString()}개</p></div>
                            <div className="plate"><dt>고객 송부 확인</dt><dd className="num ok">{kpi.matched}<small>/ {kpi.count}부</small></dd><p>보낸 메일 첨부와 우리 파일이 같은 것</p></div>
                            <div className="plate"><dt>확인할 것</dt><dd className={`num ${kpi.todo ? 'warn' : ''}`}>{kpi.todo}<small>부</small></dd><p className="num">기록만 있음 {kpi.recorded}부, 미확인 {kpi.todo - kpi.recorded}부</p></div>
                        </dl>
                            <div className="dash">
                                <section className="plate">
                                    <div className="card-head"><div><h2>지금 어디에 몇 건 있나</h2><span className="hint noprint">줄을 누르면 보증서 현황에 그 건만 걸러서 보인다</span></div></div>
                                    <ul className="stages">
                                        {dash.stages.map(([s, n]) => (
                                            <li key={s}>
                                                <button type="button" disabled={!n} onClick={first(() => { setStage(s); setQ(''); setTab('coc'); })}>
                                                    <span>{STAGES[s]}</span>
                                                    <span className="track"><i className={s === 4 ? 'ok' : 'warn'} style={{ width: `${(n / (inP.length || 1)) * 100}%` }} /></span>
                                                    <b className={`num ${n ? (s === 4 ? 'ok' : 'warn') : ''}`}>{n}</b>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                                <section className="plate">
                                    <div className="card-head"><div><h2>최근 발급</h2><span className="hint">줄을 누르면 그 보증서 상세로 간다</span></div></div>
                                    <ul className="recent">
                                        {dash.recent.map((r) => {
                                            const [label, tone] = sendOf(r);
                                            return (
                                                <li key={r.id}>
                                                    <button type="button" onClick={first(() => { setStage(0); setQ(''); setSelId(r.id); setTab('coc'); })}>
                                                        <span className="num">{(r.notice_date || '').slice(5)}</span>
                                                        <span><b className="num">{r.coc_no}</b> {r.item}</span>
                                                        <span className={`tag ${tone}`}>{label}</span>
                                                    </button>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </section>
                                <section className="plate wide">
                                    <div className="card-head"><div><h2>월별 발급</h2><span className="hint num">출하 통보일 기준, 부{dash.months.length > 0 && ` (${dash.months[0][0]} ~ ${dash.months[dash.months.length - 1][0]})`}</span></div></div>
                                    <ol className="months" style={{ gridTemplateColumns: `repeat(${dash.months.length}, minmax(0, 1fr))` }}>
                                        {dash.months.map(([k, n]) => (
                                            <li key={k} title={`${k} ${n}부`}>
                                                <b className="num">{n}</b>
                                                <span className="barbox"><i className={n ? undefined : 'zero'} style={{ height: `${(n / dash.top) * 100}%` }} /></span>
                                                <span className="num">{k.endsWith('-01') ? `${k.slice(2, 4)}년 ` : ''}{Number(k.slice(5))}월</span>
                                            </li>
                                        ))}
                                    </ol>
                                </section>
                            </div>
                        </div>
                    ) : tab === 'coc' ? (
                        <>
                            <section className="plate" id="cert-panel" role="tabpanel" aria-labelledby="cert-tab-coc">
                                <div className="card-head">
                                    <div><h2>보증서 현황</h2><span className="hint noprint">열 머리를 누르면 정렬, 줄을 누르면 아래에 상세가 열린다</span></div>
                                    {sel && (
                                        <div className="picked-box noprint">
                                            {stage > 0 && <span className="chip">걸러 보기 <b>{STAGES[stage]}</b><button type="button" className="link" onClick={first(() => setStage(0))}>풀기</button></span>}
                                            <span className="chip">선택 <b className="num">{noOf(sel)}</b></span>
                                            {sel.coc_file && <button type="button" className="btn" onClick={() => openFile(sel.coc_file)}>보증서 원본</button>}
                                            {sel.report_file && <button type="button" className="btn" onClick={() => openFile(sel.report_file)}>성적서 원본</button>}
                                        </div>
                                    )}
                                </div>
                                {sorted.length === 0 ? noMatch : (
                                    <>
                                        <div className="tbl-wrap">
                                            <table className="tbl">
                                                <thead>
                                                    <tr>
                                                        <SortTh k="coc_no" sort={sort} onSort={onSort}>보증서 번호</SortTh>
                                                        <SortTh k="notice_date" sort={sort} onSort={onSort}>출하 통보일</SortTh>
                                                        <SortTh k="po" sort={sort} onSort={onSort}>고객 PO</SortTh>
                                                        <SortTh k="item" sort={sort} onSort={onSort}>품목</SortTh>
                                                        <SortTh k="qty" sort={sort} onSort={onSort} right>수량</SortTh>
                                                        <th>부동태 성적서</th>
                                                        <SortTh k="step" sort={sort} onSort={onSort}>진행 4단계</SortTh>
                                                        <SortTh k="send" sort={sort} onSort={onSort}>고객 송부</SortTh>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {cut(sorted).map((r) => {
                                                        const [label, tone] = sendOf(r);
                                                        const on = sel && sel.id === r.id;
                                                        return (
                                                            <tr key={r.id} data-on={on ? '' : undefined} onClick={() => setSelId(r.id)}>
                                                                <td data-label="보증서 번호"><div><button type="button" className="pick num" aria-pressed={!!on}>{noOf(r)}</button>{r.rev && <span className="rev">{r.rev}</span>}</div></td>
                                                                <td data-label="출하 통보일" className="num nowrap">{r.notice_date}</td>
                                                                <td data-label="고객 PO"><div className="num">{r.po}</div><div className="sub num">당사 수주 {r.order_no}</div></td>
                                                                <td data-label="품목"><div>{r.item}</div><div className="sub">{r.flow}</div></td>
                                                                <td data-label="수량" className="r num"><b>{Number(r.qty).toLocaleString()}</b></td>
                                                                <td data-label="부동태 성적서" className="num">{(r.report_nos || []).map((no) => <div key={no}>{no}</div>)}</td>
                                                                <td data-label="진행 4단계">
                                                                    <div className="steps4" role="img" aria-label={`4단계 중 ${doneOf(r)}단계 마침`}>
                                                                        {stepsOf(r).map((s, i) => <i key={STEPS[i]} className={s} title={STEPS[i]} />)}
                                                                        <span className="num">{doneOf(r)} / 4</span>
                                                                    </div>
                                                                </td>
                                                                <td data-label="고객 송부"><div><span className={`tag ${tone}`}>{label}</span>{r.customer_ref && <span className="ref num">{r.customer_ref}</span>}</div></td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                        <Pager page={pg} last={printing ? 1 : last} total={sorted.length} unit="부" onGo={setPage} />
                                        <div className="legend">
                                            <b>진행 4단계 읽는 법</b>
                                            <div><span>왼쪽 칸부터</span><ol>{STEPS.map((s, i) => <li key={s}><i className="num">{i + 1}</i>{s}</li>)}</ol></div>
                                            <div><span>칸 색</span><ul><li><i className="ok" />끝남</li><li><i className="warn" />기록 있음 (4번 칸에만)</li><li><i />아직</li></ul></div>
                                        </div>
                                        <p className="note">
                                            「확인됨」 = 보낸 메일(고객 송부 또는 사내 송부) 첨부와 우리 파일이 같음, 「기록 있음」 = 이력표에 송부 기록만 있고 첨부 대조는 못 함,
                                            「미확인」 = 보낸 기록을 아직 못 찾음. R1 = 1차 개정본.
                                        </p>
                                    </>
                                )}
                            </section>
                            {sel && <Detail r={sel} />}
                        </>
                    ) : (
                        <section className="plate" id="cert-panel" role="tabpanel" aria-labelledby="cert-tab-report">
                            <div className="card-head">
                                <div><h2>부동태 성적서</h2><span className="hint noprint">성적서 한 장이 어느 보증서에 쓰였는지 본다, 줄을 누르면 선택된다</span></div>
                                {rsel && (
                                    <div className="picked-box noprint">
                                        <span className="chip">선택 <b className="num">{rsel.no}</b></span>
                                        <button type="button" className="btn" onClick={first(() => { setStage(0); setQ(rsel.no); setTab('coc'); })}>쓰인 보증서 보기</button>
                                        {rsel.file && <button type="button" className="btn" onClick={() => openFile(rsel.file)}>성적서 원본</button>}
                                    </div>
                                )}
                            </div>
                            {reports.length === 0 ? noMatch : (
                                <>
                                    <div className="tbl-wrap">
                                        <table className="tbl">
                                            <thead><tr><th>성적서 번호</th><th>쓰인 보증서</th><th>품목</th><th>처음 쓴 날</th><th>마지막 쓴 날</th></tr></thead>
                                            <tbody>
                                                {cut(reports).map((x) => {
                                                    const on = rsel && rsel.no === x.no;
                                                    return (
                                                        <tr key={x.no} data-on={on ? '' : undefined} onClick={() => setSelNo(x.no)}>
                                                            <td data-label="성적서 번호"><div><button type="button" className="pick num" aria-pressed={!!on}>{x.no}</button></div></td>
                                                            <td data-label="쓰인 보증서" className="num"><div><b>{x.certs.length}부</b></div><div className="sub">{x.certs.join(', ')}</div></td>
                                                            <td data-label="품목">{[...x.items].join(', ')}</td>
                                                            <td data-label="처음 쓴 날" className="num nowrap">{x.first}</td>
                                                            <td data-label="마지막 쓴 날" className="num nowrap">{x.last}</td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                    <Pager page={pg} last={printing ? 1 : last} total={reports.length} unit="장" onGo={setPage} />
                                    <p className="note">성적서 번호는 협력업체가 붙인 번호다. 성적서 한 장이 여러 출하에 나뉘어 쓰일 수 있다. 원본은 그 성적서를 처음 쓴 보증서에 묶인 파일을 연다.</p>
                                </>
                            )}
                        </section>
                    )}
                </>
            )}
        </div>
    );
};

export default CertAalberts;
