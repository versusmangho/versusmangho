/* 층수 측정기 곡·#태그 검색 자동완성 위젯 및 '/' 단축키 (VMH.Floor.Search). */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;
    const Memo = global.VMH.Floor.Memo;
    const Render = global.VMH.Floor.Render;
    const esc = global.VMH.escapeHtml || (s => String(s));

    const QUICK_SEARCH_TAGS = ['하랜', '랜덤', '변속', '보조키', '6B위주', '기준곡', '폭타', '트릴', '동치', '연타', '롱잡'];

    let matches = [];
    let activeIndex = -1;

    function updateActive(box, prevIdx, nextIdx) {
        const items = box.querySelectorAll('.song-search-item');
        if (prevIdx >= 0 && items[prevIdx]) items[prevIdx].classList.remove('is-active');
        if (nextIdx >= 0 && items[nextIdx]) {
            items[nextIdx].classList.add('is-active');
            items[nextIdx].scrollIntoView({ block: 'nearest' });
        }
    }

    function renderResults() {
        const box = document.getElementById('songSearchResults');
        if (!box) return;
        if (!matches.length) {
            box.innerHTML = '<div class="px-5 py-4 text-slate-500 text-xs">검색 결과가 없습니다.</div>';
        } else {
            box.innerHTML = matches.map((m, i) => {
                let rightHtml = '';
                if (m.matchedTag) {
                    const tagCls = m.matchedType === 'va' ? 'tag-va'
                        : m.matchedType === 'lope' ? 'tag-lope'
                        : 'bg-slate-900/70 text-amber-300 border-amber-500/60';
                    const pats = m.hitPatterns.slice(0, 3).join(' · ') + (m.hitPatterns.length > 3 ? ` +${m.hitPatterns.length - 3}` : '');
                    rightHtml = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${tagCls}">${esc(m.matchedTag)}</span><span class="text-[11px] font-mono text-slate-400 whitespace-nowrap">${esc(pats)}</span>`;
                } else {
                    const sub = [m.composer, m.matchedAka ? String(m.matchedAka) : ''].filter(Boolean).join(' · ');
                    rightHtml = `${sub ? `<span class="text-[11px] text-slate-400 whitespace-nowrap">${esc(sub)}</span>` : ''}${m.dlcCode ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">${esc(m.dlcCode)}</span>` : ''}`;
                }
                return `<div class="song-search-item px-5 py-3 cursor-pointer flex items-center justify-between gap-3 border-b border-slate-800/60 last:border-b-0 ${i === activeIndex ? 'is-active bg-slate-800/80' : 'hover:bg-slate-800/80'}" data-search-song="${esc(m.id)}">
                    <span class="text-white text-sm font-medium truncate">${esc(m.name)}</span>
                    <span class="flex items-center gap-2 flex-none">${rightHtml}</span>
                </div>`;
            }).join('');
            if (activeIndex >= 0 && box.children[activeIndex]) {
                box.children[activeIndex].scrollIntoView({ block: 'nearest' });
            }
        }
        box.classList.remove('hidden');
    }

    function onInput(value) {
        const box = document.getElementById('songSearchResults');
        if (!box) return;
        const q = String(value || '').trim().toLowerCase();
        activeIndex = -1;
        if (!q) { matches = []; box.classList.add('hidden'); box.innerHTML = ''; return; }

        if (q.startsWith('#')) {
            const tagQ = q.slice(1).trim();
            if (!tagQ) {
                matches = [];
                box.innerHTML = `<div class="px-5 py-3.5 text-slate-400 text-xs">
                    <p class="mb-2 font-medium text-slate-300">태그로 곡 검색 (V-ARCHIVE · 로페봇 · 내 메모)</p>
                    <div class="flex flex-wrap gap-1.5">${QUICK_SEARCH_TAGS.map(t => `<button type="button" class="tag-search-chip" data-search-chip="${t}">#${t}</button>`).join('')}</div>
                </div>`;
                box.classList.remove('hidden');
                return;
            }
            const btns = ['4B', '5B', '6B', '8B'], diffs = ['NM', 'HD', 'MX', 'SC'];
            const found = [];
            for (const idStr of Object.keys(SongDB.songs)) {
                const song = SongDB.songs[idStr];
                if (!song || !song.name || !song.patterns) continue;
                let bestRank = -1, bestTag = '', bestType = '';
                const hitPatterns = [];
                for (const btn of btns) {
                    const byBtn = song.patterns[btn];
                    if (!byBtn) continue;
                    for (const diff of diffs) {
                        if (!byBtn[diff]) continue;
                        const va = SongDB.getVarchiveTags(idStr, btn, diff);
                        const lope = SongDB.getLopeTags(idStr, btn, diff, va);
                        const memo = Memo ? Memo.get(idStr, btn, diff) : [];
                        const all = [
                            ...va.map(t => ({ text: t, type: 'va' })),
                            ...lope.map(t => ({ text: t, type: 'lope' })),
                            ...memo.map(t => ({ text: t, type: 'memo' }))
                        ];
                        let patMatched = false;
                        for (const item of all) {
                            const tl = item.text.toLowerCase();
                            let r = -1;
                            if (tl === tagQ) r = 0;
                            else if (tl.startsWith(tagQ)) r = 1;
                            else if (tl.includes(tagQ)) r = 2;
                            if (r !== -1) {
                                patMatched = true;
                                if (bestRank === -1 || r < bestRank) { bestRank = r; bestTag = item.text; bestType = item.type; }
                            }
                        }
                        if (patMatched) hitPatterns.push(`${btn} ${diff}`);
                    }
                }
                if (bestRank !== -1) {
                    found.push({ id: idStr, name: song.name, dlcCode: song.dlcCode || '', rank: bestRank, matchedTag: bestTag, matchedType: bestType, hitPatterns });
                }
            }
            found.sort((a, b) => a.rank - b.rank || b.hitPatterns.length - a.hitPatterns.length || a.name.localeCompare(b.name, 'ko'));
            matches = found.slice(0, 50);
            renderResults();
            return;
        }

        const found = [];
        for (const idStr of Object.keys(SongDB.songs)) {
            const song = SongDB.songs[idStr];
            if (!song || !song.name) continue;
            const nameLower = song.name.toLowerCase();
            const composerLower = (song.composer || '').toLowerCase();
            const akaList = SongDB.tags[idStr]?.aka;
            const akas = Array.isArray(akaList) ? akaList : [];

            let rank = -1, matchedAka = null;
            if (nameLower === q) rank = 0;
            else if (nameLower.startsWith(q)) rank = 1;
            else if (nameLower.includes(q)) rank = 2;
            else {
                for (const a of akas) {
                    const aLower = String(a).toLowerCase();
                    if (aLower === q) { rank = 0; matchedAka = a; break; }
                    if (aLower.startsWith(q)) { rank = 1; matchedAka = a; break; }
                    if (aLower.includes(q)) { rank = 2; matchedAka = a; break; }
                }
                if (rank === -1 && composerLower) {
                    if (composerLower === q) rank = 2;
                    else if (composerLower.startsWith(q)) rank = 3;
                    else if (composerLower.includes(q)) rank = 4;
                }
            }
            if (rank !== -1) found.push({ id: idStr, name: song.name, composer: song.composer || '', dlcCode: song.dlcCode || '', matchedAka, rank });
        }
        found.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'ko'));
        matches = found.slice(0, 30);
        renderResults();
    }

    function applyTagChip(tag) {
        const input = document.getElementById('songSearchInput');
        if (!input) return;
        input.value = '#' + tag;
        input.focus();
        onInput(input.value);
    }

    function selectSong(id) {
        const data = SongDB.getSongSync(id);
        if (!data.success) return;
        State.bumpWork();
        document.getElementById('songSearchResults')?.classList.add('hidden');
        const input = document.getElementById('songSearchInput');
        if (input) input.value = data.name;

        const dz = document.getElementById('dropZone');
        const sc = document.getElementById('screenshotContainer');
        if (dz) dz.style.display = 'none';
        if (sc) sc.style.display = 'none';
        State.lastImageHash = null;
        State.statusLogs = [];

        const host = document.getElementById('resultList');
        if (host) host.innerHTML = '';
        const row = Render.createLoadingRow();
        host?.appendChild(row);
        const m = State.getRowModel(row);
        m.matches = null; m.matchIndex = 0;
        Render.updateGeneralRow(row, data, id);
        const mode = State.getMode();
        State.addShot(null, [row], null, mode);
        Render.showShot(State.shotHistory[mode].length - 1);
    }

    function onKeydown(e) {
        if (e.isComposing || e.keyCode === 229) return;
        const box = document.getElementById('songSearchResults');
        if (!box || box.classList.contains('hidden') || !matches.length) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            const prev = activeIndex;
            activeIndex = (activeIndex + 1) % matches.length;
            updateActive(box, prev, activeIndex);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            const prev = activeIndex;
            activeIndex = (activeIndex - 1 + matches.length) % matches.length;
            updateActive(box, prev, activeIndex);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const idx = activeIndex >= 0 ? activeIndex : 0;
            selectSong(matches[idx].id);
        } else if (e.key === 'Escape') {
            box.classList.add('hidden');
        }
    }

    function bind(setModeFn) {
        const input = document.getElementById('songSearchInput');
        const box = document.getElementById('songSearchResults');
        if (input) {
            input.addEventListener('input', () => onInput(input.value));
            input.addEventListener('focus', () => onInput(input.value));
            input.addEventListener('keydown', onKeydown);
        }
        if (box) {
            box.addEventListener('click', e => {
                const chip = e.target.closest('[data-search-chip]');
                if (chip) { e.stopPropagation(); applyTagChip(chip.dataset.searchChip); return; }
                const item = e.target.closest('[data-search-song]');
                if (item) selectSong(item.dataset.searchSong);
            });
        }
        document.addEventListener('click', e => {
            if (box && input && !box.contains(e.target) && e.target !== input) box.classList.add('hidden');
        });
        global.VMH.Tabs?.registerShortcut?.('/', () => {
            global.VMH.Tabs.show('floor');
            setModeFn('general');
            if (input) { input.focus(); input.select(); }
        });
    }

    global.VMH.Floor.Search = { onInput, onKeydown, applyTagChip, selectSong, bind };
})(typeof window !== 'undefined' ? window : globalThis);
