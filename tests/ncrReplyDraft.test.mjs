import test from 'node:test';
import assert from 'node:assert/strict';
import { loadReplyDraft, saveReplyDraft, clearReplyDrafts } from '../src/lib/ncrReplyDraft.js';

const fake = () => { const m = new Map(); return {
    getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k),
    key: i => [...m.keys()][i] ?? null, get length() { return m.size; }, m }; };

test('회신 글 자동 저장 — 사람 · 문서 · 패널마다 따로 저장하고 다시 읽는다', () => {
    const s = fake();
    saveReplyDraft('a@x', 7, 'deptStaff', '쓰던 글', s);
    assert.equal(loadReplyDraft('a@x', 7, 'deptStaff', s), '쓰던 글');
    assert.equal(loadReplyDraft('b@x', 7, 'deptStaff', s), '');   // 다른 사람
    assert.equal(loadReplyDraft('a@x', 8, 'deptStaff', s), '');   // 다른 문서
    assert.equal(loadReplyDraft('a@x', 7, 'techStaff', s), '');   // 다른 패널
});

test('회신 글 자동 저장 — 글을 다 지우면 저장분도 지운다', () => {
    const s = fake();
    saveReplyDraft('a@x', 7, 'deptStaff', '글', s); saveReplyDraft('a@x', 7, 'deptStaff', '', s);
    assert.equal(s.length, 0);
});

test('회신 글 자동 저장 — 처리가 끝나면 그 문서 것만 지운다', () => {
    const s = fake();
    saveReplyDraft('a@x', 7, 'deptStaff', '가', s); saveReplyDraft('a@x', 7, 'techStaff', '나', s);
    saveReplyDraft('a@x', 70, 'deptStaff', '다', s); saveReplyDraft('b@x', 7, 'deptStaff', '라', s);
    s.setItem('other', 'x');
    clearReplyDrafts('a@x', 7, s);
    assert.deepEqual([...s.m.keys()].sort(), ['ncr_reply_draft:a@x:70:deptStaff', 'ncr_reply_draft:b@x:7:deptStaff', 'other'].sort());
});

test('회신 글 자동 저장 — 저장소가 없거나 막혀도 오류 없이 빈 글', () => {
    assert.equal(loadReplyDraft('a@x', 7, 'deptStaff', null), '');
    saveReplyDraft('a@x', 7, 'deptStaff', '글', null); clearReplyDrafts('a@x', 7, null);
    const bad = { getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); }, removeItem() { throw new Error('막힘'); }, key() { throw new Error('막힘'); }, length: 1 };
    assert.equal(loadReplyDraft('a@x', 7, 'deptStaff', bad), '');
    saveReplyDraft('a@x', 7, 'deptStaff', '글', bad); clearReplyDrafts('a@x', 7, bad);
});
