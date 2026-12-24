/* 부적합(NCR) 작성 · 문서 상세 화면 모양 — ncrSkin.js(S, 대장 · 현황판)와 같은 결. 버튼 · 카드 · 배지는 S 값을 그대로 쓴다.
   색: 글 #0f172a · 흐린 글 #475569 · 테두리 #cbd5e1 · 조작부 테두리 #475569 · 강조 #0369a1 · 위험 #be123c(현황판 --negative) */
import { S } from './ncrSkin';

const pill = 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap';
const btnBase = 'h-9 px-3.5 text-[13px] font-medium rounded-none border flex items-center whitespace-nowrap shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0369a1] disabled:opacity-40 disabled:cursor-not-allowed';
const fill = 'bg-[#0f172a] border-[#0f172a] text-white hover:bg-[#1e293b] hover:border-[#1e293b]';   // S.segBtn 켜짐 색
const danger = 'bg-[#be123c] border-[#be123c] text-white hover:bg-[#9f1239] hover:border-[#9f1239]';
const field = 'px-3 py-[7px] leading-5 border rounded-none text-sm text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 disabled:bg-[#e2e8f0] disabled:text-[#94a3b8] disabled:cursor-not-allowed';
const dis = 'disabled:opacity-40 disabled:cursor-not-allowed';

export const F = {
    page: S.page,
    title: S.title,
    titleIcon: S.titleIcon,
    // 구역 카드 = S.card 의 바탕 · 테두리 · 반지름(표용 여백 · 밀림은 뺌)
    card: 'bg-white rounded-none border border-[#0f172a]',
    cardPad: 'bg-white rounded-none border border-[#0f172a] p-4 sm:p-5',
    sub: 'rounded-none border border-[#cbd5e1] bg-white',                  // 카드 안 작은 묶음
    subPad: 'rounded-none border border-[#cbd5e1] bg-white p-3',
    raised: 'rounded-none border border-[#cbd5e1] bg-[#f1f5f9]',           // 결재 패널 · 묶음 바탕
    secHead: 'text-sm font-semibold text-[#0f172a]',
    secHeadSm: 'text-xs font-semibold text-[#0f172a]',
    secIcon: 'w-4 h-4 text-[#475569]',
    rule: 'border-[#cbd5e1]',
    // 칸 이름 / 값
    label: 'block text-xs text-[#475569] mb-1.5',
    k: 'text-xs text-[#475569] mb-0.5',
    v: 'text-sm text-[#0f172a] [overflow-wrap:anywhere]',
    req: 'text-[#be123c]',
    opt: 'text-[#475569] font-normal',
    help: 'text-xs text-[#475569]',
    errText: 'text-xs text-[#be123c]',
    warnText: 'text-xs text-[#b45309]',
    num: 'tabular-nums whitespace-nowrap',
    docNo: 'tabular-nums font-semibold text-[#0f172a] whitespace-nowrap',
    // 입력칸 한 벌 — 높이 36 · 테두리 #475569 · 초점(키보드 Tab 포함) 강조 테두리 · 꺼짐 회색 (textarea 도 같은 값, 높이는 rows 로)
    input: `w-full ${field} border-[#475569] bg-white focus:border-[#0369a1] focus:ring-[#0369a1]/20`,
    inputBase: `${field} border-[#475569] bg-white focus:border-[#0369a1] focus:ring-[#0369a1]/20`,   // 폭을 따로 줄 때
    inputErrBase: `${field} border-[#be123c] bg-[#ffe4e6] focus:border-[#be123c] focus:ring-[#be123c]/20`,
    check: 'w-4 h-4 accent-[#0f172a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0369a1]',
    // 버튼 — 기본은 S.btn(흰 바탕 테두리). 화면에서 가장 중요한 동작 하나만 검정 채움(현황판 「인쇄 시작」)
    btn: `${S.btn} ${dis}`,
    // S.btn 과 같은 크기 · 모양에 색만 바꾼 것(S.btn 의 흰 바탕 · 검정 글과 겹치면 어느 쪽이 이길지 몰라 바탕 틀(btnP)에서 만든다)
    btnPrimary: `${btnBase} ${fill}`,
    btnDanger: `${btnBase} bg-white text-[#be123c] border-[#e11d48] hover:bg-[#ffe4e6]`,
    btnSm: `inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-none border border-[#0f172a] bg-white text-[#0f172a] hover:bg-[#e2e8f0] cursor-pointer whitespace-nowrap focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0369a1] ${dis}`,
    link: 'text-xs font-medium text-[#0369a1] hover:underline',
    fileLink: 'text-xs text-[#0369a1] hover:underline truncate',
    iconBtn: 'p-1.5 rounded-none text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0369a1]',
    rmBtn: 'absolute top-1.5 right-1.5 p-1 rounded-none bg-white/95 border border-[#475569] text-[#475569] hover:text-[#be123c] hover:border-[#e11d48]',
    // 결재 패널 확정 버튼 바탕(Panel 의 color) — 보통 = 검정 · 되돌리기/무효 = 빨강
    fill, danger,
    btnP: btnBase,
    // 알림 띠
    alert: S.alert,
    ok: 'px-3 py-2 text-sm rounded-none bg-[#d1fae5] border border-[#059669] text-[#047857]',
    warn: 'px-3 py-2 text-sm rounded-none bg-[#fef3c7] border border-[#f59e0b] text-[#b45309]',
    info: 'px-3 py-2 text-sm rounded-none bg-[#f1f5f9] border border-[#cbd5e1] text-[#334155]',
    // 배지 = S.pill* (현황판 .pill)
    pillNeu: S.pillNeu,
    pillNeg: S.pillNeg,
    pillPos: `${pill} bg-[#d1fae5] text-[#047857] shadow-[inset_2px_0_0_#059669]`,
    pillWarn: `${pill} bg-[#fef3c7] text-[#b45309] shadow-[inset_2px_0_0_#f59e0b]`,
    pillHue: `${pill} bg-[#e0f2fe] text-[#0369a1] shadow-[inset_2px_0_0_#0369a1]`,   // 특채 · 기술문의 표시(S.hue 색)
    pillMuted: `${pill} bg-[#e2e8f0] text-[#475569]`,
    // 결재 이력 점
    dot: 'bg-[#94a3b8]', dotPos: 'bg-[#047857]', dotNeg: 'bg-[#be123c]', dotKey: 'bg-[#0f172a]',
    // 첨부 칸
    thumb: 'w-full aspect-[4/3] object-cover rounded-none border border-[#cbd5e1] bg-[#f1f5f9]',
    fileBox: 'w-full aspect-[4/3] flex flex-col items-center justify-center gap-1.5 rounded-none border border-[#cbd5e1] bg-[#f1f5f9] px-2',
    fileName: 'text-[11px] text-[#475569] truncate max-w-full',
    drop: 'flex flex-col items-center justify-center aspect-[4/3] rounded-none border border-dashed border-[#475569] text-[#475569] text-xs cursor-pointer hover:border-[#0369a1] hover:text-[#0369a1] bg-[#f1f5f9]',
    // 대화창(확인창 · 상세)
    scrim: 'fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/40 p-2 sm:p-4',
    dialog: 'bg-white rounded-none border border-[#0f172a] w-full max-h-[88vh] overflow-y-auto text-[#0f172a] break-keep',
};
