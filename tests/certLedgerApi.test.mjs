// api/cert-ledger.js 실행 검사 — 가짜 supabase(호출만 기록) · 네트워크 없음 · 암호는 시험용 가짜.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../api/cert-ledger.js';

const SECRET = 'x'.repeat(40);
const PDF = Buffer.from('%PDF-1.4 test').toString('base64');

function fakeSupabase({ updated = 1 } = {}) {
    const calls = { update: [], insert: [], upload: [], select: [] };
    return {
        calls,
        storage: { from: (bucket) => ({ upload: async (path, buf, opts) => { calls.upload.push({ bucket, path, opts, size: buf.length }); return { error: null }; } }) },
        from: (table) => ({
            select: () => ({ eq: async (col, val) => { calls.select.push({ table, col, val }); return { data: Array(updated).fill({ id: val }), error: null }; } }),
            update: (row) => ({ eq: (col, val) => ({ select: async () => { calls.update.push({ table, row, col, val }); return { data: Array(updated).fill({ id: val }), error: null }; } }) }),
            insert: async (row) => { calls.insert.push({ table, row }); return { error: null }; },
        }),
    };
}

async function call({ method = 'POST', auth = `Bearer ${SECRET}`, body, secret = SECRET, supabase = fakeSupabase() } = {}) {
    const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(j) { this.body = j; return this; } };
    await createHandler({ supabase, secret })({ method, headers: auth ? { authorization: auth } : {}, body }, res);
    return { res, supabase };
}

const base = { id: 'G261221001', customer: 'aalberts' };

test('POST 가 아니면 405', async () => assert.equal((await call({ method: 'GET' })).res.code, 405));
test('암호 없거나 짧으면 503', async () => {
    assert.equal((await call({ secret: null, body: base })).res.code, 503);
    assert.equal((await call({ secret: 'short', body: base })).res.code, 503);
});
test('머리 없음·틀린 암호 401', async () => {
    assert.equal((await call({ auth: null, body: base })).res.code, 401);
    assert.equal((await call({ auth: `Bearer ${'y'.repeat(40)}`, body: base })).res.code, 401);
});
test('검증 오류 400', async () => {
    for (const body of [
        { ...base, id: 'a/' },
        { ...base, extra: 1 },
        { ...base, coc_file: 'x' },
        { ...base, notice_date: '2026-02-30' },
        { ...base, rev: 'R0', coc_pdf: Buffer.from('hello').toString('base64') },
        { ...base, coc_pdf: PDF },
        { ...base, qty: 1.5 },
        [base],
    ]) {
        const { res, supabase } = await call({ body });
        assert.equal(res.code, 400, JSON.stringify(body));
        assert.equal(res.body.ok, false);
        assert.equal(supabase.calls.update.length + supabase.calls.upload.length, 0);
    }
});
test('기존 줄 갱신 — 보낸 칸 + updated_at 만, insert 안 부름', async () => {
    const { res, supabase } = await call({ body: { id: 'G261221001', memo: '메모', qty: 3 } });
    assert.equal(res.code, 200);
    assert.deepEqual(res.body, { ok: true, id: 'G261221001', created: false, kept: [] });
    const u = supabase.calls.update[0];
    assert.deepEqual(Object.keys(u.row).sort(), ['memo', 'qty', 'updated_at']);
    assert.equal(u.table, 'cert_ledger');
    assert.deepEqual([u.col, u.val], ['id', 'G261221001']);
    assert.equal(supabase.calls.insert.length, 0);
});
test('새 줄 — update 0건이면 insert', async () => {
    const { res, supabase } = await call({ body: { ...base, notice_date: '2026-12-21' }, supabase: fakeSupabase({ updated: 0 }) });
    assert.equal(res.code, 200);
    assert.equal(res.body.created, true);
    assert.equal(supabase.calls.insert[0].row.id, 'G261221001');
    assert.equal(supabase.calls.insert[0].row.customer, 'aalberts');
});
test('새 줄인데 customer 없음 → 400, insert 안 부름', async () => {
    const { res, supabase } = await call({ body: { id: 'G261221001', memo: 'm' }, supabase: fakeSupabase({ updated: 0 }) });
    assert.equal(res.code, 400);
    assert.equal(supabase.calls.insert.length, 0);
});
test('PDF 올림 — 한 요청 1개 · 판별 경로 · 덮어쓰기 끔 · 파일 칸 반영', async () => {
    const supabase = fakeSupabase();
    const r1 = await call({ supabase, body: { ...base, rev: 'R1', report_pdf: PDF } });
    const { res } = await call({ supabase, body: { ...base, rev: 'R1', coc_pdf: PDF } });
    assert.equal(res.code, 200);
    assert.equal(res.body.coc_file, 'aalberts/G261221001/coc_R1.pdf');
    assert.equal(r1.res.body.report_file, 'aalberts/G261221001/passivation_R1.pdf');
    assert.deepEqual(res.body.kept, []);
    assert.deepEqual(supabase.calls.upload.map((u) => [u.bucket, u.path, u.opts.upsert, u.opts.contentType]), [
        ['cert-docs', 'aalberts/G261221001/passivation_R1.pdf', false, 'application/pdf'],
        ['cert-docs', 'aalberts/G261221001/coc_R1.pdf', false, 'application/pdf'],
    ]);
    const row = supabase.calls.update[1].row;
    assert.equal(row.coc_file, 'aalberts/G261221001/coc_R1.pdf');
    assert.equal('coc_pdf' in row, false);
});
test('PDF 검증 — rev 없는 report_pdf · 한 요청에 PDF 2개는 400, 올리지 않음', async () => {
    for (const body of [{ ...base, report_pdf: PDF }, { ...base, rev: 'R0', coc_pdf: PDF, report_pdf: PDF }]) {
        const { res, supabase } = await call({ body });
        assert.equal(res.code, 400);
        assert.equal(supabase.calls.upload.length, 0);
    }
});
test('같은 id·판 파일이 이미 있으면 덮어쓰지 않고 kept 로 알림 · 파일 칸은 채움 · 다른 올리기 오류는 500', async () => {
    const sb = fakeSupabase();
    sb.storage = { from: () => ({ upload: async () => ({ error: { statusCode: '409', message: 'The resource already exists' } }) }) };
    const { res, supabase } = await call({ supabase: sb, body: { ...base, rev: 'R0', coc_pdf: PDF } });
    assert.equal(res.code, 200);
    assert.deepEqual(res.body.kept, ['coc_file']);
    assert.equal(supabase.calls.update[0].row.coc_file, 'aalberts/G261221001/coc_R0.pdf');
    sb.storage = { from: () => ({ upload: async () => ({ error: { statusCode: '500', message: 'boom' } }) }) };
    assert.equal((await call({ supabase: sb, body: { ...base, rev: 'R0', coc_pdf: PDF } })).res.code, 500);
});
test('새 id 에 PDF 만 보내면 400 — 올리지도 줄을 만들지도 않음', async () => {
    const { res, supabase } = await call({ supabase: fakeSupabase({ updated: 0 }), body: { ...base, rev: 'R0', report_pdf: PDF } });
    assert.equal(res.code, 400);
    assert.deepEqual([supabase.calls.select.length, supabase.calls.upload.length, supabase.calls.update.length, supabase.calls.insert.length], [1, 0, 0, 0]);
});
test('Supabase 오류는 500, 원문 안 실음', async () => {
    const sb = fakeSupabase();
    sb.from = () => ({ update: () => ({ eq: () => ({ select: async () => ({ data: null, error: { message: 'secret detail' } }) }) }) });
    const { res } = await call({ body: base, supabase: sb });
    assert.equal(res.code, 500);
    assert.doesNotMatch(JSON.stringify(res.body), /secret detail/);
});
