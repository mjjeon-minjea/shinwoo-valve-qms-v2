/* 부적합(NCR) 작성 · 문서 상세 화면 모양 — ncrSkin.js(S, 대장 · 현황판)와 같은 결. 버튼 · 카드 · 배지는 S 값을 그대로 쓴다.
   색: 글 #0a0a0a · 흐린 글 #636363 · 테두리 #e6e6e6 · 조작부 테두리 #d4d4d4 · 강조 #1d5fbf · 위험 #c4242a(현황판 --negative) */
import { S } from './ncrSkin';

const pill = 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap';
const btnBase = 'h-8 px-3.5 text-sm font-medium rounded-[6px] border flex items-center whitespace-nowrap shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d5fbf] disabled:opacity-40 disabled:cursor-not-allowed';
const fill = 'bg-[#1d1f20] border-[#1d1f20] text-white hover:bg-[#3a3c3e] hover:border-[#3a3c3e]';   // S.segBtn 켜짐 색
const danger = 'bg-[#c4242a] border-[#c4242a] text-white hover:bg-[#a81e23] hover:border-[#a81e23]';
const field = 'px-3 py-[7px] leading-5 border rounded-[6px] text-sm text-[#0a0a0a] placeholder:text-[#9a9a9a] focus:outline-none focus:ring-2 disabled:bg-[#f5f5f5] disabled:text-[#9a9a9a] disabled:cursor-not-allowed';
const dis = 'disabled:opacity-40 disabled:cursor-not-allowed';

export const F = {
    page: S.page,
    title: S.title,
    titleIcon: S.titleIcon,
    // 구역 카드 = S.card 의 바탕 · 테두리 · 반지름(표용 여백 · 밀림은 뺌)
    card: 'bg-white rounded-[8px] border border-[#e6e6e6]',
    cardPad: 'bg-white rounded-[8px] border border-[#e6e6e6] p-4 sm:p-5',
    sub: 'rounded-[8px] border border-[#e6e6e6] bg-white',                  // 카드 안 작은 묶음
    subPad: 'rounded-[8px] border border-[#e6e6e6] bg-white p-3',
    raised: 'rounded-[8px] border border-[#e6e6e6] bg-[#fafafa]',           // 결재 패널 · 묶음 바탕
    secHead: 'text-sm font-semibold text-[#0a0a0a]',
    secHeadSm: 'text-xs font-semibold text-[#0a0a0a]',
    secIcon: 'w-4 h-4 text-[#636363]',
    rule: 'border-[#f0f0f0]',
    // 칸 이름 / 값
    label: 'block text-xs text-[#636363] mb-1.5',
    k: 'text-xs text-[#636363] mb-0.5',
    v: 'text-sm text-[#0a0a0a] [overflow-wrap:anywhere]',
    req: 'text-[#c4242a]',
    opt: 'text-[#636363] font-normal',
    help: 'text-xs text-[#636363]',
    errText: 'text-xs text-[#c4242a]',
    warnText: 'text-xs text-[#92400e]',
    num: 'tabular-nums whitespace-nowrap',
    docNo: 'tabular-nums font-semibold text-[#0a0a0a] whitespace-nowrap',
    // 입력칸 한 벌 — 높이 36 · 테두리 #d4d4d4 · 초점(키보드 Tab 포함) 강조 테두리 · 꺼짐 회색 (textarea 도 같은 값, 높이는 rows 로)
    input: `w-full ${field} border-[#d4d4d4] bg-white focus:border-[#1d5fbf] focus:ring-[#1d5fbf]/20`,
    inputBase: `${field} border-[#d4d4d4] bg-white focus:border-[#1d5fbf] focus:ring-[#1d5fbf]/20`,   // 폭을 따로 줄 때
    inputErrBase: `${field} border-[#c4242a] bg-[#fff8f7] focus:border-[#c4242a] focus:ring-[#c4242a]/20`,
    check: 'w-4 h-4 accent-[#1d1f20] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d5fbf]',
    // 버튼 — 기본은 S.btn(흰 바탕 테두리). 화면에서 가장 중요한 동작 하나만 검정 채움(현황판 「인쇄 시작」)
    btn: `${S.btn} ${dis}`,
    // S.btn 과 같은 크기 · 모양에 색만 바꾼 것(S.btn 의 흰 바탕 · 검정 글과 겹치면 어느 쪽이 이길지 몰라 바탕 틀(btnP)에서 만든다)
    btnPrimary: `${btnBase} ${fill}`,
    btnDanger: `${btnBase} bg-white text-[#c4242a] border-[#f0c4c0] hover:bg-[#fff5f4]`,
    btnSm: `inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-[6px] border border-[#d4d4d4] bg-white text-[#0a0a0a] hover:bg-[#f5f5f5] cursor-pointer whitespace-nowrap focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#1d5fbf] ${dis}`,
    link: 'text-xs font-medium text-[#1d5fbf] hover:underline',
    fileLink: 'text-xs text-[#1d5fbf] hover:underline truncate',
    iconBtn: 'p-1.5 rounded-[6px] text-[#636363] hover:bg-[#f5f5f5] hover:text-[#0a0a0a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1d5fbf]',
    rmBtn: 'absolute top-1.5 right-1.5 p-1 rounded-[4px] bg-white/95 border border-[#d4d4d4] text-[#636363] hover:text-[#c4242a] hover:border-[#f0c4c0]',
    // 결재 패널 확정 버튼 바탕(Panel 의 color) — 보통 = 검정 · 되돌리기/무효 = 빨강
    fill, danger,
    btnP: btnBase,
    // 알림 띠
    alert: S.alert,
    ok: 'px-3 py-2 text-sm rounded-[6px] bg-[#f3fcf6] border border-[#bfe8cc] text-[#04250e]',
    warn: 'px-3 py-2 text-sm rounded-[6px] bg-[#fffbeb] border border-[#fde68a] text-[#92400e]',
    info: 'px-3 py-2 text-sm rounded-[6px] bg-[#fafafa] border border-[#e6e6e6] text-[#3d3d3d]',
    // 배지 = S.pill* (현황판 .pill)
    pillNeu: S.pillNeu,
    pillNeg: S.pillNeg,
    pillPos: `${pill} bg-[#dcfae5] text-[#04250e]`,
    pillWarn: `${pill} bg-[#fffbeb] text-[#92400e] shadow-[inset_0_0_0_1px_#fde68a]`,
    pillHue: `${pill} bg-white text-[#1d5fbf] shadow-[inset_0_0_0_1px_#b9cdea]`,   // 특채 · 기술문의 표시(S.hue 색)
    pillMuted: `${pill} bg-[#eeeeee] text-[#636363]`,
    // 결재 이력 점
    dot: 'bg-[#9a9a9a]', dotPos: 'bg-[#247b50]', dotNeg: 'bg-[#c4242a]', dotKey: 'bg-[#0a0a0a]',
    // 첨부 칸
    thumb: 'w-full aspect-[4/3] object-cover rounded-[6px] border border-[#e6e6e6] bg-[#fafafa]',
    fileBox: 'w-full aspect-[4/3] flex flex-col items-center justify-center gap-1.5 rounded-[6px] border border-[#e6e6e6] bg-[#fafafa] px-2',
    fileName: 'text-[11px] text-[#636363] truncate max-w-full',
    drop: 'flex flex-col items-center justify-center aspect-[4/3] rounded-[6px] border border-dashed border-[#d4d4d4] text-[#636363] text-xs cursor-pointer hover:border-[#1d5fbf] hover:text-[#1d5fbf] bg-[#fafafa]',
    // 대화창(확인창 · 상세)
    scrim: 'fixed inset-0 z-50 flex items-center justify-center bg-[#0a0a0a]/40 p-2 sm:p-4',
    dialog: 'bg-white rounded-[8px] border border-[#e6e6e6] w-full max-h-[88vh] overflow-y-auto text-[#0a0a0a] break-keep',
};
