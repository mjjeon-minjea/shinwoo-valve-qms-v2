// 261201 열람(보기 전용, role reader) — 회원관리 선택지·이름표와 서버 403 경로가 reader 를 포함하는지 본다(원문 계약).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isViewer, isReader } from '../src/lib/ncrRoles.js';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('회원관리: 추가·수정 두 폼에 「열람(보기 전용)」 선택지, 목록 이름표, 관리자 표식 차단', () => {
    const um = read('src/components/UserManagement.jsx');
    assert.equal(um.match(/<option value="reader">열람\(보기 전용\)<\/option>/g)?.length, 2);
    assert.match(um, /member\.role === 'reader' \? '열람\(보기 전용\)'/);
    assert.match(um, /is_admin: !\['viewer', 'reader'\]\.includes\(formData\.get\('role'\)\)/);
});

test('서버: sync-sheets·ncr-notify 는 isViewer 로 403 — reader 도 isViewer', () => {
    assert.equal(isViewer({ role: 'reader' }) && isReader({ role: 'reader' }), true);
    const sync = read('api/sync-sheets.js');
    assert.match(sync, /if \(isViewer\(profile\)\) return \{ ok: false, viewer: true \};/);
    assert.match(sync, /if \(auth\.viewer\) return res\.status\(403\)/);
    assert.match(read('api/ncr-notify.js'), /if \(isViewer\(me\)\) return res\.status\(403\)/);
});
