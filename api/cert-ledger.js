import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';

// 헤르메스가 성적서 관리 > Aalberts 대장에 발급 건 1줄을 넣는 전용 문(POST /api/cert-ledger).
const MAX_PDF = 3 * 1024 * 1024;
const TEXT300 = ['basis_doc', 'po', 'order_no', 'item', 'flow'];
const TEXT2000 = ['report_note', 'customer_ref', 'customer_note', 'memo'];
const ALLOWED = new Set(['id', 'customer', 'coc_no', 'rev', 'notice_date', 'qty', 'report_nos',
    'customer_check', 'coc_pdf', 'report_pdf', ...TEXT300, ...TEXT2000]);

const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const realDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

function decodePdf(v) {
    if (typeof v !== 'string' || v.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(v)) return null;
    const buf = Buffer.from(v, 'base64');
    return buf.length <= MAX_PDF && buf.subarray(0, 4).toString('latin1') === '%PDF' ? buf : null;
}

export function validate(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { errors: ['본문은 JSON 객체 1개여야 합니다'] };
    const errors = [];
    const bad = (k, why) => errors.push(`${k}: ${why}`);
    for (const k of Object.keys(body)) if (!ALLOWED.has(k)) bad(k, '받지 않는 칸');
    const b = body;
    if (typeof b.id !== 'string' || !/^[A-Za-z0-9_-]{3,40}$/.test(b.id)) bad('id', '필수 · 영문·숫자·_- 3~40자');
    if ('customer' in b && b.customer !== 'aalberts') bad('customer', "'aalberts' 만");
    if ('coc_no' in b && (typeof b.coc_no !== 'string' || !/^G\d{9}$/.test(b.coc_no))) bad('coc_no', 'G+숫자 9자리');
    if ('rev' in b && (typeof b.rev !== 'string' || !/^R\d{1,2}$/.test(b.rev))) bad('rev', 'R+숫자 1~2자리');
    if ('notice_date' in b && !realDate(b.notice_date)) bad('notice_date', '실제 있는 YYYY-MM-DD');
    for (const k of TEXT300) if (k in b && !isStr(b[k], 300)) bad(k, '문자열 300자 이하');
    for (const k of TEXT2000) if (k in b && !isStr(b[k], 2000)) bad(k, '문자열 2,000자 이하');
    if ('qty' in b && !(Number.isInteger(b.qty) && b.qty >= 1 && b.qty <= 1000000)) bad('qty', '정수 1~1,000,000');
    if ('report_nos' in b && !(Array.isArray(b.report_nos) && b.report_nos.length <= 20
        && b.report_nos.every((s) => typeof s === 'string' && /^[A-Za-z0-9-]{3,40}$/.test(s)))) bad('report_nos', '문자열 배열 20개 이하 · 각 영문·숫자·- 3~40자');
    if ('customer_check' in b && !['matched', 'recorded', 'unknown'].includes(b.customer_check)) bad('customer_check', 'matched·recorded·unknown 중 하나');
    const pdfs = {};
    for (const k of ['coc_pdf', 'report_pdf']) {
        if (!(k in b)) continue;
        pdfs[k] = decodePdf(b[k]);
        if (!pdfs[k]) bad(k, 'base64 PDF(%PDF 로 시작) 3MB 이하');
    }
    if (('coc_pdf' in b || 'report_pdf' in b) && !('rev' in b)) bad('rev', 'PDF 를 보낼 때는 필수');
    if ('coc_pdf' in b && 'report_pdf' in b) bad('report_pdf', 'PDF 는 한 요청에 1개(Vercel 본문 한도 4.5MB)');
    return { errors, pdfs };
}

export function createHandler({ supabase, secret }) {
    return async function handler(req, res) {
        if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST 만 받습니다' });
        if (typeof secret !== 'string' || secret.length < 32) return res.status(503).json({ ok: false, error: '문이 닫혀 있습니다' });

        const got = Buffer.from(req.headers?.authorization || '');
        const want = Buffer.from(`Bearer ${secret}`);
        if (got.length !== want.length || !timingSafeEqual(got, want)) return res.status(401).json({ ok: false, error: '인증 실패' });

        let body = req.body;
        if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
        const { errors, pdfs } = validate(body);
        if (errors.length) return res.status(400).json({ ok: false, errors });
        if (!supabase) return res.status(500).json({ ok: false, error: '서버 설정 없음' });

        const { id, coc_pdf: _c, report_pdf: _r, ...fields } = body;
        const files = {};
        const kept = [];
        try {
            // PDF 는 이미 접수된 줄에만 올린다(새 id 에 PDF 만 와서 400 뒤 파일만 남는 일을 막는다).
            if (pdfs.coc_pdf || pdfs.report_pdf) {
                const ex = await supabase.from('cert_ledger').select('id').eq('id', id);
                if (ex.error) return res.status(500).json({ ok: false, error: '대장 확인 실패' });
                if (!ex.data?.length) return res.status(400).json({ ok: false, errors: ['PDF: 접수된 줄에만 올릴 수 있습니다(접수 줄을 먼저 보내세요)'] });
            }
            if (pdfs.coc_pdf) files.coc_file = `aalberts/${id}/coc_${body.rev}.pdf`;
            if (pdfs.report_pdf) files.report_file = `aalberts/${id}/passivation_${body.rev}.pdf`;
            for (const [col, buf] of [['coc_file', pdfs.coc_pdf], ['report_file', pdfs.report_pdf]]) {
                if (!buf) continue;
                // 같은 id·판 파일이 이미 있으면 덮어쓰지 않고 둔다(다시 보내도 처음 올린 것이 남는다).
                const { error } = await supabase.storage.from('cert-docs')
                    .upload(files[col], buf, { contentType: 'application/pdf', upsert: false });
                if (!error) continue;
                if (String(error.statusCode ?? error.status) !== '409' && !/already exists/i.test(error.message || '')) {
                    return res.status(500).json({ ok: false, error: 'PDF 올리기 실패' });
                }
                kept.push(col);
            }

            // customer 가 NOT NULL 이라 upsert 로는 부분 갱신이 안 된다 → update 먼저, 0줄이면 insert.
            const row = { ...fields, ...files, updated_at: new Date().toISOString() };
            const upd = await supabase.from('cert_ledger').update(row).eq('id', id).select('id');
            if (upd.error) return res.status(500).json({ ok: false, error: '대장 갱신 실패' });
            let created = false;
            if (!upd.data?.length) {
                if (!fields.customer) return res.status(400).json({ ok: false, errors: ['customer: 새 줄에는 필수'] });
                const ins = await supabase.from('cert_ledger').insert({ id, ...row });
                if (ins.error) return res.status(500).json({ ok: false, error: '대장 추가 실패' });
                created = true;
            }
            return res.status(200).json({ ok: true, id, created, ...files, kept });
        } catch {
            return res.status(500).json({ ok: false, error: '서버 오류' });
        }
    };
}

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
let defaultHandler;
export default function handler(req, res) {
    defaultHandler ??= createHandler({
        supabase: url && key ? createClient(url, key) : null,
        secret: process.env.CERT_LEDGER_SECRET,
    });
    return defaultHandler(req, res);
}
