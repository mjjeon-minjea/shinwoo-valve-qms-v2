/* 부적합(NCR) 화면 공통 모양 — 「부적합 현황판」(styles/ncrDashboard.css 의 .ncrd 값)과 같은 결.
   대장 · 과거 조회 · 결재함 · 작성이 같이 쓴다. 값을 바꿀 땐 ncrDashboard.css 의 변수와 함께 본다.
   색: 글 #0a0a0a · 흐린 글 #636363 · 테두리 #e6e6e6 · 줄 사이 #f0f0f0 · 조작부 테두리 #d4d4d4 · 강조(특채) #1d5fbf */
// 1440 미만: 표 글자 12px · 칸 안쪽 4px — 1280 에서도 옆으로 안 밀리게
const pill = 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap';
const narrow = 'max-[1439px]:[&_td]:px-1 max-[1439px]:[&_th]:px-1';
export const S = {
    page: 'text-[#0a0a0a] break-keep lg:pr-14',   // 폭 제한 없음(현황판처럼 본문 폭을 다 씀) · 오른쪽 56px = 떠 있는 채팅 버튼 자리(현황판과 같음)
    title: 'text-xl sm:text-2xl sm:leading-8 font-bold text-[#0a0a0a] flex items-center whitespace-nowrap',
    titleIcon: 'mr-2 h-6 w-6 text-[#636363]',
    titleSub: 'ml-2 text-sm font-normal text-[#636363] hidden sm:inline',
    // 기본 버튼 = 현황판 「인쇄」 「엑셀로 받기」(.btn)
    btn: 'h-8 px-3.5 text-sm font-medium rounded-[6px] border border-[#d4d4d4] bg-white text-[#0a0a0a] hover:bg-[#f5f5f5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d5fbf] flex items-center whitespace-nowrap shrink-0',
    // 구간 버튼 = 현황판 「주차별 / 월별 / 연도별」(.ctrl)
    seg: 'inline-flex max-w-full overflow-x-auto border border-[#d4d4d4] rounded-[6px] divide-x divide-[#d4d4d4]',
    segBtn: (on) => `h-8 px-3.5 text-sm font-medium tabular-nums whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1d5fbf] ${on ? 'bg-[#1d1f20] text-white' : 'bg-white text-[#636363] hover:bg-[#f5f5f5] hover:text-[#0a0a0a]'}`,
    field: 'h-8 border border-[#d4d4d4] rounded-[6px] text-sm px-3 bg-white focus:outline-none focus:border-[#1d5fbf] focus:ring-2 focus:ring-[#1d5fbf]/20',
    fieldSm: 'h-8 border border-[#d4d4d4] rounded-[6px] text-xs px-2 bg-white focus:outline-none focus:border-[#1d5fbf] focus:ring-2 focus:ring-[#1d5fbf]/20',
    // 표 카드 = .card(흰 바탕 · 얇은 테두리 · 반지름 8 · 그림자 없음). 좁은 폭에선 이 칸 안에서만 옆으로 밀린다
    card: 'bg-white rounded-[8px] border border-[#e6e6e6] pl-3 sm:pl-5 pr-0 py-3 overflow-x-auto lg:max-[1439px]:-mr-14',   // 오른쪽 여백은 마지막 칸 안에(lastPad) · 1440 미만은 채팅 버튼 자리(56px)까지 표가 쓴다
    // 표 = 현황판 문서 목록(.docs-table): 머리 12px 흐린 글 32px · 칸 13px · 줄 36px · 줄 사이 #f0f0f0
    // 칸 폭 고정(table-fixed) — 1440 이상은 옆으로 안 밀린다. 더 좁으면 카드 안에서 밀린다(min-w)
    table: `w-full min-w-[900px] min-[1440px]:min-w-[1000px] table-fixed text-xs min-[1440px]:text-[13px] whitespace-nowrap ${narrow}`,
    thRow: 'border-b border-[#e6e6e6] text-xs text-[#636363]',
    // 부적합 대장 11칸 폭(합 100) — 번호·발생일·업체·품명·코드·수량·처리방안·변경·품질비용·상태·작성자
    // 상태 16% = 표 최소 폭(900px)에서도 가장 긴 상태 배지(「처리확인-종결승인대기」 약 131px)가 칸 안에 들어가는 폭 — 줄이면 작성자 칸을 덮는다(「내 차례」는 좁으면 아랫줄로) · 처리방안 11% = 「특채(현상태 사용)」 한 줄
    ledgerCols: '[&>th:nth-child(1)]:w-[9%] [&>th:nth-child(2)]:w-[9%] [&>th:nth-child(3)]:w-[7.5%] [&>th:nth-child(4)]:w-[12.5%] [&>th:nth-child(5)]:w-[7%] [&>th:nth-child(6)]:w-[6.5%] [&>th:nth-child(7)]:w-[11%] [&>th:nth-child(8)]:w-[8%] [&>th:nth-child(9)]:w-[7.5%] [&>th:nth-child(10)]:w-[16%] [&>th:nth-child(11)]:w-[6%]',
    // 마지막 칸 안 오른쪽 여백(카드 오른쪽 틈 대신) — th 줄 · td 줄 공통
    lastPad: '[&>th:last-child]:pr-3 min-[1440px]:[&>th:last-child]:pr-5 [&>td:last-child]:pr-3 min-[1440px]:[&>td:last-child]:pr-5',
    th: 'px-1.5 py-1.5 h-8 text-left font-normal whitespace-normal leading-4',   // 머리글은 낱말 단위로 줄바꿈(현황판과 같음)
    tr: 'h-9 border-b border-[#f0f0f0] last:border-b-0 hover:bg-[#f0f0f0] cursor-pointer',
    td: 'px-1.5',   // 칸 안쪽 6px(현황판 8px보다 조금 좁게 — 10칸이 1440에 다 들어가게)
    tdText: 'px-1.5 py-1 whitespace-normal leading-[17px] [overflow-wrap:anywhere]',   // 글이 긴 칸: 낱말 단위로 줄바꿈 · 칸보다 긴 한 낱말(옛 종이 수량 「1LOT(10,000EA)」 · 9글자 업체명)만 마지막 수단으로 꺾음 — 옆 칸 겹침 방지
    tdEmpty: 'px-1.5 py-10 text-left md:text-center text-[#636363]',
    num: 'tabular-nums',
    muted: 'text-[#636363]',
    hue: 'text-[#1d5fbf] font-semibold',   // 특채 — 현황판 .con
    // 배지 = .pill (높이 22 · 반지름 4 · 12px)
    pillNeu: 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap bg-white text-[#3d3d3d] shadow-[inset_0_0_0_1px_#d4d4d4]',
    pillNeuBtn: 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap bg-white text-[#3d3d3d] shadow-[inset_0_0_0_1px_#d4d4d4] hover:bg-[#f5f5f5] hover:underline',
    pillNeg: 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap bg-[#ffedea] text-[#831c1e]',
    pillOk: `${pill} bg-[#e8f4ec] text-[#247b50]`,     // 종결 = .ok 녹색의 연한 바탕
    pillMine: `${pill} bg-[#eaf1fb] text-[#1d5fbf]`,   // 내 차례 = .picked 바탕 + .hue 글자
    // 상태(저장값) → 배지 — 대장 · 결재함 공통. 종결 녹색 · 무효/반려 빨강 · 나머지(진행 중 · 종이 미종결) 회색
    statusPill: (st) => (st === '종결' ? S.pillOk : st === '무효' || st === '반려' ? S.pillNeg : S.pillNeu),
    alert: 'px-3 py-2 text-sm rounded-[6px] bg-[#ffedea] border border-[#f5c6c0] text-[#831c1e]',
    // 쪽 번호 = 현황판 화살표(.arw) · 지금 쪽은 .ctrl 의 켜짐 색
    pageBtn: (on) => `min-w-[32px] h-8 px-2 rounded-[6px] border text-xs font-medium tabular-nums ${on ? 'bg-[#1d1f20] text-white border-[#1d1f20]' : 'bg-white text-[#0a0a0a] border-[#d4d4d4] hover:bg-[#f5f5f5]'} disabled:text-[#9a9a9a] disabled:bg-white disabled:cursor-default`,
    note: 'text-xs text-[#636363]',
    // ── 과거 조회 · 결재함에서 덧붙임(위 값은 대장 검수본 그대로) ──
    btnOff: 'disabled:text-[#9a9a9a] disabled:bg-white disabled:cursor-default',   // 현황판 .btn:disabled
    link: 'text-sm text-[#636363] hover:text-[#0a0a0a] underline underline-offset-2',
    ok: 'text-[#247b50]', bad: 'text-[#c4242a]',   // 현황판 .dl-good · .dl-bad
    info: 'px-3 py-2 text-sm rounded-[6px] bg-[#fafafa] border border-[#e6e6e6] text-[#3d3d3d]',   // 현황판 .pask 결
    pillWarn: 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap bg-[#fffbeb] text-[#92400e] shadow-[inset_0_0_0_1px_#fde68a]',
    pillMute: 'inline-flex items-center align-middle h-[22px] px-2 rounded-[4px] text-xs font-medium whitespace-nowrap bg-white text-[#8a8a8a] shadow-[inset_0_0_0_1px_#e6e6e6]',   // 끝난 것(종결 · 무효)
    tag: 'ml-1 px-1 rounded-[3px] text-[10px] font-medium text-[#3d3d3d] shadow-[inset_0_0_0_1px_#d4d4d4]',
    picked: 'bg-[#eaf1fb]',   // 고른 줄 = 현황판 .pick-row 색
    // 과거 조회 표 — 칸 폭은 끌어 바꾸는 px(colgroup 인라인). 넓은 화면은 100%로 늘려 비율 분배, 좁으면 카드 안에서 밀림
    legacyCard: 'bg-white rounded-[8px] border border-[#e6e6e6] lg:max-[1439px]:-mr-14',
    legacyScroll: 'overflow-x-auto pl-3 sm:pl-5 pr-0 pt-3 pb-1',
    legacyTable: `!w-full text-xs min-[1440px]:text-[13px] whitespace-nowrap ${narrow}`,
    legacyFoot: 'flex flex-wrap items-center gap-2 px-3 sm:px-5 py-2.5 border-t border-[#f0f0f0] text-xs text-[#636363] lg:max-[1439px]:pr-[76px]',   // 쪽 번호 줄은 채팅 버튼 자리를 비운다
    // 결재함 7칸 폭(합 100) — 번호·품명·업체·수량·상태·작성자·발생일
    inboxTable: `w-full min-w-[820px] min-[1440px]:min-w-[880px] table-fixed text-xs min-[1440px]:text-[13px] whitespace-nowrap ${narrow}`,
    inboxCols: '[&>th:nth-child(1)]:w-[11%] [&>th:nth-child(2)]:w-[19%] [&>th:nth-child(3)]:w-[13%] [&>th:nth-child(4)]:w-[10%] [&>th:nth-child(5)]:w-[21%] [&>th:nth-child(6)]:w-[13%] [&>th:nth-child(7)]:w-[13%]',
    mine: 'bg-[#fffbeb]',   // 내가 쓴 문서 줄 = 현황판 pill-warn 바탕(마우스 올림 #f0f0f0 과 구분)
    mineMark: 'ml-1 text-xs font-semibold text-[#92400e]',
    segTight: 'max-sm:px-2.5 max-sm:text-[13px]',   // 390: 탭 셋이 한 줄에 들어가게
    // 상세 창(과거 조회) = 흰 카드 · 얇은 테두리
    modalBack: 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4',
    modal: 'bg-white rounded-[8px] shadow-[0_8px_30px_rgba(0,0,0,0.12)] border border-[#e6e6e6] w-full max-w-3xl max-h-[88vh] overflow-y-auto text-[#0a0a0a] break-keep',
    label: 'text-xs text-[#636363]',
    box: 'rounded-[6px] border border-[#e6e6e6] bg-[#fafafa]',
};
