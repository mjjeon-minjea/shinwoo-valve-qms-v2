import { useState, useEffect } from 'react';
import { Inbox, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import NCRDetail, { fetchNcrSettings, myTurnV101 } from './NCRDetail';
import { statusLabel } from '../lib/ncrFlow';
import { isNcrFinished, isNcrRelatedToUser } from '../lib/ncrRoles';
import { S } from './ncrSkin';
import useColWidths from './useColWidths';

/* NCR 결재함 — Phase 2 + Phase 4(특채 판단·차석 허용)
   3분류: 내 차례(결재 가능 + 내 반려 문서) / 진행 중 / 완료 — 행 클릭 시 상세·결재 모달 */
/* I-① 상태 이름표: 이 맵의 키와 아래 PROGRESS_ST는 「저장값」 그대로다(색·분류 규칙 불변).
   화면에 찍는 글자만 statusLabel()로 갈아끼운다 — lib/ncrFlow.js 참조. */
const STATUS_BADGE = {
    '작성중': S.pillNeu,
    '발행승인 대기': S.pillNeu,
    '기술문의': S.pillNeu,
    '특채판단': S.pillNeu,
    '특채승인 대기': S.pillNeu,
    '특채요청 결재 대기': S.pillNeu,
    '회람중': S.pillNeu,
    '종합검토': S.pillNeu,
    '최종승인 대기': S.pillNeu,
    '처리중': S.pillNeu,
    '종결승인 대기': S.pillNeu,
    '종결': S.pillMute,
    '무효승인 대기': S.pillNeu,
    '무효': `${S.pillMute} line-through`,
    '발행': S.pillNeu,
    '특채 판단': S.pillNeu,
    '반려': S.pillNeg
};

/* v10.1 진행 중 상태군 (레거시 '발행'·'특채 판단' 포함) */
const PROGRESS_ST = ['발행승인 대기', '기술문의', '특채판단', '특채승인 대기', '특채요청 결재 대기', '회람중', '종합검토', '최종승인 대기', '처리중', '종결승인 대기', '무효승인 대기', '발행', '특채 판단'];

const NCRInbox = ({ user, targetReportId, onTargetConsumed }) => {
    const [rows, setRows] = useState([]);
    const cw = useColWidths('ncr_inbox_colw1', S.inboxCols);
    const [tab, setTab] = useState('progress');
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState(null);
    const [settings, setSettings] = useState(null); // ncr_settings — mount 시 1회

    useEffect(() => { fetchNcrSettings().then(setSettings); }, []);

    const load = async () => {
        setLoading(true);
        try {
            const res = await api.fetch('/ncr_reports');
            const d = await res.json();
            setRows((d || []).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '')));
        } catch { setRows([]); }
        setLoading(false);
    };
    useEffect(() => { load(); }, []);

    /* 대장의 이동 요청은 rows와 권한 설정이 모두 준비된 뒤 한 번만 소비한다. */
    useEffect(() => {
        if (!targetReportId || loading || !settings) return;
        const target = rows.find(r => r.id === targetReportId);
        if (target && myTurnV101(user, target, settings)) {
            setTab('my_turn');
            setSelected(target);
        }
        onTargetConsumed?.();
    }, [targetReportId, loading, rows, settings, user, onTargetConsumed]);

    const mine = r => r.author_email === user?.email;
    const groups = {
        my_turn: rows.filter(r => myTurnV101(user, r, settings)),
        progress: rows.filter(r => PROGRESS_ST.includes(r.status) && isNcrRelatedToUser(user, r)),
        done: rows.filter(r => isNcrFinished(r) && isNcrRelatedToUser(user, r))
    };
    /* v10.2 G-⑧ — 「완료」 탭은 「내가 본 문서 중 끝난 것」 목록이므로 무효 문서도 그대로 둔다(차장 확정 08-22).
       다만 상세·인쇄가 「통계 제외」라고 말하는데 이 카운트에는 무효가 섞여 있어(F #72 실측)
       숫자를 그대로 통계로 옮기면 틀린다 — 무효가 몇 건 섞였는지 라벨에 따로 드러낸다. */
    const voidCount = groups.done.filter(r => r.status === '무효').length;
    const tabs = [
        { k: 'my_turn', label: `내 차례 (${groups.my_turn.length})` },
        { k: 'progress', label: `진행 중 (${groups.progress.length})` },
        { k: 'done', label: `완료 (${groups.done.length})`, sub: voidCount > 0 ? `무효 ${voidCount}` : '' }
    ];
    const list = groups[tab] || [];

    return (
        <div className={S.page}>
            <div className="flex items-center justify-between gap-2 mb-5">
                <h1 className={S.title}>
                    <Inbox className={S.titleIcon} /> NCR 결재함
                </h1>
                <button onClick={load} className={S.btn}>
                    <RefreshCw className="w-4 h-4 mr-1.5" /> 새로고침
                </button>
            </div>

            <div className={`${S.seg} mb-3`}>
                {tabs.map(t => (
                    <button key={t.k} onClick={() => setTab(t.k)}
                        className={`${S.segBtn(tab === t.k)} ${S.segTight}`}>
                        {t.label}
                        {t.sub && (
                            <span className={`ml-1.5 whitespace-nowrap px-1.5 py-px align-[1px] text-[11px] font-medium rounded-[3px] ${tab === t.k ? 'bg-white/20 text-white' : 'bg-white text-[#636363] shadow-[inset_0_0_0_1px_#d4d4d4]'}`}>{t.sub}</span>
                        )}
                    </button>
                ))}
            </div>

            <div className={S.card}>
                <table className={cw.cls(S.inboxTable)}>
                    {cw.colgroup}
                    <thead>
                        <tr className={`${S.thRow} ${cw.cols} ${S.lastPad}`}>
                            <th className={`relative ${S.th}`}>NCR 번호{cw.handle(0)}</th>
                            <th className={`relative ${S.th}`}>품명{cw.handle(1)}</th>
                            <th className={`relative ${S.th}`}>업체{cw.handle(2)}</th>
                            <th className={`relative ${S.th} !text-right`}>부적합수량{cw.handle(3)}</th>
                            <th className={`relative ${S.th}`}>상태{cw.handle(4)}</th>
                            <th className={`relative ${S.th}`}>작성자{cw.handle(5)}</th>
                            <th className={`relative ${S.th}`}>발생일{cw.handle(6)}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading ? (
                            <tr><td colSpan={7} className={S.tdEmpty}>불러오는 중...</td></tr>
                        ) : list.length === 0 ? (
                            <tr><td colSpan={7} className={S.tdEmpty}>문서가 없습니다.</td></tr>
                        ) : list.map(r => (
                            <tr key={r.id} onClick={() => setSelected(r)}
                                className={`${S.tr} ${S.lastPad} ${mine(r) ? S.mine : ''}`}>
                                <td className={`${S.td} ${S.num} font-medium`}>{r.ncr_no}</td>
                                <td className={S.tdText}>{r.item_name}</td>
                                <td className={S.tdText}>{r.supplier}</td>
                                <td className={`${S.td} ${S.num} text-right`}>
                                    {r.qty_defect}{r.qty_total == null ? ' / 파악중' : ` / ${r.qty_total}`}
                                </td>
                                <td className={S.td}>
                                    <span className={`${STATUS_BADGE[r.status] || STATUS_BADGE['작성중']}`}>{statusLabel(r.status)}</span>
                                </td>
                                <td className={S.tdText}>{r.author_name}{mine(r) && <span className={S.mineMark}>(나)</span>}</td>
                                <td className={`${S.td} ${S.num}`}>{r.occur_date}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className={`mt-3 ${S.note}`}>행을 클릭하면 상세·결재 모달이 열립니다. 반려 문서는 작성자의 [내 차례]에 표시됩니다.</p>
            {/* G-⑧ — 무효는 시스템이 자동으로 빼주지 않는다. 어디서 걸러야 하는지를 숫자 옆에 적어 둔다. */}
            {tab === 'done' && voidCount > 0 && (
                <p className={`mt-1 ${S.note}`}>완료 {groups.done.length}건에는 <b className="font-semibold text-[#0a0a0a]">무효 {voidCount}건</b>이 포함돼 있습니다 — 통계 집계 시에는 부적합 대장(엑셀)의 「상태」 열에서 무효를 제외하십시오.</p>
            )}

            {selected && (
                <NCRDetail report={selected} user={user}
                    onClose={() => { setSelected(null); load(); }}
                    onChanged={load} />
            )}
        </div>
    );
};

export default NCRInbox;
