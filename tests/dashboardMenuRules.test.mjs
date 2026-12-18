// 261210 부서별 · 열람 메뉴(Dashboard.jsx) — 판정 원문을 꺼내 실제로 불러 본다(DB · 화면 없음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isFullOperator } from '../src/lib/operatorIdentity.js';
import { isViewer } from '../src/lib/ncrRoles.js';

const src = readFileSync(new URL('../src/components/Dashboard.jsx', import.meta.url), 'utf8');
const rules = src.match(/const NON_QA_TABS[\s\S]*?\nconst canOpenTab = [\s\S]*?\);\n/)[0];
const canOpenTab = new Function(`${rules}\nreturn canOpenTab;`)();
const isQaExpr = src.match(/const isQa = (.*?);/)[1];
const fullMenuExpr = src.match(/const fullMenu = (.*);\n/)[1];
const fullMenu = new Function('user', 'isAdmin', 'isFullOperator', `const isQa = ${isQaExpr}; return ${fullMenuExpr};`);
const readerExpr = src.match(/const reader = (.*?);/)[1];
const isReaderMenu = new Function('user', 'isViewer', `return ${readerExpr};`);
const tabsFor = (user, isAdmin = false) => ALL.filter(t => canOpenTab(t, fullMenu(user, isAdmin, isFullOperator), isReaderMenu(user, isViewer)));

const ALL = [...new Set([...src.matchAll(/case '([a-z_]+)':/g)].map(m => m[1]))];
const ADMIN = ['post_approval', 'members', 'settings_home'];
const OTHER = ['home', 'notices', 'resources', 'suggestions', 'ncr_inbox', 'ncr_ledger', 'ncr_legacy', 'ncr_dashboard'];
const READER = ['home', 'notices', 'resources', 'ncr_dashboard', 'ncr_ledger', 'ncr_legacy'];
const operator = { status: 'Active', is_admin: true, profileId: 'hermes', email: 'hermes@shinwoovalve.com', company: '시스템운영', role: 'admin' };

test('메뉴 규칙: 품질보증부 · 운영 계정 전부, 다른 부서 8개(+관리자 화면은 메인 기존 판정), 열람 6개', () => {
    assert.ok(ALL.length > 25 && ALL.includes('weekly_report') && ALL.includes('final'));
    assert.deepEqual(tabsFor({ company: '품질보증부', role: 'employee' }), ALL);
    assert.deepEqual(tabsFor(operator), ALL);          // isAdmin 값 없이도 운영 계정 판정만으로 전부
    assert.deepEqual(tabsFor({ company: '생산부', is_admin: true, role: 'employee' }, true), ALL);
    assert.deepEqual(tabsFor({ company: '생산부', role: 'employee' }).filter(t => !ADMIN.includes(t)).sort(), [...OTHER].sort());
    assert.deepEqual(tabsFor({ company: '품질보증부', role: 'reader' }).sort(), [...READER].sort());
    assert.deepEqual(tabsFor({ company: '생산부', role: 'reader' }, true).sort(), [...READER].sort());
});

test('같은 판정을 사이드바 · 본문 · 주소창(#) 진입이 함께 쓴다', () => {
    assert.match(src, /const can = \(tab\) => canOpenTab\(tab, fullMenu, reader\);/);
    assert.match(src, /const renderContent = \(\) => \{\n\s+if \(!can\(activeTab\)\) return null;/);
    assert.match(src, /if \(!canOpenTab\(activeTab, fullMenu, reader\)\) \{[\s\S]{0,120}setActiveTab\(!reader && activeTab === 'ncr_create' \? 'ncr_inbox' : 'home'\);/);
    for (const t of ['dev_notes', 'suggestions', 'inbound_overview', 'process_dashboard', 'final', 'ncr_create', 'ncr_inbox', 'members', 'weekly_report'])
        assert.match(src, new RegExp(`can\\('${t}'\\) &&`), t);
});

test('경영진(viewer)도 열람과 같은 6개 · 부서명 앞뒤 공백은 떼고 품질보증부로 본다', () => {
    assert.deepEqual(tabsFor({ company: '품질보증부', role: 'viewer' }).sort(), [...READER].sort());
    assert.deepEqual(tabsFor({ company: '경영진', role: 'viewer', is_admin: true }, true).sort(), [...READER].sort());
    assert.deepEqual(tabsFor({ company: ' 품질보증부 ', role: 'employee' }), ALL);
    assert.deepEqual(tabsFor({ company: '품질보증부팀', role: 'employee' }).filter(t => !ADMIN.includes(t)).sort(), [...OTHER].sort());
    assert.match(src, /case 'ncr_create': return isQa \?/);
    assert.match(src, /can\('ncr_create'\) && isQa &&/);
});
