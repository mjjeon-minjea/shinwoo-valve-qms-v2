import test from 'node:test';
import assert from 'node:assert/strict';
import { myTurnV101 } from '../src/lib/ncrRoles.js';
import { newTurnUsers } from '../api/ncr-notify.js';

// 261123 차석(작성·승인·대결) — 생산관리부 예시
const on = { allow_deputy: true };
const head = { name: '이현민', email: 'head@x', company: '생산관리부', role: 'director' };
const dep = { name: '이경하', email: 'dep@x', company: '생산관리부', role: 'manager' };
const staff = { name: '이세희', email: 'staff@x', company: '생산관리부', role: 'employee' };
const users = [head, dep, staff];
const doc = (state, staff_email = null, staff_role = null) => ({ status: '회람중', flow_ver: 'v10.1', reviews: { 생산관리부: { state, staff_email, staff_role } } });

test('회람 시작(wait) — 실무자와 차석 모두 회신 차례, 부서장은 아님', () => {
    const r = doc('wait');
    assert.deepEqual(users.map(u => myTurnV101(u, r, on)), [false, true, true]);
});

test('실무자가 쓴 회신은 부서장·차석 모두 승인 차례', () => {
    const r = doc('staffDone', 'staff@x', 'employee');
    assert.deepEqual(users.map(u => myTurnV101(u, r, on)), [true, true, false]);
});

test('차석이 직접 쓴 회신은 차석 본인이 승인하지 못하고 부서장만 승인', () => {
    const r = doc('staffDone', 'dep@x', 'manager');
    assert.deepEqual(users.map(u => myTurnV101(u, r, on)), [true, false, false]);
});

test('기술문의 — 기술 차석도 회신 작성, 본인 회신은 부서장만 확정', () => {
    const th = { email: 'th@x', company: '응용기술팀', role: 'director' };
    const td = { email: 'td@x', company: '응용기술팀', role: 'manager' };
    const w = { status: '기술문의', flow_ver: 'v10.1', reviews: { 응용기술팀: { state: 'wait' } } };
    const own = { status: '기술문의', flow_ver: 'v10.1', reviews: { 응용기술팀: { state: 'staffDone', staff_email: 'td@x', staff_role: 'manager' } } };
    assert.equal(myTurnV101(td, w, on), true);
    assert.equal(myTurnV101(td, own, on), false);
    assert.equal(myTurnV101(th, own, on), true);
});

test('메일 — 회람 시작 때 차석도 받고, 실무자 회신 뒤 「부서 확인 요청」을 다시 받는다', () => {
    const start = newTurnUsers(users, doc('wait'), { status: '발행승인 대기', reviews: {} }, on, 'qa@x').map(u => u.email);
    assert.deepEqual(start.sort(), ['dep@x', 'staff@x']);
    const after = newTurnUsers(users, doc('staffDone', 'staff@x', 'employee'), doc('wait'), on, 'staff@x').map(u => u.email);
    assert.deepEqual(after.sort(), ['dep@x', 'head@x']);
});

test('메일 — 차석이 직접 회신하면 부서장에게만 간다', () => {
    const after = newTurnUsers(users, doc('staffDone', 'dep@x', 'manager'), doc('wait'), on, 'dep@x').map(u => u.email);
    assert.deepEqual(after, ['head@x']);
});

// 예림 HOLD(11/23 11:52) — 차석이 2명인 부서: 차석이 쓴 회신은 다른 차석도 승인·알림 대상이 아니다
test('차석 2명 — 차석 A가 쓴 회신은 차석 B도 승인 못 하고 부서장만', () => {
    const dep2 = { name: '시험차석', email: 'dep2@x', company: '생산관리부', role: 'manager' };
    const r = doc('staffDone', 'dep@x', 'manager');
    assert.equal(myTurnV101(dep2, r, on), false);
    assert.equal(myTurnV101(head, r, on), true);
    const after = newTurnUsers([...users, dep2], r, doc('wait'), on, 'dep@x').map(u => u.email);
    assert.deepEqual(after, ['head@x']);
});

test('기술 차석 2명 — 차석이 쓴 기술 회신은 다른 차석도 확정 못 함', () => {
    const td2 = { email: 'td2@x', company: '응용기술팀', role: 'manager' };
    const own = { status: '기술문의', flow_ver: 'v10.1', reviews: { 응용기술팀: { state: 'staffDone', staff_email: 'td@x', staff_role: 'manager' } } };
    assert.equal(myTurnV101(td2, own, on), false);
});

test('261216 품질 차석도 특채판단·종합검토·완료확인 차례 (08-25 설계 · 11-23 전 부서 공통)', () => {
    const qd = { email: 'qd@x', company: '품질보증부', role: 'manager' };
    for (const status of ['특채판단', '종합검토', '처리중']) assert.equal(myTurnV101(qd, { status, flow_ver: 'v10.1', reviews: {} }, on), true);
});
