/* 부적합 현황판 R3 — 「특채 → 생산부 공수 → 업체 조치」 사슬. 파랑은 특채에만 쓴다.
   기간(주 · 월 · 연)을 고르면 그 기간에 발생한 문서로 summarize(period, src) 가 다시 센다. 진행 중 문서는 오늘 기준(openNow).
   R3: 숫자 원천 = 실제 부적합 문서(ncr_reports + 결재 이력). 더미는 개발웹에서만 「더미로 보기」로.
   인쇄 「원본 같이 인쇄」 = 현황판 요약 → 원본 목록 → 문서별 단건 인쇄본(NCRPrint embed) 을 한 번에. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { summarize, openNow, periodOf, shiftPeriod, hasBefore, hasAfter, statusText, UNITS, TODAY, DUMMY_NOTICE, DUMMY, STAGES, sourceOf } from '../data/ncrDashboardDummy';
import { toDashRow, bundlesOf, originalOrder, FLOW_ORDER } from '../data/ncrDashboardReal';
import { api } from '../lib/api';
import { withAttUrls } from '../lib/attach.jsx';
import { useUser } from '../contexts/UserContext';
import NCRDetail from './NCRDetail';
import NCRPrint, { PRINT_CSS as NCRP_CSS, fetchPrintSettings } from './NCRPrint';
import '../styles/ncrDashboard.css';

const n = (v) => Math.round(v).toLocaleString('ko-KR');
const h1f = (v) => v.toFixed(1);                       // 공수 · 일수: 소수 한 자리
const pct = (v) => (v * 100).toFixed(1);
const fmt = (v, d) => v.toFixed(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/* 5건 미만이면 %가 과장되니 「3건 중 2건」으로 */
const share = (num, den) => (den < 5 ? `${den}건 중 ${num}건` : `${pct(den ? num / den : 0)}%`);
const frac = (num, den) => `${den}건 중 ${num}건`;   // 업체 표 안은 늘 이 형식(% 는 핵심 숫자 칸에서만)
const ymd = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const range = (a, b) => (a === b ? `${a.slice(0, 4)}년 ${ymd(a)}` : a.slice(0, 4) === b.slice(0, 4) ? `${a.slice(0, 4)}년 ${ymd(a)}~${ymd(b)}` : `${a.slice(0, 4)}년 ${ymd(a)}~${b.slice(0, 4)}년 ${ymd(b)}`);
const jo = (w, a, b) => w + ((w.charCodeAt(w.length - 1) - 0xAC00) % 28 ? a : b);   // 받침 있으면 a(과·은), 없으면 b(와·는)
const WORD = { week: { prev: '전주', yoy: '전년 같은 주', now: '이번 주', unit: '주' }, month: { prev: '전월', yoy: '전년 같은 달', now: '이번 달', unit: '달' }, year: { prev: '전년', yoy: '', now: '올해', unit: '해' } };
const fileLabel = (p) => (p.unit === 'week' ? `${p.year}년${p.month}월${p.nth}주차` : p.label.replace(/\s/g, ''));
const kst = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'short' }).format(new Date());

/* 너비를 재서 차트를 픽셀 그대로 그린다(viewBox 확대로 글자가 커지지 않게) */
const useSize = () => {
    const ref = useRef(null); const [w, setW] = useState([0, 0]);
    useLayoutEffect(() => {
        const ro = new ResizeObserver(([e]) => setW([Math.floor(e.contentRect.width), Math.floor(e.contentRect.height)]));
        ro.observe(ref.current); return () => ro.disconnect();
    }, []);
    return [ref, w];
};
const ticks = (max) => {   // 둥근 눈금, 맨 위 눈금은 최댓값보다 크게
    const raw = Math.max(max, 1) / 4, mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 3, 4, 5, 10].map(m => m * mag).find(s => s >= raw && Number.isInteger(s)) || Math.ceil(raw);
    const hi = Math.ceil(Math.max(max, 1) / step) * step;
    return Array.from({ length: hi / step + 1 }, (_, i) => i * step);
};
const textW = (s) => [...s].reduce((a, c) => a + (/[\x20-\x7e]/.test(c) ? 7 : 12), 0);   // 12px 글자 폭 어림

/* 비교 한 줄 — 「전월 대비 ▲2건 · 전년 같은 달 5건」. 색은 좋다/나쁘다(여기 지표는 모두 줄어야 좋다) + ▲▼ 글자 */
const Cmp = ({ now, k, prev, yoy, unit, d = 0, w, ok }) => {
    const f = (v) => `${fmt(v, d)}${unit}`;
    const val = (q) => (now == null || !q || q.kpi[k] == null || (ok && !ok(q.kpi)) ? null : q.kpi[k]);   // 한쪽이라도 「—」면 그 줄은 없다
    const pv = val(prev), yv = val(yoy);
    const parts = [];
    if (pv != null) {
        const diff = +(now.toFixed(d) - pv.toFixed(d)).toFixed(d);
        parts.push(diff === 0 ? <span key="p">{jo(w.prev, '과', '와')} 같음</span>
            : <span key="p">{w.prev} 대비 <b className={diff < 0 ? 'dl-good' : 'dl-bad'}>{diff < 0 ? '▼' : '▲'} {f(Math.abs(diff))}</b></span>);
    }
    if (yv != null) parts.push(<span key="y">{w.yoy} {f(yv)}</span>);   // 한 줄에 하나 — 칸 높이가 기간마다 같게(css .dl)
    if (!parts.length) return <span className="dl" />;   // 비교가 없어도 자리는 잡는다
    return <span className="dl">{parts.reduce((a, x, i) => (i ? [...a, ' ', x] : [x]), [])}</span>;
};

const Pill = ({ kind, children }) => <span className={`pill pill-${kind}`}>{children}</span>;
const Dash = ({ title }) => <span className="dash" title={title}>—</span>;
const Reeval = ({ on }) => on ? <Pill kind="neu">대상</Pill> : <Dash title="재평가 대상 아님" />;
const Penalty = ({ v }) => v === '시행' ? <Pill kind="neg">시행</Pill> : v === '검토 중' ? <Pill kind="neu">검토 중</Pill> : <Dash title="페널티 없음" />;
const Gap = ({ children = '아직 QMS 에 입력하는 곳이 없습니다' }) => <span className="gap">{children}</span>;
const Car = ({ v }) => v === '회신 대기' ? <Pill kind="warn">회신 대기</Pill> : v === '종결' ? <Pill kind="pos">종결</Pill> : v === '발송 예정' ? <Pill kind="neu">발송 예정</Pill> : <Dash title="시정조치 요구서 없음" />;

/* 업체별 특채 — 표 안의 작은 막대(위 추이 막대와 같은 칸) */
const Mini = ({ series, labels, max, name }) => (
    <svg className="mini" width={series.length * 8} height={22} role="img" aria-label={`${name} 특채: ${series.map((v, i) => (v == null ? null : `${labels[i]} ${v}건`)).filter(Boolean).join(', ')}`}>
        {series.map((v, i) => {
            const x = i * 8 + 1;
            if (v == null) return null;
            if (!v) return <rect key={i} x={x} y={21} width={6} height={1} className="mini-zero" />;
            const hh = Math.max(3, Math.round((v / max) * 20));
            return <rect key={i} x={x} y={22 - hh} width={6} height={hh} className="mini-bar"><title>{`${labels[i]} 특채 ${v}건`}</title></rect>;
        })}
    </svg>
);

/* 추이 막대 — 특채(파랑) 위에 그 밖 부적합(회색). 고른 기간은 바탕 띠 + 굵은 이름, 누르면 그 기간으로 */
const PRINT_CHART = [1078, 240];   // shortcut: 인쇄 본문 1120px 에서 추이 카드(한 줄 전체) 안 폭. 인쇄 땐 화면 폭 측정이 안 맞아 고정 — css 의 1120 을 바꾸면 같이 고칠 것
const TrendChart = ({ trend, unit, onPick, printing }) => {
    const [ref, size] = useSize();
    const [w, H] = printing ? PRINT_CHART : size;
    const hasPrev = trend.some(b => b.prevTotal != null);
    const top = 18, bottom = 42, left = 28, right = 4;
    const max = Math.max(...trend.map(b => Math.max(b.total, b.prevTotal || 0)));
    const ts = ticks(max), hi = ts[ts.length - 1];
    const pw = Math.max(0, w - left - right), slot = pw / trend.length, bw = Math.min(28, slot * 0.56);
    const y = (v) => top + (H - top - bottom) * (1 - v / hi);
    /* 이름이 겹치지 않게: 다 들어가면 전부, 아니면 짧은 이름(「11월」→「11」), 그래도 안 되면 건너뛰기 */
    const fits = (f) => Math.max(...trend.map(b => textW(f(b)))) + 6 <= slot;
    const short = unit !== 'week' && !fits(b => b.short) ? (b) => b.short.replace(/[월년]$/, '') : (b) => b.short;
    const step = Math.max(1, Math.ceil((Math.max(...trend.map(b => textW(short(b)))) + 6) / Math.max(slot, 1)));
    const key = (e, b) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(b); } };
    return (
        <div ref={ref} className="chart">
            {w > 0 && H > 0 && (
                <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="group" aria-label="기간별 부적합 건수와 그중 특채 — 막대를 누르면 그 기간으로 이동">
                    {ts.map(t => (
                        <g key={t}>
                            <line x1={left} x2={w - right} y1={y(t)} y2={y(t)} className={t === 0 ? 'base' : 'grid'} />
                            <text x={left - 8} y={y(t) + 4} className="tick" textAnchor="end">{t}</text>
                        </g>
                    ))}
                    {trend.map((b, i) => {
                        const cx = left + slot * i + slot / 2, x = cx - bw / 2;
                        const tip = `${b.label} 부적합 ${b.total}건 · 특채 ${b.concession}건${b.prevTotal != null ? ` · 전년 같은 달 ${b.prevTotal}건` : ''}`;
                        const sel = trend.findIndex(t => t.selected);
                        const showName = b.selected || ((trend.length - 1 - i) % step === 0 && (sel < 0 || Math.abs(i - sel) >= step));   // 오른쪽 끝부터 세고, 고른 이름과 겹치는 이웃은 숨김
                        return (
                            <g key={b.start} className={`bk${b.out ? '' : ' pick'}${b.selected ? ' sel' : ''}`}
                                {...(b.out ? {} : { role: 'button', tabIndex: 0, 'aria-label': `${tip} — 이 기간 보기`, 'aria-pressed': b.selected, onClick: () => onPick(b), onKeyDown: (e) => key(e, b) })}>
                                {/* 띠는 그래프 칸 안(눈금 0 위)에만, 막대보다 조금 넓게 — 누르는 자리(hit)는 이름까지 넓게 두되 색은 칠하지 않는다 */}
                                {!b.out && <rect x={cx - Math.min(slot - 2, bw + 24) / 2} y={top} width={Math.max(0, Math.min(slot - 2, bw + 24))} height={H - top - bottom} rx="3" className="band" />}
                                {!b.out && <rect x={left + slot * i + 1} y={top - 14} width={Math.max(0, slot - 2)} height={H - top - bottom + 14 + 36} className="hit" />}
                                {!b.out && b.total > 0 && <>
                                    <rect x={x} y={y(b.concession)} width={bw} height={y(0) - y(b.concession)} className="b-con" />
                                    {b.total > b.concession && <rect x={x} y={y(b.total)} width={bw} height={y(b.concession) - y(b.total) - (b.concession ? 2 : 0)} className="b-rest" />}
                                </>}
                                {!b.out && <title>{tip}</title>}
                                {!b.out && hasPrev && b.prevTotal != null && <line x1={x - 3} x2={x + bw + 3} y1={y(b.prevTotal)} y2={y(b.prevTotal)} className="prev" />}
                                {b.concession > 0 && (y(0) - y(b.concession) >= 18
                                    ? <text x={cx} y={y(b.concession) + 14} className="in-bar" textAnchor="middle">{b.concession}</text>
                                    : <text x={cx} y={y(b.total) - 4} className="on-bar" textAnchor="middle">{b.concession}</text>)}
                                {showName && <text x={cx} y={H - 24} className={`tick${b.out ? ' fut' : ''}${b.selected ? ' tsel' : ''}`} textAnchor="middle">{short(b)}</text>}
                                {!b.out && showName && <text x={cx} y={H - 6} className="m-total" textAnchor="middle">{b.total}</text>}
                            </g>
                        );
                    })}
                </svg>
            )}
        </div>
    );
};

const Card = ({ title, side, className = '', children, ...rest }) => (
    <section className={`card ${className}`} {...rest}>
        <header className="card-h"><h2>{title}</h2>{side && <div className="card-side">{side}</div>}</header>
        {children}
    </section>
);

/* 가로 막대 목록 — 2px 회색 막대, 1위만 먹색. 줄을 누르면 문서 목록이 그것으로 걸러진다 */
const BarList = ({ rows, total, kind, filter, onPick }) => {
    const max = Math.max(...rows.map(r => r.count), 1);
    if (kind === '발생 구분' && rows.every(r => r.name === NO_SOURCE)) return <p className="zero-line">이 기간 문서는 발견 장소가 적혀 있지 않습니다</p>;
    return (
        <ol className="blist">
            {rows.map((r, i) => {
                const on = filter?.kind === kind && filter.value === r.name;
                return (
                    <li key={r.name}>
                        <button type="button" className="pick-row" aria-pressed={on} disabled={!r.count} onClick={() => onPick(kind, r.name)}>
                            <span className="bl-name">{r.name}</span>
                            <span className="bl-val num">{r.count}<small>건</small>{total >= 5 && <em>{pct(r.count / total)}%</em>}</span>
                            <span className="bl-track"><span className={i === 0 ? 'bl-bar top' : 'bl-bar'} style={{ width: `${(r.count / max) * 100}%` }} /></span>
                        </button>
                    </li>
                );
            })}
        </ol>
    );
};

const NO_SOURCE = '발견장소 미기재', NO_VALUE = new Set(['유형 미기재', NO_SOURCE]);   // ncrDashboardReal 의 빈 값 이름
const FIELD = { '업체': 'supplier', '처리 방안': 'disposition', '불량 유형': 'defect', '발생 구분': 'source' };
const DOC_COLS = [['번호', r => r.ncr_no], ['발생일', r => r.occur_date], ['업체', r => r.supplier], ['품명', r => r.item_name], ['불량 유형', r => r.defect], ['발생 구분', r => r.source],
    ['처리 방안', r => r.disposition], ['불량 수량', r => r.qty_defect], ['공수(시간)', r => r.hours], ['품질비용(원)', r => r.cost_total], ['상태', statusText]];
const NUM_COL = new Set(['불량 수량', '공수(시간)', '품질비용(원)']);
const DOC_LIMIT = 20;
const NB = '\u00a0';   // 빈 설명 줄 — 글은 없애되 줄 높이는 남겨 ◀▶ 때 아래가 안 흔들리게

const downloadCsv = (rows, name) => {
    const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const text = [DOC_COLS.map(c => c[0]), ...rows.map(r => DOC_COLS.map(c => c[1](r)))].map(l => l.map(q).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));   // BOM — 엑셀에서 한글이 안 깨지게
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/* 기간 이름 칸의 폭 틀 — 단위별로 가장 긴 이름(숫자는 같은 폭 글꼴이라 0 으로) */
const SIZER = { week: '0000년 00월 0주차 (00/00~00/00)', month: '0000년 00월', year: '0000년' };
const BUNDLES = [['occurred', '이 기간에 발생'], ['open', '진행 중'], ['closed', '이 기간에 종결']];
/* 원본 묶음용 — 단건 인쇄 css 에서 「앱 화면 전부 숨김」과 쪽 여백 규칙만 빼고 쓴다(쪽 여백은 원본 쪽에만 이름 붙은 쪽으로).
   shortcut: NCRPrint 의 그 두 줄 글자를 그대로 찾아 바꾼다 — 그 줄을 고치면 여기도 같이 고칠 것 */
const EMBED_CSS = NCRP_CSS.replace('body > *:not(.ncrp-root){display:none!important;}', '')
    .replace('@page{size:A4 portrait;margin:11mm 10mm;}', '@page ncrp{size:A4 portrait;margin:11mm 10mm;@bottom-left{content:none;}@bottom-right{content:none;}}') + '@media print{.ncrb-doc{page:ncrp;}}';
const printCss = (label) => `@media print{
  @page{size:A4 portrait;margin:10mm 10mm 12mm;
    @top-left{content:"";} @top-center{content:"";} @top-right{content:"";}   /* 크롬 기본 머리글(날짜 · 제목) 대신 빈 상자 */
    @bottom-left{content:"부적합 현황판 · ${label}";font-size:8pt;color:#636363;}
    @bottom-right{content:counter(page) " / " counter(pages);font-size:8pt;color:#636363;}}
  body{-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff!important;}
  .fixed,footer{display:none!important;}
  main{margin:0!important;padding:0!important;min-height:0!important;}
  .pt-16{padding-top:0!important;} .min-h-screen{min-height:0!important;} .bg-slate-50{background:#fff!important;}
}`;   /* 틀(머리띠 · 왼쪽 메뉴 · 채팅 버튼)을 숨기는 규칙 — 현황판이 떠 있을 때만 붙는다(NCRPrint 와 같은 방식) */

export default function NCRDashboard() {
    const { user } = useUser();
    const [dummy, setDummy] = useState(false);            // 개발웹 전용 — 화면 모양 검토용 더미
    const [real, setReal] = useState(null);               // { src, hist, stages } | { err }
    const [selected, setSelected] = useState(null);       // 상세로 연 부적합 문서
    const [ask, setAsk] = useState(null);                 // 인쇄 선택 줄 { orig, occurred, open, closed }
    const [pack, setPack] = useState(null);               // 원본 묶음 { opt, docs:[{row,n}], step, info:{id:{atts}|{err}}, printed }
    const [p, setP] = useState(() => periodOf('month', TODAY));
    const [filter, setFilter] = useState(null);           // { kind: '업체' | '처리 방안' | '불량 유형' | '발생 구분', value }
    const [all, setAll] = useState(false);
    const [printing, setPrinting] = useState(false);
    /* 실제 문서 — 대장 · 결재함과 같은 방식(api.fetch)으로 문서 · 결재 이력 · 코드표를 한 번에 */
    useEffect(() => {
        const get = (path) => api.fetch(path).then(r => { if (!r.ok) throw new Error(`${path} ${r.status}`); return r.json(); });
        Promise.all([get('/ncr_reports'), get('/ncr_approvals'), fetchPrintSettings()]).then(([reports, apr, st]) => {
            const hist = new Map();
            for (const h of [...(apr || [])].sort((a, b) => (a.at || '').localeCompare(b.at || ''))) {
                const k = String(h.report_id); if (!hist.has(k)) hist.set(k, []); hist.get(k).push(h);
            }
            const src = sourceOf((reports || []).map(r => toDashRow(r, hist.get(String(r.id)) || [], st.codes, TODAY)));
            setReal({ src, hist, stages: FLOW_ORDER.filter(s => src.live.some(r => r.status === s)) });
        }).catch(e => setReal({ err: String(e?.message || e) }));
    }, []);
    const src = dummy ? DUMMY : real?.src;
    const data = useMemo(() => src && summarize(p, src), [p, src]);
    const OPEN = useMemo(() => src && openNow(src, dummy ? STAGES : real.stages), [src]);   // eslint-disable-line react-hooks/exhaustive-deps
    /* 오래 머문 문서: 기본 6줄. 오른쪽 세 카드가 더 길어 카드 아래가 비면 그 자리만큼 줄을 더 보여 준다(기간·단위가 바뀌면 다시 잼) */
    const [more, setMore] = useState(0);
    useLayoutEffect(() => { setMore(0); }, [p.label, p.unit, dummy, src]);
    useLayoutEffect(() => {
        const c = document.querySelector('.ncrd .card.open'), t = c && c.querySelector('.stuck');
        if (!t || more || window.matchMedia('print').matches) return;
        const room = Math.floor((c.getBoundingClientRect().bottom - t.getBoundingClientRect().bottom - 24) / 44);
        if (room > 0 && OPEN && OPEN.stuck.length > 6) setMore(Math.min(room, OPEN.stuck.length - 6));
    });
    const bundles = useMemo(() => (src && !dummy ? bundlesOf(src.rows, p, TODAY) : null), [src, p, dummy]);
    const printedAt = useRef(null);
    const stamp = () => { if (printedAt.current) printedAt.current.textContent = `출력 ${kst()}`; };
    useEffect(() => {
        /* 인쇄 직전에 출력 시각을 찍고, 차트를 인쇄 폭으로 다시 그린다(flushSync — 인쇄 배치 전에 DOM 반영) */
        const before = () => { if (printedAt.current) printedAt.current.textContent = `출력 ${kst()}`; flushSync(() => setPrinting(true)); };
        const after = () => setPrinting(false);
        const mq = window.matchMedia('print'), onMq = (e) => (e.matches ? before() : after());
        window.addEventListener('beforeprint', before); window.addEventListener('afterprint', after); mq.addEventListener('change', onMq);
        return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); mq.removeEventListener('change', onMq); };
    }, []);
    /* 원본 묶음: 문서를 하나씩 — 첨부를 불러오고(실패 · 권한 없음은 표시만 하고 다음으로), NCRPrint 가 PDF 첨부까지 다 그리면(onReady) 다음 문서 */
    const cur = pack && pack.step < pack.docs.length ? pack.docs[pack.step].row : null;
    useEffect(() => {
        if (!cur || pack.info[cur.id]) return;
        let live = true;
        api.fetch(`/ncr_attachments?report_id=eq.${encodeURIComponent(cur.id)}`)
            .then(r => { if (r.status === 401 || r.status === 403) throw new Error('열람 권한 없음'); if (!r.ok) throw new Error('불러오지 못함'); return r.json(); })
            .then(d => withAttUrls((d || []).filter(a => a.report_id === cur.id)))   // NCRDetail 과 같은 방식
            .then(atts => live && setPack(k => k && { ...k, info: { ...k.info, [cur.id]: { atts } } }))
            .catch(e => live && setPack(k => k && { ...k, step: k.step + 1, info: { ...k.info, [cur.id]: { err: e.message === '열람 권한 없음' ? e.message : '불러오지 못함' } } }));
        return () => { live = false; };
    }, [cur]);   // eslint-disable-line react-hooks/exhaustive-deps
    const ready = (id) => setPack(k => (k && k.docs[k.step]?.row.id === id ? { ...k, step: k.step + 1 } : k));
    /* 다 됐으면 그림이 다 풀린 뒤 인쇄 창 — 창을 닫으면(afterprint) 묶음을 치운다 */
    useEffect(() => {
        if (!pack || cur || pack.printed) return;
        setPack(k => ({ ...k, printed: true }));
        Promise.all([...document.querySelectorAll('.ncrb img')].map(i => i.decode().catch(() => null))).then(() => { stamp(); window.print(); });
    }, [pack, cur]);
    useEffect(() => { const off = () => setPack(null); window.addEventListener('afterprint', off); return () => window.removeEventListener('afterprint', off); }, []);

    if (!src) return (
        <div className="ncrd"><div className="head"><div className="head-t"><h1>부적합 현황판</h1></div>
            <p className="finding" role="status">{real?.err ? `부적합 문서를 불러오지 못했습니다 — 새로고침(F5) 해 주세요. (${real.err})` : '부적합 문서를 불러오는 중…'}</p></div></div>
    );

    const W = WORD[p.unit], unitName = UNITS.find(u => u[0] === p.unit)[1];
    const { kpi, prev, yoy, suppliers: sups, actions, hoursCoverage: hc, trend } = data;
    const empty = kpi.total === 0;
    const go = (q) => { setP(q); setAll(false); setAsk(null); setPack(null); };
    const pick = (kind, value) => {
        setFilter(f => (f?.kind === kind && f.value === value ? null : { kind, value })); setAll(false);
        requestAnimationFrame(() => document.getElementById('ncrd-docs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    };
    /* 무효 문서는 건수에서 빠지지만 목록에는 「무효」로 남긴다 */
    const voids = src.rows.filter(r => r.void && r.occur_date >= p.start && r.occur_date <= data.cut);
    const listRows = [...data.rows, ...voids];
    const docs = filter ? listRows.filter(r => r[FIELD[filter.kind]] === filter.value) : listRows;
    const carsOf = (name) => data.rows.filter(r => r.supplier === name && r.car).map(r => r.car);
    const order = pack ? new Map(pack.docs.map(d => [d.row.id, d.n])) : null;
    const askN = ask && bundles ? originalOrder(bundles, ask).size : 0;
    const startPrint = () => {
        const opt = ask; setAsk(null);
        const ord = opt.orig && bundles ? originalOrder(bundles, opt) : new Map();
        if (!ord.size) { stamp(); window.print(); return; }   // 원본을 끄면 R2 와 똑같이 현황판만
        setPack({ opt, docs: [...ord].map(([id, n]) => ({ n, row: src.rows.find(r => r.id === id) })), step: 0, info: {}, printed: false });
    };
    const shown = all ? docs : docs.slice(0, DOC_LIMIT);

    /* 한 줄 발견: 특채가 많은 업체(최대 두 곳)의 몫과 걸린 조치 */
    const top = sups.filter(s => s.concession > 0).slice(0, 2);
    const topCon = top.reduce((s, x) => s + x.concession, 0), topHours = top.reduce((s, x) => s + x.hours, 0), topHoursN = top.reduce((s, x) => s + x.hoursN, 0);
    const pen = top.filter(s => s.penalty === '시행').map(s => s.name);
    const carNow = top.filter(s => s.car === '회신 대기' || s.car === '발송 예정').map(s => `${s.name} ${s.car}`);
    const trendLabels = trend.map(b => b.short);
    const miniMax = Math.max(1, ...sups.flatMap(s => s.trend.filter(v => v != null)));
    const totalDef = data.defects.reduce((s, d) => s + d.count, 0);
    const supTotals = { total: sups.reduce((s, x) => s + x.total, 0), concession: sups.reduce((s, x) => s + x.concession, 0), hours: sups.reduce((s, x) => s + x.hours, 0), cost: sups.reduce((s, x) => s + x.cost, 0), costN: sups.reduce((s, x) => s + x.costN, 0) };
    const DISP_CLS = ['d-con', 'd-rew', 'd-ret', 'd-scr', 'd-und'];
    const actYear = actions && `${actions.year}년 누적 기준 (${range(`${actions.year}-01-01`, actions.end)})`;
    const cmpNote = [prev && `${W.prev} ${range(prev.period.start, prev.end)}`, yoy && `${W.yoy} ${range(yoy.period.start, yoy.end)}`].filter(Boolean).join(' · ');
    const lastB = trend[trend.length - 1];
    const weekSpan = range(trend[0].start, lastB.end);
    const miniName = p.unit === 'week' ? (lastB.current ? '최근 13주 특채' : `${trend[0].short}~${ymd(lastB.end)} 특채`) : `${p.year}년 월별 특채`;
    const curB = trend.find(b => b.current);

    const kpis = [
        { k: 'con', chain: '특채', label: '특채 건수', v: n(kpi.concession), u: '건', sub: empty ? NB : `특채율 ${share(kpi.concession, kpi.total)}`, d: <Cmp now={kpi.concession} k="concession" prev={prev} yoy={yoy} unit="건" w={W} /> },
        dummy ? (hc.written ? { k: 'hrs', chain: '생산부 공수', label: '생산부 특채 공수', v: h1f(kpi.hours), u: '시간', lead: true, sub: `공수를 적은 특채 ${hc.written}건의 합`, d: <Cmp now={kpi.hours} k="hours" prev={prev} yoy={yoy} d={1} unit="시간" w={W} ok={x => x.hoursWritten > 0} /> }
                : { k: 'hrs', chain: '생산부 공수', label: '생산부 특채 공수', v: null, lead: true, sub: kpi.concession ? '기재 없음' : NB, d: <span className="dl" /> })   // 적은 건이 없으면 0.0 대신 「—」
            : { k: 'hrs', chain: '생산부 공수', label: '생산부 특채 공수', v: null, lead: true, sub: 'QMS 에 입력 칸 없음', d: <span className="dl" /> },
        { k: 'cost', chain: '품질비용', label: '품질비용 합계', v: kpi.costN ? n(kpi.cost) : null, u: '원', sub: '처리 방안 전부의 비용', d: <Cmp now={kpi.costN ? kpi.cost : null} k="cost" prev={prev} yoy={yoy} unit="원" w={W} ok={x => x.costN > 0} /> },
        { k: 'tot', label: '부적합 발생', v: n(kpi.total), u: '건', sub: empty ? NB : kpi.total - kpi.concession ? `특채 아닌 처리 ${kpi.total - kpi.concession}건 포함` : '모두 특채', d: <Cmp now={kpi.total} k="total" prev={prev} yoy={yoy} unit="건" w={W} /> },
        { k: 'closed', label: '이 기간에 종결', v: n(kpi.closed), u: '건', sub: '종결일이 이 기간 안인 문서', d: <Cmp now={kpi.closed} k="closed" prev={prev} yoy={yoy} unit="건" w={W} /> },
        { k: 'lead', label: '평균 처리 일수', v: kpi.avgLeadDays == null ? null : h1f(kpi.avgLeadDays), u: '일', sub: '이 기간 발생 · 종결 건만', d: <Cmp now={kpi.avgLeadDays} k="avgLeadDays" prev={prev} yoy={yoy} d={1} unit="일" w={W} /> },
    ];

    const openCard = (
        <Card title={<>지금 진행 중인 문서 <span className="h-note">오늘({TODAY}) 기준 — 위 기간 선택과 무관</span></>} side={<span className="muted">{OPEN.total}건</span>} className="open">
            <ol className="stages" style={{ '--cols': Math.min(6, OPEN.stages.length) }}>
                {OPEN.stages.map(st => {
                    const [g, s] = st.label.includes('-') ? st.label.split('-') : ['', st.label];
                    return (
                        <li key={st.key} className={st.count ? '' : 'zero'}>
                            <span className="st-g">{g || ' '}</span>
                            <span className="st-s">{s}</span>
                            <span className="st-n num">{st.count}<small>건</small></span>
                        </li>
                    );
                })}
            </ol>
            <h3 className="sub-h">오래 머문 문서 <span className="h-note">오래된 순</span></h3>
            <table className="stuck">
                <thead><tr><th className="l">NCR 번호</th><th className="l">업체</th><th className="l">품명 · 처리 방안</th><th className="l">단계</th><th className="l">지금 차례</th><th className="r">머문 날수</th></tr></thead>
                <tbody>
                    {OPEN.stuck.slice(0, 6 + more).map(r => (
                        <tr key={r.ncr_no}>
                            <td className="l num">{r.ncr_no}</td>
                            <td className="l" title={r.supplier}>{r.supplier}</td>
                            <td className="l" title={`${r.item_name} · ${r.disposition}`}>{r.item_name}<span className="muted"> · {r.disposition}</span></td>
                            <td className="l muted" title={r.stage}>{r.stage}</td>
                            <td className="l" title={r.dept}>{r.dept}</td>
                            <td className="r num"><b>{r.days}</b><small>일</small></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Card>
    );

    const srcNote = dummy ? DUMMY_NOTICE : `QMS 부적합 문서 기준${voids.length ? ` · 무효 ${voids.length}건 제외` : ''}`;
    return (<>
        <div className="ncrd">
            <style>{printCss(`${p.label} · ${unitName}`)}</style>
            <div className="print-head">
                <b>부적합 현황판 · {p.label} · {unitName}</b>
                <span ref={printedAt}>출력 {kst()}</span>
                <span>{srcNote}{pack ? ` · 뒤에 원본 ${pack.docs.length}건 첨부` : ''}</span>
            </div>
            <div className="head">
                <div className="head-t">
                    <h1>부적합 현황판</h1>
                    {import.meta.env.DEV && <label className="dev-dummy noprint"><input type="checkbox" checked={dummy} onChange={e => { setDummy(e.target.checked); setFilter(null); setAsk(null); setPack(null); }} /> 더미로 보기</label>}
                    {dummy ? <span className="notice" role="note">{DUMMY_NOTICE}</span> : <span className="src-note">{srcNote}</span>}
                    <button type="button" className="btn noprint" aria-expanded={!!ask} disabled={!!pack}
                        onClick={() => setAsk(a => (a ? null : { orig: p.unit === 'week' && !dummy, occurred: true, open: true, closed: true }))}>인쇄</button>
                </div>
                {ask && <div className="pask noprint" role="group" aria-label="인쇄 선택">
                    <label><input type="checkbox" checked={ask.orig} disabled={dummy} onChange={e => setAsk({ ...ask, orig: e.target.checked })} /> 원본 같이 인쇄</label>
                    <span className="pask-b">{BUNDLES.map(([k, name]) => (
                        <label key={k}><input type="checkbox" checked={ask[k]} disabled={!ask.orig || dummy} onChange={e => setAsk({ ...ask, [k]: e.target.checked })} /> {name} <span className="muted num">{bundles ? bundles[k].length : 0}건</span></label>
                    ))}</span>
                    <span className="muted">{dummy ? '더미에는 원본이 없습니다' : ask.orig ? `겹치는 문서는 한 번만 · 원본 ${askN}건` : '현황판만 인쇄'}</span>
                    <button type="button" className="btn pri" onClick={startPrint}>인쇄 시작</button>
                    <button type="button" className="btn" onClick={() => setAsk(null)}>닫기</button>
                </div>}
                {pack && <p className="pask noprint" role="status">{cur ? `원본 ${pack.docs.length}건 불러오는 중 (${pack.step}/${pack.docs.length})` : '인쇄 창을 여는 중 — 창을 닫으면 원본 묶음이 치워집니다'}
                    <button type="button" className="btn" onClick={() => setPack(null)}>{cur ? '취소' : '묶음 치우기'}</button></p>}
                <div className="pbar noprint">
                    <div className="ctrl" role="group" aria-label="기간 단위">
                        {UNITS.map(([u, label]) => (
                            <button key={u} type="button" aria-pressed={u === p.unit} className={u === p.unit ? 'on' : ''}
                                onClick={() => go(periodOf(u, p.end < TODAY ? p.end : TODAY))}>{label}</button>
                        ))}
                    </div>
                    <div className="nav" role="group" aria-label="기간 이동">
                        <button type="button" className="arw" aria-label={`이전 ${W.unit}`} disabled={!hasBefore(p, src)} onClick={() => go(shiftPeriod(p, -1))}>◀</button>
                        <span className="pname num">
                            <span className="pn-size" aria-hidden="true">{SIZER[p.unit]}<span className="live">진행 중</span></span>
                            <span aria-live="polite">{p.label}<span className={`live${p.current ? '' : ' off'}`} aria-hidden={!p.current}>진행 중</span></span>
                        </span>
                        <button type="button" className="arw" aria-label={`다음 ${W.unit}`} disabled={!hasAfter(p)} onClick={() => go(shiftPeriod(p, 1))}>▶</button>
                    </div>
                    <button type="button" className="btn" disabled={p.current} onClick={() => go(periodOf(p.unit, TODAY))}>{W.now}</button>
                </div>
                <p className="finding">
                    <span className="period">
                        {range(p.start, data.cut)}{p.current ? ' (오늘까지)' : ''}{cmpNote ? ` · 비교: ${cmpNote}` : ''}
                    </span>
                    {empty ? <>이 기간 0건</> : top.length
                        ? <>{top.map(s => s.name).join('·')}{top.length > 1 ? ' 두 곳' : ''}에서 특채 {topCon}건({kpi.concession < 5 ? (topCon === kpi.concession ? `특채 ${kpi.concession}건 전부` : `특채 ${kpi.concession}건 중 ${topCon}건`) : `특채 ${kpi.concession}건 중 ${pct(topCon / kpi.concession)}%`}){dummy && topHoursN ? `, 생산부 공수 ${h1f(topHours)}시간` : ''}이 나왔습니다
                            {pen.length ? ` — ${pen.join('·')} 페널티 시행` : ''}{carNow.length ? `, 시정조치 요구서 ${carNow.join(', ')}` : ''}.</>
                        : <>이 기간 부적합 {kpi.total}건 가운데 특채는 없습니다.</>}
                </p>
            </div>

            {/* 뼈대는 기간과 상관없이 같다: 숫자 줄 → 추이(전체 폭) → 업체 → 진행 중 | 불량 유형 · 처리 방안 · 발생 구분 → 문서 목록 */}
            {/* 숫자 줄: 사슬 세 칸(특채 → 공수 → 비용) | 흐름 세 칸 */}
            <section className="kpis" aria-label="핵심 숫자">
                <div className="kpi-row">
                    {kpis.map((x, i) => (
                        <div key={x.k} className={`kpi${x.lead ? ' lead' : ''}${i === 3 ? ' grp' : ''}`}>
                            <span className="k-label">{x.chain && i > 0 && <span className="arrow" aria-hidden="true">→ </span>}{x.label}</span>
                            <span className="k-val num">{x.v == null ? <Dash /> : <>{x.v}<small>{x.u}</small></>}</span>
                            <span className="k-sub">{x.sub}</span>
                            {x.d}
                        </div>
                    ))}
                </div>
                {!dummy ? <div className="cover"><span className="cv-label">공수 기재율</span><p className="cv-text gap-row"><Gap>생산부 특채 공수는 아직 QMS 에 입력하는 곳이 없습니다{kpi.concession ? ` — 특채 ${kpi.concession}건의 공수가 현황판에 안 잡힙니다` : ''}.</Gap></p></div> :
                <div className="cover">
                    <span className="cv-label">공수 기재율</span>
                    <span className="cv-bar" role="img" aria-label={`특채 ${hc.of}건 중 ${hc.written}건 기재`}><span style={{ width: `${hc.of ? (hc.written / hc.of) * 100 : 0}%` }} /></span>
                    <span className="cv-num num">{hc.written}<small> / {hc.of}건</small></span>
                    <p className="cv-text">{empty ? '' : !hc.of ? '이 기간에는 특채가 없어 적을 공수가 없습니다.'
                        : hc.written === hc.of ? `특채 ${hc.of}건 모두 공수를 적었습니다.`
                        : !hc.written ? `특채 ${hc.of}건 중 공수를 적은 건이 없습니다.`
                        : <>특채 {hc.of}건 중 <b>{hc.written}건만</b> 생산부가 공수를 적었습니다. 나머지 {hc.of - hc.written}건의 공수는 위 {h1f(kpi.hours)}시간에 빠져 있습니다 — 적어야 보입니다.</>}</p>
                </div>}
            </section>

            <div className="row r-1">
                <Card title={p.unit === 'week' ? <>주별 부적합과 특채 · <span className="nw">{weekSpan}</span></> : `${p.year}년 월별 부적합과 특채`} className="trend" side={
                    <span className="legend">
                        <span><i className="sw sw-con" />특채</span>
                        <span><i className="sw sw-rest" />그 밖 처리</span>
                        {trend.some(b => b.prevTotal != null) && <span><i className="sw sw-prev" />전년 같은 달 부적합</span>}
                    </span>}>
                    <TrendChart trend={trend} unit={trend[0].unit} printing={printing} onPick={(b) => go(periodOf(b.unit, b.start))} />
                    <p className="foot muted">
                        <span className="noprint">{p.unit === 'year' ? '달을 누르면 월별로 넘어갑니다.' : '막대를 누르면 그 기간으로 이동합니다.'}</span>
                        {curB ? ` ${jo(curB.unit === 'week' ? '이번 주' : curB.label, '은', '는')} ${ymd(TODAY)}까지(진행 중).` : ''}
                        {trend.some(b => b.start > TODAY) ? ` ${trend.filter(b => b.start > TODAY).map(b => b.short).join('·')}은 아직 오지 않은 ${WORD[trend[0].unit].unit}입니다.` : ''}
                    </p>
                </Card>
            </div>

            {/* 주인공: 업체별 특채 → 생산부 공수 → 업체 조치 — 0건인 기간엔 한 줄 카드 */}
            {empty ? <Card title="업체별 특채와 조치" className="sup" side={<span className="muted">0건</span>} /> : <>
                <Card title="업체별 특채와 조치" className="sup" side={<span className="muted noprint">업체 이름을 누르면 아래 문서 목록이 그 업체로 걸러집니다</span>}>
                    {actions ? <div className="acts" role="group" aria-label="협력업체 조치">
                        <p className="acts-t"><b>협력업체 조치 · {actYear}</b><span>재평가 → 페널티 → 시정조치 요구서 순서로 걸립니다</span></p>
                        {[['재평가 대상', actions.reeval, '곳'], ['페널티 시행', actions.penalty, '곳'], ['시정조치 요구서 진행', actions.carOpen, '건'], ['시정조치 요구서 종결', actions.carClosed, '건']].map(([l, v, u]) => (
                            <div key={l} className="act"><span className="act-l">{l}</span><span className="act-v num">{v}<small>{u}</small></span></div>
                        ))}
                    </div> : <div className="acts one" role="group" aria-label="협력업체 조치">
                        <p className="acts-t"><b>협력업체 조치 · 이 기간</b><span>재평가 · 페널티 · 시정조치 요구서 회신 상태는 <Gap /></span></p>
                        <div className="act"><span className="act-l">시정조치 요구서 발행</span><span className="act-v num">{data.rows.filter(r => r.car).length}<small>건</small></span><span className="act-l muted">종결 때 「유」로 적은 문서</span></div>
                    </div>}
                    <table className="sup-table">
                        <thead>
                            <tr className="chain">
                                <th />
                                <th colSpan={5} className="g g1">특채 · 이 기간 <span aria-hidden="true">→</span></th>
                                <th colSpan={2} className="g">생산부 공수 · 비용 <span aria-hidden="true">→</span></th>
                                <th colSpan={3} className="g">{actions ? `업체 조치 · ${actions.year}년 누적` : '업체 조치 · 시정조치 요구서만 기록됨'}</th>
                            </tr>
                            <tr>
                                <th scope="col" className="l">업체</th>
                                <th scope="col" className="r">부적합</th>
                                <th scope="col" className="r">특채</th>
                                <th scope="col" className="r">특채율</th>
                                <th scope="col" className="l c-mini">{miniName}</th>
                                <th scope="col" className="l">주된 불량</th>
                                <th scope="col" className="r gs">공수</th>
                                <th scope="col" className="r">품질비용</th>
                                <th scope="col" className="l gs">재평가</th>
                                <th scope="col" className="l">페널티</th>
                                <th scope="col" className="l">시정조치 요구서</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sups.map((s, i) => {
                                const on = filter?.kind === '업체' && filter.value === s.name;
                                return (
                                    <tr key={s.name} className={`pick-tr${on ? ' on' : ''}`} onClick={() => pick('업체', s.name)}>
                                        <th scope="row" className="l name">
                                            <button type="button" className="link" aria-pressed={on} onClick={(e) => { e.stopPropagation(); pick('업체', s.name); }}><span className="rank num">{i + 1}</span>{s.name}</button>
                                        </th>
                                        <td className="r num">{s.total}<small>건</small></td>
                                        <td className="r num con">{s.concession}<small>건</small></td>
                                        <td className="r num"><span className="frac">{frac(s.concession, s.total)}</span></td>
                                        <td className="l c-mini"><Mini series={s.trend} labels={trendLabels} max={miniMax} name={s.name} /></td>
                                        <td className="l muted">{s.topDefect}</td>
                                        <td className="r num gs">{s.hoursN ? <>{h1f(s.hours)}<small>시간</small></> : <Dash title={dummy ? '공수를 적은 특채 없음' : '공수를 입력하는 곳 없음'} />}</td>
                                        <td className="r num">{s.costN ? <>{n(s.cost)}<small>원</small></> : <Dash title="비용 기재 없음" />}</td>
                                        {actions ? <>
                                            <td className="l gs"><Reeval on={s.reeval} /></td>
                                            <td className="l"><Penalty v={s.penalty} /></td>
                                            <td className="l"><Car v={s.car} /></td>
                                        </> : <>
                                            <td className="l gs"><Dash title="재평가를 입력하는 곳 없음" /></td>
                                            <td className="l"><Dash title="페널티를 입력하는 곳 없음" /></td>
                                            <td className="l">{carsOf(s.name).length ? <Pill kind="neu">{carsOf(s.name).join(', ')}</Pill> : <Dash title="시정조치 요구서 없음" />}</td>
                                        </>}
                                    </tr>
                                );
                            })}
                        </tbody>
                        <tfoot>
                            <tr>
                                <th scope="row" className="l">합계 {sups.length}곳</th>
                                <td className="r num">{supTotals.total}<small>건</small></td>
                                <td className="r num">{supTotals.concession}<small>건</small></td>
                                <td className="r num"><span className="frac">{frac(supTotals.concession, supTotals.total)}</span></td>
                                <td colSpan={2} className="l muted small">막대 1칸 = {p.unit === 'week' ? '1주' : '1개월'}, 가장 높은 칸 {miniMax}건</td>
                                <td className="r num gs">{dummy && hc.written ? <>{h1f(supTotals.hours)}<small>시간</small></> : <Dash title={dummy ? '공수를 적은 특채 없음' : '공수를 입력하는 곳 없음'} />}</td>
                                <td className="r num">{supTotals.costN ? <>{n(supTotals.cost)}<small>원</small></> : <Dash title="비용 기재 없음" />}</td>
                                <td colSpan={3} className="gs" />
                            </tr>
                        </tfoot>
                    </table>

                    {/* 좁은 폭: 업체마다 세 줄(특채 / 공수·비용 / 조치) */}
                    <ol className="sup-list">
                        {sups.map((s, i) => {
                            const on = filter?.kind === '업체' && filter.value === s.name;
                            return (
                                <li key={s.name}>
                                    <div className="sl-1">
                                        <button type="button" className="link name" aria-pressed={on} onClick={() => pick('업체', s.name)}><span className="rank num">{i + 1}</span>{s.name}</button>
                                        <span className="num"><b className="con">특채 {s.concession}건</b> <span className="muted">/ 부적합 {s.total}건</span></span>
                                    </div>
                                    <div className="sl-2">
                                        <span className="num">공수 {s.hoursN ? `${h1f(s.hours)}시간` : dummy ? '— (기재 없음)' : '— (입력하는 곳 없음)'} · 품질비용 {s.costN ? `${n(s.cost)}원` : '—'}</span>
                                        <span className="muted">주된 불량 {s.topDefect}</span>
                                        <Mini series={s.trend} labels={trendLabels} max={miniMax} name={s.name} />
                                    </div>
                                    {actions ? <div className="sl-3">
                                        <span>재평가 <Reeval on={s.reeval} /></span>
                                        <span><i className="arrow" aria-hidden="true">→</i>페널티 <Penalty v={s.penalty} /></span>
                                        <span><i className="arrow" aria-hidden="true">→</i>시정조치 요구서 <Car v={s.car} /></span>
                                    </div> : <div className="sl-3"><span>시정조치 요구서 {carsOf(s.name).length ? <Pill kind="neu">{carsOf(s.name).join(', ')}</Pill> : <Dash title="시정조치 요구서 없음" />}</span><span>재평가 · 페널티 <Gap>입력하는 곳 없음</Gap></span></div>}
                                </li>
                            );
                        })}
                        <li className="sl-total num">합계 {sups.length}곳 · 부적합 {supTotals.total}건 · 특채 {supTotals.concession}건 · 공수 {dummy && hc.written ? `${h1f(supTotals.hours)}시간` : '—'} · 품질비용 {supTotals.costN ? `${n(supTotals.cost)}원` : '—'}{actions ? ` · 조치는 ${actions.year}년 누적` : ''}</li>
                    </ol>
                </Card>
            </>}

            <div className={`row r-2-1${empty ? ' empty' : ''}`}>
                {openCard}
                <div className="stack">
                    <Card title="불량 유형 순위" className="defect" side={<span className="muted">{empty ? '' : '전체 '}{totalDef}건</span>}>
                        {!empty && <BarList rows={data.defects} total={totalDef} kind="불량 유형" filter={filter} onPick={pick} />}
                    </Card>
                    <Card title="처리 방안" side={<span className="muted">{kpi.total}건</span>}>
                        {!empty && <><div className="split" role="img" aria-label={data.dispositions.map(d => `${d.name} ${d.count}건`).join(', ')}>
                            {data.dispositions.filter(d => d.count).map(d => <span key={d.name} className={DISP_CLS[data.dispositions.indexOf(d)]} style={{ flexGrow: d.count }} />)}
                        </div>
                        <table className="ltab">
                            <tbody>
                                {data.dispositions.map((d, i) => {
                                    const on = filter?.kind === '처리 방안' && filter.value === d.name;
                                    return (
                                        <tr key={d.name}>
                                            <td className="l"><button type="button" className="link" aria-pressed={on} disabled={!d.count} onClick={() => pick('처리 방안', d.name)}><i className={`sw ${DISP_CLS[i]}`} />{d.name}</button></td>
                                            <td className="r num">{d.count}<small>건</small></td>
                                            <td className="r num muted">{kpi.total >= 5 ? `${pct(d.share)}%` : ''}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table></>}
                    </Card>
                    <Card title="발생 구분" side={<span className="muted">{kpi.total}건</span>}>
                        {!empty && <BarList rows={data.sources} total={kpi.total} kind="발생 구분" filter={filter} onPick={pick} />}
                    </Card>
                </div>
            </div>

            <Card title={`문서 목록 · ${p.label}`} className="docs" id="ncrd-docs" side={
                <span className="docs-side"><span className="muted">{docs.length}건</span>
                    <button type="button" className="btn noprint" onClick={() => downloadCsv(docs, `부적합현황_${fileLabel(p)}${filter ? `_${filter.value}` : ''}.csv`)}>엑셀로 받기</button></span>}>
                {filter && <p className="chip-row"><span className="chip">걸러 봄 · {filter.kind}: {filter.value}
                    <button type="button" className="chip-x noprint" aria-label={`${filter.kind} ${filter.value} 조건 해제`} onClick={() => setFilter(null)}>✕</button></span></p>}
                {/* 줄을 누르면 그 부적합 문서 상세(대장과 같은 열람 전용 창) — 더미는 열 문서가 없어 안 눌린다 */}
                {!docs.length ? filter && <p className="zero-line">조건에 맞는 문서가 없습니다.</p> : <div className="docs-wrap" tabIndex={0} role="region" aria-label="문서 목록 표 (좌우로 밀어 볼 수 있음)">
                    <table className="docs-table">
                        <thead><tr>{DOC_COLS.map(([h]) => <th key={h} scope="col" className={NUM_COL.has(h) ? 'r' : 'l'}>{h}</th>)}</tr></thead>
                        <tbody>
                            {shown.map(r => (
                                <tr key={r.id ?? r.ncr_no} className={dummy ? undefined : `go${r.void ? ' void' : ''}`} onClick={dummy ? undefined : () => setSelected(r.report)}>
                                    <td className="l num">{dummy ? r.ncr_no : <button type="button" className="link" onClick={(e) => { e.stopPropagation(); setSelected(r.report); }}>{r.ncr_no}</button>}</td>
                                    <td className="l num">{r.occur_date}{r.occur_guess && <small title="발생일이 비어 작성일로 셈"> 작성일</small>}</td>
                                    <td className="l">{r.supplier}</td>
                                    <td className="l">{r.item_name}</td>
                                    <td className="l">{NO_VALUE.has(r.defect) ? <Dash title="불량 유형 미기재" /> : r.defect}</td>
                                    <td className="l">{NO_VALUE.has(r.source) ? <Dash title="발견 장소 미기재" /> : r.source}</td>
                                    <td className={`l${r.disposition === '특채' ? ' con' : ''}`}>{r.disposition}</td>
                                    <td className="r num">{n(r.qty_defect)}</td>
                                    <td className="r num">{r.hours == null ? <Dash title={dummy ? '공수 기재 없음' : '공수를 입력하는 곳 없음'} /> : h1f(r.hours)}</td>
                                    <td className="r num">{r.cost_total == null ? <Dash title="비용 기재 없음" /> : n(r.cost_total)}</td>
                                    <td className="l muted">{statusText(r)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>}
                {docs.length > DOC_LIMIT && !all && <button type="button" className="btn more noprint" onClick={() => setAll(true)}>전체 {docs.length}건 펼치기</button>}
                {docs.length > DOC_LIMIT && !all && <p className="foot muted print-only">앞 {DOC_LIMIT}건만 인쇄됨 · 전체 {docs.length}건</p>}
            </Card>
        </div>
        {selected && <NCRDetail report={selected} user={user} readOnly onClose={() => setSelected(null)} />}
        {pack && createPortal(
            <div className="ncrb">
                <style>{EMBED_CSS}</style>
                <section className="ncrb-list">
                    <h2>원본 목록 · {p.label}</h2>
                    <p>원본 {pack.docs.length}건 · 묶음이 겹치는 문서는 원본을 한 번만 붙였습니다 · 무효 문서는 넣지 않았습니다{p.current ? '' : ` · 「진행 중이던 문서」 = ${ymd(bundles.end)}까지 안 끝났던 문서(그 뒤 종결된 것은 상태 칸에 표시)`}</p>
                    {BUNDLES.filter(([k]) => pack.opt[k]).map(([k, name]) => (
                        <div key={k} className="ncrb-g">
                            <h3>{k === 'open' && !p.current ? `${ymd(bundles.end)}에 진행 중이던 문서` : name} <span>{bundles[k].length}건</span></h3>
                            {bundles[k].length ? <table>
                                <thead><tr><th>번호</th><th>발생일</th><th>업체</th><th>품명</th><th>처리 방안</th><th>오늘({ymd(TODAY)}) 상태</th><th>원본</th></tr></thead>
                                <tbody>{bundles[k].map(r => {
                                    const inf = pack.info[r.id];
                                    return (<tr key={r.id}><td>{r.ncr_no}</td><td>{r.occur_date}</td><td>{r.supplier}</td><td>{r.item_name}</td><td>{r.disposition}</td><td>{statusText(r)}{k === 'open' && r.status === '종결' && r.done_date ? ` (${ymd(r.done_date)}에 끝남)` : ''}</td>
                                        <td>{inf?.err ? inf.err : `${order.get(r.id)}번째`}</td></tr>);
                                })}</tbody>
                            </table> : <p>없음</p>}
                        </div>
                    ))}
                </section>
                {pack.docs.map(({ row }) => {
                    const inf = pack.info[row.id];
                    if (!inf || inf.err === '열람 권한 없음') return null;
                    return (
                        <section key={row.id} className="ncrb-doc">
                            {inf.err ? <p className="ncrb-fail">{row.ncr_no} 원본을 불러오지 못했습니다</p>
                                : <NCRPrint embed report={row.report} history={real.hist.get(String(row.id)) || []} attachments={inf.atts} onClose={() => {}} onReady={() => ready(row.id)} />}
                        </section>
                    );
                })}
            </div>, document.body)}
    </>);
}
