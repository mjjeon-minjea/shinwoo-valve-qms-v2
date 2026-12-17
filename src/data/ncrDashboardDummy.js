/* 부적합 관리 대시보드 — 더미 데이터 (시안용 · 실제 실적 아님 · 업체 이름도 가상)
   실제 연결 때: NCR_ROWS 자리에 /ncr_reports 행을 넣으면 summarize()는 그대로 쓸 수 있다.
   칸 이름은 실제 표와 같다(ncr_no · occur_date · supplier · item_name · disposition · status · cost_total).
   hours(생산부 특채 공수) · defect · source 는 대시보드용으로 새로 필요한 칸이다. */
import { statusLabel } from '../lib/ncrFlow.js';

export const DUMMY_NOTICE = '더미 데이터 · 실제 실적이 아닙니다';
export const TODAY = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });   // 오늘(서울)
const DUMMY_DAY = '2026-11-26';   // 더미는 이 날 기준으로 만든 고정 자료
export const STAGES = ['회람중', '종합검토', '특채승인 대기', '최종승인 대기', '처리중', '종결승인 대기'];
export const DISPOSITIONS = ['특채', '재작업', '불채용(반송)', '폐기'];

const SUPPLIERS = [   // [이름, 비중, 불량 유형 비중]
    ['A주물', 34, { '기공': 6, '치수 불량': 2, '외관(찍힘·흠)': 2 }],
    ['H주조', 16, { '기공': 5, '재질·경도': 2, '치수 불량': 2 }],
    ['B정밀', 14, { '치수 불량': 5, '나사 불량': 3, '가공 누락': 2 }],
    ['F가공', 12, { '가공 누락': 4, '치수 불량': 4, '나사 불량': 2 }],
    ['C금속', 10, { '치수 불량': 3, '외관(찍힘·흠)': 3, '재질·경도': 2 }],
    ['E도장', 9, { '도장 불량': 8, '외관(찍힘·흠)': 2 }],
    ['D단조', 7, { '재질·경도': 4, '치수 불량': 3 }],
    ['G고무', 6, { '치수 불량': 4, '외관(찍힘·흠)': 3 }],
];
const ITEMS = ['BODY', 'COVER', 'DISC', 'STEM', 'SEAT RING', 'SPRING CASE', 'BONNET', 'FLANGE'];
const DEPTS = ['생산부', '생산관리부', '자재부', '응용기술팀', '품질보증부'];
const PER_MONTH = { 2024: [7, 9, 6, 8, 10, 7, 8, 9, 6, 9, 8, 7], 2025: [9, 7, 8, 10, 6, 8, 9, 7, 11, 8, 7, 9], 2026: [8, 6, 9, 7, 8, 6, 7, 5, 8, 6, 5] };

/* 고정 씨앗 난수 — 새로 고쳐도 같은 숫자가 나온다 */
let seed = 20261126;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const p of pairs) { r -= p[1]; if (r < 0) return p[0]; } return pairs[0][0]; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const pad = (n, w = 2) => String(n).padStart(w, '0');

const makeRows = () => {
    const rows = [];
    for (const year of [2025, 2026, 2024]) {   // 2024는 뒤에 만든다 — 앞 두 해의 난수 순서(= 숫자)가 그대로 남게
        let seq = 0;
        PER_MONTH[year].forEach((count, mi) => {
            const lastDay = year === 2026 && mi === 10 ? 25 : 28;
            const days = Array.from({ length: count }, () => int(1, lastDay)).sort((a, b) => a - b);
            for (const day of days) {
                const supName = pick(SUPPLIERS), sup = SUPPLIERS.find(s => s[0] === supName);
                const defect = pick(Object.entries(sup[2]));
                const disposition = pick(defect === '기공' ? [['특채', 62], ['재작업', 8], ['불채용(반송)', 14], ['폐기', 16]]
                    : defect === '도장 불량' ? [['특채', 40], ['재작업', 45], ['불채용(반송)', 15]]
                        : [['특채', 62], ['재작업', 16], ['불채용(반송)', 17], ['폐기', 5]]);
                const occur = `${year}-${pad(mi + 1)}-${pad(day)}`;
                const age = daysBetween(occur, DUMMY_DAY);
                const open = year === 2026 && (age <= 21 || (age <= 80 && rnd() < 0.35));
                const concession = disposition === '특채';
                /* 공수는 생산부가 품질비용 칸에 적은 건만 잡힌다 — 「적어야 보인다」 */
                const wrote = concession && rnd() < (year === 2026 ? 0.74 : 0.42);
                const hours = wrote ? int(4, 32) / 2 : null;
                const cost = open && rnd() < 0.6 ? null
                    : concession ? (hours != null ? hours * 28000 + int(0, 6) * 10000 : null)
                        : disposition === '재작업' ? int(6, 40) * 10000
                            : disposition === '폐기' ? int(15, 120) * 10000 : int(0, 8) * 10000;
                const qtyTotal = int(2, 40) * 10;
                rows.push({
                    ncr_no: `${String(year).slice(2)}-${pad(++seq, 3)}`, occur_date: occur, supplier: sup[0], item_name: pick(ITEMS.map(i => [i, 1])),
                    defect, source: pick([['인수검사', 62], ['공정검사', 28], ['최종검사', 10]]), disposition,
                    qty_total: qtyTotal, qty_defect: Math.max(1, Math.round(qtyTotal * int(2, 40) / 100)),
                    hours, cost_total: cost,
                    status: open ? '진행' : '종결',
                    stage_days: open ? Math.min(age, int(1, 26)) : null,       // 지금 단계에 머문 날수
                    stage_dept: open ? pick(DEPTS.map(d => [d, 1])) : null,     // 지금 차례인 부서
                    lead_days: open ? null : int(4, 27),                        // 발생 → 종결
                });
            }
        });
    }
    /* 진행 중 문서는 단계를 정해진 순서로 나눠 준다(단계마다 골고루 보이게). 특채승인 대기는 특채 건만 */
    const cycle = ['회람중', '처리중', '특채승인 대기', '회람중', '종합검토', '최종승인 대기', '처리중', '종결승인 대기'];
    rows.filter(r => r.status === '진행').forEach((r, i) => {
        const st = cycle[i % cycle.length];
        r.status = st === '특채승인 대기' && r.disposition !== '특채' ? '회람중' : st;
    });
    return rows;
};
export const NCR_ROWS = makeRows();
/* 현황판이 세는 문서 묶음 — 더미든 실제든 같은 행 모양(rows). 무효 문서(void)는 건수에서 뺀다 */
export const sourceOf = (rows, dummy = false) => ({
    rows, dummy, live: rows.filter(r => !r.void),
    first: rows.reduce((a, r) => (r.occur_date < a ? r.occur_date : a), TODAY),
});
export const DUMMY = sourceOf(NCR_ROWS, true);

const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);
const countBy = (arr, key, names) => {
    const m = new Map((names || []).map(n => [n, 0]));
    for (const x of arr) m.set(x[key], (m.get(x[key]) || 0) + 1);
    return [...m].map(([name, count]) => ({ name, count, share: arr.length ? count / arr.length : 0 }));
};
const kpiOf = (rows) => {
    const con = rows.filter(r => r.disposition === '특채');
    const closed = rows.filter(r => r.lead_days != null);
    return {
        total: rows.length, concession: con.length, concessionRate: rows.length ? con.length / rows.length : 0,
        hours: sum(con, r => r.hours), hoursWritten: con.filter(r => r.hours != null).length,   // 특채 중 공수를 적은 건수
        cost: sum(rows, r => r.cost_total), costN: rows.filter(r => r.cost_total != null).length, open: rows.filter(r => r.status !== '종결').length,
        avgLeadDays: closed.length ? sum(closed, r => r.lead_days) / closed.length : null,
    };
};


/* ── 기간 — 날짜는 'YYYY-MM-DD' 글자로 다루고 계산만 UTC로(시간대에 따라 하루 밀리지 않게) ── */
const D = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const S = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (s, k) => S(D(s) + k * 86400000);
const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
export const UNITS = [['week', '주차별'], ['month', '월별'], ['year', '연도별']];

/* 그 날짜가 든 기간. 주 = 월~일, 그 주 화요일이 속한 달의 N주차(주간업무보고와 같은 규칙) */
export const periodOf = (unit, date) => {
    const y = +date.slice(0, 4), m = +date.slice(5, 7);
    let p;
    if (unit === 'year') p = { start: `${y}-01-01`, end: `${y}-12-31`, label: `${y}년`, short: `${y}년`, year: y };
    else if (unit === 'month') p = { start: `${y}-${pad(m)}-01`, end: S(Date.UTC(y, m, 0)), label: `${y}년 ${m}월`, short: `${m}월`, year: y, month: m };
    else {
        const start = addDays(date, -((new Date(D(date)).getUTCDay() + 6) % 7)), end = addDays(start, 6), tue = addDays(start, 1);
        const ty = +tue.slice(0, 4), tm = +tue.slice(5, 7), nth = Math.ceil(+tue.slice(8, 10) / 7);
        p = { start, end, label: `${ty}년 ${tm}월 ${nth}주차 (${md(start)}~${md(end)})`, short: md(start), year: ty, month: tm, nth };
    }
    return { unit, ...p, current: p.start <= TODAY && TODAY <= p.end };
};
export const shiftPeriod = (p, dir) => periodOf(p.unit, dir < 0 ? addDays(p.start, -1) : addDays(p.end, 1));
export const hasBefore = (p, src = DUMMY) => p.start > src.first;    // ◀ 는 자료가 있는 첫 기간에서 멈춘다
export const hasAfter = (p) => !p.current && p.end < TODAY;   // ▶ 는 오늘이 든 기간에서 멈춘다

/* 전년 같은 기간 — 주는 「작년 같은 달 같은 N주차」(그런 주가 없으면 null) */
const yoyOf = (p) => {
    if (p.unit !== 'week') return periodOf(p.unit, `${p.year - 1}${p.start.slice(4)}`);
    const d1 = `${p.year - 1}-${pad(p.month)}-01`, firstTue = addDays(d1, (8 - new Date(D(d1)).getUTCDay()) % 7);
    const tue = addDays(firstTue, 7 * (p.nth - 1));
    return +tue.slice(5, 7) === p.month ? periodOf('week', tue) : null;
};
/* 진행 중인 기간과 비교할 땐 비교 기간도 같은 날수까지만 자른다(11/1~26 ↔ 10/1~26) */
const endFor = (p, src) => {
    if (!src.current) return p.end;
    const e = addDays(p.start, Math.round((D(TODAY) - D(src.start)) / 86400000));
    return e < p.end ? e : p.end;
};
const within = (src, start, end) => src.live.filter(r => r.occur_date >= start && r.occur_date <= end);
const closeDate = (r) => addDays(r.occur_date, r.lead_days);

const supplierRows = (rows) => countBy(rows, 'supplier').map(s => {
    const mine = rows.filter(r => r.supplier === s.name), mineCon = mine.filter(r => r.disposition === '특채');
    return {
        name: s.name, total: mine.length, concession: mineCon.length, rate: mineCon.length / mine.length,
        hours: sum(mineCon, r => r.hours), cost: sum(mine, r => r.cost_total),
        hoursN: mineCon.filter(r => r.hours != null).length, costN: mine.filter(r => r.cost_total != null).length,   // 적은 건수 — 0 이면 「—」(0 과 구별)
        topDefect: countBy(mine, 'defect').sort((a, b) => b.count - a.count)[0].name,
    };
}).sort((a, b) => b.concession - a.concession || b.total - a.total);

/* 협력업체 조치는 연도 누적으로만 뜻이 있다 — 그 해 1/1 ~ 연말(올해는 오늘)까지로 순위를 매긴다.
   협력업체 관리 절차(QAP-550-01): 재평가(5.3) → 페널티(5.3.4) → 시정조치 요구서(5.4.4). 기준값은 더미 */
const actionsOf = (year, src) => {
    const end = `${year}-12-31` < TODAY ? `${year}-12-31` : TODAY;
    const list = supplierRows(within(src, `${year}-01-01`, end)).map((s, i) => ({
        name: s.name, concession: s.concession,
        reeval: s.concession >= 4,
        penalty: i < 2 ? '시행' : i === 2 ? '검토 중' : '—',
        car: i === 0 ? '회신 대기' : i === 1 ? '종결' : i === 2 ? '발송 예정' : '—',
    }));
    return {
        year, end, byName: Object.fromEntries(list.map(s => [s.name, s])),
        reeval: list.filter(s => s.reeval).length, penalty: list.filter(s => s.penalty === '시행').length,
        carOpen: list.filter(s => s.car === '회신 대기' || s.car === '발송 예정').length, carClosed: list.filter(s => s.car === '종결').length,
    };
};

/* 추이 막대: 주 = 13주 「쪽」(오늘 주에서 13주씩 끊은 묶음 — 고른 주가 든 쪽, 막대는 그대로 두고 강조만 옮긴다)
   · 월 · 연 = 그 해 1~12월(연도 비교는 핵심 숫자의 「전년 대비」가 한다) */
export const weekPage = (p) => {
    const now = periodOf('week', TODAY), back = Math.max(0, Math.round((D(now.start) - D(p.start)) / (7 * 86400000)));
    const last = periodOf('week', addDays(now.start, -7 * 13 * Math.floor(back / 13)));
    const out = [last];
    while (out.length < 13) out.unshift(shiftPeriod(out[0], -1));
    return out;
};
const trendPeriods = (p, src) => {
    if (p.unit !== 'week') return Array.from({ length: 12 }, (_, i) => periodOf('month', `${p.year}-${pad(i + 1)}-01`));
    return weekPage(p);
};

/* 기간 하나의 요약 — 연 · 월 · 주 모두 이 함수 하나로 센다. period = periodOf(...) 의 결과 */
export const summarize = (period, src = DUMMY) => {
    const p = period, cut = p.current ? TODAY : p.end;
    const rows = within(src, p.start, cut);
    const cmp = (q) => (q && q.end >= src.first ? { period: q, end: endFor(q, p), kpi: kpiOf(within(src, q.start, endFor(q, p))) } : null);
    const prev = cmp(shiftPeriod(p, -1));
    const yoy = p.unit === 'year' ? null : cmp(yoyOf(p));     // 연 단위는 직전 기간이 곧 전년이라 한 번만

    const trend = trendPeriods(p, src).map(b => {
        const bRows = within(src, b.start, b.current ? TODAY : b.end), y = b.unit === 'month' ? yoyOf(b) : null;
        return {
            ...b, selected: b.unit === p.unit && b.start === p.start, out: b.start > TODAY || b.end < src.first,
            total: bRows.length, concession: bRows.filter(r => r.disposition === '특채').length, rows: bRows,
            prevTotal: y && y.end >= src.first ? within(src, y.start, endFor(y, b)).length : null,
        };
    });
    const acts = src.dummy ? actionsOf(p.year, src) : null;   // 실제 문서엔 재평가 · 페널티를 적는 칸이 없다
    const suppliers = supplierRows(rows).map(s => ({
        ...s, ...acts?.byName[s.name], name: s.name, concession: s.concession,
        trend: trend.map(b => (b.out ? null : b.rows.filter(r => r.supplier === s.name && r.disposition === '특채').length)),
    }));
    const con = rows.filter(r => r.disposition === '특채');
    const closedEnd = cut < TODAY ? cut : TODAY;
    return {
        period: p, cut, rows,
        kpi: { ...kpiOf(rows), closed: src.live.filter(r => r.lead_days != null && closeDate(r) >= p.start && closeDate(r) <= closedEnd).length },
        prev, yoy,
        trend: trend.map(({ rows: _, ...b }) => b),
        suppliers,
        dispositions: countBy(rows, 'disposition', src.dummy ? DISPOSITIONS : [...DISPOSITIONS, '확정 전']),
        defects: countBy(rows, 'defect').sort((a, b) => b.count - a.count),
        sources: src.dummy ? countBy(rows, 'source', ['인수검사', '공정검사', '최종검사']) : countBy(rows, 'source').sort((a, b) => b.count - a.count),
        actions: acts,
        hoursCoverage: { written: con.filter(r => r.hours != null).length, of: con.length },
    };
};

/* 지금 진행 중인 문서 — 기간과 상관없이 오늘 기준 */
export const openNow = (src = DUMMY, stages = STAGES) => {
    const openRows = src.live.filter(r => r.status !== '종결');
    return {
        total: openRows.length,
        stages: stages.map(key => ({ key, label: statusLabel(key), count: openRows.filter(r => r.status === key).length })),
        stuck: [...openRows].sort((a, b) => b.stage_days - a.stage_days).slice(0, 20)   /* 화면은 6줄 + 카드에 남는 자리만큼(현황판 more) */
            .map(r => ({ ncr_no: r.ncr_no, supplier: r.supplier, item_name: r.item_name, disposition: r.disposition, stage: statusLabel(r.status), dept: r.stage_dept, days: r.stage_days })),
    };
};
export const statusText = (r) => (r.status === '종결' ? '종결' : statusLabel(r.status));
