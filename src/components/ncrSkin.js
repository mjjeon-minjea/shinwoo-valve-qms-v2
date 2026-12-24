/* 부적합(NCR) 화면 공통 모양 — 「부적합 현황판」(styles/ncrDashboard.css 의 .ncrd 값)과 같은 결.
   대장 · 과거 조회 · 결재함 · 작성이 같이 쓴다. 값을 바꿀 땐 ncrDashboard.css 의 변수와 함께 본다.
   색: 글 #0f172a · 흐린 글 #475569 · 테두리 #cbd5e1 · 줄 사이 #e2e8f0 · 조작부 테두리 #475569 · 강조(특채) #0369a1 */
// 1440 미만: 표 글자 12px · 칸 안쪽 4px — 1280 에서도 옆으로 안 밀리게
const pill = 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap';
const narrow = 'max-[1439px]:[&_td]:px-1 max-[1439px]:[&_th]:px-1';
export const S = {
    page: 'text-[#0f172a] break-keep bg-[#f1f5f9] border border-[#cbd5e1] px-4 sm:px-6 pt-5 pb-20 [font-variant-numeric:tabular-nums]',   // 인수검사와 같은 바탕판 · 아래 80px = 떠 있는 채팅 버튼에 마지막 줄이 안 가리게
    title: 'text-xl sm:text-[22.8px] sm:leading-7 font-bold text-[#0f172a] flex items-center whitespace-nowrap',
    titleIcon: 'hidden',
    titleSub: 'ml-2 text-sm font-normal text-[#475569] hidden sm:inline',
    // 기본 버튼 = 현황판 「인쇄」 「엑셀로 받기」(.btn)
    btn: 'h-9 px-3.5 text-[13px] font-medium rounded-none border border-[#0f172a] bg-white text-[#0f172a] hover:bg-[#e2e8f0] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0369a1] flex items-center whitespace-nowrap shrink-0',
    // 구간 버튼 = 현황판 「주차별 / 월별 / 연도별」(.ctrl)
    seg: 'flex max-w-full overflow-x-auto border-b-2 border-[#0f172a]',
    segBtn: (on) => `h-9 px-4 text-sm font-medium tabular-nums whitespace-nowrap focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0369a1] ${on ? 'bg-[#0f172a] text-white font-bold' : 'text-[#334155] hover:bg-[#e2e8f0] hover:text-[#0f172a]'}`,
    field: 'h-9 border border-[#475569] rounded-none text-sm px-3 bg-white focus:outline-none focus:border-[#0369a1] focus:ring-2 focus:ring-[#0369a1]/20',
    fieldSm: 'h-8 border border-[#475569] rounded-none text-xs px-2 bg-white focus:outline-none focus:border-[#0369a1] focus:ring-2 focus:ring-[#0369a1]/20',
    // 표 카드 = .card(흰 바탕 · 얇은 테두리 · 반지름 8 · 그림자 없음). 좁은 폭에선 이 칸 안에서만 옆으로 밀린다
    card: 'bg-white rounded-none border border-[#0f172a] pt-1 overflow-x-auto',   // 표가 판 끝까지 닿는다(인수검사와 같음) — 좌우 여백은 첫 칸 · 마지막 칸 안에(lastPad)
    // 표 = 현황판 문서 목록(.docs-table): 머리 12px 흐린 글 32px · 칸 13px · 줄 36px · 줄 사이 #e2e8f0
    // 칸 폭 고정(table-fixed) — 1440 이상은 옆으로 안 밀린다. 더 좁으면 카드 안에서 밀린다(min-w)
    table: `w-full min-w-[900px] min-[1440px]:min-w-[1000px] table-fixed text-xs min-[1440px]:text-[13px] whitespace-nowrap ${narrow}`,
    thRow: 'border-b-2 border-[#0f172a] text-xs text-[#475569]',
    // 부적합 대장 11칸 폭(합 100) — 번호·발생일·업체·품명·코드·수량·처리방안·변경·품질비용·상태·작성자
    // 상태 16% = 표 최소 폭(900px)에서도 가장 긴 상태 배지(「처리확인-종결승인대기」 약 131px)가 칸 안에 들어가는 폭 — 줄이면 작성자 칸을 덮는다(「내 차례」는 좁으면 아랫줄로) · 처리방안 11% = 「특채(현상태 사용)」 한 줄
    ledgerCols: '[&>th:nth-child(1)]:w-[10.5%] [&>th:nth-child(2)]:w-[9%] [&>th:nth-child(3)]:w-[7.5%] [&>th:nth-child(4)]:w-[11%] [&>th:nth-child(5)]:w-[7%] [&>th:nth-child(6)]:w-[6.5%] [&>th:nth-child(7)]:w-[11%] [&>th:nth-child(8)]:w-[6.5%] [&>th:nth-child(9)]:w-[9%] [&>th:nth-child(10)]:w-[16%] [&>th:nth-child(11)]:w-[6%] min-[1360px]:[&>th:nth-child(1)]:w-[112px] min-[1360px]:[&>th:nth-child(2)]:w-[92px] min-[1360px]:[&>th:nth-child(3)]:w-[74px] min-[1360px]:[&>th:nth-child(4)]:w-auto min-[1360px]:[&>th:nth-child(5)]:w-[44px] min-[1360px]:[&>th:nth-child(6)]:w-[82px] min-[1360px]:[&>th:nth-child(7)]:w-[120px] min-[1360px]:[&>th:nth-child(8)]:w-[72px] min-[1360px]:[&>th:nth-child(9)]:w-[82px] min-[1360px]:[&>th:nth-child(10)]:w-[var(--st)] min-[1360px]:[&>th:nth-child(11)]:w-[62px] min-[1440px]:[&>th:nth-child(1)]:w-[122px] min-[1440px]:[&>th:nth-child(2)]:w-[106px] min-[1440px]:[&>th:nth-child(3)]:w-[80px] min-[1440px]:[&>th:nth-child(4)]:w-auto min-[1440px]:[&>th:nth-child(5)]:w-[46px] min-[1440px]:[&>th:nth-child(6)]:w-[84px] min-[1440px]:[&>th:nth-child(7)]:w-[132px] min-[1440px]:[&>th:nth-child(8)]:w-[76px] min-[1440px]:[&>th:nth-child(9)]:w-[90px] min-[1440px]:[&>th:nth-child(11)]:w-[68px] min-[1600px]:[&>th:nth-child(1)]:w-[122px] min-[1600px]:[&>th:nth-child(2)]:w-[106px] min-[1600px]:[&>th:nth-child(3)]:w-[96px] min-[1600px]:[&>th:nth-child(4)]:w-auto min-[1600px]:[&>th:nth-child(5)]:w-[112px] min-[1600px]:[&>th:nth-child(6)]:w-[112px] min-[1600px]:[&>th:nth-child(7)]:w-[132px] min-[1600px]:[&>th:nth-child(8)]:w-[84px] min-[1600px]:[&>th:nth-child(9)]:w-[90px] min-[1600px]:[&>th:nth-child(11)]:w-[70px] min-[1800px]:[&>th:nth-child(1)]:w-[122px] min-[1800px]:[&>th:nth-child(2)]:w-[106px] min-[1800px]:[&>th:nth-child(3)]:w-[160px] min-[1800px]:[&>th:nth-child(4)]:w-auto min-[1800px]:[&>th:nth-child(5)]:w-[114px] min-[1800px]:[&>th:nth-child(6)]:w-[118px] min-[1800px]:[&>th:nth-child(7)]:w-[146px] min-[1800px]:[&>th:nth-child(8)]:w-[90px] min-[1800px]:[&>th:nth-child(9)]:w-[90px] min-[1800px]:[&>th:nth-child(10)]:w-[var(--stw)] min-[1800px]:[&>th:nth-child(11)]:w-[74px]',
    // 마지막 칸 안 오른쪽 여백(카드 오른쪽 틈 대신) — th 줄 · td 줄 공통
    lastPad: '[&>th:first-child]:pl-3 min-[1440px]:[&>th:first-child]:pl-4 [&>td:first-child]:pl-3 min-[1440px]:[&>td:first-child]:pl-4 [&>th:last-child]:pr-3 min-[1440px]:[&>th:last-child]:pr-5 [&>td:last-child]:pr-3 min-[1440px]:[&>td:last-child]:pr-5',
    th: 'px-1.5 py-1.5 h-8 text-left font-normal whitespace-normal leading-4',   // 머리글은 낱말 단위로 줄바꿈(현황판과 같음)
    tr: 'h-9 border-b border-[#cbd5e1] last:border-b-0 hover:bg-[#e2e8f0] cursor-pointer',
    td: 'px-1.5',   // 칸 안쪽 6px(현황판 8px보다 조금 좁게 — 10칸이 1440에 다 들어가게)
    tdText: 'px-1.5 py-1 whitespace-normal leading-[17px] [overflow-wrap:anywhere]',   // 글이 긴 칸: 낱말 단위로 줄바꿈 · 칸보다 긴 한 낱말(옛 종이 수량 「1LOT(10,000EA)」 · 9글자 업체명)만 마지막 수단으로 꺾음 — 옆 칸 겹침 방지
    wideOnly: 'max-[1799px]:hidden',   // 넓은 창에서만 보이는 글(상태 앞말 · 「내 차례」 배지)
    codeName: 'text-xs text-[#475569] min-[1360px]:max-[1599px]:hidden',   // 부적합 코드 이름 — 1360~1599 는 자리가 모자라 코드만(마우스를 올리면 이름)
    tdLine: 'px-1.5 py-1 whitespace-normal leading-[17px] [overflow-wrap:anywhere] min-[1360px]:truncate',   // 품명 · 업체처럼 긴 칸: 1360 이상은 한 줄(넘치면 … · title 로 전체) · 더 좁으면 줄바꿈
    tdEmpty: 'px-1.5 py-10 text-left md:text-center text-[#475569]',
    num: 'tabular-nums',
    muted: 'text-[#475569]',
    hue: 'text-[#0369a1] font-semibold',   // 특채 — 현황판 .con
    // 배지 = .pill (높이 22 · 반지름 4 · 12px)
    pillNeu: 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap bg-[#e2e8f0] text-[#334155] shadow-[inset_2px_0_0_#475569]',
    pillNeuBtn: 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap bg-[#e2e8f0] text-[#334155] shadow-[inset_2px_0_0_#475569] hover:bg-[#cbd5e1] hover:underline',
    pillNeg: 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap bg-[#ffe4e6] text-[#be123c] shadow-[inset_2px_0_0_#e11d48]',
    pillOk: `${pill} bg-[#d1fae5] text-[#047857] shadow-[inset_2px_0_0_#059669]`,     // 종결 = .ok 녹색의 연한 바탕
    pillMine: `${pill} bg-[#e0f2fe] text-[#0369a1] shadow-[inset_2px_0_0_#0369a1]`,   // 내 차례 = .picked 바탕 + .hue 글자
    // 상태(저장값) → 배지 — 대장 · 결재함 공통. 종결 녹색 · 무효/반려 빨강 · 나머지(진행 중 · 종이 미종결) 회색
    statusPill: (st) => (st === '종결' ? S.pillOk : st === '무효' || st === '반려' ? S.pillNeg : S.pillNeu),
    alert: 'px-3 py-2 text-sm rounded-none bg-[#ffe4e6] border border-[#e11d48] text-[#be123c]',
    // 쪽 번호 = 현황판 화살표(.arw) · 지금 쪽은 .ctrl 의 켜짐 색
    pageBtn: (on) => `min-w-[32px] h-8 px-2 rounded-none border text-xs font-medium tabular-nums ${on ? 'bg-[#0f172a] text-white border-[#0f172a]' : 'bg-white text-[#0f172a] border-[#0f172a] hover:bg-[#e2e8f0]'} disabled:text-[#94a3b8] disabled:border-[#cbd5e1] disabled:bg-white disabled:cursor-default`,
    note: 'text-xs text-[#475569]',
    // ── 과거 조회 · 결재함에서 덧붙임(위 값은 대장 검수본 그대로) ──
    btnOff: 'disabled:text-[#94a3b8] disabled:border-[#cbd5e1] disabled:bg-white disabled:cursor-default',   // 현황판 .btn:disabled
    link: 'text-sm text-[#475569] hover:text-[#0f172a] underline underline-offset-2',
    ok: 'text-[#047857]', bad: 'text-[#be123c]',   // 현황판 .dl-good · .dl-bad
    info: 'px-3 py-2 text-sm rounded-none bg-[#f1f5f9] border border-[#cbd5e1] text-[#334155]',   // 현황판 .pask 결
    pillWarn: 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap bg-[#fef3c7] text-[#b45309] shadow-[inset_2px_0_0_#f59e0b]',
    pillMute: 'inline-flex items-center align-middle h-[22px] px-2 rounded-none text-xs font-medium whitespace-nowrap bg-[#f1f5f9] text-[#475569]',   // 끝난 것(종결 · 무효)
    tag: 'ml-1 px-1 rounded-none text-[10px] font-medium text-[#334155] shadow-[inset_0_0_0_1px_#475569]',
    picked: 'bg-[#e0f2fe]',   // 고른 줄 = 현황판 .pick-row 색
    // 과거 조회 표 — 칸 폭은 끌어 바꾸는 px(colgroup 인라인). 넓은 화면은 100%로 늘려 비율 분배, 좁으면 카드 안에서 밀림
    legacyCard: 'bg-white rounded-none border border-[#0f172a]',
    legacyScroll: 'overflow-x-auto pt-1',
    legacyTable: `!w-full text-xs min-[1440px]:text-[13px] whitespace-nowrap ${narrow}`,
    legacyFoot: 'flex flex-wrap items-center gap-2 px-3 sm:px-5 py-2.5 border-t border-[#cbd5e1] text-xs text-[#475569] lg:pr-14',   // 쪽 번호 줄은 채팅 버튼 자리를 비운다
    // 결재함 7칸 폭(합 100) — 번호·품명·업체·수량·상태·작성자·발생일
    inboxTable: `w-full min-w-[820px] min-[1440px]:min-w-[880px] table-fixed text-xs min-[1440px]:text-[13px] whitespace-nowrap ${narrow}`,
    inboxCols: '[&>th:nth-child(1)]:w-[10%] [&>th:nth-child(2)]:w-[28%] [&>th:nth-child(3)]:w-[15%] [&>th:nth-child(4)]:w-[10%] [&>th:nth-child(5)]:w-[18%] [&>th:nth-child(6)]:w-[8%] [&>th:nth-child(7)]:w-[11%] min-[1360px]:[&>th:nth-child(1)]:w-[104px] min-[1360px]:[&>th:nth-child(2)]:w-auto min-[1360px]:[&>th:nth-child(3)]:w-[190px] min-[1360px]:[&>th:nth-child(4)]:w-[92px] min-[1360px]:[&>th:nth-child(5)]:w-[167px] min-[1360px]:[&>th:nth-child(6)]:w-[84px] min-[1360px]:[&>th:nth-child(7)]:w-[104px] min-[1440px]:[&>th:nth-child(1)]:w-[126px] min-[1440px]:[&>th:nth-child(2)]:w-auto min-[1440px]:[&>th:nth-child(3)]:w-[200px] min-[1440px]:[&>th:nth-child(4)]:w-[104px] min-[1440px]:[&>th:nth-child(5)]:w-[171px] min-[1440px]:[&>th:nth-child(6)]:w-[92px] min-[1440px]:[&>th:nth-child(7)]:w-[122px] min-[1800px]:[&>th:nth-child(1)]:w-[130px] min-[1800px]:[&>th:nth-child(2)]:w-auto min-[1800px]:[&>th:nth-child(3)]:w-[320px] min-[1800px]:[&>th:nth-child(4)]:w-[120px] min-[1800px]:[&>th:nth-child(5)]:w-[172px] min-[1800px]:[&>th:nth-child(6)]:w-[110px] min-[1800px]:[&>th:nth-child(7)]:w-[132px]',
    mine: 'bg-[#fef3c7]',   // 내가 쓴 문서 줄 = 현황판 pill-warn 바탕(마우스 올림 #e2e8f0 과 구분)
    mineMark: 'ml-1 text-xs font-semibold text-[#b45309]',
    segTight: 'max-sm:px-2.5 max-sm:text-[13px]',   // 390: 탭 셋이 한 줄에 들어가게
    // 상세 창(과거 조회) = 흰 카드 · 얇은 테두리
    modalBack: 'fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4',
    modal: 'bg-white rounded-none border border-[#0f172a] w-full max-w-3xl max-h-[88vh] overflow-y-auto text-[#0f172a] break-keep',
    label: 'text-xs text-[#475569]',
    box: 'rounded-none border border-[#cbd5e1] bg-[#f1f5f9]',
};
