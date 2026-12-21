// 261221 성적서 관리 > Aalberts — 「발급 전」 줄(보증서 번호 없음)이 섞여도 화면이 깨지지 않는다
// 헤르메스가 출하지시서 단계부터 줄을 올리면 coc_no 가 null 인 줄이 생긴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/components/CertAalberts.jsx', import.meta.url), 'utf8');
const lineOf = (re) => source.split('\n').filter((l) => re.test(l));

test('Aalberts: 번호 없는 줄은 번호 자리에 「발급 전」', () => {
    const [def] = lineOf(/^const noOf = /);
    assert.ok(def, 'noOf 정의 한 줄');
    const noOf = new Function(`${def} return noOf;`)();
    assert.equal(noOf({ coc_no: null }), '발급 전');
    assert.equal(noOf({ coc_no: '' }), '발급 전');
    assert.equal(noOf({ coc_no: 'G261221001' }), 'G261221001');
    // 목록 칸 · 선택 표시 · 상세 제목 · 상세 품질보증서 칸 · 성적서 「쓰인 보증서」
    for (const re of [/aria-pressed=\{!!on\}>\{noOf\(r\)\}/, /선택 <b className="num">\{noOf\(sel\)\}/, /<h2 className="num">\{noOf\(r\)\} 상세/, /<h3>품질보증서<\/h3><b className="num">\{noOf\(r\)\}/, /x\.certs\.push\(noOf\(r\)\)/]) assert.match(source, re);
    assert.match(source, /<tr key=\{r\.id\}[^>]*onClick=\{\(\) => setSelId\(r\.id\)\}/, '목록 키·선택은 id');
});

test('Aalberts: 숫자 카드 · 월별 · 최근 발급은 발급된 줄만, 단계 막대는 전체', () => {
    assert.equal(lineOf(/const iss = inP\.filter\(\(r\) => r\.coc_no\)/).length, 2, 'kpi 와 dash 에서 각각 발급된 줄만 고른다');
    assert.match(source, /count: iss\.length, qty: sum\(iss\)/);
    assert.match(source, /iss\.forEach\(\(r\) => \{ const m = /);
    assert.match(source, /recent: \[\.\.\.iss\]/);
    assert.match(source, /stages: \[1, 2, 3, 4\]\.map\(\(s\) => \[s, inP\.filter/);
});

test('Aalberts: 발급 전 줄은 정렬과 상관없이 맨 위', () => {
    const [line] = lineOf(/\.sort\(\(a, b\) => \{ const x = v\(a\)/);
    const body = line.trim().replace(/^\.sort\(/, '').replace(/\);\s+\/\/.*$/, '');
    const make = (v, d) => new Function('v', 'd', `return ${body};`)(v, d);
    const rows = [{ coc_no: 'G2', qty: 5 }, { coc_no: null, qty: 1 }, { coc_no: 'G1', qty: 9 }, { coc_no: null, qty: 7 }];
    for (const d of [1, -1]) {
        const out = [...rows].sort(make((r) => r.qty, d));
        assert.deepEqual(out.slice(0, 2).map((r) => r.coc_no), [null, null], `방향 ${d}`);
        assert.deepEqual(out.slice(2).map((r) => r.qty), d > 0 ? [5, 9] : [9, 5]);
    }
});

test('Aalberts: 상세 품질보증서 칸 — 번호 없는 줄은 「발급 전」 한 번만, 번호만 있고 파일 없는 줄은 「아직 발급 전」', () => {
    const lines = lineOf(/아직 발급 전/);
    assert.equal(lines.length, 1, '「아직 발급 전」 줄은 하나');
    assert.match(lines[0], /\{r\.coc_file \? <button[^}]*\}>보증서 원본 열기<\/button> : r\.coc_no && <span>아직 발급 전<\/span>\}/);
});
