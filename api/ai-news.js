/* 메인화면 > AI NEWS (261228) — 긱뉴스 하루 목록과 「오늘도 털렸어?」 목록을 읽어 JSON 으로 준다.
   공개 글만 읽고 DB·열쇠를 쓰지 않는다. 두 사이트에 부담을 주지 않게 Vercel 캐시로 묶는다(오늘 5분 — 아침에 그림이 붙는 대로 보이게 · 지난 날 하루 · 유출 3시간).
   너구리가 그린 기사별 그림(261230)은 공개 보관함 ai-news 에 있다: <날짜>.json = {"소식 번호": "밸봇 대사"}, <소식 번호>.webp = 그림. */
const UA = 'ShinwooValve-QMS/1.0 (+https://shinwoo-valve-qms-mainweb-v2.vercel.app)';
const HADA = 'https://news.hada.io/';
const LEAK = 'https://leakedtoday.com/';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const text = (s = '') => s.replace(/<[^>]*(>|$)/g, '')   // 닫히지 않은 태그까지 지운다
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10)) : NAMED[name] ?? all))
    .replace(/\s+/g, ' ').trim();
const pick = (s, re) => s.match(re)?.[1] ?? '';

export const parseDay = (html) => {
    if (!html.includes('class="topics"')) throw new Error('긱뉴스 화면 구조가 바뀌었습니다.');
    return html.split("<div class='topic_row'").slice(1).map((row) => {
        const url = text(pick(row, /<a href='([^']*)'[^>]*class='topic-title-link'/));
        return {
            id: Number(pick(row, /data-topic-state-id='(\d+)'/)),
            title: text(pick(row, /topic-title-heading'>([\s\S]*?)<\/h2>/)),
            url: /^https?:\/\//.test(url) ? url : null,   // 긱뉴스 안의 글(Ask)이면 바깥 주소가 없다
            host: text(pick(row, /topicurl>\(([\s\S]*?)\)/)),
            desc: text(pick(row, /class='topicdesc'>([\s\S]*?)<\/div>/)),
            points: Number(pick(row, /id='tp\d+'>(\d+)/)),
            comments: Number(pick(row, /data-topic-comment-count='(\d+)'/)),
        };
    }).filter((x) => x.id && x.title);
};

export const parseLeaks = (html) => {
    const items = [...html.matchAll(/<li><a href="(\/breach\/[\w-]+\/)"><strong>([\s\S]*?)<\/strong>([\s\S]*?)<\/a>:?([\s\S]*?)<\/li>/g)].map(([, path, name, rest, sum]) => {
        const [, where, date, size] = text(rest).match(/^\(?([\s\S]*?)\)? — (\d{4}-\d\d-\d\d) · ([\s\S]*)$/) || [];
        return { url: LEAK + path.slice(1), name: text(name), where, date, size, sum: text(sum) };
    }).filter((x) => x.date);
    if (!items.length) throw new Error('「오늘도 털렸어?」 화면 구조가 바뀌었습니다.');
    return { total: Number(pick(html, /유출 사건 ([\d,]+)건/).replace(/,/g, '')), items };
};

const read = async (url) => {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) throw new Error(`${new URL(url).host} 응답 ${r.status}`);
    return r.text();
};

/* 그날 그려 둔 그림 목록. 아직 없거나 못 읽어도 소식은 그대로 나가야 하므로 빈 목록으로 본다 */
const drawn = (box, day) => read(`${box}${day}.json`).then(JSON.parse).catch(() => ({}));

export default async function handler(req, res) {
    if (req.method !== 'GET') return res.status(405).json({ error: 'GET 요청만 지원합니다.' });
    const { day, leaks } = req.query;
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const keep = (sec) => res.setHeader('Cache-Control', `public, max-age=60, s-maxage=${sec}, stale-while-revalidate=${sec}`);
    try {
        if (leaks) {
            const data = parseLeaks(await read(LEAK));
            keep(10800);
            return res.status(200).json(data);
        }
        if (!/^20\d\d-\d\d-\d\d$/.test(day || '') || Number.isNaN(Date.parse(day)) || day > today) return res.status(400).json({ error: '날짜가 올바르지 않습니다.' });
        const box = `${process.env.VITE_SUPABASE_URL}/storage/v1/object/public/ai-news/`;
        const [art, ...pages] = await Promise.all([drawn(box, day), ...[1, 2].map((p) => read(`${HADA}past?day=${day}&page=${p}`))]);
        const items = [...new Map(pages.flatMap(parseDay).map((x) => [x.id, x.id in art ? { ...x, art: `${box}${x.id}.webp`, say: art[x.id] } : x])).values()];
        keep(day === today ? 300 : 86400);
        return res.status(200).json({ day, items });
    } catch (e) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(502).json({ error: `소식을 가져오지 못했습니다. (${e.message})` });
    }
}
