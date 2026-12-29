import { createClient } from '@supabase/supabase-js';

/* 메인화면 > AI NEWS > AI 랭킹 (261228) — Artificial Analysis 공식 무료 API 에서 지능 점수를 받아 위 20개만 준다.
   열쇠(AA_API_KEY)는 서버에만 둔다. 이용약관이 자료를 밖에 공개하지 못하게 하므로 승인된 회원에게만 준다.
   새로 받을 때마다 5번 묻는데 무료 한도가 하루 100번이라, 하루 한 번만 받아 표 ai_rank 한 줄에 담아 두고 모두 그걸 본다. */
const API = 'https://artificialanalysis.ai/api/v2/language/models/free';
const DAY = 24 * 3600e3;
const RETRY = 3600e3;

/* 같은 모델이 설정(Max · High …)마다 따로 오므로 가장 높은 점수 하나만 남긴다. 점수가 같으면 공동 순위, 싼 것 먼저 */
export const pickTop = (models, n = 20) => {
    const best = new Map();
    for (const m of models) {
        const raw = m.evaluations?.artificial_analysis_intelligence_index;
        if (raw == null) continue;
        const name = m.name.replace(/\s*\([^)]*\)$/, '');
        if (best.get(name)?.raw >= raw) continue;
        best.set(name, {
            raw, name, maker: m.model_creator?.name || '', score: Math.round(raw), speed: m.performance_v3?.mean_output_tokens_per_second ?? null,
            input: m.pricing?.price_1m_input_tokens ?? null, output: m.pricing?.price_1m_output_tokens ?? null,
        });
    }
    const cost = (x) => (x.input == null || x.output == null ? 1e9 : x.input + x.output);
    const list = [...best.values()].sort((a, b) => b.score - a.score || cost(a) - cost(b));
    return list.slice(0, n).map(({ raw, ...x }) => {
        const same = list.filter((y) => y.score === x.score);
        return { ...x, rank: list.indexOf(same[0]) + 1, tie: same.length > 1 };
    });
};

const read = async (key, page) => {
    const r = await fetch(`${API}?page=${page}`, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) throw new Error(r.status === 429 ? '오늘 조회 한도를 다 썼습니다' : `응답 ${r.status}`);
    return r.json();
};

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') return res.status(405).json({ error: 'GET 요청만 지원합니다.' });
    const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service, AA_API_KEY: key } = process.env;
    if (!url || !anon || !service || !key) return res.status(500).json({ error: 'AI 랭킹을 받아 올 열쇠가 아직 없습니다.' });
    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) return res.status(401).json({ error: '로그인 정보가 없습니다. 다시 로그인해 주세요.' });
    try {
        const { data: { user }, error } = await createClient(url, anon).auth.getUser(token);
        if (error || !user) return res.status(401).json({ error: '로그인이 만료되었습니다. 다시 로그인해 주세요.' });
        const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
        const { data: me } = await admin.from('users').select('status').eq('auth_id', user.id).single();
        if (me?.status !== 'Active') return res.status(403).json({ error: '승인된 회원만 볼 수 있습니다.' });

        const { data: kept, error: miss } = await admin.from('ai_rank').select('at, items').eq('id', 1).single();
        if (miss) throw new Error('순위를 담아 둘 표를 읽지 못했습니다');
        if (!kept.at || Date.now() - Date.parse(kept.at) > DAY) {
            // 여럿이 한꺼번에 열어도 tried_at 을 먼저 바꾼 한 명만 받으러 간다. 실패하면 한 시간 뒤에 다시 해 본다
            const { data: mine } = await admin.from('ai_rank').update({ tried_at: new Date().toISOString() })
                .eq('id', 1).lt('tried_at', new Date(Date.now() - RETRY).toISOString()).select('id');
            if (mine?.length) {
                try {
                    const first = await read(key, 1);
                    const rest = await Promise.all(Array.from({ length: first.pagination.total_pages - 1 }, (_, i) => read(key, i + 2)));
                    const items = pickTop([first, ...rest].flatMap((p) => p.data));
                    if (items.length < 4) throw new Error('순위 자료 형식이 바뀌었습니다');
                    const fresh = { at: new Date().toISOString(), items };
                    await admin.from('ai_rank').update(fresh).eq('id', 1);
                    return res.status(200).json(fresh);
                } catch (e) { if (!kept.items) throw e; }   // 새로 못 받으면 담아 둔 순위를 그대로 보여 준다(화면에 받은 날이 찍힌다)
            }
        }
        if (!kept.items) throw new Error('지금 처음 받아 오는 중입니다. 잠시 뒤 다시 열어 주세요');
        return res.status(200).json(kept);
    } catch (e) {
        return res.status(502).json({ error: `순위를 가져오지 못했습니다. (${e.message})` });
    }
}
