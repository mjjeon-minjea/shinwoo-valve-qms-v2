// api/approval-review.js 실행 검사 — 가짜 supabase(호출만 기록) · 네트워크 없음 · 암호는 시험용 가짜.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../api/approval-review.js';

const SECRET = 'x'.repeat(40);
const line = { no: '001', code: '1143400011', name: 'SSD-H12 GC200 400X400A', qty: 10, due: '2027-02-28', note: '', site: '' };
const base = { id: 'D261228001', order_no: 'P26C2801', requester: '홍길동', requested_at: '2026-12-28', lines: [line] };
const cell = ['400A', '1쪽', ''];
const result = { lines: [{ no: '001', code: '1143400011', size: '400x400', drawing: '' }], items: [{ no: 1, name: '사이즈', marks: ['ok'], cells: [[cell, cell, cell, cell, cell]] }] };
const AT = '2026-12-29T07:53:14+09:00';

function fakeSupabase({ prev = null, stored = [], fail = '' } = {}) {
    const calls = { update: [], insert: [], sign: [] };
    const out = (k, data) => (fail === k ? { data: null, error: { message: 'secret detail' } } : { data, error: null });
    return {
        calls,
        storage: { from: (b) => ({
            createSignedUploadUrl: async (path, opts) => { calls.sign.push([b, path, opts.upsert]); return out('sign', { signedUrl: `https://up/${path}` }); },
            list: async () => out('list', stored.map((name) => ({ name }))),
        }) },
        from: () => ({
            select: () => ({ eq: async () => out('select', prev ? [prev] : []) }),
            update: (row) => ({ eq: async (_, id) => { calls.update.push({ id, ...row }); return out('update', null); } }),
            insert: async (row) => { calls.insert.push(row); return out('insert', null); },
        }),
    };
}
async function call(body, { method = 'POST', auth = `Bearer ${SECRET}`, secret = SECRET, ...db } = {}) {
    const supabase = fakeSupabase(db);
    const res = { status(c) { this.code = c; return this; }, json(j) { this.body = j; return this; } };
    await createHandler({ supabase, secret })({ method, headers: auth ? { authorization: auth } : {}, body }, res);
    return { code: res.code, body: res.body, calls: supabase.calls };
}
const writes = (c) => c.update.length + c.insert.length + c.sign.length;

test('POST 만 · 암호 없으면 닫힘 · 틀리면 401', async () => {
    assert.equal((await call(base, { method: 'GET' })).code, 405);
    assert.equal((await call(base, { secret: 'short' })).code, 503);
    for (const auth of [null, `Bearer ${'y'.repeat(40)}`]) { const r = await call(base, { auth }); assert.equal(r.code, 401); assert.equal(writes(r.calls), 0); }
});
test('모양이 어긋나면 400, 아무것도 쓰지 않음', async () => {
    const it = result.items[0];
    for (const body of [null, [base], { ...base, id: 'a/b' }, { ...base, status: 'closed' }, { ...base, files: {} }, { ...base, requested_at: '2026-02-30' },
        { ...base, lines: [] }, { ...base, lines: [{ ...line, qty: 0 }] }, { ...base, result }, { ...base, reviewed_at: AT }, { ...base, reviewed_at: '2026-12-29', result },
        { ...base, reviewed_at: AT, result: { ...result, items: [{ ...it, marks: ['ok', 'ok'] }] } },
        { ...base, reviewed_at: AT, result: { ...result, items: [{ ...it, cells: [[cell, cell]] }] } },
        { id: base.id, upload: ['명판'] }, { id: base.id, upload: [] }, { ...base, upload: ['의뢰서'] }]) {
        const r = await call(body);
        assert.equal(r.code, 400, JSON.stringify(body)); assert.equal(writes(r.calls), 0);
    }
});
test('올릴 주소 — 정해진 경로만, 줄은 건드리지 않음', async () => {
    const r = await call({ id: base.id, upload: ['의뢰서', '제작도면'] });
    assert.deepEqual(r.calls.sign, [['approval-docs', 'D261228001/request.pdf', true], ['approval-docs', 'D261228001/drawing.pdf', true]]);
    assert.deepEqual(Object.keys(r.body.urls), ['의뢰서', '제작도면']); assert.equal(r.calls.insert.length + r.calls.update.length, 0);
});
test('새 의뢰 — 보관함에 있는 파일만 이어 줌, 상태는 표 기본값', async () => {
    const r = await call(base, { stored: ['request.pdf', '낯선파일.pdf'] });
    assert.deepEqual([r.code, r.body.created, r.body.files], [200, true, ['의뢰서']]);
    assert.deepEqual(r.calls.insert[0].files, { 의뢰서: 'D261228001/request.pdf' }); assert.equal('status' in r.calls.insert[0], false);
    assert.equal((await call({ id: 'D261228009', order_no: 'X' })).code, 400);
});
test('새 결과면 확인 대기로, 같은 결과를 다시 보내면 사람이 바꾼 상태를 지킴', async () => {
    const body = { id: base.id, approval_no: '6280', drawing_rev: 'R2', reviewed_at: AT, result };
    const a = await call(body, { prev: { id: base.id, reviewed_at: null } });
    assert.deepEqual([a.code, a.body.created, a.calls.update[0].status, a.calls.update[0].status_by], [200, false, 'check', null]);
    const b = await call(body, { prev: { id: base.id, reviewed_at: '2026-12-28T22:53:14+00:00' } });
    assert.equal(b.code, 200); assert.equal('status' in b.calls.update[0], false);
});
test('저장소 오류는 500, 원문은 싣지 않음', async () => {
    for (const [body, fail] of [[base, 'select'], [base, 'list'], [base, 'insert'], [{ id: base.id, upload: ['의뢰서'] }, 'sign']]) {
        const r = await call(body, { fail });
        assert.equal(r.code, 500, fail); assert.equal(JSON.stringify(r.body).includes('secret'), false);
    }
});
test('새 결과(도일출이 쓴 글)도 받고, 모양이 어긋나면 막음', async () => {
    const said = { 맨위한줄: '못 본 자료: 승인도', 이상한것: ['001 스크린 20 MESH: 의뢰서와 MES에 없음'], 애매한것: [], 표: [['001', '20 MESH', ['없음', ''], ['없음', ''], ['있음', '20 MESH'], ['못 봄', ''], ['다름', '30 MESH']]], 부품표: [['001', 'SCREEN', 'STS 304', 'STS 316', '다름']] };
    const send = (result) => call({ id: base.id, reviewed_at: AT, result }, { prev: { id: base.id, reviewed_at: null } });
    const ok = await send(said); assert.deepEqual([ok.code, ok.calls.update[0].status], [200, 'check']);
    for (const bad of [{ ...said, 이상한것: '글' }, { ...said, 표: [['001', '20 MESH', ['있음', '']]] }, { ...said, 표: [['001', 'x', ...Array(5).fill(['맞음', ''])]] }, { ...said, 부품표: [['001', 'SCREEN', '', '', '있음']] }]) assert.equal((await send(bad)).code, 400);
});
