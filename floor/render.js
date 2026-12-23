/* 층수 측정기 화면 렌더링·복사·스샷 뷰어·팝업('songs') 섹션 (VMH.Floor.Render).
   인라인 onclick/onchange/onerror를 쓰지 않고 data-floor-action 속성으로 위임한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;
    const Tags = global.VMH.Floor.Tags;
    const esc = global.VMH.escapeHtml || (s => String(s));

    const resultList = () => (typeof document !== 'undefined' ? document.getElementById('resultList') : null);

    function renderStatus() {
        const list = resultList();
        if (!list) return;
        const containerClass = State.getMode() === 'versus' ? 'grid grid-cols-1 w-full col-span-full' : 'w-full';
        list.innerHTML = `<div class="text-center py-20 space-y-3 ${containerClass}">${State.statusLogs.map(log => `<p class="text-slate-500 text-xs font-medium tracking-wide">${log}</p>`).join('')}</div>`;
    }

    function updateStatus(msg, isAppend = false) {
        if (isAppend && State.statusLogs.length > 0) State.statusLogs[State.statusLogs.length - 1] += ` ${msg}`;
        else State.statusLogs.push(msg);
        renderStatus();
    }

    function renderPatternSelectsHtml(btn, diff, extraCls = '') {
        const bL = ['4B', '5B', '6B', '8B'], dL = ['NM', 'HD', 'MX', 'SC'];
        const base = `rounded-md font-black text-white bg-slate-800 border-none outline-none shadow-sm ${extraCls}`.trim();
        const opts = (list, cur) => list.map(v => `<option value="${v}" ${v === cur ? 'selected' : ''}>${v}</option>`).join('');
        return `<select class="btn-select ${base}" data-floor-action="correct">${opts(bL, btn)}</select>`
             + `<select class="diff-select ${base}" data-floor-action="correct">${opts(dL, diff)}</select>`;
    }

    function updateSelectColors(bE, dE) {
        if (!bE || !dE) return;
        const bC = SongDB.BTN_COLORS, dC = SongDB.DIFF_COLORS;
        const all = ['bg-slate-800', 'bg-slate-700', 'bg-slate-600', ...Object.values(bC), ...Object.values(dC)];
        all.forEach(c => { bE.classList.remove(c); dE.classList.remove(c); });
        if (bC[bE.value]) bE.classList.add(bC[bE.value]);
        if (dC[dE.value]) dE.classList.add(dC[dE.value]);
    }

    function jacketPlaceholder(boxClass, qSize) {
        return `<div class="${boxClass} bg-slate-800 flex items-center justify-center select-none">
            <span class="header-font font-black text-slate-500" style="font-size:${qSize}; line-height:1;">?</span>
        </div>`;
    }

    function handleJacketError(img) {
        if (!img.dataset.triedLope) {
            img.dataset.triedLope = '1';
            img.src = SongDB.corsJacketUrl(img.dataset.songId);
            return;
        }
        img.outerHTML = jacketPlaceholder(img.dataset.boxClass, img.dataset.qSize);
    }

    function jacketHtml(info, boxClass, qSize) {
        if (info.noData) return jacketPlaceholder(boxClass, qSize);
        const src = SongDB.jacketUrl(info.titleId, !!info.fromLope);
        const tried = info.fromLope ? ' data-tried-lope="1"' : '';
        return `<img src="${esc(src)}" data-song-id="${esc(info.titleId)}" data-box-class="${boxClass}" data-q-size="${qSize}"${tried} data-floor-action="open-song" class="${boxClass} object-cover cursor-pointer hover:opacity-80 transition-opacity">`;
    }

    function renderRoundBadge(row) {
        row.querySelector?.('.round-badge')?.remove();
        const m = State.getRowModel(row);
        const rnd = m?.round || row.dataset?.round;
        if (!rnd) return;
        const host = row.querySelector?.('.aspect-square') || row;
        const b = document.createElement('div');
        b.className = 'round-badge';
        b.textContent = `R${rnd}`;
        host.appendChild(b);
    }

    function createLoadingRow() {
        const d = document.createElement('div');
        if (State.getMode() === 'versus') {
            d.className = 'track-row p-4 rounded-2xl flex flex-col items-center opacity-50 glass space-y-3';
            d.innerHTML = `
                <div class="h-6 w-3/4 bg-slate-800 loading-shimmer rounded-lg mb-2"></div>
                <div class="w-full aspect-square rounded-xl bg-slate-800 loading-shimmer"></div>
                <div class="h-8 w-full bg-slate-800 loading-shimmer rounded-md"></div>
                <div class="h-10 w-full bg-slate-800 loading-shimmer rounded-md"></div>
            `;
        } else {
            d.className = 'track-row p-5 rounded-2xl flex items-center justify-between opacity-50 glass';
            d.innerHTML = `<div class="flex items-center space-x-5 w-full"><div class="w-20 h-20 rounded-xl bg-slate-800 loading-shimmer"></div><div class="flex-grow"><div class="h-6 w-3/4 bg-slate-800 mb-3 loading-shimmer rounded-lg"></div><div class="h-4 w-1/2 bg-slate-800 loading-shimmer rounded-md"></div></div><div class="text-right"><div class="h-10 w-24 bg-slate-800 loading-shimmer rounded-xl"></div></div></div>`;
        }
        return d;
    }

    function updateRow(row, info) {
        const m = State.getRowModel(row);
        Object.assign(m, {
            titleId: String(info.titleId),
            name: info.name,
            button: info.button,
            difficulty: info.difficulty,
            floorName: info.floorName,
            floor: info.floor,
            level: info.level,
            fromLope: !!info.fromLope,
            noData: !!info.noData
        });
        row.setAttribute('data-title-id', info.titleId);
        row.dataset.floorName = info.floorName;
        row.dataset.level = info.level;

        const marks = ['played', 'banned'].filter(c => row.classList.contains(c));
        row.className = 'track-row rounded-2xl opacity-100 shadow-xl relative glass flex flex-col items-center text-center p-4 space-y-3';
        row.classList.add(...marks);
        row.innerHTML = `
            <h3 class="font-bold text-white text-sm leading-tight h-10 flex items-center justify-center overflow-hidden">${esc(info.name)}</h3>
            <div class="relative group w-full aspect-square overflow-hidden rounded-xl border border-slate-800 shadow-md">
                ${jacketHtml(info, 'w-full h-full', '3.5rem')}
                <div class="absolute inset-x-0 bottom-0 bg-black/60 backdrop-blur-sm rounded-b-xl p-1 floor-area transition-all duration-300 flex items-center justify-center" style="background-color: ${State.getDifficultyBgColor(info.level, info.difficulty, info.floor)}">
                    <p class="floor-value text-xl font-black text-white">${State.circledLevel(info.level)} ${esc(info.floorName)}</p>
                </div>
            </div>
            <div class="flex items-center space-x-1 w-full">
                ${renderPatternSelectsHtml(info.button, info.difficulty, 'flex-1 px-1 py-1 text-xs')}
            </div>
            <div class="tags-container w-full min-h-[40px] flex-1">${Tags.getSongTagsHtml(info.titleId, info.button, info.difficulty, 'justify-center')}</div>
            <div class="flex items-center space-x-1 w-full pt-1">
                <button type="button" class="recheck-btn flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs py-1.5 rounded-md uppercase font-bold tracking-tighter" data-floor-action="recheck">Recheck</button>
                <button type="button" class="copy-btn flex-1 bg-blue-900/40 hover:bg-blue-800/60 text-blue-300 text-xs py-1.5 rounded-md uppercase font-bold tracking-tighter border border-blue-700/50" data-floor-action="copy-row">Copy</button>
                <button type="button" class="memo-btn flex-none bg-amber-900/30 hover:bg-amber-800/50 text-amber-300 text-xs px-2.5 py-1.5 rounded-md font-bold" title="패턴 메모 (자작 태그)" aria-label="패턴 메모" data-floor-action="memo-row">✎</button>
            </div>
        `;
        updateSelectColors(row.querySelector?.('.btn-select'), row.querySelector?.('.diff-select'));
        renderRoundBadge(row);
    }

    function updateGeneralRow(row, data, titleId) {
        const m = State.getRowModel(row);
        m.titleId = String(titleId);
        m.apiData = data;
        row.className = 'track-row p-6 rounded-2xl block opacity-100 shadow-xl relative glass';
        row.setAttribute('data-title-id', titleId);
        const btnList = ['4B', '5B', '6B', '8B'], diffList = ['NM', 'HD', 'MX', 'SC'];
        const hasMatches = !!m.matches;

        if (!data || !data.success) {
            row.innerHTML = `
                <div class="flex items-center space-x-6">
                    ${jacketHtml({ noData: true }, 'w-24 h-24 rounded-xl border-2 border-slate-800 shadow-lg', '2.5rem')}
                    <div>
                        <h3 class="font-bold text-white text-2xl mb-1">NO DATA</h3>
                        ${hasMatches ? '<button type="button" class="recheck-btn bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] px-2.5 py-1 rounded-md uppercase font-bold tracking-tighter" data-floor-action="recheck">Recheck</button>' : ''}
                    </div>
                </div>
                <div class="general-grid mt-6" style="grid-template-columns: 1fr">
                    <div class="grid-cell flex items-center justify-center h-24 text-slate-400">
                        <span class="grid-value nodata">NO DATA</span>
                    </div>
                </div>`;
            return;
        }

        const bC = SongDB.BTN_COLORS, dC = SongDB.DIFF_COLORS;
        let grid = `<div class="general-grid mt-6"><div class="grid-cell grid-header flex items-center justify-center h-10"></div>${diffList.map(d => `<div class="grid-cell grid-header ${dC[d]} text-white flex items-center justify-center h-10">${d}</div>`).join('')}`;

        btnList.forEach(btn => {
            grid += `<div class="grid-cell grid-row-label ${bC[btn]} text-white flex items-center justify-center min-h-[6rem]">${btn}</div>`;
            diffList.forEach(diff => {
                const p = data.patterns?.[btn]?.[diff];
                const hasPattern = !!p;
                const fVal = p?.floor ?? '-';
                const l = p?.level ?? 0;
                const fName = p?.floorName ?? (fVal !== '-' ? String(fVal) : '-');

                let displayChar = fName, bgColor = '', textColor = 'text-white', opacity = 'opacity-100';
                if (!hasPattern) {
                    displayChar = 'NO DATA'; bgColor = 'background-color: #000000;'; textColor = 'text-slate-700'; opacity = 'opacity-40';
                } else if (fVal === '-' || fVal === null) {
                    displayChar = 'NO FLOOR'; bgColor = 'background-color: #334155;'; textColor = 'text-slate-400';
                } else {
                    bgColor = `background-color: ${State.getDifficultyBgColor(l, diff, fVal)};`;
                }

                const pTagsHtml = Tags.generalCellTagsHtml(titleId, btn, diff);
                const levelChar = hasPattern ? State.circledLevel(l) : '';
                const copyAttr = hasPattern ? ` data-btn="${btn}" data-diff="${diff}" data-floor-action="copy-cell" title="클릭: 복사 · 우클릭: 내 태그"` : '';
                const memoBtn = hasPattern ? '<button type="button" class="memo-cell-btn" title="패턴 메모 (자작 태그)" data-floor-action="memo-cell">✎</button>' : '';
                grid += `<div class="grid-cell${hasPattern ? ' copyable' : ''} relative flex flex-col items-center justify-start ${textColor} ${opacity} min-h-[6rem]" style="${bgColor}"${copyAttr}>
                    ${memoBtn}
                    <span class="grid-value${(displayChar === 'NO DATA' || displayChar === 'NO FLOOR') ? ' nodata' : ''}">${levelChar ? `<span class="align-middle opacity-80 ${diff === 'SC' ? 'font-normal' : 'font-light'}">${levelChar}</span> ` : ''}${esc(displayChar)}</span>
                    ${pTagsHtml}
                </div>`;
            });
        });
        grid += '</div>';

        const tagData = SongDB.tags[String(titleId)];
        const bpmText = tagData?.bpm?.text ? `<span class="floor-bpm-badge px-2 py-0.5 rounded text-xs font-bold border border-blue-700/50 bg-blue-900/40 text-blue-300 ml-3">BPM:${esc(tagData.bpm.text)}</span>` : '';
        const dlcBadge = data.dlcCode ? `<span class="floor-dlc-badge px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-800/80 text-slate-300 border border-slate-700/60 font-mono">${esc(data.dlcCode)}</span>` : '';
        const composerText = data.composer ? `<span class="text-slate-400 text-xs font-medium">${esc(data.composer)}</span>` : '';

        row.innerHTML = `
            <div class="flex items-center justify-between mb-2">
                <div class="flex items-center space-x-6">
                    ${jacketHtml({ titleId, fromLope: data.fromLope }, 'w-24 h-24 rounded-xl border-2 border-slate-800 shadow-lg', '2.5rem')}
                    <div>
                        <div class="flex items-center flex-wrap gap-y-1">
                            <h3 class="font-bold text-white text-2xl mb-1">${esc(data.name)}</h3>
                            ${bpmText}
                        </div>
                        <div class="flex items-center flex-wrap gap-x-2.5 gap-y-1">
                            ${dlcBadge}${composerText}
                            <p class="text-slate-500 text-xs font-mono">ID: ${esc(titleId)}</p>
                            ${hasMatches ? '<button type="button" class="recheck-btn bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] px-2.5 py-1 rounded-md uppercase font-bold tracking-tighter" data-floor-action="recheck">Recheck</button>' : ''}
                        </div>
                    </div>
                </div>
            </div>
            ${grid}
        `;
    }

    function updateShotNav() {
        const mode = State.getMode();
        const list = State.shotHistory[mode], i = State.shotIndex[mode];
        const viewer = document.getElementById('shotViewer');
        const prev = document.getElementById('shotPrev');
        const next = document.getElementById('shotNext');
        const counter = document.getElementById('shotCounter');
        if (viewer) viewer.style.display = list.length > 0 ? 'flex' : 'none';
        if (prev) prev.disabled = i <= 0;
        if (next) next.disabled = i >= list.length - 1;
        const entry = list[i];
        if (counter) {
            counter.textContent = list.length > 0
                ? `${i + 1} / ${list.length}${entry?.partial ? ' (라운드 화면에서 확인된 곡만)' : entry && !entry.src ? ' (검색)' : ''}`
                : '';
        }
    }

    function showShot(i) {
        const mode = State.getMode();
        const list = State.shotHistory[mode];
        if (i < 0 || i >= list.length) return;
        State.shotIndex[mode] = i;
        const entry = list[i];
        State.lastImageHash = entry.hash;
        const cont = document.getElementById('screenshotContainer');
        const preview = document.getElementById('screenshotPreview');
        const drop = document.getElementById('dropZone');
        if (entry.src) {
            if (preview) preview.src = entry.src;
            if (cont) cont.style.display = 'flex';
        } else if (cont) {
            cont.style.display = 'none';
        }
        if (drop) drop.style.display = 'none';
        const host = resultList();
        if (host) {
            host.innerHTML = '';
            entry.rows.forEach(r => host.appendChild(r));
        }
        updateShotNav();
        global.VMH.Popup?.update();
    }

    function navigateShot(delta) {
        const mode = State.getMode();
        const i = State.shotIndex[mode] + delta;
        if (i < 0 || i >= State.shotHistory[mode].length) return;
        State.bumpWork();
        showShot(i);
    }

    async function copyTextWithMessage(text) {
        const ok = global.VMH.Clipboard ? await global.VMH.Clipboard.copyText(text) : false;
        State.showTemporaryMessage(ok ? '정보 복사됨!' : '복사 실패');
    }

    function copyRowInfo(row) {
        const m = State.getRowModel(row) || {};
        const title = m.name || row.querySelector('h3')?.textContent.trim() || '';
        const button = m.button || row.querySelector('.btn-select')?.value || '';
        const diff = m.difficulty || row.querySelector('.diff-select')?.value || '';
        const floorName = m.floorName || row.dataset.floorName || row.querySelector('.floor-value')?.textContent.trim() || '';
        const levelChar = State.circledLevel(m.level ?? row.dataset.level);
        const floor = levelChar ? `${levelChar} ${floorName}` : floorName;
        const tags = Tags.getSongTagList(m.titleId || row.getAttribute('data-title-id'), button, diff)
            .filter(t => t.type !== 'custom').map(t => `[${t.text}]`).join(' ');
        copyTextWithMessage(`${title} ${button} ${diff} ${floor}${tags ? ' ' + tags : ''}`);
    }

    function copyGeneralCell(cell) {
        const row = cell.closest('.track-row');
        const titleId = State.getRowModel(row)?.titleId || row.getAttribute('data-title-id');
        const data = SongDB.getSongSync(titleId);
        if (!data.success) return;
        const button = cell.dataset.btn, diff = cell.dataset.diff;
        const p = data.patterns?.[button]?.[diff];
        const floorName = State.patternFloorName(p);
        const levelChar = State.circledLevel(p?.level);
        const floor = levelChar ? `${levelChar} ${floorName}` : floorName;
        const tags = Tags.getSongTagList(titleId, button, diff).filter(t => t.type !== 'custom').map(t => `[${t.text}]`).join(' ');
        copyTextWithMessage(`${data.name} ${button} ${diff} ${floor}${tags ? ' ' + tags : ''}`);
    }

    /* 자동 방장 봇이 묻는 '지금 치고 있는 곡' — 구조화된 행 모델에서 직접 읽는다. */
    function playingSong() {
        const entry = State.shotHistory.versus[State.shotHistory.versus.length - 1];
        if (!entry) return null;
        let best = null, bestRound = 0;
        for (const r of entry.rows) {
            const m = State.getRowModel(r);
            const n = Number(m?.round || r.dataset?.round);
            if (n && n > bestRound) { best = r; bestRound = n; }
        }
        if (!best) return null;
        const m = State.getRowModel(best) || {};
        const btn = m.button || best.querySelector?.('.btn-select')?.value || '';
        const diff = m.difficulty || best.querySelector?.('.diff-select')?.value || '';
        const titleId = m.titleId || best.getAttribute?.('data-title-id');
        const lv = State.circledLevel(m.level ?? best.dataset?.level);
        const floorName = m.floorName || best.dataset?.floorName || best.querySelector?.('.floor-value')?.textContent?.trim() || '';
        const tags = titleId
            ? Tags.getSongTagList(titleId, btn, diff).filter(t => t.type !== 'custom').map(t => `[${t.text}]`).join(' ')
            : '';
        return {
            round: bestRound,
            title: m.name || best.querySelector?.('h3')?.textContent?.trim() || '',
            pattern: [btn, diff].filter(Boolean).join(' '),
            floor: (lv ? lv + ' ' : '') + floorName,
            tags
        };
    }

    /* ── 팝업('songs') 섹션 ───────────────── */
    function layoutFloorPopupCells(w) {
        if (!w || w.closed || !w.document?.querySelectorAll) return;
        const cells = w.document.querySelectorAll('.grid .cell.has-tags');
        if (!cells.length) return;
        cells.forEach(c => { c.classList.remove('tags-1', 'tags-3'); c.classList.add('tags-2'); });
        const modes = [];
        cells.forEach(c => {
            if (!c.clientWidth) { modes.push('tags-2'); return; }
            const tagsBox = c.querySelector('.tags');
            const items = tagsBox ? tagsBox.querySelectorAll('.t') : null;
            if (!items || !items.length) { modes.push('tags-1'); return; }
            let lines = 0, lastTop = -Infinity;
            for (const el of items) {
                const top = el.getBoundingClientRect().top;
                if (lines === 0 || Math.abs(top - lastTop) > 4) { lines++; lastTop = top; }
            }
            // 태그 하나가 옆자리보다 넓으면 줄 수와 상관없이 잘리므로 숫자 아래로 내린다.
            if (tagsBox.scrollWidth > tagsBox.clientWidth) modes.push('tags-3');
            else if (lines <= 1) modes.push('tags-1');
            else if (lines === 2) modes.push('tags-2');
            else modes.push('tags-3');
        });
        cells.forEach((c, i) => {
            const m = modes[i];
            if (m !== 'tags-2') { c.classList.remove('tags-2'); c.classList.add(m); }
        });
    }

    const FLOOR_POPUP_CSS = `
        :root:not([data-theme="light"]) { --lv-even: #a17a14; --lv-hard: #2a7aa8; --lv-easy: #a83c3c; }
        :root:not([data-theme="light"]) .grid .hd { box-shadow: inset 0 0 0 9em rgba(0,0,0,.24); }
        .songs { flex: 1 1 0; }
        .song-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: .5em; }
        .song { min-width: 0; text-align: center; }
        .song.banned { opacity: .3; }
        .song .jacket { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; border: 1px solid #334155; background: #1e293b; }
        .song .jacket.none { display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 1.6rem; font-weight: 900; }
        .song .pat { margin-top: .28em; font-size: .95rem; font-weight: 700; color: #cbd5e1; white-space: nowrap; }
        .song .floor { display: inline-block; margin-top: .2em; font-size: 1.12rem; font-weight: 900; padding: .12em .48em; border-radius: 6px; white-space: nowrap; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.35); }
        .song .myrec { margin-top: .2em; font-family: 'Orbitron', system-ui, sans-serif; font-size: .78rem; font-weight: 700; color: #cbd5e1; white-space: nowrap; }
        .song .myrec.is-mc, .grid .cell .myrec.is-mc { color: #7dd3fc; }
        .song .myrec.is-pp, .grid .cell .myrec.is-pp { color: #fde047; }
        .song .song-tags { display: flex; flex-wrap: wrap; justify-content: center; gap: .2em; margin-top: .24em; font-size: .74rem; line-height: 1.3; }
        .t { display: inline-flex; align-items: center; justify-content: center; height: 1.48em; padding: 0 .38em; line-height: 1;
             font-family: 'Wanted Sans Variable', 'Wanted Sans', 'Pretendard Variable', sans-serif; letter-spacing: -0.01em; font-variant-numeric: tabular-nums;
             border-radius: 4px; background: rgba(0,0,0,.35); font-weight: 700; white-space: nowrap; }
        .t.myrec { background: rgba(15,23,42,.88); color: #f8fafc; box-shadow: inset 0 0 0 1px rgba(203,213,225,.55); }
        .t.myrec.is-mc { color: #7dd3fc; box-shadow: inset 0 0 0 1px rgba(186,230,253,.85); }
        .t.myrec.is-pp { color: #fde047; box-shadow: inset 0 0 0 1px rgba(254,240,138,.85); }
        .t.va { background: rgba(140,108,16,.9); color: #fefce8; box-shadow: inset 0 0 0 1px rgba(254,240,138,.45); }
        .t.lope { background: rgba(158,62,54,.9); color: #fff5f4; box-shadow: inset 0 0 0 1px rgba(255,150,138,.45); }
        .t.memo { background: rgba(14,116,144,.92); color: #ffffff; box-shadow: inset 0 0 0 1px rgba(103,232,249,.5); }
        .chart { flex: 1 1 0; align-self: stretch; min-height: 0; display: flex; flex-direction: column; }
        .chart h2 { flex: 0 0 auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
        .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: 2.6em repeat(4, minmax(0, 1fr)); grid-template-rows: auto repeat(4, minmax(0, 1fr)); gap: .25em; }
        .grid > div { display: flex; align-items: center; justify-content: center; border-radius: 5px; overflow: hidden; min-height: 0; }
        .grid .hd { font-size: .85rem; font-weight: 900; min-height: 1.6em; color: #fff; white-space: nowrap; }
        .grid .cell { position: relative; flex-direction: column; align-items: center; justify-content: center; padding: .24rem .38rem; font-weight: 900; color: #fff; }
        .grid .cell-main { display: flex; flex-direction: column; align-items: center; justify-content: center; flex: 0 0 auto; }
        .grid .cell .val { font-size: 1.32rem; line-height: 1.05; white-space: nowrap; text-shadow: 1px 1px 3px rgba(0,0,0,.45); }
        .grid .cell .myrec { margin-top: .14rem; font-family: 'Orbitron', system-ui, sans-serif; font-size: .66rem; font-weight: 700; line-height: 1.15; padding: 1px 5px; border-radius: 4px; background: rgba(0,0,0,.52); color: #f1f5f9; white-space: nowrap; }
        .grid .cell .lv { font-weight: 400; opacity: .85; margin-right: .14em; }
        .grid .cell.has-tags { padding: .28rem .3rem; font-size: .74rem; line-height: 1.32; }
        .grid .cell.has-tags.tags-1 { display: flex; flex-direction: row; align-items: center; justify-content: center; gap: .3rem; }
        .grid .cell.has-tags.tags-1 .cell-main { float: none; margin: 0; align-items: center; }
        .grid .cell.has-tags.tags-1 .tags { display: flex; flex-wrap: nowrap; align-items: center; gap: .22rem; flex: 0 1 auto; min-width: 0; }
        .grid .cell.has-tags.tags-1 .t { margin: 0; }
        .grid .cell.has-tags.tags-2 { display: flex; flex-direction: row; align-items: center; justify-content: flex-start; gap: .3rem; }
        .grid .cell.has-tags.tags-2 .cell-main { float: none; margin: 0; align-items: flex-start; }
        .grid .cell.has-tags.tags-2 .tags { display: flex; flex-wrap: wrap; align-items: center; align-content: center; gap: .2rem .22rem; flex: 1 1 auto; min-width: 0; }
        .grid .cell.has-tags.tags-2 .t { margin: 0; }
        .grid .cell.has-tags.tags-3 { display: block; text-align: left; padding: .22rem .4rem .18rem; line-height: 1.24; }
        .grid .cell.has-tags.tags-3 .cell-main { float: left; margin: 0 .4rem .1rem 0; align-items: flex-start; }
        .grid .cell.has-tags.tags-3 .tags { display: inline; }
        .grid .cell.has-tags.tags-3 .t { display: inline-flex; margin: 0 .2rem .14rem 0; vertical-align: top; }
        .chart h2 .bpm { margin-left: .6em; color: #cb9bff; letter-spacing: 0; }
        .grid .cell.none { background: #131822; color: #4b5563; font-size: .8rem; }
        .grid .cell.nofloor { background: #262e3c; color: #9ca3af; }
        .grid .cell.nofloor .val { font-size: .85rem; text-shadow: none; }
        :root[data-theme="light"] .song .jacket { border-color: #cbd5e1; background: #e2e8f0; }
        :root[data-theme="light"] .song .jacket.none { color: #64748b; }
        :root[data-theme="light"] .song .pat { color: #334155; }
        :root[data-theme="light"] .song .t.myrec { background: #e2e8f0; color: #0f172a; box-shadow: inset 0 0 0 1px #94a3b8; }
        :root[data-theme="light"] .song .t.myrec.is-mc { background: #e0f2fe; color: #0369a1; box-shadow: inset 0 0 0 1px #38bdf8; }
        :root[data-theme="light"] .song .t.myrec.is-pp { background: #fef9c3; color: #854d0e; box-shadow: inset 0 0 0 1px #eab308; }
        :root[data-theme="light"] .song .t.va { background: #fef3c7; color: #854d0e; box-shadow: inset 0 0 0 1px #f59e0b; }
        :root[data-theme="light"] .song .t.lope { background: #fee2e2; color: #991b1b; box-shadow: inset 0 0 0 1px #f87171; }
        :root[data-theme="light"] .song .t.memo { background: #0e7490; color: #ffffff; box-shadow: inset 0 0 0 1px #06b6d4; }
        :root[data-theme="light"] .chart h2 .bpm { color: #7e22ce; }
        :root[data-theme="light"] .grid .cell .val { text-shadow: 0 1px 2px rgba(0,0,0,.25); }
        :root[data-theme="light"] .grid .cell.none { background: #e2e8f0; color: #94a3b8; }
        :root[data-theme="light"] .grid .cell.nofloor { background: #dde6f3; color: #475b75; }
        :root[data-theme="light"] .grid .cell.nofloor .val { text-shadow: none; }
        :root[data-theme="light"] .grid .cell.nofloor .myrec { background: rgba(15,23,42,.08); color: #334155; }
        :root[data-theme="light"] .grid .cell.nofloor .myrec.is-mc { color: #0369a1; }
        :root[data-theme="light"] .grid .cell.nofloor .myrec.is-pp { color: #a16207; }
    `;

    function popupGeneralChart() {
        const list = State.shotHistory[State.getMode()] || State.shotHistory.general;
        const entry = list[list.length - 1];
        const firstRow = entry?.rows.find(r => State.getRowModel(r)?.titleId || r.getAttribute('data-title-id'));
        const tId = firstRow ? (State.getRowModel(firstRow)?.titleId || firstRow.getAttribute('data-title-id')) : null;
        const data = tId ? SongDB.getSongSync(tId) : null;
        if (!data?.success) {
            return `<div class="sec chart"><h2>층수 표</h2><p class="empty">${tId ? '이 곡은 층수 정보가 없습니다' : '방장이 곡을 고르면 여기에 층수 표가 뜹니다'}</p></div>`;
        }
        const btns = ['4B', '5B', '6B', '8B'], diffs = ['NM', 'HD', 'MX', 'SC'];
        let grid = '<div></div>' + diffs.map(d => `<div class="hd" style="background:${SongDB.DIFF_HEX[d]}">${d}</div>`).join('');
        btns.forEach(btn => {
            grid += `<div class="hd" style="background:${SongDB.BTN_HEX[btn]}">${btn}</div>`;
            diffs.forEach(diff => {
                const p = data.patterns?.[btn]?.[diff];
                if (!p) { grid += '<div class="cell none">—</div>'; return; }
                const fV = p.floor ?? '-';
                const tags = Tags.renderPatternTags(tId, btn, diff, { preset: 'popup', wrapClass: 'tags' });
                const cls = tags ? ' has-tags' : '';
                if (fV === '-' || fV === null) {
                    grid += `<div class="cell nofloor${cls}"><div class="cell-main"><div class="val"><span class="lv">${State.circledLevel(p.level)}</span>NO FLOOR</div></div>${tags}</div>`;
                    return;
                }
                grid += `<div class="cell${cls}" style="background:${State.getDifficultyBgColor(p.level, diff, fV)}"><div class="cell-main"><div class="val"><span class="lv">${State.circledLevel(p.level)}</span>${esc(State.patternFloorName(p))}</div></div>${tags}</div>`;
            });
        });
        const bpm = SongDB.tags[String(tId)]?.bpm?.text;
        return `<div class="sec chart"><h2>${esc(data.name)}${bpm ? `<span class="bpm">BPM ${esc(bpm)}</span>` : ''}</h2><div class="grid">${grid}</div></div>`;
    }

    function registerPopup() {
        global.VMH.Popup?.addSection('songs', () => {
            if (State.isSoloMode()) return popupGeneralChart();
            const entry = State.shotHistory.versus[State.shotHistory.versus.length - 1];
            const rows = entry ? entry.rows.filter(r => State.getRowModel(r)?.titleId || r.getAttribute('data-title-id')) : [];
            if (!rows.length) return '';
            return `<div class="sec songs"><h2>이번 판 곡</h2><div class="song-row">${rows.map(r => {
                const m = State.getRowModel(r) || {};
                const tId = m.titleId || r.getAttribute('data-title-id');
                const btn = m.button || r.querySelector('.btn-select')?.value || '';
                const diff = m.difficulty || r.querySelector('.diff-select')?.value || '';
                const bg = r.querySelector('.floor-area')?.style.backgroundColor || State.getDifficultyBgColor(m.level, diff, m.floor);
                const src = r.querySelector('.aspect-square img')?.src;
                const jacket = src ? `<img class="jacket" src="${esc(src)}" alt="">` : '<div class="jacket none">?</div>';
                const tagHtml = Tags.renderPatternTags(tId, btn, diff, { preset: 'popup', includeMemo: false, includeLope: false, wrapClass: 'song-tags' });
                return `<div class="song${r.classList.contains('banned') ? ' banned' : ''}">${jacket}`
                     + `<div class="pat">${esc(`${btn} ${diff}`)}</div>`
                     + `<span class="floor" style="background:${bg}">${State.circledLevel(m.level ?? r.dataset.level)} ${esc(m.floorName || r.dataset.floorName || '')}</span>`
                     + tagHtml + '</div>';
            }).join('')}</div></div>`;
        }, { solo: () => State.isSoloMode(), css: FLOOR_POPUP_CSS, onRender: layoutFloorPopupCells });
    }

    global.VMH.Floor.Render = {
        renderStatus, updateStatus,
        renderPatternSelectsHtml, updateSelectColors,
        jacketPlaceholder, handleJacketError, jacketHtml,
        renderRoundBadge, createLoadingRow,
        updateRow, updateGeneralRow,
        updateShotNav, showShot, navigateShot,
        copyRowInfo, copyGeneralCell,
        playingSong,
        registerPopup
    };
})(typeof window !== 'undefined' ? window : globalThis);
