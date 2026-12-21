import { createClient } from '@supabase/supabase-js';
import puppeteer from 'puppeteer-core';
import { copyFile, mkdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

/* 261222 부적합 보고서 「PDF 저장」 — 화면의 인쇄 미리보기(.ncrp-sheet)를 받아 크롬 인쇄 엔진으로 PDF 를 만든다.
   「인쇄하기 → PDF로 저장」과 같은 엔진 · 같은 인쇄 CSS(@page A4 · 쪽 나눔)라 글자가 살아 있는 정본 PDF 가 나온다(화면 캡처 아님).
   · 받은 HTML 은 믿지 않는다 — 스크립트 끔 · 바깥 주소는 같은 사이트 · Supabase · 구글 글꼴만.
   · 서버(리눅스 크롬)에는 영문 글꼴(Open Sans)뿐이라 한글이 통째로 빠진다(261222 노트북 시험으로 확인) — 저장소 fonts\ 의 Noto Sans KR 을
     크롬을 띄우기 전에 임시 글꼴 폴더로 복사한다. 시스템 글꼴이 되므로 고정폭(파일명) 칸 한글도 찍힌다. 화면의 맑은 고딕과 모양만 조금 다르다.
   · shortcut: 요청 본문은 Vercel 한도(4.5MB) 안이어야 한다 — PDF 첨부 쪽 그림이 많아 넘치면 「인쇄하기 → PDF로 저장」을 안내한다. 자주 걸리면 저장소 경유로 바꾼다.
     한도는 바이트로 잰다(한글 1자 = 3바이트 — 글자 수로 재면 한글이 많은 문서가 검사를 빠져나간다 · 261222 예림 HOLD). 화면(NCRPrint)도 같은 값으로 보내기 전에 잰다. */
export const MAX_HTML_BYTES = 4_200_000;

const launch = async () => {
    if (process.env.VERCEL) {
        const chromium = (await import('@sparticuz/chromium')).default;
        const executablePath = await chromium.executablePath();   // 임시 폴더에 크롬과 기본 글꼴 설정을 푼다
        const fonts = join(tmpdir(), 'fonts');                     // 그 글꼴 설정이 읽는 폴더
        await mkdir(fonts, { recursive: true });
        // new URL(글자 그대로, import.meta.url) — Vercel 이 이 두 파일을 함수 묶음에 자동으로 싣는다(주소를 조립하면 빠진다)
        await copyFile(new URL('../fonts/NotoSansKR-Regular.ttf', import.meta.url), join(fonts, 'NotoSansKR-Regular.ttf'));
        await copyFile(new URL('../fonts/NotoSansKR-Bold.ttf', import.meta.url), join(fonts, 'NotoSansKR-Bold.ttf'));
        return puppeteer.launch({ args: chromium.args, executablePath, headless: true });
    }
    // 개발웹(노트북) — 설치된 크롬을 화면 없이 따로 띄운다(차장님 크롬 창 · 프로필과 무관)
    return puppeteer.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
};

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'POST 요청만 지원합니다.' });

    const { VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service } = process.env;
    if (!url || !anon || !service) return res.status(500).json({ error: '서버 환경 변수가 없습니다 — PDF 를 만들지 않았습니다.' });

    const token = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) return res.status(401).json({ error: '로그인 정보가 없습니다. 다시 로그인해 주세요.' });

    const html = req.body?.html;
    if (typeof html !== 'string' || !html.includes('ncrp-sheet')) return res.status(400).json({ error: '인쇄 화면 내용이 비어 있습니다.' });
    if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) return res.status(413).json({ error: '첨부가 많아 PDF 저장 한도를 넘었습니다 — 「인쇄하기」에서 「PDF로 저장」을 써 주세요.' });

    let browser;
    try {
        const { data: { user }, error: userError } = await createClient(url, anon).auth.getUser(token);
        if (userError || !user) return res.status(401).json({ error: '로그인이 만료되었습니다. 다시 로그인해 주세요.' });
        const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
        const { data: me } = await admin.from('users').select('status').eq('auth_id', user.id).single();
        if (me?.status !== 'Active') return res.status(403).json({ error: '승인된 회원만 가능합니다.' });

        const allow = new Set([new URL(url).host, req.headers.host, 'fonts.googleapis.com', 'fonts.gstatic.com']);
        browser = await launch();
        const page = await browser.newPage();
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        page.on('request', r => {
            const u = r.url();
            let ok = u.startsWith('data:');
            if (!ok) { try { ok = allow.has(new URL(u).host); } catch { ok = false; } }
            return ok ? r.continue() : r.abort();
        });
        await page.setContent(html, { waitUntil: 'networkidle0', timeout: 60000 });
        // 쪽 번호만 아래 여백에 — 브라우저 인쇄의 머리글(날짜 · 주소)은 넣지 않는다
        const pdf = await page.pdf({
            printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
            footerTemplate: '<div style="width:100%;text-align:center;font-size:8px;color:#94a3b8;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
        });

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Cache-Control', 'no-store');
        // 1MB 씩 흘려보낸다 — 사진이 많은 문서는 응답이 4.5MB 를 넘을 수 있다(흘려보내는 응답엔 그 한도가 없다)
        for (let i = 0; i < pdf.length; i += 1 << 20) res.write(Buffer.from(pdf.subarray(i, i + (1 << 20))));
        res.end();
    } catch (e) {
        console.error('[ncr-pdf]', e);
        if (!res.headersSent) res.status(500).json({ error: `PDF 를 만들지 못했습니다 — ${e.message}` });
        else res.end();
    } finally {
        if (browser) await browser.close().catch(() => {});
    }
}
