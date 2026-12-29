import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/api';
import { TABS, dress, leakSize, nearWork, rankPages, sortByTab, split } from '../lib/aiNews';
import '../styles/aiNews.css';

/* 261228 메인화면 > AI NEWS — 만화판. 긱뉴스 하루치를 탭으로 나누고, 한 화면에 한 쪽씩 넘겨 본다(길게 내려 보지 않는다).
   자료는 /api/ai-news(소식)와 /api/ai-rank(AI 랭킹 · 로그인한 회원만)가 그때그때 읽어 온다. DB 에는 하루 한 번 받은 순위(표 ai_rank 한 줄)만 남는다. */
const img = (name) => (name.startsWith('http') ? name : `/ai-news/${name}.webp`);
const HADA = 'https://news.hada.io/';
const LEAK = 'https://leakedtoday.com/';
const AA = 'https://artificialanalysis.ai/ko';
const WEEK = '일월화수목금토';
const kst = (back = 0) => new Date(Date.now() + 9 * 3600e3 - back * 864e5).toISOString().slice(0, 10);
const move = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
const dayName = (day) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 ${WEEK[new Date(day).getUTCDay()]}요일`;

const cache = new Map();
const loginHeader = async () => ({ Authorization: `Bearer ${(await supabase.auth.getSession()).data.session?.access_token || ''}` });
const load = (query) => {
    if (!cache.has(query)) {
        setTimeout(() => cache.delete(query), 30 * 60e3);   // QMS 를 하루 종일 켜 둬도 다시 열면 새 소식
        cache.set(query, (query === 'ai-rank' ? loginHeader() : Promise.resolve()).then((headers) => fetch(`/api/${query}`, { headers })).then(async (r) => {
            const body = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(body.error || '소식을 가져오지 못했습니다.');
            return body;
        }).catch((e) => { cache.delete(query); throw e; }));
    }
    return cache.get(query);
};
const useFeed = (query) => {
    const [state, setState] = useState({});
    const [again, setAgain] = useState(0);
    useEffect(() => {
        if (!query) return undefined;
        let live = true;
        load(query).then((data) => live && setState({ query, data }), (e) => live && setState({ query, error: e.message }));
        return () => { live = false; };
    }, [query, again]);
    return { ...(state.query === query ? state : {}), retry: () => { setState({}); setAgain((n) => n + 1); } };
};

/* 화면 크기에 맞는 칸 수 — PC 3칸 2줄(세로가 낮은 노트북은 크게 1줄) · 폴드 펼침 2칸 · 휴대폰 1칸 2줄 */
const useGrid = (ref) => {
    const [grid, setGrid] = useState({ cols: 3, rows: 2, list: 7, first: 7, rest: 12 });
    useEffect(() => {
        const watch = new ResizeObserver(([{ contentRect: { width: w, height: h } }]) => {
            const cols = w < 620 ? 1 : w < 960 ? 2 : 3;
            const rows = cols === 3 ? (h < 540 ? 1 : 2) : Math.max(2, Math.min(3, Math.round(h / 300)));
            const list = Math.max(4, Math.floor((h - (cols === 1 ? 250 : 170)) / 62));
            const first = cols === 1 || h < 560 ? 0 : Math.min(7, Math.floor((h - 390) / 42));   // 시상대(300) · 표 머리 · 출처 줄을 뺀 자리
            const next = { cols, rows, list, first, rest: Math.max(5, Math.floor((h - 90) / (cols === 1 ? 54 : 46))) };
            setGrid((g) => (Object.keys(next).every((k) => g[k] === next[k]) ? g : next));
        });
        watch.observe(ref.current);
        return () => watch.disconnect();
    }, [ref]);
    return grid;
};

const Out = ({ href, children, ...rest }) => <a href={href} target="_blank" rel="noreferrer" {...rest}>{children}</a>;

const Cut = ({ x, onOpen }) => (
    <button type="button" className="co-cut" onClick={() => onOpen(x)}>
        <span className="co-in">
            <span className="co-pic">
                <img src={img(x.pic)} alt="" style={{ objectPosition: `${x.at || '50%'} 22%`, ...(x.top && { paddingTop: 52, background: x.top }) }} />
                {x.sfx && <span className="co-sfx" aria-hidden="true">{x.sfx}</span>}
            </span>
            <span className="co-cap"><b>{x.title}</b></span>
            {x.quip && <span className="co-say">{x.quip}</span>}
        </span>
    </button>
);

const Mast = ({ day, count }) => (
    <header className="co-cut co-mast">
        <div className="co-in">
            <h1>밸봇의<br />오늘 뉴스</h1><p>{dayName(day)}</p><p>새 소식 {count}건</p>
            <img src={img('c0')} alt="빨간 밸브 손잡이를 모자처럼 쓴 로봇 밸봇" />
        </div>
    </header>
);

/* 줄마다 칸을 나눈다. 남는 칸은 「다음 탭」 컷이 채운다 */
const rowsOf = (cells, cols, rows) => {
    if (cols === 3) {
        const top = { 6: 3, 5: 2, 4: 2, 3: 2 }[cells.length] || cells.length;
        const out = rows === 1 ? [[...cells]] : [cells.slice(0, top), cells.slice(top)].filter((r) => r.length);
        const last = out[out.length - 1];
        if (last.length < 2 || cells.length < 3) last.push('next');
        return out;
    }
    const out = Array.from({ length: Math.ceil(cells.length / cols) }, (_, i) => cells.slice(i * cols, (i + 1) * cols));
    if (out[out.length - 1].length < cols) out[out.length - 1].push('next');
    return out;
};

const Leaks = ({ feed, items }) => (
    <section className="co-leak">
        <div className="co-leakpic"><img src={img('leak')} alt="" /><span className="co-say">누가 좀 잠가 줘요!</span></div>
        <div className="co-leaktext">
            <h2>오늘도 털렸어?</h2>
            <p>이 이름으로 온 문자·전화의 링크는 누르지 마세요.</p>
            <ul>
                {items.map((x) => (
                    <li key={x.url}>
                        <Out href={x.url}>{x.name}</Out>{nearWork(x) && <em>업무 관련</em>}
                        <strong>{leakSize(x.size)}</strong>
                        <span>{Number(x.date.slice(5, 7))}월 {Number(x.date.slice(8))}일, {x.where.replace(/^[^(]*\((.+)\)$/, '$1')}</span>
                    </li>
                ))}
            </ul>
            <p className="co-links"><Out href={`${LEAK}check/`} className="co-btn">내 정보도 털렸는지 확인</Out><Out href={LEAK}>누적 {feed.total}건 전체 보기</Out></p>
        </div>
    </section>
);

const MEDAL = ['gold', 'silver', 'bronze'];
const speed = (x) => (x.speed == null ? '속도 정보 없음' : `초당 ${Math.round(x.speed)}토큰`);
const cost = (x) => (x.input == null || x.output == null ? '가격 정보 없음' : `$${x.input} / $${x.output}`);
const place = (x) => `${x.tie ? '공동 ' : ''}${x.rank}등`;

const Rank = ({ at, items, podium }) => {
    const rows = podium ? items.slice(3) : items;
    return (
        <>
            {podium && (
                <ol className="co-row co-podium" data-lean="a" data-count="3" data-wide="first">
                    {items.slice(0, 3).map((x, i) => (
                        <li key={x.name} className="co-cut">
                            <div className="co-in">
                                <div className="co-pic"><img src={img(MEDAL[i])} alt="" /><strong className="co-sfx">{x.score}점</strong></div>
                                <div className="co-cap"><b>{place(x)} {x.name}</b><span>{x.maker}, {speed(x)}, {cost(x)}</span></div>
                            </div>
                        </li>
                    ))}
                </ol>
            )}
            {rows.length > 0 && (
                <table className="co-rank">
                    <thead><tr><th>순위</th><th>모델</th><th>지능 점수</th><th>속도</th><th>가격</th></tr></thead>
                    <tbody>
                        {rows.map((x) => (
                            <tr key={x.name}>
                                <td>{place(x)}</td>
                                <td><b>{x.name}</b> <span>{x.maker}</span><small>{speed(x)}, {cost(x)}</small></td>
                                <td><i style={{ '--score': x.score / 100 }} /><strong>{x.score}점</strong></td>
                                <td>{speed(x)}</td>
                                <td>{cost(x)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            <p className="co-by">자료 <Out href={AA}>Artificial Analysis</Out>, {dayName(new Date(Date.parse(at) + 9 * 3600e3).toISOString().slice(0, 10))}에 받음. 지능 점수는 여러 시험을 합친 종합 점수이고, 가격은 글자 조각(토큰) 100만 개를 넣을 때 / 받을 때 값입니다.</p>
        </>
    );
};

const Notice = ({ children, onRetry }) => (
    <div className="co-notice"><img src={img('c0')} alt="" /><div><p>{children}</p>{onRetry && <button type="button" className="co-btn" onClick={onRetry}>다시 불러오기</button>}</div></div>
);

const AiNews = () => {
    const stage = useRef(null);
    const box = useRef(null);
    const swipe = useRef(null);
    const { cols, rows, list, first, rest } = useGrid(stage);
    const [day, setDay] = useState(kst());
    const [auto, setAuto] = useState(true);   // 처음 열었을 때만: 오늘 글이 아직 적으면 어제로
    const [at, setAt] = useState({ tab: 'today', page: 0 });
    const [open, setOpen] = useState(null);
    const news = useFeed(`ai-news?day=${day}`);
    const leaks = useFeed('ai-news?leaks=1');
    const rank = useFeed(at.tab === 'rank' && 'ai-rank');   // 탭을 열 때만 받는다

    useEffect(() => {
        if (!auto || !news.data) return;
        setAuto(false);
        if (news.data.items.length < 6) setDay(move(day, -1));
    }, [auto, news.data, day]);

    const size = cols * rows;
    const book = useMemo(() => {
        const by = sortByTab(news.data?.items || [], Math.max(5, size - 1));
        return Object.fromEntries(TABS.map(({ key }) => {
            if (key === 'leak') return [key, split(leaks.data?.items || [], list)];
            if (key === 'rank') return [key, rankPages(rank.data?.items || [], first, rest)];
            const cuts = dress(by[key]);
            return [key, split(key === 'today' && cuts.length ? ['mast', ...cuts] : cuts, size)];
        }));
    }, [news.data, leaks.data, rank.data, size, list, first, rest]);

    const pages = book[at.tab];
    const page = Math.min(at.page, Math.max(0, pages.length - 1));
    const tabAt = TABS.findIndex((t) => t.key === at.tab);
    const nextTab = TABS[tabAt + 1];
    const turn = (n) => {
        if (page + n >= 0 && page + n < pages.length) setAt({ tab: at.tab, page: page + n });
        else if (TABS[tabAt + n]) setAt({ tab: TABS[tabAt + n].key, page: n < 0 ? Math.max(0, book[TABS[tabAt + n].key].length - 1) : 0 });
    };
    const goDay = (d) => { setAuto(false); setDay(d); setAt({ tab: ['leak', 'rank'].includes(at.tab) ? 'today' : at.tab, page: 0 }); };
    const show = (x) => { setOpen(x); box.current.showModal(); };

    const turnRef = useRef(turn);
    turnRef.current = turn;
    useEffect(() => {
        const key = (e) => {
            if (box.current?.open || e.altKey || e.ctrlKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
            if (e.key === 'ArrowRight') turnRef.current(1);
            if (e.key === 'ArrowLeft') turnRef.current(-1);
        };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, []);

    const feed = { leak: leaks, rank }[at.tab] || news;
    const cell = (c, i) => {
        if (c === 'mast') return <Mast key="mast" day={day} count={news.data.items.length} />;
        if (c === 'next') return (
            <button key={`next${i}`} type="button" className="co-cut co-next" onClick={() => turn(1)}>
                <span className="co-in"><img src={img('c0')} alt="" /><b>{page + 1 < pages.length ? '다음 쪽으로' : nextTab ? `다음은 ${nextTab.name}` : '오늘은 여기까지'}</b></span>
            </button>
        );
        return <Cut key={c.id} x={c} onOpen={show} />;
    };

    return (
        <div className="ainews">
            <nav className="co-bar" aria-label="AI NEWS">
                <div className="co-tabs">
                    {TABS.map((t) => (
                        <button key={t.key} type="button" data-tab={t.key} aria-current={t.key === at.tab || undefined} onClick={() => setAt({ tab: t.key, page: 0 })}>{t.pre && <span>{t.pre}</span>}{t.name}{t.more && <span>{t.more}</span>}</button>
                    ))}
                </div>
                <div className="co-day" style={at.tab === 'rank' ? { visibility: 'hidden' } : undefined}>
                    <button type="button" onClick={() => goDay(move(day, -1))} aria-label="하루 전">&lt;</button>
                    <label>{dayName(day)}
                        <input type="date" value={day} min="2020-01-01" max={kst()} aria-label="날짜 고르기" onClick={(e) => e.target.showPicker?.()} onChange={(e) => e.target.value && e.target.value <= kst() && goDay(e.target.value)} />
                    </label>
                    <button type="button" onClick={() => goDay(move(day, 1))} disabled={day >= kst()} aria-label="하루 뒤">&gt;</button>
                </div>
            </nav>

            <main
                ref={stage} className="co-stage" data-tab={at.tab}
                onPointerDown={(e) => { swipe.current = e.pointerType === 'touch' ? [e.clientX, e.clientY] : null; }}
                onPointerUp={(e) => {
                    if (!swipe.current) return;
                    const [dx, dy] = [e.clientX - swipe.current[0], e.clientY - swipe.current[1]];
                    swipe.current = null;
                    if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) turn(dx < 0 ? 1 : -1);
                }}
                onPointerCancel={() => { swipe.current = null; }}
            >
                {feed.error ? <Notice onRetry={feed.retry}>{feed.error}</Notice>
                    : !feed.data ? <Notice>신문 가지러 갔어요. 잠깐만요!</Notice>
                        : !pages[page]?.length ? <Notice>{dayName(day)}에는 이 칸에 넣을 소식이 없어요.</Notice>
                            : at.tab === 'leak' ? <Leaks feed={leaks.data} items={pages[page]} />
                                : at.tab === 'rank' ? <Rank at={rank.data.at} items={pages[page]} podium={!page} />
                                : rowsOf(pages[page], cols, rows).map((r, i) => (
                                    <div key={`${at.tab}${page}${i}`} className="co-row" data-lean={i % 2 ? 'b' : 'a'} data-count={r.length} data-wide={i % 2 ? 'last' : 'first'}>{r.map(cell)}</div>
                                ))}
            </main>

            <footer className="co-foot">
                <p>소식은 <Out href={HADA}>긱뉴스</Out>와 <Out href={LEAK}>오늘도 털렸어?</Out>, 순위는 <Out href={AA}>Artificial Analysis</Out>에서 가져옵니다. 그림은 AI로 그린 상상도입니다.</p>
                <div className="co-pager">
                    <button type="button" onClick={() => turn(-1)} disabled={!tabAt && !page}>앞 쪽</button>
                    <span>{pages.length ? page + 1 : 0} / {pages.length}</span>
                    <button type="button" onClick={() => turn(1)} disabled={!nextTab && page + 1 >= pages.length}>{page + 1 < pages.length || !nextTab ? '다음 쪽' : `다음: ${nextTab.name}`}</button>
                </div>
            </footer>

            <dialog ref={box} className="co-dialog" aria-labelledby="co-title" onClick={(e) => { if (e.target === box.current) box.current.close(); }}>
                {open && (
                    <div>
                        <img src={img(open.pic)} alt="" style={open.art ? { height: 'auto', aspectRatio: '16 / 9', objectPosition: '50% 75%' } : { objectPosition: `50% ${open.top ? '30%' : '60%'}` }} />
                        <div className="co-dtext">
                            <h2 id="co-title">{open.title}</h2>
                            <p>{open.desc}</p>
                            <p className="co-meta">추천 {open.points}, 댓글 {open.comments}{open.host && `, 원문 ${open.host}`}</p>
                            <p className="co-links">
                                <Out href={`${HADA}topic?id=${open.id}`} className="co-btn">우리말 정리 글 읽기</Out>
                                {open.url && <Out href={open.url}>원문 보기</Out>}
                            </p>
                            <button type="button" className="co-close" onClick={() => box.current.close()}>닫기</button>
                        </div>
                    </div>
                )}
            </dialog>
        </div>
    );
};

export default AiNews;
