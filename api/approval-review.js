import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';

// 헤르메스가 승인원 관리 화면에 의뢰 1건과 대조 결과를 넣는 전용 문(POST /api/approval-review).
// 파일은 본문에 싣지 않는다(제작도면 9MB > Vercel 본문 한도 4.5MB): { id, upload: ['의뢰서'] } 를 보내면 올릴 주소를 돌려주고,
// 그 주소로 PUT 한 뒤 줄을 보내면 보관함에 실제로 있는 파일만 화면에 이어 준다.
const BUCKET = 'approval-docs';
const FILES = { 의뢰서: 'request.pdf', 승인도: 'approval.pdf', 제작도면: 'drawing.pdf' };
const NEED = ['order_no', 'requester', 'requested_at', 'lines'];   // 새 의뢰에는 필수
const MARKS = ['ok', 'none', 'bad', 'warn', 'wait'], FLAGS = ['', 'miss', 'diff', 'ask'], DOCS = 5;

const str = (v, max) => typeof v === 'string' && v.length <= max;
const filled = (v, max) => str(v, max) && v.trim() !== '';
const list = (v, max, ok) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(ok);
const realDate = (v) => str(v, 10) && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const isLine = (x) => filled(x?.no, 10) && filled(x.code, 40) && filled(x.name, 200) && Number.isInteger(x.qty) && x.qty > 0
    && realDate(x.due) && str(x.note, 2000) && str(x.site, 300);
const isCell = (c) => Array.isArray(c) && c.length === 3 && str(c[0], 1000) && str(c[1], 500) && FLAGS.includes(c[2]);
/* 화면이 줄 수 · 문서 수를 믿고 그리므로 모양이 어긋난 결과는 여기서 막는다 */
const isResult = (r) => list(r?.lines, 50, (l) => filled(l?.no, 10) && filled(l.code, 40) && str(l.size, 60) && str(l.drawing, 60))
    && list(r.items, 40, (it) => Number.isInteger(it?.no) && filled(it.name, 60)
        && list(it.marks, 50, (m) => MARKS.includes(m)) && it.marks.length === r.lines.length
        && list(it.cells, 50, (row) => list(row, DOCS, isCell) && row.length === DOCS) && it.cells.length === r.lines.length);

/* 새 결과: 도일출이 쓴 글 그대로. 글 두 묶음, 특이사항 표(라인, 이름, 문서 5칸의 [있음·다름·없음·못 봄, 인용]),
   승인도와 제작도면의 부품표(라인, 부품, 승인도 값, 제작도면 값, 결과). 빈 목록도 정상이다(승인도를 못 받은 건 등) */
const rows = (v, max, ok) => Array.isArray(v) && v.length <= max && v.every(ok);
const says = (v) => rows(v, 60, (x) => filled(x, 1000));
const isPart = (x) => Array.isArray(x) && x.length === 5 && filled(x[0], 100) && filled(x[1], 300) && str(x[2], 500) && str(x[3], 500) && ['같음', '다름', '없음', '못 봄'].includes(x[4]);
const isSaid = (r) => str(r?.맨위한줄, 1000) && says(r.이상한것) && says(r.애매한것) && rows(r.부품표, 300, isPart) && rows(r.표, 200, (row) => Array.isArray(row) && row.length === 2 + DOCS
    && filled(row[0], 100) && filled(row[1], 300) && row.slice(2).every((c) => Array.isArray(c) && c.length === 2 && ['있음', '다름', '없음', '못 봄'].includes(c[0]) && str(c[1], 2000)));

const RULES = {
    order_no: [(v) => filled(v, 40), '문자열 1~40자'],
    requester: [(v) => filled(v, 40), '문자열 1~40자'],
    requested_at: [realDate, '실제 있는 YYYY-MM-DD'],
    lines: [(v) => list(v, 50, isLine), '줄 1~50개 · 각 no·code·name·qty·due·note·site'],
    approval_no: [(v) => str(v, 40), '문자열 40자 이하'],
    drawing_rev: [(v) => str(v, 40), '문자열 40자 이하'],
    reviewed_at: [(v) => str(v, 40) && /T.*(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v)), '시간대가 붙은 ISO 시각'],
    result: [(v) => isSaid(v) || isResult(v), '새 모양(맨위한줄·이상한것·애매한것·표·부품표) 또는 옛 19항목 모양'],
};

export function validate(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return ['본문은 JSON 객체 1개여야 합니다'];
    const { id, upload, ...fields } = body, errors = [];
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{3,40}$/.test(id)) errors.push('id: 필수 · 영문·숫자·_- 3~40자');
    if (upload !== undefined) {
        if (!list(upload, 3, (k) => Object.hasOwn(FILES, k))) errors.push(`upload: ${Object.keys(FILES).join('·')} 중에서`);
        if (Object.keys(fields).length) errors.push('upload: 올릴 주소를 받을 때는 id 와 upload 만');
        return errors;
    }
    for (const [k, v] of Object.entries(fields)) {
        if (!Object.hasOwn(RULES, k)) errors.push(`${k}: 받지 않는 칸`);
        else if (!RULES[k][0](v)) errors.push(`${k}: ${RULES[k][1]}`);
    }
    if (('result' in fields) !== ('reviewed_at' in fields)) errors.push('result · reviewed_at: 같이 보내야 합니다');
    return errors;
}

export function createHandler({ supabase, secret }) {
    return async function handler(req, res) {
        const fail = (code, error) => res.status(code).json({ ok: false, error });
        if (req.method !== 'POST') return fail(405, 'POST 만 받습니다');
        if (typeof secret !== 'string' || secret.length < 32) return fail(503, '문이 닫혀 있습니다');

        const got = Buffer.from(req.headers?.authorization || '');
        const want = Buffer.from(`Bearer ${secret}`);
        if (got.length !== want.length || !timingSafeEqual(got, want)) return fail(401, '인증 실패');

        let body = req.body;
        if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
        const errors = validate(body);
        if (errors.length) return res.status(400).json({ ok: false, errors });
        if (!supabase) return fail(500, '서버 설정 없음');

        const { id, upload, ...fields } = body;
        const bucket = supabase.storage.from(BUCKET);
        try {
            if (upload) {
                const urls = {};
                for (const k of upload) {
                    const { data, error } = await bucket.createSignedUploadUrl(`${id}/${FILES[k]}`, { upsert: true });
                    if (error) return fail(500, '올릴 주소를 만들지 못함');
                    urls[k] = data.signedUrl;
                }
                return res.status(200).json({ ok: true, id, urls });
            }

            const old = await supabase.from('approval_reviews').select('id,reviewed_at').eq('id', id);
            if (old.error) return fail(500, '의뢰 확인 실패');
            const prev = old.data?.[0];
            const missing = prev ? [] : NEED.filter((k) => !(k in fields));
            if (missing.length) return res.status(400).json({ ok: false, errors: missing.map((k) => `${k}: 새 의뢰에는 필수`) });
            const kept = await bucket.list(id);
            if (kept.error) return fail(500, '파일 확인 실패');
            const names = kept.data.map((f) => f.name);
            const files = Object.fromEntries(Object.entries(FILES).filter(([, f]) => names.includes(f)).map(([k, f]) => [k, `${id}/${f}`]));

            const row = { ...fields, files, updated_at: new Date().toISOString() };
            // 새 결과면 사람이 다시 보게 「확인 대기」로 돌린다. 같은 결과를 다시 보낸 것이면 사람이 바꾼 상태를 지킨다.
            if (fields.result && Date.parse(fields.reviewed_at) !== Date.parse(prev?.reviewed_at)) Object.assign(row, { status: 'check', status_by: null, status_at: null });
            const table = supabase.from('approval_reviews');
            const { error } = prev ? await table.update(row).eq('id', id) : await table.insert({ id, ...row });
            if (error) return fail(500, '의뢰 저장 실패');
            return res.status(200).json({ ok: true, id, created: !prev, files: Object.keys(files) });
        } catch {
            return fail(500, '서버 오류');
        }
    };
}

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
let defaultHandler;
export default function handler(req, res) {
    defaultHandler ??= createHandler({
        supabase: url && key ? createClient(url, key) : null,
        secret: process.env.APPROVAL_REVIEW_SECRET,
    });
    return defaultHandler(req, res);
}
