import test from 'node:test';
import assert from 'node:assert/strict';

import { codeError, isEtcCode, actionComment, actionLabel, historyMark, priorDecisions, requestDocsOf, techSettled, costRowsForEdit, costTotals, dispositionShown, isProvisionalDisp, lastSubmitRow, reviewedDispLabel, startNextReviewRound, VOIDABLE_STATUSES, voidKeepsBody, voidReturnStatus } from '../src/lib/ncrFlow.js';

test('회람 차수 — 시작 때 찍은 처리방안이 보존 차수에 그대로 남는다', () => {
    const r1 = { 생산부: { state: 'done', staff_name: '갑', opinion: 'approve' } };             // 작성 화면이 만든 1차(disp 없음)
    const r2 = startNextReviewRound(r1, ['생산부'], [], { disp: '특채(Concession)', conc: '수리' });
    assert.equal(r2.생산부.round_no, 2);
    assert.equal(r2.생산부.disp, '특채(Concession)');
    assert.equal(r2.생산부.conc, '수리');
    const r3 = startNextReviewRound({ 생산부: { ...r2.생산부, state: 'done', staff_name: '을' } }, ['생산부'], [], { disp: '폐기', conc: '' });
    const [h1, h2] = r3.생산부.review_rounds;
    assert.equal(h1.disp, undefined);                                  // 1차는 찍힌 값 없음 → 표시 폴백
    assert.equal(h2.disp, '특채(Concession)');                         // 2차는 자기 안을 기억
    assert.equal(r3.생산부.disp, '폐기');
    assert.equal('conc' in r3.생산부, false);                          // 특채 아니면 유형 칸 없음
    assert.equal('disp' in startNextReviewRound(r1, ['생산부']).생산부, false);   // plan 없이 부르면 종전 모양
});

test('회람 차수 — 보존 차수 처리방안 이름(폴백 포함)', () => {
    const report = { disposition: '특채(Concession)', disposition_prev: '재작업' };
    assert.equal(reviewedDispLabel({ disp: '특채(Concession)', conc: '수리' }, report), '특채(Concession) · 수리');
    assert.equal(reviewedDispLabel({ disp: '반송' }, report), '불채용(반송)');
    assert.equal(reviewedDispLabel({}, report), '재작업');                                   // 옛 문서 = disposition_prev
    assert.equal(reviewedDispLabel({}, { disposition: '폐기', disposition_prev: '' }), '미정');
    assert.equal(reviewedDispLabel({}, { disposition: '폐기', disposition_prev: null }), '폐기');   // 변경 없음 = 첫 안
});

test('품질비용 — 회수는 비용 합계에서 빠지고 따로 합산', () => {
    const items = [{ label: '주물비', amount: 120000 }, { label: '업체 감액', amount: '30,000', recovery: true }, { label: '운반', amount: '' }];
    assert.deepEqual(costTotals(items), { cost: 120000, recovery: 30000 });
    assert.deepEqual(costTotals([{ label: '자재부 감액', recovery: true }]), { cost: 0, recovery: 0 });   // 금액 없는 회수 = 0
    assert.deepEqual(costTotals(null), { cost: 0, recovery: 0 });
});

test('F1 — 부서 재회신 때 직전 비용을 되살려도 회수 표시가 남는다', () => {
    const saved = [{ label: '재작업비', amount: 120000 }, { label: '업체 감액', amount: 30000, recovery: true }];
    const rows = costRowsForEdit(saved);
    assert.deepEqual(rows, [{ label: '재작업비', amount: '120000' }, { label: '업체 감액', amount: '30000', recovery: true }]);
    assert.deepEqual(costTotals(rows), { cost: 120000, recovery: 30000 });   // 비용150,000/회수0 으로 바뀌지 않는다
});

test('현상태 무효 — 반려는 상신한 상태로 돌아가고, 진행 중 무효만 본문을 남긴다', () => {
    assert.ok(VOIDABLE_STATUSES.includes('작성중') && VOIDABLE_STATUSES.includes('회람중'));
    assert.equal(voidReturnStatus({ void_req: { from: '회람중' } }), '회람중');
    assert.equal(voidReturnStatus({ void_req: { kind: '기타' } }), '작성중');           // 이 기능 전 상신(from 없음)
    assert.equal(voidReturnStatus({ void_req: { from: '종결' } }), '작성중');           // 목록 밖 값은 믿지 않는다
    assert.equal(voidReturnStatus({}), '작성중');
    assert.equal(voidKeepsBody({ status: '무효', void_req: { from: '회람중' } }), true);
    assert.equal(voidKeepsBody({ status: '무효', void_req: { from: '작성중' } }), false);
    assert.equal(voidKeepsBody({ status: '무효', void_note: '[기타] 옛 무효' }), false);  // 옛 무효 문서
    assert.equal(voidKeepsBody({ status: '무효승인 대기', void_req: { from: '회람중' } }), false);
});

test('261217 기술문의 잠정 처리방안 — 특채승인 전은 (잠정), 빈칸은 기술 회신 후 결정, 확정 뒤엔 그대로', () => {
    assert.equal(isProvisionalDisp({ tech_flag: true, status: '기술문의', disposition: '특채(Concession)' }), true);
    assert.equal(isProvisionalDisp({ tech_flag: true, status: '회람중', disposition: '특채(Concession)' }), false);
    assert.equal(isProvisionalDisp({ tech_flag: false, status: '발행승인 대기', disposition: '폐기' }), false);
    assert.equal(dispositionShown({ tech_flag: true, status: '발행승인 대기', disposition: '특채(Concession)' }), '특채(Concession) (잠정)');
    assert.equal(dispositionShown({ tech_flag: true, status: '발행승인 대기', disposition: '' }), '기술 회신 후 결정');
    assert.equal(dispositionShown({ tech_flag: false, status: '회람중', disposition: '폐기' }), '폐기');
});

test('261217 상신자 판단 — 덧붙임 이력(처분방안 변경)은 건너뛴다', () => {
    const h = [{ action: '발행요청', actor_name: '황희찬' }, { action: '처분방안 변경', actor_name: '전민재' }];
    assert.equal(lastSubmitRow(h).actor_name, '황희찬');
    assert.equal(lastSubmitRow([{ action: '발행요청', actor_name: '전민재' }]).actor_name, '전민재');
    assert.equal(lastSubmitRow([]), undefined);
    assert.equal(lastSubmitRow(null), undefined);
});

test('261223 앞에서 결정된 내용 — 26-079 는 기술 반려 + 품질 결정, 회수 전 결정은 빠진다', () => {
    const report = { tech_reply: { summary: '공차 수정 부적합', at: '2026-12-01T07:05' }, reviews: { 응용기술팀: { opinion: 'reject', head_name: '이현섭' } }, judge_plan: { kind: 'special', conc: '현상태 사용', note: '회신대로' } };
    const h = [{ action: '발행요청' }, { action: '특채승인', comment: '특채 판단 승인 — 본회람 발사 (생산부)', actor_name: '손양수', at: '2026-12-01T07:55' }];
    assert.deepEqual(priorDecisions(report, h).map(d => [d.dept, d.verdict, d.no]), [['응용기술팀', '반려', true], ['품질보증부', '특채(현상태 사용) 진행', false]]);
    assert.equal(priorDecisions({ ...report, tech_reply: null }, [...h, { action: '회수' }, { action: '발행요청' }]).length, 0);
    assert.equal(actionLabel(h[1], report), '품질 결정 · 특채(현상태 사용) 진행');
    assert.equal(actionLabel(h[1], { disposition: '폐기', judge_plan: { kind: 'normal', disp: '폐기' } }), '품질 결정 · 폐기 진행');   // 일반 처리 전환도 같은 이력명(특채승인)을 쓴다
    assert.equal(actionLabel({ action: '기술회신', at: '2026-11-01' }, report), '기술회신');                      // 지난 회신에는 안 붙인다
    assert.equal(actionComment(h[1]), '이 결정으로 부서 회람 시작 (생산부)');
    const M = (rows, i, r) => { const m = historyMark(rows, i, r); return m && m.kind + (m.past ? ' 끝남' : ''); };
    assert.equal(M([{ action: '발행요청' }, { action: '발행반려' }], 1), 'no');                                   // 아직 안 고친 반려
    assert.equal(M([{ action: '발행반려' }, { action: '발행요청', comment: '반려 문서 수정 후 재발행 요청' }], 0), 'no 끝남');
    assert.equal(M([{ action: '발행반려' }, { action: '발행요청', comment: '반려 문서 수정 후 재발행 요청' }], 1), null);
    const rej = { action: '회람회신', actor_company: '자재부', comment: '[처분방안 변경 요청 → 특채(Concession)] [자재부 검토·반려 의견] 안 됨' };
    assert.equal(M([rej, { action: '회람회신', actor_company: '생산부' }], 0), 'no');
    assert.equal(M([rej, { action: '회람회신', actor_company: '자재부' }], 0), 'no 끝남');
    const ask = { action: '재질의', actor_company: '품질보증부', comment: '[재질의 → 생산부] 다시' };
    assert.equal(M([ask], 0), 'ask');
    assert.equal(M([ask, { action: '회람회신', actor_company: '생산부' }], 0), 'ask 끝남');
    assert.equal(M([{ action: '기술회신', at: '2026-12-01T07:06' }], 0, report), 'no');
    assert.equal(M(h, 1, report), 'ok');
    assert.equal(M([...h, { action: '회수' }], 1, report), null);
    /* 예림 12-23 — 특채 결정 → 회수 → 재발행 → 폐기 결정: 옛 결정이 새 결정으로 바뀌어 보이면 안 된다 */
    const again = [...h, { action: '회수' }, { action: '발행요청' }, { action: '특채판단 상신' }, { action: '특채승인', comment: '폐기 진행 결정 — 부서 회람 시작 (생산부)' }];
    const scrap = { disposition: '폐기', judge_plan: { kind: 'normal', disp: '폐기' } };
    assert.equal(actionLabel(again[1], scrap, again), '이전 품질 결정');
    assert.equal(actionLabel(again.at(-1), scrap, again), '품질 결정 · 폐기 진행');
    assert.equal(M(again, 1, scrap), null);
    assert.equal(M(again, again.length - 1, scrap), 'ok');
    assert.equal(actionLabel(h[1], { judge_plan: null }, [...h, { action: '회수' }]), '이전 품질 결정');        // 회수만 한 때(judge_plan 비워짐)
    const rejudge = [...h, { action: '특채요청 채택·기술검토' }, { action: '특채판단 상신' }];                       // 회수 없이 다시 판단하는 길
    assert.equal(actionLabel(rejudge[1], scrap, rejudge), '이전 품질 결정');
    assert.equal(M(rejudge, 1, scrap), null);
    assert.equal(M([{ action: '특채요청 채택·기술검토' }], 0, {}), null);
    assert.equal(M([{ action: '특채요청 채택·품질판단' }], 0, {}), 'ok');
    /* 제목 · 체크 · 위 상자가 같은 기준으로 옛 결정을 가른다(예림 12-23 2차) */
    for (const next of ['회수', '품질반려', '발행요청', '특채판단 상신', '특채요청 채택·기술검토', '특채요청 채택·품질판단']) {
        const rows = [...h, { action: next }];
        assert.equal(actionLabel(rows[1], scrap, rows), '이전 품질 결정', next);
        assert.equal(M(rows, 1, scrap), null, next);
        assert.equal(priorDecisions(scrap, rows).some(d => d.verdict === '폐기 진행'), false, next);
    }
    for (const next of ['회람회신', '부서승인', '재질의', '종합검토 상신', '최종승인', '특채요청 검토 상신', '특채요청 승인불가']) {
        const rows = [...h, { action: next }];
        assert.equal(actionLabel(rows[1], scrap, rows), '품질 결정 · 폐기 진행', next);
        assert.equal(M(rows, 1, scrap), 'ok', next);
    }
    /* 최종반려(예림 12-23 3차) — 처리방안이 원래대로 돌아가면 옛 결정, 종합검토만 다시 하면 그대로 유효 */
    const C = '특채(Concession)', FR = { action: '최종반려' }, q = (r, rows) => priorDecisions(r, rows).map(d => d.verdict);
    const adopt = [{ action: '특채요청 검토 상신' }, { action: '특채요청 채택·품질판단' }];
    assert.deepEqual(q({ disposition: C, concession_type: '현상태 사용' }, adopt), ['특채(현상태 사용) 진행']);
    assert.deepEqual(q({ disposition: '폐기', concession_type: '' }, [...adopt, FR]), []);
    assert.equal(M([...adopt, FR], 1, { disposition: '폐기' }), null);
    const special = { disposition: C, concession_type: '수리', judge_plan: { kind: 'special', disp: C, conc: '수리' } };
    assert.deepEqual(q(special, [...h, FR]), ['특채(특채-수리) 진행']);
    assert.equal(M([...h, FR], 1, special), 'ok');
    const undone = { ...special, disposition: '폐기', concession_type: '' };
    assert.deepEqual(q(undone, [...h, FR]), []);
    assert.equal(M([...h, FR], 1, undone), null);
    assert.equal(actionLabel(h[1], undone, [...h, FR]), '이전 품질 결정');
    /* 결정 뒤 처리방안 변경(폐기 → 반송) · 최종반려로 다시 폐기 */
    const changed = [...h, { action: '처분방안 변경' }, { action: '종합검토 상신' }];
    assert.deepEqual(q({ ...scrap, disposition: '불채용(반송)' }, changed), []);
    assert.deepEqual(q(scrap, [...changed, FR]), ['폐기 진행']);
    /* 특채 요청 불가 — 최종반려가 요청을 다시 열면 앞의 폐기 결정만 남는다 */
    const denied = [...h, { action: '특채요청 검토 상신' }, { action: '특채요청 승인불가' }];
    assert.deepEqual(q(scrap, denied), ['특채 요청 불가 — 원래 처리방안대로']);
    assert.deepEqual(q(scrap, [...denied, FR]), ['폐기 진행']);
    assert.equal(M([...denied, FR], 3, scrap), 'no 끝남');
    /* 26-079 — 기술 반려 뒤에 품질이 상신 · 결정해도 반려는 빨간 그대로 */
    const tech079 = [{ action: '회람회신', actor_company: '응용기술팀', comment: '[기술 검토·반려 의견] 안 됨' }, { action: '기술회신', at: '2026-12-01T07:06' }, { action: '특채판단 상신' }, { action: '특채승인' }, { action: '발행요청' }];
    assert.equal(M(tech079, 0, report), 'no');
    assert.equal(M(tech079, 1, report), 'no');
    assert.equal(M([...tech079, { action: '회수' }], 0, report), 'no 끝남');
    assert.equal(M([{ action: '특채요청 승인불가' }, { action: '특채요청 채택·품질판단' }], 0, {}), 'no 끝남');
    /* 기술검토를 다시 맡긴 동안 — 옛 회신이 새 회신처럼 보이면 안 된다 */
    for (const state of ['wait', 'staffDone']) {
        const pending = { ...report, reviews: { '응용기술팀': { ...report.reviews['응용기술팀'], state } } };
        assert.equal(priorDecisions(pending, []).length, 0);
        assert.equal(techSettled(pending), false);
        assert.equal(actionLabel({ action: '기술회신', at: '2026-12-01T07:06' }, pending), '기술회신');
    }
    /* 유형 없이 상신된 옛 문서 — 승인 때 고른 유형이 위 상자와 이력에 같이 보인다 */
    const old = { disposition: '특채(Concession)', judge_plan: { kind: 'special', disp: '특채(Concession)', conc: '' }, concession_type: '수리' };
    assert.equal(actionLabel(h[1], old, h), '품질 결정 · 특채(특채-수리) 진행');
    assert.equal(priorDecisions(old, h).at(-1).verdict, '특채(특채-수리) 진행');
});

test('부적합 코드 — 발행 필수 · 기타는 내용까지 · 코드표를 못 읽으면 막는다', () => {
    for (const codes of [{ B1: '치수불량(가공)', B6: '기타(가공)' }, { B1: '치수불량(가공)', B99: '기타(가공)' }]) {   // 번호를 옮기기 전 · 후
        const etc = Object.keys(codes)[1];
        assert.equal(isEtcCode(codes, etc), true);
        assert.equal(isEtcCode(codes, 'B1'), false);
        assert.equal(codeError(codes, 'B1', ''), null);
        assert.equal(codeError(codes, etc, ' 버(BURR) 남음 '), null);
        for (const bad of ['', ' ', '버', '가공 부적합', '조립 및 가공부적합', '조립 부적합 발생', '가'.repeat(31)]) assert.match(codeError(codes, etc, bad), /기타 내용/);
        assert.match(codeError(codes, '', ''), /선택하세요/);
        assert.match(codeError(codes, 'Z1', ''), /코드표에 없습니다/);
    }
    assert.match(codeError({}, 'B1', ''), /불러오지 못했습니다/);
});

test('특채요청서 등록 표시 — 올린 사람의 바로 다음 회람회신 한 줄에만 붙는다', () => {
    const rows = [['01', '회람회신', '갑'], ['03', '회람회신', '을'], ['05', '회람회신', '갑'], ['06', '부서승인', '갑'], ['08', '회람회신', '갑']].map(([at, action, actor_name]) => ({ at, action, actor_name }));
    const marks = (docs) => rows.map(h => requestDocsOf(rows, h, docs).length);
    assert.deepEqual(marks([{ by: '갑', at: '04' }]), [0, 0, 1, 0, 0]);
    assert.deepEqual(marks([{ by: '갑', at: '04' }, { by: '갑', at: '07' }]), [0, 0, 1, 0, 1]);   // 보완해서 다시 올린 것은 그 줄에
    assert.deepEqual(marks([{ by: null, at: '02' }]), [0, 0, 0, 0, 0]);                            // 올린 사람을 모르면 붙이지 않는다
});
