import test from 'node:test';
import assert from 'node:assert/strict';
import handler, { parseDay, parseLeaks } from '../api/ai-news.js';
import rankHandler, { pickTop } from '../api/ai-rank.js';
import { TABS, dress, leakSize, nearWork, rankPages, sortByTab, split, tabOf } from '../src/lib/aiNews.js';

const row = (id, title, url, points) => `<div class='topic_row' data-topic-state-id='${id}'><div class=topictitle><a href='${url}' rel='nofollow' id='tr1' class='topic-title-link'><h2 class='topic-title-heading'>${title}</h2></a> <span class=topicurl>(a.com)</span></div><div class='topicdesc'><a href='topic?id=${id}'>요약 &amp; 내용</a></div><div class='topicinfo'><span id='tp${id}'>${points}</span> points <a data-topic-comment-count='2'>댓글 2개</a></div></div>`;
const day = (...rows) => `<div class="topics">${rows.join('')}</div>`;

test('긱뉴스 하루 목록을 읽고, 위험한 주소는 버린다', () => {
    const [a, b] = parseDay(day(row(1, 'A &lt;b&gt; &#39;c&#39;', 'https://a.com/?x=1&amp;y=2', 7), row(2, 'Ask', 'javascript:alert(1)', 1)));
    assert.deepEqual(a, { id: 1, title: "A <b> 'c'", url: 'https://a.com/?x=1&y=2', host: 'a.com', desc: '요약 & 내용', points: 7, comments: 2 });
    assert.equal(b.url, null);
    assert.equal(parseDay(day(row(3, '제목 <script', 'https://a.com/', 1)))[0].title, '제목');
    assert.deepEqual(parseDay(day()), []);
    assert.throws(() => parseDay('<html>점검 중</html>'));
});

test('유출 목록을 읽는다', () => {
    const { total, items } = parseLeaks('유출 사건 287건 <li><a href="/breach/kosha-2026-12/"><strong>공단 (KOSHA)</strong> (공단 (무단 반출)) — 2026-12-27 · 89,448명</a>: 요약…</li>');
    assert.equal(total, 287);
    assert.deepEqual(items[0], { url: 'https://leakedtoday.com/breach/kosha-2026-12/', name: '공단 (KOSHA)', where: '공단 (무단 반출)', date: '2026-12-27', size: '89,448명', sum: '요약…' });
    assert.throws(() => parseLeaks('<html></html>'));
    assert.equal(leakSize('4만 8,469명 (점주 3만 3,122명)'), '4만 8,469명');
    assert.equal(leakSize('일부 이용자 (규모 비공개)'), '규모 미공개');
    assert.equal(nearWork({ name: '블루칩스', where: '기프트카드 플랫폼' }), false);
    assert.equal(nearWork({ name: '근로복지공단', where: '' }), true);
});

test('탭 나누기', () => {
    assert.equal(tabOf('토스, 접근 키 탈취로 개인정보 유출'), 'safe');
    assert.equal(tabOf('1인 개발의 미래 - 인디 해킹을 떠나는 이유'), 'dev');
    assert.equal(tabOf('Anthropic, Claude 새 모델 출시'), 'ai');
    assert.equal(tabOf('Show GN: 개인 서재 앱'), 'tool');
    assert.notEqual(tabOf('해커톤·지원사업 찾기'), 'safe');
    assert.equal(tabOf('골드만삭스, 티맵 경영권 인수'), 'world');
});

test('한 쪽 안에서 그림이 겹치지 않고, 무거운 소식에는 농담을 붙이지 않는다', () => {
    const cuts = dress(Array.from({ length: 40 }, (_, i) => ({ id: i, title: 'AI 에이전트 출시', desc: '', points: 1 })));
    split(cuts, 6).forEach((p) => assert.equal(new Set(p.map((x) => x.pic)).size, p.length));
    const [sad] = dress([{ id: 1, title: 'Show GN 개발자 별세', desc: '', points: 1 }]);
    assert.equal(sad.quip, null);
    assert.equal(sad.sfx, undefined);
});

test('모든 소식이 어느 탭엔가 한 번씩 들어간다', () => {
    const items = ['AI 모델', '해킹 사고', '무료 도구', '모자이크 발견', 'Rust 컴파일러'].map((title, id) => ({ id, title, desc: '', points: id }));
    const by = sortByTab(items, 5);
    assert.equal(TABS.filter((t) => t.key !== 'today').flatMap((t) => by[t.key]).length, items.length);
    assert.ok(!by.today.some((x) => x.title.includes('컴파일러')));
    assert.deepEqual(split([1, 2, 3, 4, 5, 6, 7], 6).map((p) => p.length), [4, 3]);
});

test('너구리가 그린 소식은 그 그림과 대사로 맨 앞에 나오고, 그림 목록을 못 읽어도 소식은 나간다', async () => {
    const real = globalThis.fetch, url = process.env.VITE_SUPABASE_URL;
    process.env.VITE_SUPABASE_URL = 'http://db.test';
    let list = '{"2":"앗 뜨거!"}';
    globalThis.fetch = async (u) => (u.includes('db.test') ? new Response(list, { status: list ? 200 : 404 }) : new Response(day(row(1, 'AI 소식', 'https://a.com/', 90), row(2, 'Rust 컴파일러', 'https://b.com/', 1))));
    const open = async () => {
        const res = { setHeader(k, v) { this[k] = v; }, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; } };
        await handler({ method: 'GET', query: { day: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) } }, res);
        assert.match(res['Cache-Control'], /s-maxage=300, stale-while-revalidate=300$/);   // 오늘 것은 10분 넘게 옛 화면을 주지 않는다
        return res;
    };
    try {
        const [first, next] = dress(sortByTab((await open()).body.items, 5).today);
        assert.deepEqual([first.id, first.pic, first.quip], [2, 'http://db.test/storage/v1/object/public/ai-news/2.webp', '앗 뜨거!']);
        assert.equal(next.pic, 'conduct');
        for (list of ['', '<html>']) {
            const res = await open();
            assert.deepEqual([res.code, res.body.items.length, res.body.items.some((x) => x.art)], [200, 2, false]);
        }
    } finally { globalThis.fetch = real; if (url === undefined) delete process.env.VITE_SUPABASE_URL; else process.env.VITE_SUPABASE_URL = url; }
});

test('날짜가 이상하면 바깥에 묻지 않고 돌려보낸다', async () => {
    for (const query of [{}, { day: '2099-01-01' }, { day: '2026-13-40' }, { day: "2026-12-27' or 1" }]) {
        const res = { setHeader() {}, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; } };
        await handler({ method: 'GET', query }, res);
        assert.equal(res.code, 400);
    }
});

const model = (name, score, price = [1, 2]) => ({ name, model_creator: { name: '회사' }, evaluations: { artificial_analysis_intelligence_index: score }, pricing: { price_1m_input_tokens: price[0], price_1m_output_tokens: price[1] }, performance_v3: null });

test('AI 랭킹: 모델마다 가장 높은 점수 하나, 같은 점수는 공동 순위에 싼 것 먼저', () => {
    const top = pickTop([model('가 (Low)', 40), model('가 (Max, Default Fallback)', 65), model('나', 59, [3, 15]), model('다 (High)', 59, [2, 10]), model('라', 59, [null, null]), model('마', 55), model('점수 없음', null)], 4);
    assert.deepEqual(top.map((x) => [x.rank, x.tie, x.name, x.score]), [[1, false, '가', 65], [2, true, '다', 59], [2, true, '나', 59], [2, true, '라', 59]]);
    assert.equal(top[0].speed, null);
    assert.equal(pickTop([model('가', 9), model('나', 9)], 1)[0].tie, true);
    const items = Array.from({ length: 20 }, (_, i) => i);
    assert.deepEqual(rankPages(items, 7, 13).map((p) => p.length), [10, 10]);
    assert.deepEqual(rankPages(items, 0, 9).flat(), items);
    assert.deepEqual(rankPages([], 7, 13), []);
});

test('AI 랭킹: 열쇠가 없거나 로그인하지 않았으면 바깥에 묻지 않는다', async () => {
    const call = async (env) => {
        const old = { ...process.env };
        Object.assign(process.env, env);
        const res = { setHeader() {}, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; } };
        try { await rankHandler({ method: 'GET', headers: {} }, res); } finally { process.env = old; }
        return res.code;
    };
    assert.equal(await call({ AA_API_KEY: '' }), 500);
    assert.equal(await call({ AA_API_KEY: 'x', VITE_SUPABASE_URL: 'http://x', VITE_SUPABASE_ANON_KEY: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x' }), 401);
});

test('AI 랭킹: 하루 한 번만 받아 표에 담고, 여럿이 같이 열어도 한 명만 받는다', async () => {
    const real = globalThis.fetch, env = { ...process.env };
    Object.assign(process.env, { AA_API_KEY: 'x', VITE_SUPABASE_URL: 'http://db.test', VITE_SUPABASE_ANON_KEY: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x' });
    let row = { id: 1, at: null, items: null, tried_at: '1970-01-01T00:00:00Z' }, asked = 0, down = false;
    globalThis.fetch = async (input, init = {}) => {
        const url = new URL(input), json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
        if (url.host === 'artificialanalysis.ai') {
            asked++;
            return down ? json({}, 429) : json({ pagination: { total_pages: 2 }, data: Array.from({ length: 5 }, (_, i) => model(`모델${url.searchParams.get('page')}${i}`, 50 - i)) });
        }
        if (url.pathname === '/auth/v1/user') return json({ id: 'u1' });
        if (url.pathname === '/rest/v1/users') return json({ status: 'Active' });
        if (init.method !== 'PATCH') return json({ at: row.at, items: row.items });
        const before = url.searchParams.get('tried_at');
        if (before && !(row.tried_at < before.slice(3))) return json([]);
        row = { ...row, ...JSON.parse(init.body) };
        return json([{ id: 1 }]);
    };
    const open = async () => {
        const res = { setHeader() {}, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; } };
        await rankHandler({ method: 'GET', headers: { authorization: 'Bearer t' } }, res);
        return res;
    };
    try {
        const first = await Promise.all([open(), open(), open()]);
        assert.deepEqual([asked, first.filter((r) => r.code === 200).length], [2, 1]);       // 처음엔 한 명만 받고 나머지는 「잠시 뒤」
        assert.equal((await open()).body.items.length, 10);
        assert.equal(asked, 2);                                                              // 같은 날은 담아 둔 것만
        row = { ...row, at: '2026-01-01T00:00:00Z', tried_at: '2026-01-01T00:00:00Z' };
        down = true;
        const old = await open();
        assert.deepEqual([old.code, old.body.at, asked], [200, '2026-01-01T00:00:00Z', 3]);  // 못 받으면 옛 순위를 그대로
        await open();
        assert.equal(asked, 3);                                                              // 한 시간 안에는 다시 묻지 않는다
        row.tried_at = '2026-01-01T00:00:00Z';
        down = false;
        assert.notEqual((await open()).body.at, '2026-01-01T00:00:00Z');                     // 하루가 지났으면 새로 받아 담는다
        assert.equal(asked, 5);
    } finally { globalThis.fetch = real; process.env = env; }
});
