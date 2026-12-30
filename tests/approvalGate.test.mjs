// 261230 승인원 관리 — 메인 판의 탭 잠금이 빠지지 않게 지키는 시험(조건 자체는 certAalbertsGate 가 본다)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('승인원 관리: 메뉴 · 화면 · 주소 직접 진입이 성적서 관리와 같은 조건으로 잠긴다', () => {
    const dashboard = read('../src/components/Dashboard.jsx');
    assert.match(dashboard, /\{canSeeCert && \([^\n]*\n\s+<button\n\s+onClick=\{\(\) => setActiveTab\('approval'\)\}/);
    assert.match(dashboard, /case 'approval': return canSeeCert \? <ApprovalReview user=\{user\} \/> : null;/);
    assert.match(dashboard, /\(activeTab === 'approval' && !canSeeCert\)/);
});

test('승인원 관리: 받는 문은 화면 주소로 넘어가지 않는다', () => {
    const src = JSON.parse(read('../vercel.json')).rewrites.map((r) => r.source);
    assert.ok(src.indexOf('/api/approval-review') >= 0 && src.indexOf('/api/approval-review') < src.indexOf('/(.*)'));
});
