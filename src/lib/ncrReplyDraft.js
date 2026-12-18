/* 261202 회신·결재 의견 글 자동 저장 — 창이 닫히거나 새로고침돼도 쓰던 글이 남게, 이 브라우저(localStorage)에 둔다.
   글만 저장한다(첨부 · 비용 칸은 아님). 저장소를 못 쓰면 조용히 넘어가고 화면은 그대로 동작한다.
   shortcut: 버려둔 글은 만료 없이 남는다(글자뿐이라 작음), 다른 PC 와 나눠 쓰려면 DB 저장으로 바꾼다. */
const PRE = 'ncr_reply_draft:';
const key = (email, reportId, mode) => `${PRE}${email || ''}:${reportId}:${mode}`;
const store = (s) => s === undefined ? globalThis.localStorage : s;

export const loadReplyDraft = (email, reportId, mode, storage) => {
    try { return store(storage)?.getItem(key(email, reportId, mode)) || ''; } catch { return ''; }
};
export const saveReplyDraft = (email, reportId, mode, text, storage) => {
    try {
        const s = store(storage); const k = key(email, reportId, mode);
        if (text) s?.setItem(k, text); else s?.removeItem(k);
    } catch { /* 기억 못 해도 화면은 그대로 */ }
};
/* 처리가 끝난 문서의 글은 모두 지운다(단계가 넘어가 다시 쓸 일이 없다) */
export const clearReplyDrafts = (email, reportId, storage) => {
    try {
        const s = store(storage); const p = `${PRE}${email || ''}:${reportId}:`;
        for (let i = (s?.length || 0) - 1; i >= 0; i--) { const k = s.key(i); if (k && k.startsWith(p)) s.removeItem(k); }
    } catch { /* 기억 못 해도 화면은 그대로 */ }
};
