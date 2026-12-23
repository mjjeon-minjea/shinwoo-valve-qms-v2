import { useState, useEffect } from 'react';
import { BookOpen, Download, Search } from 'lucide-react';
import { api } from '../lib/api';
import NCRDetail, { fetchNcrSettings, myTurnV101 } from './NCRDetail';
import { LegacyDetail } from './NCRLegacy';
import { pageList } from './inbound/ui.jsx';
import { mergeLedger, isPaper, inPeriod, ledgerYear } from '../lib/ncrLegacy';
import { concessionTypeLabel, costTotals, dispositionLabel, dispositionShown, statusLabel } from '../lib/ncrFlow';
import { isNcrFinished, isNcrRelatedToUser, isViewer } from '../lib/ncrRoles';
import * as XLSX from 'xlsx';
import { S } from './ncrSkin';
import useColWidths from './useColWidths';

/* 부적합 대장 (FORM 933-08) — 탭 조회·검색·전수 엑셀·열람 전용 상세.
   새 보고서(ncr_reports)와 과거 종이 보고서(ncr_legacy)를 한 대장에서 본다. 종이 건은 「종이」 표시 · 종결된 종이는 완료/전체, 미종결 종이는 전체 탭에만 · 누르면 과거 상세. */
const THIS_YEAR = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 4);

const NCRLedger = ({ user, onProcess }) => {
    const viewer = isViewer(user);
    const [rows, setRows] = useState([]);
    const cw = useColWidths('ncr_ledger_colw2', S.ledgerCols);
    const [q, setQ] = useState('');
    const [tab, setTab] = useState(viewer ? 'all' : 'mine');
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState(null);
    const [year, setYear] = useState(THIS_YEAR);
    const [size, setSize] = useState(10);
    const [page, setPage] = useState(1);
    /* E영역 회귀 실측 — 배지 판정에 settings를 넘기지 않아 allow_deputy=false여도 차장에게 「내 차례」가 떴다.
       결재함(NCRInbox)·사이드바는 3개를 넘기는데 대장만 빠져 있었다. */
    const [settings, setSettings] = useState(null);
    const [loadErr, setLoadErr] = useState('');   // 조회 실패를 빈 목록으로 숨기지 않는다

    /* 두 표를 따로 받는다 — 과거 표를 못 읽어도 새 보고서 대장은 그대로 뜨되, 실패는 「불러오기 실패」로 알린다(null = 실패). */
    const get = (path) => api.fetch(path).then(r => r.json()).then(d => (Array.isArray(d) ? d : [])).catch(() => null);
    const load = () => {
        Promise.all([get('/ncr_reports'), get('/ncr_legacy')])
            .then(([reports, legacy]) => {
                setLoadErr([reports ? '' : '새 보고서', legacy ? '' : '과거 종이 보고서'].filter(Boolean).join('·'));
                setRows(mergeLedger(reports || [], legacy || []));
            })
            .finally(() => setLoading(false));
    };
    useEffect(() => { load(); fetchNcrSettings().then(setSettings).catch(() => setSettings(null)); }, []);

    /* I-① 상태 이름표 — 검색 대상에 「상태」를 넣는다.
       차장 요청: 사용자가 절차서 용어(「처리확인」·「회신완료」)로 대장을 찾을 수 있어야 한다.
       저장값(처리중·종합검토)도 같이 넣어 둔다 — 구 용어를 쓰던 사람도 그대로 찾을 수 있게(둘 다 통과). */
    const matchesQuery = r => !q.trim() ||
        [r.ncr_no, r.item_name, r.supplier, r.defect_desc, r.code, settings?.codes?.[r.code], r.code_etc, r.author_name, statusLabel(r.status), r.status]
            .join(' ').toLowerCase().includes(q.trim().toLowerCase());
    /* 기간(연도)은 완료·전체에만 건다 — 「내 진행중」은 작년에 시작한 건도 빠지면 안 된다. 종이 건은 결재가 없으니 완료 쪽. */
    const years = [...new Set(rows.map(ledgerYear).filter(Boolean))].sort().reverse();
    const periodRows = rows.filter(r => inPeriod(r, year));
    const mineRows = rows.filter(r => !isPaper(r) && !isNcrFinished(r) && isNcrRelatedToUser(user, r));
    const doneRows = periodRows.filter(isNcrFinished);   // 종이 줄 status 도 종결/미종결 — 미종결 종이(20-043 등)는 전체 탭에만
    const allFiltered = periodRows.filter(matchesQuery);
    const tabRows = tab === 'mine' ? mineRows : tab === 'done' ? doneRows : periodRows;
    const filtered = tabRows.filter(matchesQuery);
    const tabs = [
        { k: 'mine', label: `내 진행중 (${mineRows.length})` },
        { k: 'done', label: `완료 (${doneRows.length})` },
        { k: 'all', label: `전체 (${periodRows.length})` }
    ].filter(t => !viewer || t.k !== 'mine');
    useEffect(() => { setPage(1); }, [tab, q, year, size]);
    const last = Math.max(1, Math.ceil(filtered.length / size));
    const cur = Math.min(page, last);
    const shown = filtered.slice((cur - 1) * size, cur * size);
    const isMine = r => { try { return !isPaper(r) && !!myTurnV101(user, r, settings); } catch { return false; } };
    // 상태 칸 폭 = 지금 목록에서 가장 긴 상태(한글 한 자 10.5px) + 여백 — 쪽을 넘겨도 안 흔들리게 목록 전체로 잰다. 1800 아래는 앞말(「처리방안-」)을 빼고 내 차례는 파란색으로만
    const stPx = (len) => `${32 + Math.max(42, ...filtered.map(r => Math.ceil(len(r) * 10.5)))}px`;
    const stVars = { '--st': stPx(r => statusLabel(r.status).split('-').pop().length), '--stw': stPx(r => statusLabel(r.status).length + (isMine(r) ? 5.5 : 0)) };
    const pbtn = S.pageBtn;
    const codeName = (c) => (c ? `${c} ${settings?.codes?.[c] || ''}`.trim() : '');
    const ctLabel = (r) => (r.concession_type ? concessionTypeLabel(r.concession_type) + (r.paper_repair ? '(종이 수리)' : '') : '');

    /* B-20 — 처리방안이 폐기 ↔ 불채용(반송)으로 바뀐 문서는 대장에도 변경 전 값을 병기한다.
       단, 한 칸에 합쳐 넣으면 피벗·필터가 오염되므로 「처리방안변경」을 별도 열로 뺀다(값의 원자성 유지). */
    const dispCell = (r) => dispositionShown(r);   // 261217 잠정은 「(잠정)」 · 기술문의 빈칸은 「기술 회신 후 결정」
    const dispChgCell = (r) => (r.disposition_prev ? `${dispositionLabel(r.disposition_prev)} → ${dispCell(r)}` : '');
    /* B-21 — 품질비용을 1차(처리방안 확정분)·2차(실제 처리 중 추가 발생분)로 나눠 함께 내보낸다.
       종결 전이라도 1차가 확정(cost_stage1)됐으면 대장에 나와야 한다 — 「최종승인 대기」·「처리중」 문서 누락 방지. */
    const costCells = (r) => {
        if (isPaper(r)) return [r.cost_total ?? '', '', ''];   // 종이는 품질비용 한 칸뿐
        const c = r.closed;
        if (!c) {
            const s1 = r.cost_stage1;
            if (!s1) return ['', '', ''];
            const t = Number(s1.total || 0);
            return [t, t, ''];
        }
        const total = Number(c.cost_total || 0);
        if (c.cost_stage1_total == null) return [total, '', ''];
        const s1 = Number(c.cost_stage1_total || 0);
        return [total, s1, total - s1];
    };

    /* 071 — 차장 요청(9/25): CSV 대신 엑셀(.xlsx). 범위는 CSV와 같음 = 탭과 상관없이 검색 결과 전체(066 결정). 수량·비용은 숫자 칸, 빈 값은 빈 칸. */
    const excel = () => {
        /* 기존 열 순서는 그대로 두고 뒤에만 붙인다(피벗·서식이 열 위치를 쓰고 있을 수 있다). */
        const head = ['NCR번호', '발생일', '업체', '품명', '도면번호', '전체수량', '부적합수량', '부적합내용', '처리방안', '처리방안변경', '특채유형', '상태', '작성자', '품질비용', '처리방안비용', '추가비용', '부적합코드', '출처', '종이 처리방안(원문)', '발견장소', '발견자', '고객/공사', '회수', '기타 내용'];
        const data = allFiltered.map(r => [
            r.ncr_no, r.occur_date, r.supplier, r.item_name, r.drawing_no || '',
            r.qty_total == null ? (isPaper(r) ? '' : '파악중') : r.qty_total, /^\d+$/.test(String(r.qty_defect ?? '').trim()) ? Number(r.qty_defect) : r.qty_defect,
            r.defect_desc || '', dispCell(r), dispChgCell(r), ctLabel(r), statusLabel(r.status), r.author_name,
            ...costCells(r), codeName(r.code), isPaper(r) ? '종이' : 'QMS', r.paper_disposition || r.paper?.paper_disposition || '',   // 같은 번호로 합친 줄은 종이 원문이 r.paper 에
            ...['found_place', 'finder', 'customer_project'].map(k => r[k] || r.legacy?.[k] || r.paper?.legacy?.[k] || ''),
            isPaper(r) ? '' : r.closed ? (r.closed.recovery_total || 0) : r.cost_stage1 ? costTotals(r.cost_stage1.items).recovery : '',
            r.code_etc || ''
        ].map(v => (v === '' ? null : v)));
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, ...data]), '부적합대장');
        XLSX.writeFile(wb, `부적합대장_933-08_${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })}.xlsx`);
    };

    return (
        <div className={S.page}>
            <div className="flex items-center justify-between gap-2 mb-5">
                <h1 className={S.title}>
                    <BookOpen className={S.titleIcon} /> 부적합 대장 <span className={S.titleSub}>FORM 933-08</span>
                </h1>
                <button onClick={excel} className={S.btn}>
                    <Download className="w-4 h-4 mr-1.5" /> 엑셀 다운로드
                </button>
            </div>

            {loadErr && <div role="alert" className={`mb-3 ${S.alert}`}>{loadErr} 불러오기 실패 — 목록이 빠져 있을 수 있습니다. 새로고침(F5) 해 주세요.</div>}
            <div className={`${S.seg} mb-3`}>
                {tabs.map(t => (
                    <button key={t.k} onClick={() => setTab(t.k)}
                        className={S.segBtn(tab === t.k)}>
                        {t.label}
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap gap-2 mb-3">
                <select value={year} onChange={e => setYear(e.target.value)} aria-label="기간" title="완료·전체 탭에 적용(내 진행중은 기간과 상관없이 전부)"
                    className={S.field}>
                    <option value="all">전체 기간</option>
                    {[...new Set([THIS_YEAR, ...years])].sort().reverse().map(v => <option key={v} value={v}>{v}년</option>)}
                </select>
                <div className="relative">
                    <Search className="absolute left-3 top-2 w-4 h-4 text-[#475569]" />
                    <input value={q} onChange={e => setQ(e.target.value)} placeholder="번호·품명·업체·내용·코드·작성자 검색"
                        className={`w-full md:w-96 pl-9 ${S.field}`} />
                </div>
            </div>

            <div className={S.card}>
                <table className={cw.cls(S.table)}>
                    {cw.colgroup}
                    <thead>
                        <tr className={`${S.thRow} ${cw.cols} ${S.lastPad}`} style={stVars}>
                            {['NCR 번호', '발생일', '업체', '품명', '부적합 코드', '수량(부적합/전체)', '처리방안', '처리방안변경', '품질비용', '상태', '작성자'].map((h, i) =>
                                <th key={h} className={`relative ${S.th}`}>{h}{cw.handle(i)}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={11} className={S.tdEmpty}>불러오는 중...</td></tr>
                        ) : filtered.length === 0 ? (
                            <tr><td colSpan={11} className={S.tdEmpty}>등록된 부적합보고서가 없습니다.</td></tr>
                        ) : shown.map(r => (
                            <tr key={r.id} onClick={() => setSelected(r)} className={`${S.tr} ${S.lastPad}`}>
                                <td className={`${S.tdText} ${S.num}`}>{r.ncr_no}{isPaper(r) && <span className={`ml-1.5 ${S.pillNeu}`} title="과거 종이 보고서">종이</span>}{r.paper && <button type="button" onClick={e => { e.stopPropagation(); setSelected(r.paper); }} className={`ml-1.5 ${S.pillNeuBtn}`} title="같은 번호의 종이 보고서 원본(과거 상세) 보기">종이 원본</button>}</td>
                                <td className={`${S.td} ${S.num}`}>{r.occur_date}</td>
                                <td className={S.tdLine} title={r.supplier}>{r.supplier}</td>
                                <td className={S.tdLine} title={r.item_name}>{r.item_name}</td>
                                <td className={S.tdLine} title={[codeName(r.code), r.code_etc].filter(Boolean).join(' · ')}>{r.code ? <><span className={`${S.num} font-medium`}>{r.code}</span> <span className={S.codeName}>{r.code_etc || settings?.codes?.[r.code] || ''}</span></> : '—'}</td>
                                <td className={`${S.tdLine} ${S.num}`} title={`${r.qty_defect} / ${r.qty_total ?? '—'}`}><span className="font-semibold">{r.qty_defect}</span><span className={S.muted}> / {r.qty_total == null ? (isPaper(r) ? '—' : '파악중') : r.qty_total}</span></td>
                                <td className={S.tdLine} title={isPaper(r) ? `종이 원문: ${r.paper_disposition || '—'}` : `${dispCell(r)}${r.concession_type ? ` (${r.concession_type})` : ''}`}>{dispCell(r).replace(/\(Concession\)/, '') || '—'}{r.concession_type ? <span className={S.hue}>({r.concession_type}{r.paper_repair ? '·종이' : ''})</span> : null}</td>
                                <td className={`${S.tdLine} ${S.note}`} title={dispChgCell(r) || undefined}>{dispChgCell(r).replace(/\(Concession\)/g, '') || '—'}</td>
                                <td className={`${S.td} ${S.num} text-right`}>{(v => (v === '' ? '—' : Number(v).toLocaleString('ko-KR')))(costCells(r)[0])}</td>
                                <td className={S.tdText} title={`${statusLabel(r.status)}${isMine(r) ? ' · 내 차례' : ''}`}><span className={isMine(r) ? S.pillMine : S.statusPill(r.status)}><span className={S.wideOnly}>{statusLabel(r.status).match(/^.*-/)?.[0]}</span>{statusLabel(r.status).split('-').pop()}</span>{isMine(r) && <span className={`ml-1.5 ${S.pillMine} ${S.wideOnly}`}>내 차례</span>}</td>
                                <td className={S.td}>{r.author_name || '—'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className={`flex flex-wrap items-center gap-2 mt-3 lg:pr-14 ${S.note}`}>
                <span className="tabular-nums">{filtered.length === 0 ? '0건' : `${filtered.length}건 중 ${(cur - 1) * size + 1}–${Math.min(cur * size, filtered.length)}`}</span>
                <select value={size} onChange={e => setSize(Number(e.target.value))} aria-label="한 쪽에 보기" className={S.fieldSm}>
                    <option value={10}>10개씩 보기</option>
                    <option value={50}>50개씩 보기</option>
                    <option value={100}>100개씩 보기</option>
                </select>
                <span className="flex-1" />
                {last > 1 && <>
                    <button type="button" onClick={() => setPage(cur - 1)} disabled={cur <= 1} aria-label="이전 쪽" className={pbtn(false)}>‹</button>
                    {pageList(cur, last).map((p, i) => (p === '…'
                        ? <span key={`d${i}`} className="px-0.5">…</span>
                        : <button key={p} type="button" onClick={() => setPage(p)} aria-current={p === cur ? 'page' : undefined} className={pbtn(p === cur)}>{p}</button>))}
                    <button type="button" onClick={() => setPage(cur + 1)} disabled={cur >= last} aria-label="다음 쪽" className={pbtn(false)}>›</button>
                </>}
            </div>
            <p className={`mt-2 ${S.note}`}>{filtered.some(isMine) && <span className="text-[#0369a1] min-[1800px]:hidden">파란 상태 = 내 차례 · </span>}현재 탭 {filtered.length}건 · {year === 'all' ? '전체 기간' : `${year}년`} {periodRows.length}건(새 보고서 {periodRows.filter(r => !isPaper(r)).length} · 종이 {periodRows.filter(isPaper).length}) · 전수 {rows.length}건 · 기간은 완료·전체 탭에 적용</p>

            {selected && isPaper(selected) && <LegacyDetail r={selected.legacy} onClose={() => setSelected(null)} />}
            {selected && !isPaper(selected) && (
                <NCRDetail report={selected} user={user}
                    readOnly
                    canProcess={!viewer && myTurnV101(user, selected, settings)}
                    onProcess={(reportId) => { setSelected(null); onProcess?.(reportId); }}
                    onClose={() => setSelected(null)} />
            )}
        </div>
    );
};

export default NCRLedger;
