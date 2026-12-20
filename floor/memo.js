/* 패턴 메모(자작 태그) — 곡·버튼·난이도 조합마다 직접 붙이는 개인 태그 (VMH.Floor.Memo).
   VMH.Storage('floorPatternMemosV1')에 저장되고 Copy 문구에는 넣지 않는다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const Storage = global.VMH.Storage;
    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;
    const esc = global.VMH.escapeHtml || (s => String(s));

    const MEMO_STORAGE_KEY = 'floorPatternMemosV1';
    const MEMO_TAG_MAX_LEN = 20;
    const MEMO_FILE_TYPE = 'floorPatternMemos';

    let patternMemos = load();
    const editor = { open: false, titleId: null, button: null, difficulty: null, name: '' };
    const listeners = [];

    function onChange(cb) { if (typeof cb === 'function') listeners.push(cb); }
    function emit() {
        for (const fn of listeners) {
            try { fn(); } catch (e) { console.error('[Floor.Memo]', e); }
        }
    }

    function load() {
        const d = Storage ? Storage.getJson(MEMO_STORAGE_KEY, null) : null;
        return (d && typeof d === 'object' && !Array.isArray(d)) ? d : {};
    }

    function save() {
        const ok = Storage ? Storage.setJson(MEMO_STORAGE_KEY, patternMemos) : false;
        if (!ok) State?.showTemporaryMessage('메모 저장 실패 (브라우저 저장소를 쓸 수 없음)', 4000);
    }

    function get(titleId, button, difficulty) {
        const tags = patternMemos[String(titleId)]?.[`${button}_${difficulty}`];
        return Array.isArray(tags) ? tags : [];
    }

    function set(titleId, button, difficulty, tags) {
        const id = String(titleId), key = `${button}_${difficulty}`;
        if (tags.length) (patternMemos[id] = patternMemos[id] || {})[key] = tags;
        else if (patternMemos[id]) {
            delete patternMemos[id][key];
            if (!Object.keys(patternMemos[id]).length) delete patternMemos[id];
        }
        save();
        emit();
    }

    function normalizeTag(s) {
        return String(s).replace(/[\[\],]/g, '').replace(/\s+/g, ' ').trim().slice(0, MEMO_TAG_MAX_LEN);
    }

    function renderBadgeHtml(text, cls = '', style = '') {
        return `<span class="px-2 py-0.5 rounded-md text-xs font-black text-white ${cls}"${style ? ` style="${style}"` : ''}>${text}</span>`;
    }

    function openEditor(titleId, button, difficulty, fallbackName = '') {
        if (!titleId) return;
        const d = SongDB.getSongSync(titleId);
        Object.assign(editor, {
            open: true, titleId: String(titleId), button, difficulty,
            name: d.success ? d.name : fallbackName
        });
        renderEditor();
        const modal = document.getElementById('memoModal');
        if (modal) modal.classList.add('active');
        document.body.style.overflow = 'hidden';
        const input = document.getElementById('memoInput');
        if (input) { input.value = ''; input.focus(); }
    }

    function closeEditor() {
        editor.open = false;
        const modal = document.getElementById('memoModal');
        if (modal) modal.classList.remove('active');
        document.body.style.overflow = '';
    }

    function renderEditor() {
        const { titleId, button, difficulty, name } = editor;
        const p = SongDB.getSongSync(titleId).patterns?.[button]?.[difficulty];
        const songEl = document.getElementById('memoSongName');
        const infoEl = document.getElementById('memoPatternInfo');
        const refEl = document.getElementById('memoRefTags');
        const listEl = document.getElementById('memoTagList');
        const sugWrap = document.getElementById('memoSuggestWrap');
        const sugList = document.getElementById('memoSuggestList');

        if (songEl) songEl.textContent = name || `ID ${titleId}`;
        if (infoEl) {
            infoEl.innerHTML = renderBadgeHtml(button, SongDB.BTN_COLORS[button] || 'bg-slate-700')
                + renderBadgeHtml(difficulty, SongDB.DIFF_COLORS[difficulty] || 'bg-slate-700')
                + (p ? renderBadgeHtml(esc(`${State.circledLevel(p.level)} ${State.patternFloorName(p)}`.trim()), '',
                    `background-color: ${State.getDifficultyBgColor(p.level, difficulty, p.floor ?? '-')}`) : '');
        }
        if (refEl && global.VMH.Floor.Tags) {
            refEl.innerHTML = global.VMH.Floor.Tags.renderPatternTags(titleId, button, difficulty, {
                preset: 'cell',
                includeMyRecord: false,
                includeMemo: false,
                includeBpm: true,
                brackets: true
            });
        }

        const tags = get(titleId, button, difficulty);
        if (listEl) {
            listEl.innerHTML = tags.length
                ? tags.map((t, i) => `<span class="memo-chip">${esc(t)}<button type="button" data-memo-remove="${i}" title="삭제">×</button></span>`).join('')
                : '<span class="text-xs text-slate-500 self-center">아직 붙인 태그가 없습니다</span>';
        }

        const counts = new Map();
        Object.values(patternMemos).forEach(song =>
            Object.values(song).forEach(list => list.forEach(t => counts.set(t, (counts.get(t) || 0) + 1))));
        const suggest = [...counts]
            .filter(([t]) => !tags.includes(t))
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
            .slice(0, 24);
        if (sugWrap) sugWrap.classList.toggle('hidden', !suggest.length);
        if (sugList) {
            sugList.innerHTML = suggest.map(([t]) =>
                `<button type="button" class="memo-suggest" data-memo-suggest="${esc(t)}">${esc(t)}</button>`).join('');
        }
    }

    function addTags(text) {
        const { titleId, button, difficulty } = editor;
        if (!titleId) return;
        const tags = [...get(titleId, button, difficulty)], before = tags.length;
        String(text).split(',').map(normalizeTag).forEach(t => { if (t && !tags.includes(t)) tags.push(t); });
        if (tags.length !== before) { set(titleId, button, difficulty, tags); renderEditor(); }
        document.getElementById('memoInput')?.focus();
    }

    function addFromInput() {
        const input = document.getElementById('memoInput');
        if (!input || !input.value.trim()) return;
        addTags(input.value);
        input.value = '';
    }

    function removeTag(i) {
        const { titleId, button, difficulty } = editor;
        if (!titleId) return;
        set(titleId, button, difficulty, get(titleId, button, difficulty).filter((_, j) => j !== i));
        renderEditor();
    }

    function totalCount() {
        return Object.values(patternMemos).reduce((n, song) =>
            n + Object.values(song).reduce((m, l) => m + l.length, 0), 0);
    }

    function exportMemos() {
        const count = totalCount();
        if (!count) { State.showTemporaryMessage('내보낼 메모가 없습니다'); return; }
        const file = { type: MEMO_FILE_TYPE, version: 1, exportedAt: new Date().toISOString(), memos: patternMemos };
        const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
        global.VMH.UI.downloadBlob(blob, `floor-memos-${new Date().toISOString().slice(0, 10)}.json`);
        State.showTemporaryMessage(`메모 ${count}개 내보냄`);
    }

    function importMemos(input) {
        const f = input.files?.[0];
        input.value = '';
        if (!f) return;
        const reader = new FileReader();
        reader.onerror = () => State.showTemporaryMessage('메모 파일을 읽을 수 없습니다', 4000);
        reader.onload = e => {
            let data;
            try { data = JSON.parse(e.target.result); }
            catch { State.showTemporaryMessage('메모 파일을 읽을 수 없습니다 (JSON 형식 아님)', 4000); return; }
            const memos = data?.type === MEMO_FILE_TYPE ? data.memos : data;
            if (!memos || typeof memos !== 'object' || Array.isArray(memos)) {
                State.showTemporaryMessage('메모 파일 형식이 아닙니다', 4000);
                return;
            }
            let added = 0;
            for (const [id, song] of Object.entries(memos)) {
                if (!/^\d+$/.test(id) || !song || typeof song !== 'object' || Array.isArray(song)) continue;
                for (const [key, list] of Object.entries(song)) {
                    if (!/^[4568]B_(NM|HD|MX|SC)$/.test(key) || !Array.isArray(list)) continue;
                    const cur = patternMemos[id]?.[key] || [], merged = [...cur];
                    list.map(normalizeTag).forEach(t => { if (t && !merged.includes(t)) merged.push(t); });
                    if (merged.length === cur.length) continue;
                    added += merged.length - cur.length;
                    if (!Object.prototype.hasOwnProperty.call(patternMemos, id)) patternMemos[id] = {};
                    patternMemos[id][key] = merged;
                }
            }
            save();
            emit();
            if (editor.open) renderEditor();
            State.showTemporaryMessage(added ? `메모 ${added}개 가져옴` : '새로 추가된 메모가 없습니다 (이미 모두 있음)', 4000);
        };
        reader.readAsText(f);
    }

    function clearMemos() {
        const count = totalCount();
        if (!count) { State.showTemporaryMessage('지울 메모가 없습니다'); return; }
        if (!confirm(`패턴 메모 ${count}개를 모두 지웁니다.\n되돌릴 수 없으니 필요하면 먼저 '내보내기'로 백업해 두세요.\n\n계속할까요?`)) return;
        patternMemos = {};
        save();
        emit();
        if (editor.open) renderEditor();
        State.showTemporaryMessage(`메모 ${count}개를 지웠습니다`);
    }

    function bind() {
        const modal = document.getElementById('memoModal');
        if (modal) {
            modal.addEventListener('click', e => {
                if (e.target === modal || e.target.closest('[data-memo-close]')) { closeEditor(); return; }
                const rm = e.target.closest('[data-memo-remove]');
                if (rm) { removeTag(parseInt(rm.dataset.memoRemove, 10)); return; }
                const sug = e.target.closest('[data-memo-suggest]');
                if (sug) { addTags(sug.dataset.memoSuggest); return; }
                if (e.target.closest('[data-memo-add]')) { addFromInput(); return; }
            });
        }
        const input = document.getElementById('memoInput');
        if (input) {
            input.addEventListener('keydown', e => {
                if (e.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') { e.preventDefault(); addFromInput(); }
            });
        }
        document.addEventListener('click', e => {
            if (e.target.closest('[data-memo-export]')) exportMemos();
            else if (e.target.closest('[data-memo-clear]')) clearMemos();
        });
        document.addEventListener('change', e => {
            if (e.target.matches('[data-memo-import]')) importMemos(e.target);
        });
    }

    global.VMH.Floor.Memo = {
        get, set, normalizeTag,
        isOpen: () => editor.open,
        openEditor, closeEditor, renderEditor,
        addTags, addFromInput, removeTag,
        exportMemos, importMemos, clearMemos,
        onChange, bind
    };
})(typeof window !== 'undefined' ? window : globalThis);
