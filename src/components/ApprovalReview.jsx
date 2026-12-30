import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, RefreshCw, X } from 'lucide-react';
import { api, supabase } from '../lib/api';
import { pageList } from './inbound/ui.jsx';
import '../styles/cert.css';
import '../styles/approval.css';

/* 승인원 관리 (261229 r1 · 품질보증부만). 목록은 한 화면에 5줄, 줄을 누르면 상세가 팝업으로 뜨고 긴 내용은 팝업 안 탭으로 나눈다(차장 12-29 09:11).
   한 줄 = 특수품 검토의뢰서 한 부. 표 approval_reviews 를 읽는다(줄은 헤르메스가 올린다). 이 화면이 쓰는 것은 처리 상태 하나뿐이다.
   모양은 성적서 관리(cert.css = 인수검사 새 디자인)를 그대로 쓰고, 여기에만 있는 것은 approval.css 에 둔다. */
const BUCKET = 'approval-docs';
const DOCS = ['의뢰서', 'MES', '승인도', 'PLM 비고', '제작도면'];
const DEPT = ['영업', '영업', '응용기술', '응용기술', '응용기술'];   // 문서를 만드는 부서(DOCS 와 같은 순서)
const STATUS = { new: ['검토 전', 'rest'], check: ['확인 대기', 'warn'], fixing: ['부서에서 고치는 중', 'warn'], closed: ['종결', 'ok'] };
const ORDER = Object.keys(STATUS);
const MARKS = { bad: ['빠짐 · 다름', 'bad'], warn: ['확인', 'warn'], wait: ['대기', 'warn'], ok: ['일치', 'ok'], none: ['해당 없음', 'rest'] };
const STEPS = ['의뢰 접수', '자료 모음', '특이사항 대조', '고침과 종결'];
const PAGE = 5;
const PERIODS = [['all', '전체'], ['year', '연도'], ['month', '월']];

const statusOf = (r) => (STATUS[r.status] ? r.status : 'new');
const worst = (it) => ['bad', 'warn', 'wait'].find((m) => it.marks.includes(m)) || 'ok';
/* 결과 모양은 두 가지. 새 결과는 도일출이 쓴 글 그대로 { 맨위한줄, 이상한것, 애매한것, 표, 부품표 }, 옛 결과는 19항목 { lines, items } */
const KEY = { bad: '이상한것', warn: '애매한것' };
const unseen = (rows) => DOCS.filter((_, d) => rows.some((row) => row[d + 2][0] === '못 봄'));   // 아직 못 본 문서 = 대기
const pick = (r, mark) => (mark === 'wait' && r.result?.표 ? unseen(r.result.표) : r.result?.[KEY[mark]] || (r.result?.items || []).filter((it) => worst(it) === mark));
const uniq = (list) => [...new Set(list)];
/* 표시가 붙은 칸이 어느 문서인지 → 그 문서를 만드는 부서. 어느 쪽이 맞는지는 정하지 않는다 */
const docsAt = (it, flags) => DOCS.map((_, d) => d).filter((d) => it.cells.some((c, l) => it.marks[l] === worst(it) && flags.includes(c[d][2])));
const deptsOf = (items) => uniq(DEPT).filter((dept) => items.some((it) => (typeof it === 'string' ? it.includes(dept) : docsAt(it, ['miss', 'diff']).some((d) => DEPT[d] === dept))));
const stepsOf = (r) => {
    const s = statusOf(r), done = !!r.result;
    return ['ok', done ? 'ok' : 'rest', !done ? 'rest' : pick(r, 'bad').length ? 'bad' : pick(r, 'warn').length + pick(r, 'wait').length ? 'warn' : 'ok', s === 'closed' ? 'ok' : s === 'fixing' ? 'warn' : 'rest'];
};
const bare = (v) => v.replace(/[\s.']/g, '').toUpperCase();   // 띄어쓰기 · 점 차이는 같은 값으로 본다
/* 문서별로 적힌 값 — 같은 값을 적은 문서끼리 묶어 한 줄에 하나씩 */
const saysOf = (it) => {
    const mark = worst(it), by = new Map();
    it.cells[it.marks.indexOf(mark)].forEach(([v, , f], d) => {
        if (!v || (v === '없음' && f !== 'miss') || (v === '빈칸' && mark === 'bad') || (v === '대기' && mark !== 'wait')) return;
        const k = bare(v), old = by.get(k);
        by.set(k, { v: old?.v || v, docs: [...(old?.docs || []), DOCS[d]], bad: old?.bad || f === 'miss' || f === 'diff' });
    });
    return [...by.values()];
};
const whyOf = (it) => {
    const c = it.cells[it.marks.indexOf(worst(it))];
    const docs = (word) => DOCS.filter((_, d) => c[d][0] === word).join(', ');
    if (worst(it) === 'wait') return `${docs('대기')} 자료를 기다림`;
    if (docs('빈칸')) return `${docs('빈칸')}에 적힌 값이 없어 확인`;
    return c.filter(([, , f]) => f).length < 2 ? '한 문서에만 적혀 있어 확인' : '같은 뜻인지 확인';
};
/* 의뢰서 특수사항은 영업이 「/」로 이어 적는다. 1/2 같은 숫자 사이 빗금은 나누지 않는다 */
const split = (note) => note.split(/(?<!\d)\/|\/(?!\d)/).map((x) => x.trim()).filter(Boolean);
const Lines = ({ v }) => v.split('\n').map((x) => <div key={x}>{x}</div>);
const linesOf = (r, it) => {
    const at = r.result.lines.map((_, l) => l).filter((l) => it.marks[l] === worst(it)), no = at.map((l) => r.result.lines[l].no);
    const vary = new Set(at.map((l) => bare(it.cells[l].map(([v]) => v).join()))).size > 1;   // 줄마다 적힌 값이 다르면 어느 줄 값을 보이는지 밝힌다
    return (no.length === r.result.lines.length ? '전체' : no.join(', ')) + (vary ? `(값은 ${no[0]} 줄)` : '');
};
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }) : '');   // 저장값은 UTC, 화면은 한국 날짜

const openFile = async (path) => {
    const w = window.open('about:blank', '_blank');   // 주소를 받기 전에 먼저 연다(팝업 차단을 피하려고)
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error || !data?.signedUrl) { w?.close(); alert('파일을 열지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); return; }
    if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
};

const SORT = {
    requested_at: (r) => r.requested_at || '',
    bad: (r) => (r.result ? pick(r, 'bad').length * 100 + pick(r, 'warn').length : -1),
    status: (r) => ORDER.indexOf(statusOf(r)),
};
const SortTh = ({ k, sort, onSort, children }) => {
    const on = sort[0] === k, Icon = !on ? ArrowUpDown : sort[1] > 0 ? ArrowUp : ArrowDown;
    return (
        <th aria-sort={on ? (sort[1] > 0 ? 'ascending' : 'descending') : 'none'}>
            <button type="button" className={on ? 'on' : undefined} onClick={() => onSort(k)}>{children}<Icon aria-hidden="true" /></button>
        </th>
    );
};

const Problems = ({ r, mark, items }) => (
    <div className="tbl-wrap">
        <table className="tbl still problems">
            <thead><tr><th>항목</th><th>문서별로 적힌 값</th><th>{mark === 'bad' ? '확인할 부서' : '확인할 까닭'}</th><th>라인</th></tr></thead>
            <tbody>
                {items.map((it) => (
                    <tr key={it.no}>
                        <td data-label="항목"><div className="item"><span className={`tag ${mark}`}>{it.no}</span><b>{it.name}</b></div></td>
                        <td data-label="문서별로 적힌 값"><dl className="says">{saysOf(it).map((x) => <div key={x.v} className={x.bad ? 'bad' : undefined}><dt>{x.docs.join(', ')}</dt><dd><Lines v={x.v} /></dd></div>)}</dl></td>
                        <td data-label={mark === 'bad' ? '확인할 부서' : '확인할 까닭'}>{mark === 'bad' ? deptsOf([it]).join(', ') : whyOf(it)}</td>
                        <td data-label="라인" className="num">{linesOf(r, it)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const Matrix = ({ lines, items, at, setAt }) => (
    <>
        <div className="card-head">
            <span className="hint">빨간 칸은 비었거나 나머지와 다른 문서다. 어느 쪽이 맞는지는 담당 부서가 정한다. 칸에 마우스를 올리면 읽은 자리가 보인다.</span>
            <div className="seg" role="group" aria-label="라인 고르기">
                {lines.map((x, i) => <button key={x.no} type="button" className="num" aria-pressed={i === at} onClick={() => setAt(i)}>{x.no} {x.size}</button>)}
            </div>
        </div>
        <div className="tbl-wrap">
            <table className="tbl still matrix">
                <thead><tr><th>항목</th>{DOCS.map((d) => <th key={d}>{d}</th>)}<th>판정</th></tr></thead>
                <tbody>
                    {items.map((it) => {
                        const [label, tone] = MARKS[it.marks[at]];
                        return (
                            <tr key={it.no}>
                                <td data-label="항목"><div className="item"><span className="no num">{it.no}</span><span>{it.name}</span></div></td>
                                {it.cells[at].map(([v, where, f], d) => <td key={DOCS[d]} data-label={DOCS[d]} className={f || undefined} title={where || undefined}><div><Lines v={v || '보지 않음'} /></div></td>)}
                                <td data-label="판정"><span className={`tag ${tone}`}>{label}</span></td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    </>
);

/* 메일과 같은 번호 · 같은 글. 이상한 것 다음에 애매한 것으로 번호가 이어진다 */
const Says = ({ items, mark, from }) => (
    <ol className="points" start={from}>{items.map((x, i) => <li key={x}><span className={`tag ${mark} num`}>{from + i}</span><p>{x}</p></li>)}</ol>
);
const SEEN = { 있음: 'ok', 같음: 'ok', 없음: 'bad', 다름: 'bad', '못 봄': 'warn' };
const Specials = ({ rows }) => (
    <div className="tbl-wrap">
        <table className="tbl still specials">
            <thead><tr><th>라인</th><th>특이사항</th>{DOCS.map((d) => <th key={d}>{d}</th>)}</tr></thead>
            <tbody>
                {rows.map(([no, name, ...cells]) => (
                    <tr key={no + name}>
                        <td data-label="라인" className="num">{no}</td><td data-label="특이사항"><b>{name}</b></td>
                        {cells.map(([seen, said], d) => <td key={DOCS[d]} data-label={DOCS[d]} title={said || undefined}><span className={`tag ${SEEN[seen] || 'rest'}`}>{seen}</span></td>)}
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

/* 다른 줄부터 보인다. 값 앞의 읽은 자리(A-218#3: · D-221:)는 빼고 칸에 마우스를 올리면 보인다 */
const value = (v) => v.replace(/(^|;)\s*[AD]-\d+[^:;]*:\s*/g, '$1 ').trim();
const Parts = ({ rows }) => (
    <div className="tbl-wrap">
        <table className="tbl still specials">
            <thead><tr><th>라인</th><th>부품</th><th>승인도</th><th>제작도면</th><th>결과</th></tr></thead>
            <tbody>
                {[...rows].sort((a, b) => (a[4] === '같음') - (b[4] === '같음')).map(([no, name, approved, made, seen], i) => (
                    <tr key={i}>
                        <td data-label="라인" className="num nowrap">{no}</td><td data-label="부품"><b>{name}</b></td>
                        <td data-label="승인도" title={approved || undefined}>{value(approved)}</td><td data-label="제작도면" title={made || undefined}>{value(made)}</td>
                        <td data-label="결과"><span className={`tag ${SEEN[seen] || 'rest'}`}>{seen}</span></td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const Request = ({ r }) => (
    <div className="tbl-wrap">
        <table className="tbl still request">
            <thead><tr><th>라인</th><th>품명</th><th className="r">수량</th><th>납기</th><th>특수사항</th></tr></thead>
            <tbody>
                {r.lines.map((x) => (
                    <tr key={x.no}>
                        <td data-label="라인" className="num nowrap">{x.no}</td>
                        <td data-label="품명"><div>{x.name}</div><div className="sub num">{x.code}</div></td>
                        <td data-label="수량" className="r num"><b>{x.qty}</b></td>
                        <td data-label="납기" className="num nowrap">{x.due}</td>
                        <td data-label="특수사항"><div>{x.note ? <ul className="notes">{split(x.note).map((n) => <li key={n}>{n}</li>)}</ul> : '없음'}{x.site && <div className="sub">현장 {x.site}</div>}</div></td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const Popup = ({ r, onStatus, saving, onClose }) => {
    const box = useRef(null);
    const [at, setAt] = useState(0);      // 대조표에서 보는 라인. 두 탭이 같이 쓴다
    const [tab, setTab] = useState('');
    useEffect(() => { if (!box.current.open) box.current.showModal(); }, []);
    const st = stepsOf(r), bad = pick(r, 'bad'), warn = pick(r, 'warn'), wait = pick(r, 'wait'), s = statusOf(r);
    const isNew = !!r.result?.이상한것;
    const items = r.result?.items || [], half = Math.ceil(items.length / 2);   // 19줄을 한 번에 펴면 길어서 두 탭으로 나눈다
    const matrix = (part) => [`대조표 ${part[0].no}~${part[part.length - 1].no}번`, <Matrix key="m" lines={r.result.lines} items={part} at={at} setAt={setAt} />];
    const tabs = [
        bad.length && [`이상한 것 ${bad.length}`, isNew ? <Says key="b" mark="bad" items={bad} from={1} /> : <Problems key="b" r={r} mark="bad" items={bad} />],
        warn.length && [`애매한 것 ${warn.length}`, isNew ? <Says key="w" mark="warn" items={warn} from={bad.length + 1} /> : <Problems key="w" r={r} mark="warn" items={warn} />],
        r.result?.표?.length > 0 && [`특이사항 표 ${r.result.표.length}줄`, <Specials key="s" rows={r.result.표} />],
        r.result?.부품표?.length > 0 && [`부품표 ${r.result.부품표.length}줄`, <Parts key="p" rows={r.result.부품표} />],
        !isNew && wait.length > 0 && [`자료 기다림 ${wait.length}`, <Problems key="l" r={r} mark="warn" items={wait} />],
        ...[items.slice(0, half), items.slice(half)].filter((part) => part.length).map(matrix),
        [`의뢰 내용 ${r.lines.length}줄`, <Request key="r" r={r} />],
    ].filter(Boolean);
    const on = tabs.find(([label]) => label === tab) || tabs[0];
    return (
        <dialog ref={box} className="appr-pop" data-full={r.result ? '' : undefined} aria-labelledby="appr-pop-title" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}>
            <div className="pop-in">
                <div className="card-head">
                    <div><h2 id="appr-pop-title" className="num">{r.order_no}</h2><span className="hint">{r.lines[0].name}{r.lines.length > 1 && ` 외 ${r.lines.length - 1}줄`}</span></div>
                    <div className="picked-box">
                        {r.result && (
                            <>
                                <span className="hint">처리 상태</span>
                                <div className="seg" role="group" aria-label="처리 상태 바꾸기">
                                    {ORDER.slice(1).map((k) => <button key={k} type="button" aria-pressed={s === k} disabled={saving} onClick={() => s !== k && onStatus(r, k)}>{STATUS[k][0]}</button>)}
                                </div>
                            </>
                        )}
                        <button type="button" className="btn" onClick={() => box.current.close()}><X aria-hidden="true" />닫기</button>
                    </div>
                </div>
                <ol className="flow">
                    <li className={st[0]}><h3>의뢰 접수</h3><b className="num">{r.requested_at}</b><span>{r.requester}</span>
                        {r.files?.의뢰서 && <button type="button" className="link" onClick={() => openFile(r.files.의뢰서)}>의뢰서 열기</button>}</li>
                    <li className={st[1]}><h3>자료 모음</h3><b className="num">{r.result ? `승인원 ${r.approval_no || '없음'}, 도면 ${r.drawing_rev || '없음'}` : '아직'}</b>
                        {['승인도', '제작도면'].filter((k) => r.files?.[k]).map((k) => <button key={k} type="button" className="link" onClick={() => openFile(r.files[k])}>{k} 열기</button>)}</li>
                    <li className={st[2]}><h3>특이사항 대조</h3><b>{!r.result ? '아직' : bad.length + warn.length + wait.length ? [['이상', bad], ['애매', warn], ['대기', wait]].filter(([, x]) => x.length).map(([k, x]) => `${k} ${x.length}`).join(', ') : '모두 일치'}</b>{r.reviewed_at && <span className="num">{day(r.reviewed_at)}</span>}</li>
                    <li className={st[3]}><h3>고침과 종결</h3><b>{STATUS[s][0]}</b>{r.status_by && <span className="num">{day(r.status_at)} {r.status_by}</span>}</li>
                </ol>
                {r.result?.맨위한줄 && <p className="unseen"><b>먼저 알 것</b> {r.result.맨위한줄}</p>}
                <div className="tabs" role="tablist" aria-label="상세 나눠 보기">
                    {tabs.map(([label]) => <button key={label} type="button" role="tab" className="num" aria-selected={label === on[0]} onClick={() => setTab(label)}>{label}</button>)}
                </div>
                <div key={on[0]} className="pane" role="tabpanel" aria-label={on[0]}>{on[1]}</div>
            </div>
        </dialog>
    );
};

const ApprovalReview = ({ user }) => {
    const [rows, setRows] = useState(null);     // null = 읽는 중
    const [failed, setFailed] = useState(false);
    const [tick, setTick] = useState(0);
    const [period, setPeriod] = useState(['all', '']);
    const [stage, setStage] = useState('');
    const [q, setQ] = useState('');
    const [sort, setSort] = useState(['bad', -1]);   // 손볼 것이 많은 의뢰가 위, 검토 전은 새 의뢰부터
    const [openId, setOpenId] = useState(null);     // 팝업으로 열어 둔 의뢰
    const [page, setPage] = useState(1);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let alive = true;
        setRows(null); setFailed(false);
        api.fetch('/approval_reviews').then((r) => r.json())
            .then((data) => { if (alive) setRows(data || []); })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [tick]);

    const all = useMemo(() => rows || [], [rows]);
    const opts = useMemo(() => {
        const cut = (n) => uniq(all.map((r) => (r.requested_at || '').slice(0, n)).filter(Boolean)).sort().reverse();
        return { year: cut(4), month: cut(7) };
    }, [all]);
    const inP = useMemo(() => all.filter((r) => period[0] === 'all' || (r.requested_at || '').startsWith(period[1])), [all, period]);
    const count = (k) => inP.filter((r) => statusOf(r) === k).length;
    const list = useMemo(() => {
        const v = SORT[sort[0]];
        return inP.filter((r) => !stage || statusOf(r) === stage)
            .sort((a, b) => { const x = v(a), y = v(b); return (x < y ? -1 : x > y ? 1 : a.id.localeCompare(b.id)) * sort[1]; });
    }, [inP, stage, sort]);
    const hits = useMemo(() => {
        const w = q.trim().toLowerCase();
        return list.filter((r) => [r.id, r.order_no, r.requester, ...r.lines.flatMap((x) => [x.name, x.code, x.note, x.site])].join(' ').toLowerCase().includes(w));
    }, [list, q]);
    useEffect(() => { setPage(1); }, [q, period, stage, sort]);
    const last = Math.max(1, Math.ceil(hits.length / PAGE)), cur = Math.min(page, last);
    const open = all.find((r) => r.id === openId);   // 거르기와 상관없이 연 채로 둔다(상태를 바꾸면 목록에서는 빠질 수 있다)

    const onStatus = async (r, status) => {
        setSaving(true);
        try {
            const put = { status, status_by: user?.name || '', status_at: new Date().toISOString() };
            await api.fetch(`/approval_reviews/${r.id}`, { method: 'PATCH', body: JSON.stringify(put) });
            setRows((old) => old.map((x) => (x.id === r.id ? { ...x, ...put } : x)));
        } catch { alert('처리 상태를 저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); } finally { setSaving(false); }
    };
    const onSort = (k) => setSort(([k0, d]) => (k0 === k ? [k, -d] : [k, -1]));
    const clear = () => { setQ(''); setPeriod(['all', '']); setStage(''); };

    return (
        <div className="cert appr">
            <header className="cert-head">
                <div>
                    <h1>승인원 관리</h1>
                    <div className="meta">
                        <span>특수품 의뢰서, MES, 승인도, PLM 비고, 제작도면에서 특이사항이 서로 맞는지 본 결과</span>
                    </div>
                </div>
                <div className="acts"><button type="button" className="btn" onClick={() => setTick((n) => n + 1)}><RefreshCw aria-hidden="true" />새로고침</button></div>
            </header>

            {failed ? (
                <div className="state" role="alert"><p><b>자료를 불러오지 못했다.</b> 서버 연결이 잠시 끊겼을 수 있다.</p><button type="button" className="btn" onClick={() => setTick((n) => n + 1)}>다시 불러오기</button></div>
            ) : rows === null ? (
                <div className="state skeleton" aria-busy="true" aria-label="자료를 불러오는 중">{[0, 1, 2, 3, 4, 5].map((i) => <span key={i} />)}</div>
            ) : all.length === 0 ? (
                <div className="state"><p><b>아직 들어온 의뢰가 없다.</b> 특수품 검토의뢰 메일이 오면 한 줄씩 붙는다.</p></div>
            ) : (
                <>
                    <dl className="kpis">
                        <div className="plate"><dt>들어온 의뢰</dt><dd className="num">{inP.length}<small>건</small></dd><p className="num">검토 전 {count('new')}건</p></div>
                        <div className="plate"><dt>확인 대기</dt><dd className={`num ${count('check') ? 'warn' : ''}`}>{count('check')}<small>건</small></dd><p>대조가 끝나 품질보증부 확인을 기다림</p></div>
                        <div className="plate"><dt>부서에서 고치는 중</dt><dd className={`num ${count('fixing') ? 'warn' : ''}`}>{count('fixing')}<small>건</small></dd><p>영업이나 응용기술에 보낸 것</p></div>
                        <div className="plate"><dt>종결</dt><dd className={`num ${count('closed') ? 'ok' : ''}`}>{count('closed')}<small>건</small></dd><p>이상이 없거나 고친 뒤 다시 확인한 것</p></div>
                    </dl>
                    <div className="plate bar">
                        <b>빠른기간</b>
                        <div className="seg" role="group" aria-label="기간 묶음">
                            {PERIODS.map(([k, label]) => <button key={k} type="button" aria-pressed={period[0] === k} onClick={() => setPeriod([k, k === 'all' ? '' : opts[k][0]])}>{label}</button>)}
                        </div>
                        {period[0] !== 'all' && (
                            <select aria-label={period[0] === 'year' ? '연도 고르기' : '월 고르기'} value={period[1]} onChange={(e) => setPeriod([period[0], e.target.value])}>
                                {opts[period[0]].map((o) => <option key={o}>{o}</option>)}
                            </select>
                        )}
                        <b>상태</b>
                        <div className="seg" role="group" aria-label="상태로 거르기">
                            {[['', '전체'], ...ORDER.map((k) => [k, STATUS[k][0]])].map(([k, label]) => <button key={k} type="button" aria-pressed={stage === k} onClick={() => setStage(k)}>{label}</button>)}
                        </div>
                        <label className="search"><span className="sr">찾기</span><input type="search" name="appr-q" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="수주번호, 품명, 현장으로 찾기" /></label>
                    </div>
                    <section className="plate" aria-label="의뢰 목록">
                        <div className="card-head"><div><h2>의뢰 목록</h2><span className="hint">줄을 누르면 상세 창이 뜬다</span></div></div>
                        {!hits.length ? (
                            <div className="state flat"><p><b>찾는 조건에 맞는 줄이 없다.</b></p><button type="button" className="btn" onClick={clear}>조건 지우기</button></div>
                        ) : (
                            <>
                                <div className="tbl-wrap">
                                    <table className="tbl">
                                        <thead><tr><th>수주번호</th><SortTh k="requested_at" sort={sort} onSort={onSort}>의뢰일</SortTh><th>제품</th><SortTh k="bad" sort={sort} onSort={onSort}>대조 결과</SortTh><th>확인할 부서</th><th>진행 4단계</th><SortTh k="status" sort={sort} onSort={onSort}>처리 상태</SortTh></tr></thead>
                                        <tbody>
                                            {hits.slice((cur - 1) * PAGE, cur * PAGE).map((r) => {
                                                const st = stepsOf(r), bad = pick(r, 'bad'), warn = pick(r, 'warn'), wait = pick(r, 'wait'), [label, tone] = STATUS[statusOf(r)];
                                                return (
                                                    <tr key={r.id} data-on={r.id === openId ? '' : undefined} onClick={() => setOpenId(r.id)}>
                                                        <td data-label="수주번호"><div><button type="button" className="pick num" aria-haspopup="dialog">{r.order_no}</button></div><div className="sub num">{r.id}</div></td>
                                                        <td data-label="의뢰일" className="nowrap"><div className="num">{r.requested_at}</div><div className="sub">{r.requester}</div></td>
                                                        <td data-label="제품"><div>{r.lines[0].name}</div>{r.lines.length > 1 && <div className="sub num">외 {r.lines.length - 1}줄</div>}</td>
                                                        <td data-label="대조 결과" className="nowrap"><div>{!r.result ? <span className="sub">아직</span> : bad.length + warn.length + wait.length === 0 ? <span className="tag ok">모두 일치</span> : <>{bad.length > 0 && <span className="tag bad num">이상 {bad.length}</span>} {warn.length > 0 && <span className="tag warn num">애매 {warn.length}</span>} {wait.length > 0 && <span className="tag rest num">대기 {wait.length}</span>}</>}</div></td>
                                                        <td data-label="확인할 부서" className="nowrap">{deptsOf(bad).join(', ') || <span className="sub">{!r.result ? '아직' : bad.length ? '부서 안 적힘' : '없음'}</span>}</td>
                                                        <td data-label="진행 4단계"><div className="steps4" role="img" aria-label={`4단계 중 ${st.filter((x) => x !== 'rest').length}단계까지 옴`}>{st.map((x, i) => <i key={STEPS[i]} className={x} title={STEPS[i]} />)}</div></td>
                                                        <td data-label="처리 상태"><div><span className={`tag ${tone}`}>{label}</span></div></td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                                <div className="pager">
                                    <span className="num">{hits.length}건 중 {(cur - 1) * PAGE + 1}~{Math.min(cur * PAGE, hits.length)}</span>
                                    {last > 1 && (
                                        <>
                                            <span className="grow" />
                                            <button type="button" onClick={() => setPage(cur - 1)} disabled={cur <= 1} aria-label="이전 쪽"><ChevronLeft aria-hidden="true" /></button>
                                            {pageList(cur, last).map((p, i) => (p === '…' ? <span key={`d${i}`}>…</span> : <button key={p} type="button" className="num" aria-current={p === cur ? 'page' : undefined} onClick={() => setPage(p)}>{p}</button>))}
                                            <button type="button" onClick={() => setPage(cur + 1)} disabled={cur >= last} aria-label="다음 쪽"><ChevronRight aria-hidden="true" /></button>
                                        </>
                                    )}
                                </div>
                                <div className="legend">
                                    <b>진행 4단계 읽는 법</b>
                                    <div><span>왼쪽 칸부터</span><ol>{STEPS.map((s, i) => <li key={s}><i className="num">{i + 1}</i>{s}</li>)}</ol></div>
                                    <div><span>칸 색</span><ul><li><i className="ok" />끝남</li><li><i className="bad" />이상한 것 있음</li><li><i className="warn" />확인하거나 고치는 중</li><li><i />아직</li></ul></div>
                                </div>
                            </>
                        )}
                    </section>
                    {open && <Popup key={open.id} r={open} onStatus={onStatus} saving={saving} onClose={() => setOpenId(null)} />}
                </>
            )}
        </div>
    );
};

export default ApprovalReview;
