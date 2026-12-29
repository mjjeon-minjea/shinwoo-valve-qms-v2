/* AI NEWS(만화) — 뉴스 제목을 보고 탭을 나누고, 밸봇 그림과 대사를 붙인다. (261228)
   그림은 너구리가 그 기사로 그린 것(art)이 있으면 그것을, 없으면 주제별로 미리 그려 둔 것(public\ai-news)을 쓴다. */

export const TABS = [
    { key: 'today', name: '오늘', more: '의 만화' },
    { key: 'ai', name: 'AI' },
    { key: 'rank', pre: 'AI ', name: '랭킹' },
    { key: 'tool', name: '도구' },
    { key: 'safe', name: '보안' },
    { key: 'world', name: '세상' },
    { key: 'dev', name: '개발' },
    { key: 'leak', name: '털렸어?' },
];

/* 앞에서부터 먼저 맞는 탭으로 간다. 어디에도 안 맞으면 세상 */
const TAB_RULES = [
    ['safe', /보안|취약점|(?<!인디 )해킹|해커(?!톤)|유출|랜섬|피싱|악성|탈취|개인정보|프라이버시|사생활|충돌 확인|얼굴 인식/],
    ['dev', /컴파일러|커널|glibc|SQL|Rust\b|Java\b|Ruby|Bazel|Git\b|Docker|쿠버네티스|파싱|디코딩|렌더링|프로그래밍 언어|C\/C\+\+|Go 서플|Bash|터미널|엔지니어링|시스템 프로그래밍|Linux/i],
    ['ai', /AI|LLM|GPT|Claude|Gemini|에이전트|Anthropic|OpenAI|프롬프트|MCP|챗봇|Codex|Qwen|DeepSeek|Kimi|GLM|Opus|Sonnet|임베딩|파라미터|머신러닝|추론 엔진|언어 모델|뉴런/],
    ['tool', /Show GN|Show HN|무료|도구|뷰어|앱\b|앱 |서비스|확장 프로그램|오픈소스|Windows|윈도우|Obsidian|브라우저/],
    ['dev', /개발|코드|코딩|알고리즘|소프트웨어|라이브러리|서버|프로그램|데이터 엔지니어/],
];
export const tabOf = (title) => TAB_RULES.find(([, re]) => re.test(title))?.[0] || 'world';

/* [그림, 제목에 이런 말이 있으면, 대사, 효과음, 그림 자리]. 앞쪽일수록 뜻이 뚜렷한 주제 */
const CUTS = [
    ['thief', /(?<!인디 )해킹|해커(?!톤)|탈취|악성|랜섬|피싱|사기|도난|침해|공격/, ['거기 서! 열쇠 놓고 가!', '잡히기만 해 봐요!'], '후다닥'],
    ['leak', /유출/, ['누가 좀 잠가 줘요!', '여기 새요, 여기!']],
    ['lock', /보안|취약점|암호|SHA|비밀번호|인증|VPN|시크릿|가드레일|프라이버시|사생활|개인정보/i, ['암호를 대세요.', '잠갔는지 한 번 더 확인!']],
    ['judge', /규제|소송|법원|판결|법안|제한|금지|통치|특허|벌금|독점|로비/, ['조용! 조용히 하세요.', '자, 양쪽 말을 다 들어 봅시다.'], '땅땅'],
    ['money', /인수|투자|주식|달러|억\s?원|매각|펀드|요금|가격|비용|계약|수익|경제|상장|저가|희소/, ['제 용돈은 아니래요.', '이거 다 누구 거예요?'], '와르르'],
    ['space', /우주|망원경|천문|행성|로켓|위성|NASA/, ['와이파이가 안 터지는데요?', '여긴 밸브가 안 잠겨요!']],
    ['dig', /역사|고대|유적|모자이크|고고학|주년|박물관|시절|(19|20)[0-8]\d년대|아리스토텔레스/, ['살살, 살살 털어요.', '어? 이거 부속인가?']],
    ['game', /게임|퍼즐|퀴즈/, ['한 판만 더요!', '점심시간이에요, 진짜로.']],
    ['mic', /음성|받아쓰기|녹음|회의|통화|전화/, ['아아, 마이크 시험 중.', '방금 그 말, 적어 둘게요.']],
    ['cd', /음악|노래|라디오|캐럴|멜로디|\bCD\b|오디오/, ['이 맛을 요즘 애들이 알까요.', '볼륨 좀 올려도 될까요?'], null, '50%', '#f32f2d'],
    ['camera', /영상|사진|카메라|유튜브|이미지|얼굴|네컷/, ['자, 웃으세요. 김치!', '제 왼쪽 얼굴이 낫죠?'], '찰칵'],
    ['paint', /디자인|색상|색 공간|그림|폰트|글꼴|꽃무늬|\bUI\b|테마/, ['빨강은 손잡이에만 쓰는 건데…', '예술은 원래 튀는 겁니다.']],
    ['books', /책|소설|서재|독서|도서/, ['한 장만 더 읽고 잘게요.', '졸린 게 아니라 생각 중이에요.']],
    ['docs', /문서|HWP|PDF|파일|변환|뷰어|노트(?!북)|메모|Markdown|엑셀|압축/i, ['이것도 나오고, 저것도 나오고!', '결재판 어디 갔죠?'], '우르르', '62%', '#fefefe'],
    ['chip', /GPU|CPU|칩|가속기|반도체|NVIDIA|인텔|RTX|\bM\d 맥/i, ['생각보다 무겁네요!', '누가 가볍다고 했어요?'], '낑낑'],
    ['phone', /앱|모바일|아이폰|안드로이드|스마트폰|휴대폰|공폰/, ['여보세요? 저 밸봇인데요.', '알림이 또 왔어요.']],
    ['map', /지도|위치|찾기|찾는|검색|공공데이터|여행|나라|어디/, ['분명히 이 근처인데…', '북쪽이 어디죠?']],
    ['board', /수학|알고리즘|가설|증명|난제|함수/, ['여기까진 이해했어요.', '답은 3번… 아닌가요?']],
    ['shadow', /패닉|위험|우려|공포|디스토피아|경고|해치|위기|악의|가로막/, ['누, 누구세요?', '불 좀 켜 주세요.']],
    ['layoff', /일자리|해고|주니어|취업|신조어|먹고살|떠나|한 시대의 끝|마지막|밀리다|1인 개발|저물|사라지/, ['저는 그냥 앉아 있었을 뿐인데요.', '이 자리, 제 자리였나요?'], null, '66%', '#fcfbe4'],
    ['team', /성과|조직|팀|직장|회사|커리어|번아웃|보람|엔지니어|직원|공장이|연차|의욕/, ['회의를 위한 회의라고요?', '저 그날 연차인데요.']],
    ['factory', /로봇|공장|제조|자동차|3D|하드웨어|센서|터치 패널/, ['조립은 제가 전문이죠.', '토크 맞췄습니다!']],
    ['broom', /삭제|지웠|청소|적어야/, ['청소했어요! …어, 거기 아니에요?', '깨끗하죠? 너무 깨끗한가요?'], '쓱싹', '53%', '#23b6db'],
    ['flatter', /의사(?!결정)|환자|병원|건강|의료|조언|아첨/, ['아… 네, 손님 말씀이 맞습니다.', '제 소견은… 잠시만요.'], null, '46%', '#30aee4'],
    ['ssd', /빨라|빠르|속도|성능|초당|최적화|SSD|NVMe|병렬/, ['꽉 잡으세요!', '멀미약 드셨죠?'], '슝', '50%', '#fbe911'],
    ['servers', /서버|데이터베이스|클라우드|쿼리|컨테이너|데이터센터|호스팅|데이터/, ['어느 선이 어느 선이죠?', '껐다 켜 볼까요?']],
    ['flask', /연구|논문|실험|과학|대학|탐지/, ['색이 변했어요. 성공인가요?', '보안경부터 쓰세요!']],
    ['race', /노트북|로컬|따라잡|가중치|파라미터|복귀/, ['저 노트북인데요, 거의 다 왔어요!', '큰 분, 같이 가요!'], '후다닥', '16%'],
    ['newmodel', /출시|공개|발표|\d\.\d|새 /, ['짜잔! 새로 왔습니다.', '포장 뜯어도 되죠?']],
    ['conduct', /에이전트|자동화|MCP|스킬|함께/, ['다들 제자리! 하나, 둘!', '너는 저쪽, 너는 이쪽!']],
    ['school', /학습|훈련|배우|배워|공부|교육|프롬프트|팁|방법|전망/, ['한 번만 더 알려 주세요.', '다시, 천천히요!']],
    ['surf', /브라우저|웹|사이트|링크|Chrome|크롬|인터넷/, ['파도 탑니다, 비키세요!', '창이 너무 많이 열렸어요!']],
    ['coding', /코드|코딩|개발|컴파일러|프로그래|소프트웨어|터미널/, ['한 줄만 고치면 돼요. 진짜예요.', '퇴근은 이것만 끝나고요.'], '타닥타닥'],
];
const REST = ['커피 식기 전에 읽어요.', '오늘은 이게 화제래요.', '저도 방금 봤어요.'];
/* 뜻이 약하게라도 어울리는 그림 — 주제가 안 잡히거나 같은 그림이 겹칠 때 돌려 쓴다 */
const SPARE = ['coffee', 'conduct', 'newmodel', 'school', 'surf', 'coding', 'team', 'map', 'servers', 'factory', 'books', 'flask'];
/* 웃으면 안 되는 소식 — 대사도 효과음도 없이 신문 읽는 그림만 */
const GRAVE = /사망|숨지|숨져|별세|부고|자살|극단적|참사|학살|전쟁|폭격|살해|추모|희생|재난|지진|성폭|성범죄|테러/;

export const cleanTitle = (t) => t.replace(/^(Show GN|Show HN|Ask HN|Ask GN|Tell HN)\s*:\s*/i, '').replace(/\s*\[(영상|PDF)\]$/i, '');

/* 뉴스 묶음에 그림·대사를 붙인다. 바로 앞 7컷에 나온 그림은 다시 쓰지 않아 한 쪽 안에서 겹치지 않는다 */
export const dress = (items) => {
    const recent = [];
    return items.map((x) => {
        if (x.art) return { ...x, title: cleanTitle(x.title), pic: x.art, quip: x.say };
        const say = (list) => list[x.id % list.length];
        const grave = GRAVE.test(x.title + x.desc);
        const hit = !grave && CUTS.find(([pic, re]) => re.test(x.title) && !recent.includes(pic));
        const pic = grave ? 'coffee' : hit?.[0] || [...SPARE.slice(x.id % SPARE.length), ...SPARE].find((p) => !recent.includes(p));
        recent.push(pic);
        if (recent.length > 7) recent.shift();
        const [, , , sfx, at, top] = hit || [];
        return { ...x, title: cleanTitle(x.title), pic, at, top, sfx, quip: grave ? null : say(hit ? hit[2] : REST) };
    });
};

/* 오늘의 만화 = 너구리가 그린 소식 먼저, 그다음 추천이 많은 순. 개발자 글은 빼고, 사무실에서 바로 쓸 만한 소식은 앞으로 당긴다 */
const OFFICE = /HWP|한글|엑셀|PDF|문서|회의|윈도우|Windows|무료|개인정보|활용 팁/i;
export const sortByTab = (items, picks) => {
    const by = Object.fromEntries(TABS.map((t) => [t.key, []]));
    const score = (x) => x.points + (OFFICE.test(x.title) ? 5 : 0);
    items.forEach((x) => by[tabOf(x.title)].push(x));
    by.today = items.filter((x) => x.art || tabOf(x.title) !== 'dev').sort((a, b) => !!b.art - !!a.art || score(b) - score(a)).slice(0, picks);
    return by;
};

/* 한 쪽에 size 개까지. 마지막 쪽에 한두 개만 남지 않게 고르게 나눈다 */
export const split = (list, size) => {
    const n = Math.ceil(list.length / size);
    return Array.from({ length: n }, (_, i) => list.slice(Math.round((i * list.length) / n), Math.round(((i + 1) * list.length) / n)));
};

/* AI 랭킹 — 첫 쪽은 시상대 3명 + 그 아래 first 줄, 다음 쪽부터 rest 줄씩 */
export const rankPages = (items, first, rest) => (items.length ? [items.slice(0, 3 + first), ...split(items.slice(3 + first), rest)] : []);

/* 「4만 8,469명 (점주 …)」 → 「4만 8,469명」. 숫자로 시작하지 않으면 아직 규모를 밝히지 않은 것 */
export const leakSize = (s = '') => s.match(/^(약\s*)?[\d,만천 ]*\d[\d,만천 ]*(명|건)/)?.[0] || '규모 미공개';
/* 업무로 이어져 있을 수 있는 곳 */
export const nearWork = (x) => /공단|고용|국세|관세|세무|조달|삼성전자|하이닉스|LG CNS|현대|SK|네이버|카카오|토스|은행|(롯데|신한|삼성|국민|현대|BC|우리|하나|농협)카드|KT|LG유플러스|택배|통신/.test(x.name + x.where);
