import { useEffect, useState } from 'react';

/* 표 머리칸 경계를 끌어 칸 폭 조절(부적합 대장·결재함). 손잡이 모양은 과거 조회(NCRLegacy)와 같다.
   w = null 이면 한 번도 안 끈 상태 → colgroup 없이 원래 % 배치 그대로.
   경계를 오른쪽으로 끌면 그 칸이 넓어지고 오른쪽 칸들이 여유만큼 나눠 줄어든다(왼쪽으로 끌면 반대). 합계는 늘 100%
   → 표가 카드 밖으로 안 나간다.
   글자가 잘리지 않게: ① 어느 칸도 원래 폭의 85% 아래로 안 줄고 ② 한 줄로 쓰는 칸(날짜·작성자 등)은 지금 보이는 글자 폭 아래로 안 준다
   ③ 폭은 창 폭(50px 단위)별로 따로 기억한다 — 큰 모니터에서 맞춘 비율이 작은 화면에서 글자를 자르지 않게.
      창 크기를 바꾸면(반 화면 맞추기·모니터 옮기기) 그 창 폭의 기억으로 바로 갈아탄다(없으면 원래 배치). */
const FLOOR = 0.85;

export default function useColWidths(name, colsClass) {
    const def = colsClass.match(/[\d.]+(?=%)/g).map(Number);   // 원래 폭(%) — ncrSkin 의 w-[..%] 한 곳에서만 읽는다
    const n = def.length;
    const valid = (s) => Array.isArray(s) && s.length === n && s.every(v => Number.isFinite(v) && v >= 2)
        && Math.abs(s.reduce((a, b) => a + b, 0) - 100) < 1;   // 깨진 저장값은 버린다(화면이 무너지지 않게)
    // 표 모양이 달라지는 창 폭은 구간 경계로 둔다 — 1440(글자 크기·칸 여백·표 최소 폭), 1024(옆 메뉴가 생겨 카드 폭이 바뀜)
    const bucket = () => (window.innerWidth < 1024 ? 'm' : Math.floor((window.innerWidth - 1440) / 50));
    const load = (bk) => {
        try { const s = JSON.parse(localStorage.getItem(`${name}:${bk}`)); if (valid(s)) return s; } catch { /* 저장소 막힘 → 원래 배치 */ }
        return null;
    };
    const [st, setSt] = useState(() => { const bk = bucket(); return { bk, w: load(bk) }; });
    useEffect(() => {
        const on = () => setSt(p => { const bk = bucket(); return bk === p.bk ? p : { bk, w: load(bk) }; });
        window.addEventListener('resize', on);
        return () => window.removeEventListener('resize', on);
    }, []);   // eslint-disable-line react-hooks/exhaustive-deps — name·원래 폭은 화면이 떠 있는 동안 안 바뀐다
    const { w } = st, key = `${name}:${st.bk}`;
    const setW = (v) => setSt(p => ({ ...p, w: v }));
    const drag = (i) => (e) => {
        e.preventDefault(); e.stopPropagation();
        // 지금 화면의 칸 폭(px)에서 출발 — 누르기만 하고 안 끌면 아무것도 안 바뀐다
        const px = [...e.currentTarget.closest('tr').children].map(th => th.getBoundingClientRect().width);
        const total = px.reduce((a, b) => a + b, 0), x0 = e.clientX;
        // 한 줄로 쓰는 칸에 지금 들어 있는 글자 폭(여유 5%) — 그 아래로는 안 줄인다
        const oneLine = window.innerWidth >= 1360;   // 한 줄 배치(ncrSkin tdLine) — 칸은 글자 폭(「…」 칸은 48px)까지 줄일 수 있다
        const need = px.map(() => 0), range = document.createRange();
        for (const tr of e.currentTarget.closest('table').tBodies[0].rows) {
            if (tr.cells.length === n) [...tr.cells].forEach((td, j) => {
                const cs = getComputedStyle(td);
                if (cs.textOverflow === 'ellipsis' || (!oneLine && cs.whiteSpace !== 'nowrap')) return;
                range.selectNodeContents(td);
                need[j] = Math.max(need[j], (range.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) * 1.05);
            });
        }
        const slack = px.map((p, j) => Math.max(0, p - Math.max(oneLine ? 48 : def[j] * FLOOR / 100 * total, need[j])));   // 칸마다 더 줄일 수 있는 여유
        const right = (a) => a.slice(i + 1).reduce((s, v) => s + v, 0);
        const move = (ev) => {
            const d = Math.max(-slack[i], Math.min(right(slack), ev.clientX - x0));
            const give = d > 0 ? slack : px, sum = right(give) || 1;   // 넓힐 땐 여유 비율로 받아 오고, 좁힐 땐 폭 비율로 나눠 준다
            const v = px.map((p, j) => Math.round((p + (j === i ? d : j > i ? -d * give[j] / sum : 0)) / total * 10000) / 100);
            try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 기억 못 해도 화면은 그대로 */ }
            setW(v);
        };
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    };
    const reset = (e) => {
        e.preventDefault(); e.stopPropagation();
        try { localStorage.removeItem(key); } catch { /* 무시 */ }
        setW(null);
    };
    return {
        // 끈 뒤에는 글자가 옆 칸 글자 위로 겹치지 않게 칸 밖은 가린다 — 쪽을 넘겨 더 긴 글자가 나왔을 때의 안전장치
        // (말줄임 「…」은 안 쓴다: 원래부터 안쪽 여백까지 닿던 글자(1440 폭 작성자)가 끌기만 해도 「품질…」로 바뀌어서)
        cls: (base) => (w ? `${base} [&_td]:overflow-hidden [&_th]:overflow-hidden` : base),
        cols: w ? '' : colsClass,   // 끈 뒤에는 원래 % 폭 클래스를 뺀다(크롬은 col 폭과 th 폭 중 큰 쪽을 써서 좁히기가 안 먹는다)
        colgroup: w && <colgroup>{w.map((p, i) => <col key={i} style={{ width: `${p}%` }} />)}</colgroup>,
        handle: (i) => i < n - 1 && (   // 마지막 칸 오른쪽은 표 끝이라 손잡이 없음
            <span onPointerDown={drag(i)} onDoubleClick={reset} onClick={e => e.stopPropagation()} title="끌어서 너비 조절 · 두 번 누르면 원래대로"
                className="absolute right-0 top-1.5 bottom-1.5 w-2 cursor-col-resize border-r border-[#cbd5e1] hover:bg-[#0369a1]/20 hover:border-[#0369a1] touch-none" />
        ),
    };
}
