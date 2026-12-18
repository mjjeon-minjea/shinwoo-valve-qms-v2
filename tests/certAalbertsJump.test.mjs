// 261218 성적서 관리 > Aalberts — 「쓰인 보증서 보기」는 단계 걸러 보기를 풀고 넘어간다 (PR #8 코드 검토 지적)
// 안 풀면, 대시보드에서 단계를 고른 뒤 성적서에서 넘어왔을 때 그 성적서를 쓴 보증서 일부가 가려진다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/components/CertAalberts.jsx', import.meta.url), 'utf8');

test('Aalberts: 성적서에서 「쓰인 보증서 보기」로 넘어갈 때 단계 걸러 보기를 푼다', () => {
    const lines = source.split('\n').filter((line) => line.includes('쓰인 보증서 보기</button>'));
    assert.equal(lines.length, 1, '「쓰인 보증서 보기」 버튼 줄은 하나');
    assert.match(lines[0], /setStage\(0\)/);
    assert.match(lines[0], /setQ\(rsel\.no\)/);
    assert.match(lines[0], /setTab\('coc'\)/);
});
