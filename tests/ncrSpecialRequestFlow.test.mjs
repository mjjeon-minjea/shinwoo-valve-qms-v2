/* eslint-disable boundaries/no-unknown-files */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    STATUS_LABEL,
    activeReviewDepartments,
    latestSpecialRequestApprovalCycle,
    reviewDepartmentOptions,
    recallReviews,
    reopenLatestDispositionRequests,
    startNextReviewRound
} from '../src/lib/ncrFlow.js';

const firstRound = () => ({
    생산부: {
        state: 'done',
        staff_email: 'staff@example.test',
        staff_name: '생산담당',
        opinion: 'approve',
        staff_cmt: '1차 검토',
        staff_at: '2026-09-19T10:00:00.000Z',
        head_name: '생산부장',
        head_cmt: '1차 승인',
        head_at: '2026-09-19T10:10:00.000Z',
        deputy: false,
        remand_note: '',
        disp_req: {
            to: '특채(Concession)',
            note: '특채 요청',
            by: '생산담당',
            at: '2026-09-19T10:00:00.000Z',
            resolved: '수락',
            resolved_by: '품질부장',
            resolved_at: '2026-09-19T10:20:00.000Z'
        }
    },
    자재부: { state: 'skip' },
    응용기술팀: {
        state: 'done',
        staff_name: '기술담당',
        head_name: '기술부장',
        staff_at: '2026-09-19T10:30:00.000Z',
        head_at: '2026-09-19T10:40:00.000Z'
    }
});

test('2차 회람은 1차 회신을 보존하고 선택 부서만 wait로 연다', () => {
    const before = firstRound();
    const frozen = structuredClone(before);
    const after = startNextReviewRound(before, ['생산부']);

    assert.deepEqual(before, frozen, '입력 reviews를 직접 변경하면 안 된다');
    assert.equal(after.생산부.round_no, 2);
    assert.equal(after.생산부.state, 'wait');
    assert.equal(after.생산부.staff_name, null);
    assert.equal(after.생산부.head_name, null);
    assert.equal(after.생산부.disp_req, undefined);
    assert.equal(after.생산부.review_rounds.length, 1);
    assert.equal(after.생산부.review_rounds[0].round_no, 1);
    assert.equal(after.생산부.review_rounds[0].staff_cmt, '1차 검토');
    assert.equal(after.생산부.review_rounds[0].disp_req.resolved, '수락');

    assert.equal(after.자재부.round_no, 2);
    assert.equal(after.자재부.state, 'skip');
    assert.equal(after.자재부.review_rounds.length, 1);
});

test('응용기술팀 선행 문의 row는 회차 초기화에서 그대로 둔다', () => {
    const before = firstRound();
    const after = startNextReviewRound(before, ['생산부']);
    assert.deepEqual(after.응용기술팀, before.응용기술팀);
});

test('최종반려는 최신 보존 회차의 처분방안 요청을 미해결 상태로 복원한다', () => {
    const second = startNextReviewRound(firstRound(), ['생산부']);
    second.생산부 = {
        ...second.생산부,
        state: 'done',
        staff_name: '2차담당',
        staff_cmt: '2차 검토',
        head_name: '2차부장'
    };

    const reopened = reopenLatestDispositionRequests(second);
    assert.equal(reopened.count, 1);
    assert.equal(reopened.reviews.생산부.disp_req.to, '특채(Concession)');
    assert.equal(reopened.reviews.생산부.disp_req.resolved, undefined);
    assert.equal(reopened.reviews.생산부.disp_req.resolved_by, undefined);
    assert.equal(reopened.reviews.생산부.disp_req.resolved_at, undefined);
    assert.equal(reopened.reviews.생산부.staff_name, '2차담당');
    assert.equal(reopened.reviews.생산부.review_rounds.length, 1);
});

test('특채요청 결재 대기의 절차서 표시명을 제공한다', () => {
    assert.equal(STATUS_LABEL['특채요청 결재 대기'], '처리방안-특채요청결재대기');
});

test('특채요청 결재 대기 중에도 작성자 회수 경로를 유지한다', () => {
    const source = readFileSync(new URL('../src/components/NCRDetail.jsx', import.meta.url), 'utf8');
    const start = source.indexOf('const canWithdrawV101');
    const end = source.indexOf('const canVoid', start);
    assert.match(source.slice(start, end), /'특채요청 결재 대기'/);
});

test('보완반려 뒤 재상신하면 과거 결재를 현재 회차 결재로 표시하지 않는다', () => {
    const history = [
        { action: '특채요청 검토 상신', actor_name: '담당1', at: '2026-09-19T10:00:00Z' },
        { action: '특채요청 반려·요청부서 보완', actor_name: '부장', at: '2026-09-19T10:01:00Z' },
        { action: '회람회신', actor_name: '요청부서', at: '2026-09-19T10:02:00Z' },
        { action: '특채요청 검토 상신', actor_name: '담당2', at: '2026-09-19T10:03:00Z' }
    ];
    const pending = latestSpecialRequestApprovalCycle(history);
    assert.equal(pending.submit.actor_name, '담당2');
    assert.equal(pending.decision, null);

    history.push({ action: '특채요청 채택·품질판단', actor_name: '부장', at: '2026-09-19T10:04:00Z' });
    const completed = latestSpecialRequestApprovalCycle(history);
    assert.equal(completed.submit.actor_name, '담당2');
    assert.equal(completed.decision.action, '특채요청 채택·품질판단');
});

test('사용자 목록이 비어도 기존 1차 reviews에서 본회람 부서를 복원한다', () => {
    const options = reviewDepartmentOptions({
        생산부: { state: 'done' },
        생산관리부: { state: 'skip' },
        자재부: { state: 'skip' },
        응용기술팀: { state: 'done' }
    }, []);
    assert.deepEqual(options, ['생산관리부', '생산부', '자재부']);
});

test('기술팀 row만 있는 정상 기술경로는 알려진 부서를 prior로 오선택하지 않는다', () => {
    const options = ['생산관리부', '생산부', '자재부'];
    assert.deepEqual(activeReviewDepartments({ 응용기술팀: { state: 'done' } }, options), []);
    assert.deepEqual(activeReviewDepartments({ 생산부: { state: 'done' }, 자재부: { state: 'skip' } }, options), ['생산부']);
});

test('결재 이력 로드 전에는 빈 이력으로 인쇄를 열지 않는다', () => {
    const source = readFileSync(new URL('../src/components/NCRDetail.jsx', import.meta.url), 'utf8');
    assert.match(source, /const \[history, setHistory\] = useState\(null\)/);
    const printButton = source.slice(source.indexOf('setShowPrint(true)') - 100, source.indexOf('setShowPrint(true)') + 500);
    assert.match(printButton, /disabled=\{history === null\}/);
});

test('회수는 회람 부서 지정(대상·제외)은 남기고 회신·결재 기록은 비운다 — 담당자 칸은 마지막 기록(073)', () => {
    /* 생산관리부: 처음 지정 A → 같은 부서 B가 회신하면 NCRDetail 회신이 담당자 칸을 B로 덮어씀 → 회수 뒤에도 B(마지막 기록) */
    const reviews = { ...firstRound(), 생산관리부: { state: 'staffDone', staff_email: 'pm-b@example.test', staff_name: '생산관리B', opinion: 'approve', staff_cmt: '회신' } };
    delete reviews.응용기술팀;
    const r = recallReviews({ tech_flag: false, reviews });
    assert.deepEqual(Object.keys(r).sort(), ['생산관리부', '생산부', '자재부']);
    assert.deepEqual([r.생산부.state, r.생산부.staff_email, r.생산부.staff_name], ['wait', 'staff@example.test', '생산담당']);
    assert.deepEqual([r.생산부.opinion, r.생산부.staff_cmt, r.생산부.head_name, r.생산부.head_at, r.생산부.disp_req], [null, '', null, null, undefined]);
    assert.deepEqual([r.생산관리부.state, r.생산관리부.staff_email, r.생산관리부.staff_name, r.생산관리부.opinion], ['wait', 'pm-b@example.test', '생산관리B', null]);
    assert.equal(r.자재부.state, 'skip');
    assert.deepEqual(recallReviews({ tech_flag: true, reviews: firstRound() }), {});
    assert.deepEqual(recallReviews({ reviews: null }), {});
    const source = readFileSync(new URL('../src/components/NCRDetail.jsx', import.meta.url), 'utf8');
    assert.match(source, /reviews: recallReviews\(report\), replaceReviews: true \}/);
    assert.match(source, /const \{ statusIfAllDone, expectedStatus, replaceReviews, \.\.\.patch0 \} = patch \|\| \{\};/);
    assert.match(source, /const mergeableReviews = !replaceReviews && patch0\.reviews/);
    assert.doesNotMatch(source, /'회수', \{[^}]*reviews: \{\}/);
    const create = readFileSync(new URL('../src/components/NCRCreate.jsx', import.meta.url), 'utf8');
    assert.match(create, /\.filter\(\(\[, v\]\) => v && v\.state !== 'skip'\)/);   // 이어쓰기는 skip 아닌 행을 회람 지정으로 복원
});

test('261218 특채요청 결재는 확인 상자를 거친 뒤에만 저장한다(26-083 오선택)', () => {
    const source = readFileSync(new URL('../src/components/NCRDetail.jsx', import.meta.url), 'utf8');
    const start = source.indexOf('const doSpecialRequestDecision');
    const body = source.slice(start, source.indexOf('const doRequery', start));
    const guard = body.indexOf('if (confirmed !== true)');
    assert.ok(guard > 0 && guard < body.indexOf("act('특채요청"));                      // 저장(act)보다 앞에서 멈춘다
    assert.match(source, /onClick=\{\(\) => doSpecialRequestDecision\(true\)\}/);   // 저장은 상자 안 「이대로 확정」뿐
    assert.match(source, /setReqDecision\(key\); setReqConfirm\(false\);/);            // 다시 고르면 확인부터 다시
    assert.match(source, /if \(m === 'requestDecision'\) \{ setReqDecision\(''\); setReqConfirm\(false\); \}/);   // 패널을 새로 열면 초기화
});
