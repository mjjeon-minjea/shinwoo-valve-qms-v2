// 261222 부적합 보고서 「PDF 저장」 — 서버 함수 문지기 · 배포 설정 · 화면 단추 계약
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import handler from '../api/ncr-pdf.js';

const call = async (req) => {
    const res = { statusCode: 0, body: null, headersSent: false, headers: {},
        status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; this.headersSent = true; return this; },
        setHeader(k, v) { this.headers[k] = v; }, write() {}, end() { this.headersSent = true; } };
    await handler({ headers: {}, ...req }, res);
    return res;
};

test('PDF 저장 함수: POST 만 · 로그인 없으면 401 · 빈 내용 400 · 너무 크면 413(크롬을 띄우기 전에 거절)', async () => {
    process.env.VITE_SUPABASE_URL = 'http://127.0.0.1:9'; process.env.VITE_SUPABASE_ANON_KEY = 'a'; process.env.SUPABASE_SERVICE_ROLE_KEY = 's';
    assert.equal((await call({ method: 'GET' })).statusCode, 405);
    assert.equal((await call({ method: 'POST', body: { html: '<div class="ncrp-sheet"></div>' } })).statusCode, 401);
    const auth = { authorization: 'Bearer x' };
    assert.equal((await call({ method: 'POST', headers: auth, body: {} })).statusCode, 400);
    assert.equal((await call({ method: 'POST', headers: auth, body: { html: 'ncrp-sheet' + 'x'.repeat(4_300_000) } })).statusCode, 413);
    // 261222 예림 HOLD — 한글은 1자 3바이트: 글자 수 150만(4.2M 미만)이라도 바이트로 450만이면 413
    assert.equal((await call({ method: 'POST', headers: auth, body: { html: 'ncrp-sheet' + '가'.repeat(1_500_000) } })).statusCode, 413);
    // 한도 바로 아래(한글 섞임 · 바이트 4.2M 이하)는 크기 검사를 지나 인증 단계(가짜 주소라 401)로 간다
    assert.equal((await call({ method: 'POST', headers: auth, body: { html: 'ncrp-sheet' + '가'.repeat(1_399_000) } })).statusCode, 401);
});

test('PDF 저장 배포 설정: 함수 주소가 화면 주소(/(.*))보다 앞 · 크롬 파일 포함 · 한글 글꼴 2개 있음', () => {
    const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    const src = v.rewrites.map(r => r.source);
    assert.ok(src.indexOf('/api/ncr-pdf') > -1 && src.indexOf('/api/ncr-pdf') < src.indexOf('/(.*)'));
    assert.match(v.functions['api/ncr-pdf.js'].includeFiles, /@sparticuz\/chromium\/bin/);
    for (const f of ['NotoSansKR-Regular.ttf', 'NotoSansKR-Bold.ttf']) assert.ok(existsSync(new URL(`../fonts/${f}`, import.meta.url)), f);
});

test('인쇄 미리보기: 「PDF 저장」 단추가 첨부 본문을 다 불러올 때까지 막히고, 종이(.ncrp-sheet)를 보낸다', () => {
    const s = readFileSync(new URL('../src/components/NCRPrint.jsx', import.meta.url), 'utf8');
    assert.match(s, /onClick=\{savePdf\} disabled=\{pdfBusy \|\| pdfSaving\}/);
    assert.match(s, /className="ncrp-sheet" ref=\{sheetRef\}/);
    assert.match(s, /fetch\('\/api\/ncr-pdf'/);
    assert.match(s, /new Blob\(\[html\]\)\.size > 4_200_000/);   // 화면도 서버와 같은 바이트 한도로 먼저 잰다
});
