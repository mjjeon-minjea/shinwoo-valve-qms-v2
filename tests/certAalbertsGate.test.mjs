// 261218 성적서 관리 > Aalberts — 메인 판의 탭 잠금이 빠지지 않게 지키는 시험
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canManageResources } from '../src/lib/resourceBoard.js';
import { isFullOperator } from '../src/lib/operatorIdentity.js';

const dashboard = readFileSync(new URL('../src/components/Dashboard.jsx', import.meta.url), 'utf8');
const canSeeCert = (user) => canManageResources(user) && !isFullOperator(user); // Dashboard.jsx 와 같은 식(아래 첫 시험이 글자를 대조)

test('성적서 관리(Aalberts): 메뉴 · 화면 · 주소 직접 진입이 모두 같은 조건으로 잠긴다', () => {
    assert.match(dashboard, /const canSeeCert = canManageResources\(user\) && !isFullOperator\(user\);/);
    assert.match(dashboard, /\{canSeeCert && \(/);
    assert.match(dashboard, /case 'cert_aalberts': return canSeeCert \? <CertAalberts \/> : null;/);
    assert.match(dashboard, /\(activeTab === 'cert_aalberts' && !canSeeCert\)/);
    assert.match(dashboard, /\[activeTab, isAdmin, canManagePosts, canSeeCert\]/);
});

test('성적서 관리(Aalberts): 승인된 품질보증부만 본다', () => {
    const qa = { status: 'Active', company: '품질보증부' };
    assert.equal(canSeeCert(qa), true);
    assert.equal(canSeeCert({ ...qa, company: ' 품질보증부 ' }), true);
    assert.equal(canSeeCert({ ...qa, status: 'Pending' }), false);
    assert.equal(canSeeCert({ ...qa, company: '생산부' }), false);
    assert.equal(canSeeCert({ status: 'Active', company: '품질보증부', is_admin: true, role: 'admin' }), true);
    assert.equal(canSeeCert({ status: 'Active', is_admin: true, id: 'hermes', email: 'hermes@shinwoovalve.com', company: '시스템운영', role: 'admin' }), false);
    assert.equal(canSeeCert(null), false);
});
