/* 매칭 탭 UI 컨트롤러 — 플레이어 표, 로그, 팝업('queue'), 단축키 및 옵션 토글 연동. */
(function () {
    'use strict';

    window.VMH = window.VMH || {};
    window.VMH.Match = window.VMH.Match || {};

    const Store = window.VMH.Match.Store;
    const Scoring = window.VMH.Match.Scoring;
    const Storage = window.VMH.Storage;

    const $ = id => document.getElementById(id);

    const POPUP_TOP = 2;
    const LOG_FILTER_GROUPS = {
        all:   ['match', 'join', 'leave', 'hold', 'return'],
        match: ['match'],
        inout: ['join', 'leave'],
        hold:  ['hold', 'return']
    };

    const QUEUE_POPUP_CSS = `
        .queue { flex: 0 1 17em; }
        .q { display: grid; grid-template-columns: 1.3em minmax(0, 1fr) auto; align-items: center; gap: .45em; padding: .18em 0; }
        .q .rank { font-size: .8rem; color: #6b7280; text-align: right; }
        .q.top .rank { color: #cb9bff; }
        .q .who { display: flex; align-items: center; min-width: 0; white-space: nowrap; font-size: .9rem; font-weight: 600; }
        .q .who > :first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
        .q .who .tag { flex: none; }
        .q .who img { height: 1.9em; width: auto; max-width: 100%; vertical-align: middle; border-radius: 4px; border: 1px solid #334155; }
        .q .score { font-size: .85rem; }
        .q .wait { font-size: .65rem; color: #94a3b8; margin-left: .3em; }
        .q.urgent .score, .q.urgent .wait { color: #fca5a5; }
        .q .tag { font-family: 'Wanted Sans Variable', 'Wanted Sans', 'Pretendard Variable', sans-serif; font-size: .6rem; font-weight: 700; padding: 0 .4em; border-radius: 999px; border: 1px solid #4ade80; color: #86efac; margin-left: .3em; vertical-align: middle; }
        :root[data-theme="light"] .q .rank, :root[data-theme="light"] .q .wait { color: #475b75; }
        :root[data-theme="light"] .q.top .rank { color: #7e22ce; }
        :root[data-theme="light"] .q.urgent .score, :root[data-theme="light"] .q.urgent .wait { color: #9f1239; }
        :root[data-theme="light"] .q .who img { border-color: #cbd5e1; }
        :root[data-theme="light"] .q .tag { color: #166534; border-color: #15803d; background: #dcfce7; }
    `;

    let currentSort = { key: 'priority', order: 'desc' };
    let logFilter = 'all';
    let lastLogSignature = null;
    let logCollapsible = null;

    // 자동 인식이 대진을 기록하는 동안 손으로도 기록하면 같은 판이 두 번 쌓인다.
    const recordLocked = () => !!window.VMH.CaptureHub?.receiving('room');

    const playerLabelHtml = p => Store.plateHtml(p ? p.nickname : '');
    const logLabelHtml = nick => Store.plateHtml(nick, 'plate-thumb-sm');

    function renderLog(force) {
        const logContainer = $('log-container');
        const countBadge = $('log-count-badge');
        const room = Store.room;
        const totalEvents = (room.eventLog || []).length;
        if (countBadge) countBadge.textContent = `${totalEvents}건`;
        if (!logContainer) return;

        const allowed = LOG_FILTER_GROUPS[logFilter] || LOG_FILTER_GROUPS.all;
        const events = (room.eventLog || []).filter(ev => allowed.includes(ev.type));

        const signature = JSON.stringify([logFilter, events.map(ev =>
            ev.type === 'match'
                ? [ev.type, ev.round, ev.chooser, ev.opponent]
                : [ev.type, ev.round, ev.nickname]
        )]);
        if (!force && signature === lastLogSignature) return;
        lastLogSignature = signature;

        logContainer.innerHTML = '';

        if (!events.length) {
            const empty = document.createElement('div');
            empty.className = 'log-empty';
            empty.textContent = '표시할 로그가 없습니다.';
            logContainer.appendChild(empty);
            return;
        }

        for (let i = events.length - 1; i >= 0; i--) {
            const ev = events[i];
            const block = document.createElement('div');
            block.className = 'log-block log-' + ev.type;

            const roundSpan = document.createElement('span');
            roundSpan.className = 'round';
            roundSpan.textContent = `R${ev.round}`;
            block.appendChild(roundSpan);

            const infoDiv = document.createElement('div');
            infoDiv.className = 'match-info';
            if (ev.type === 'match') {
                infoDiv.innerHTML = `<span class="chooser">${logLabelHtml(ev.chooser)}</span> vs ${logLabelHtml(ev.opponent)}`;
            } else if (ev.type === 'join') {
                infoDiv.innerHTML = `<span class="ev-enter">▶ 입장</span> ${logLabelHtml(ev.nickname)}`;
            } else if (ev.type === 'leave') {
                infoDiv.innerHTML = `<span class="ev-leave">◀ 퇴장</span> ${logLabelHtml(ev.nickname)}`;
            } else if (ev.type === 'hold') {
                infoDiv.innerHTML = `<span class="ev-hold">⏸ 보류</span> ${logLabelHtml(ev.nickname)}`;
            } else {
                infoDiv.innerHTML = `<span class="ev-return">▷ 복귀</span> ${logLabelHtml(ev.nickname)}`;
            }
            block.appendChild(infoDiv);
            logContainer.appendChild(block);
        }
    }

    function refresh(opts = {}) {
        const room = Store.room;
        if (!room) return;
        const shouldSave = opts.save !== false;

        Store.syncBotHold();
        Store.trimLog();
        if (Array.isArray(room.players)) room.players.forEach(Store.normalizePlayer);

        const roundInfoEl = $('round-info');
        const roundEl = $('round-display');
        const pTable = $('player-table-body');
        const emptyEl = $('players-empty');
        const tableWrapEl = $('players-table-wrap');
        const summaryChipsEl = $('room-summary-chips');
        const statusEl = $('chooser-status');
        const quickBtn = $('quick-match-btn');
        const cancelSelBtn = $('cancel-select-btn');
        const manageMsg = $('manage-msg');
        const undoBtn = $('undo-btn');
        const redoBtn = $('redo-btn');

        if (roundInfoEl) roundInfoEl.textContent = `라운드: ${room.round}`;
        if (roundEl) roundEl.textContent = `라운드: ${room.round}`;
        if (pTable) pTable.innerHTML = '';
        if (manageMsg) manageMsg.style.display = 'none';

        // 점수 맵을 렌더링당 1회만 계산해 정렬·순위·행 그리기에 재사용한다.
        const { map: scoreMap } = Store.computeScores();
        const sorted = Store.getSortedPlayers(currentSort, scoreMap);
        const queue = Store.priorityOrder(scoreMap);
        const ranks = new Map(queue.map((p, i) => [p.nickname, i + 1]));
        const safeguardOn = Store.options.safeguard;
        const sgTh = Scoring.safeguardThreshold();
        const hostOn = Store.autoHostOn();

        const totalCount = (room.players || []).length;
        const holdCount = (room.players || []).filter(p => p.onHold).length;
        const activeCount = totalCount - holdCount;

        if (summaryChipsEl) {
            summaryChipsEl.innerHTML = totalCount > 0
                ? `<span class="room-chip">참가 <b>${totalCount}/8</b></span>`
                    + `<span class="room-chip">대기 <b>${activeCount}</b></span>`
                    + (holdCount > 0 ? `<span class="room-chip is-hold">보류 <b>${holdCount}</b></span>` : '')
                    + `<span class="room-chip is-round">R${room.round}</span>`
                : '';
        }
        if (emptyEl) emptyEl.hidden = totalCount > 0;
        if (tableWrapEl) tableWrapEl.hidden = totalCount === 0;

        const locked = recordLocked();
        const sel = Store.selected;
        const hasRec = queue.length >= 2;
        if (statusEl) {
            if (sel.length === 1) {
                statusEl.innerHTML = `<span class="match-rec-pill is-pick">1픽 선택</span> ${Store.plateHtml(sel[0], 'plate-thumb-sm')} <span class="match-banner-hint">— 상대 행을 클릭하세요</span>`;
            } else if (hasRec) {
                statusEl.innerHTML = `<span class="match-rec-pill">다음 추천</span> ${Store.plateHtml(queue[0].nickname, 'plate-thumb-sm')} <span class="match-vs">vs</span> ${Store.plateHtml(queue[1].nickname, 'plate-thumb-sm')}`
                    + (locked ? ' <span class="match-banner-hint">— 자동 인식 중 · 대진은 자동으로 기록됩니다</span>' : '');
            } else if (locked && totalCount === 0) {
                statusEl.textContent = '로비 화면을 인식하면 플레이어가 자동으로 등록됩니다.';
            } else if (totalCount === 0) {
                statusEl.textContent = '플레이어를 2명 이상 등록하면 매칭 순서를 추천합니다.';
            } else {
                statusEl.textContent = '대기 중인 플레이어가 2명 이상 필요합니다.';
            }
        }
        if (quickBtn) quickBtn.hidden = locked || !(hasRec && sel.length === 0);
        if (cancelSelBtn) cancelSelBtn.hidden = sel.length !== 1;

        const sortSelect = $('mobile-sort-key');
        const sortOrderBtn = $('mobile-sort-order');
        if (sortSelect) sortSelect.value = currentSort.key;
        if (sortOrderBtn) {
            sortOrderBtn.textContent = currentSort.order === 'asc' ? '▲' : '▼';
            sortOrderBtn.setAttribute('aria-label', currentSort.order === 'asc' ? '오름차순 · 눌러서 내림차순으로' : '내림차순 · 눌러서 오름차순으로');
        }

        const thead = pTable?.parentElement?.querySelector('thead');
        thead?.querySelectorAll('th').forEach(th => {
            th.classList.remove('sorted-asc', 'sorted-desc');
            if (th.dataset.sortKey === currentSort.key) {
                th.classList.add(currentSort.order === 'asc' ? 'sorted-asc' : 'sorted-desc');
                th.setAttribute('aria-sort', currentSort.order === 'asc' ? 'ascending' : 'descending');
            } else if (th.dataset.sortKey) {
                th.setAttribute('aria-sort', 'none');
            }
        });

        if (pTable) {
            for (const p of sorted) {
                const tr = document.createElement('tr');
                const hold = !!p.onHold;
                const stats = scoreMap.get(p.nickname) || Store.calculateScore(p);
                const ongoingHold = (hold && p.holdStart !== null) ? Math.max(0, room.round - p.holdStart) : 0;
                const heldTotal = (p.heldRounds || 0) + ongoingHold;
                const isBot = hostOn && p.nickname === room.botId;
                const isUrgent = safeguardOn && !hold && stats.W_curr >= sgTh;
                const isSelected = sel.includes(p.nickname);
                const holdBtn = isBot ? '' : `<button type="button" class="small-hold">${hold ? '복귀' : '보류'}</button>`;
                const rank = ranks.get(p.nickname);

                tr.innerHTML = `
                    <td class="queue-rank" data-label="순서">${rank ? `<span${rank <= POPUP_TOP ? ' class="queue-rank-next"' : ''}>${rank}</span>` : '<span class="muted">—</span>'}</td>
                    <td class="col-score" data-label="가중치">${stats.score.toFixed(2)}</td>
                    <td class="col-nick" data-label="닉네임">
                        <span class="nick-main">${playerLabelHtml(p)}</span>
                        <span class="nick-tags">${isSelected ? '<span class="tag tag-pick">1픽</span>' : ''}${isUrgent ? '<span class="tag tag-urgent">세이프가드</span>' : ''}${p.rejoined ? '<span class="tag danger">재입장</span>' : ''}${!hold && p.matchCount === 0 ? '<span class="tag tag-newcomer">신입</span>' : ''}${isBot ? '<span class="tag tag-bot">봇</span>' : hold ? '<span class="tag danger">보류</span>' : ''}</span>
                    </td>
                    <td class="extra-col" data-label="원디골">${p.chooserCount || 0}</td>
                    <td class="col-wcurr" data-label="현재 대기">${stats.W_curr}</td>
                    <td class="col-wavg" data-label="평균 대기">${stats.W_avg.toFixed(2)}</td>
                    <td class="extra-col" data-label="매치">${p.matchCount || 0}</td>
                    <td class="extra-col" data-label="총 대기">${p.waitSum || 0}</td>
                    <td class="extra-col" data-label="보류">${heldTotal}</td>
                    <td class="extra-col" data-label="입장">R${p.joinedAt || 0}</td>
                    <td class="action-col" data-label="관리">${holdBtn}<button type="button" class="small-delete" aria-label="삭제" title="플레이어 삭제">×</button></td>
                `;
                tr.dataset.nickname = p.nickname;
                if (hold) tr.classList.add('is-hold');
                else if (!locked) tr.classList.add('is-clickable');
                if (rank && rank <= POPUP_TOP && !hold) tr.classList.add('is-next');
                if (isSelected) tr.classList.add('highlight');
                if (isUrgent) tr.classList.add('urgent');
                pTable.appendChild(tr);
            }
        }

        renderLog();
        if (shouldSave) Store.saveState();
        window.VMH.Popup?.update();
        if (typeof window.VMH.AutoHost?.render === 'function') window.VMH.AutoHost.render();
        if (undoBtn) undoBtn.disabled = !Store.canUndo();
        if (redoBtn) redoBtn.disabled = !Store.canRedo();
    }

    function addPlayerUI(n, opts) {
        const res = Store.addPlayer(n, opts);
        const manageMsg = $('manage-msg');
        if (!res.ok) {
            if (!(opts && opts.silent) && manageMsg && (res.reason === 'exists' || res.reason === 'full')) {
                manageMsg.textContent = res.reason === 'exists' ? '이미 존재함' : '최대 8명';
                manageMsg.style.display = 'block';
            }
            return false;
        }
        if (!(opts && opts.silent)) {
            const input = $('nickname-input');
            if (input) input.value = '';
            refresh();
        }
        return true;
    }

    function setBotIdUI(nick) {
        if (Store.setBotId(nick)) refresh();
    }

    function doUndo(silent = false) {
        if (!Store.undo()) {
            if (!silent) alert('되돌릴 기록이 없습니다.');
            return;
        }
        refresh();
    }

    function doRedo(silent = false) {
        if (!Store.redo()) {
            if (!silent) alert('다시 실행할 기록이 없습니다.');
            return;
        }
        refresh();
    }

    function syncOptionDom() {
        const newcomerToggle = $('newcomer-toggle');
        const safeguardToggle = $('safeguard-toggle');
        if (newcomerToggle) newcomerToggle.checked = Store.options.newcomer;
        if (safeguardToggle) safeguardToggle.checked = Store.options.safeguard;
    }

    function registerPopup() {
        if (!window.VMH.Popup) return;
        window.VMH.Popup.addSection('queue', () => {
            const room = Store.room;
            if (!room || !room.players || !room.players.length) return '';
            const { map: scoreMap } = Store.computeScores();
            const list = Store.priorityOrder(scoreMap);
            if (!list.length) return '';
            const safeguardOn = Store.options.safeguard;
            const sgTh = Scoring.safeguardThreshold();
            return `<div class="sec queue"><h2>매칭 순서 · <span class="num">R${room.round}</span></h2>${list.map((p, i) => {
                const st = scoreMap.get(p.nickname) || Store.calculateScore(p);
                const cls = ['q', i < POPUP_TOP ? 'top' : '', (safeguardOn && st.W_curr >= sgTh) ? 'urgent' : ''].join(' ');
                return `<div class="${cls}"><span class="rank num">${i + 1}</span><span class="who"><span>${playerLabelHtml(p)}</span>${p.matchCount === 0 ? '<span class="tag">신입</span>' : ''}</span>`
                     + `<span><span class="score num">${st.score.toFixed(2)}</span><span class="wait">대기 ${st.W_curr}</span></span></div>`;
            }).join('')}</div>`;
        }, { css: QUEUE_POPUP_CSS });
    }

    function bindMoreColumns() {
        const btn = $('more-cols-btn');
        const card = $('players-card');
        if (!btn || !card) return;
        const apply = on => {
            card.classList.toggle('show-extra', on);
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            btn.textContent = on ? '－ 간략히 보기' : '＋ 더 많은 정보 보기';
            Storage?.setItem('showExtraColumns', on ? '1' : '0');
        };
        apply((Storage?.getItem('showExtraColumns') || '0') === '1');
        btn.addEventListener('click', () => apply(!card.classList.contains('show-extra')));
    }

    function bindLogFilters() {
        const filters = $('log-filters');
        if (!filters) return;
        filters.addEventListener('click', e => {
            const btn = e.target.closest('.log-filter-btn');
            if (!btn) return;
            logFilter = btn.dataset.filter || 'all';
            filters.querySelectorAll('.log-filter-btn').forEach(b => b.classList.toggle('active', b === btn));
            renderLog(true);
        });
    }

    function bindSortHeader() {
        const thead = $('player-table-body')?.parentElement?.querySelector('thead');
        if (!thead) return;
        const sortBy = key => {
            if (!key) return;
            if (currentSort.key === key) currentSort.order = currentSort.order === 'asc' ? 'desc' : 'asc';
            else { currentSort.key = key; currentSort.order = key === 'nickname' ? 'asc' : 'desc'; }
            refresh({ save: false });
        };
        thead.querySelectorAll('th[data-sort-key]').forEach(th => {
            th.setAttribute('tabindex', '0');
            th.setAttribute('role', 'button');
        });
        thead.addEventListener('click', e => sortBy(e.target.closest('th')?.dataset.sortKey));
        thead.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const th = e.target.closest('th[data-sort-key]');
            if (!th) return;
            e.preventDefault();
            sortBy(th.dataset.sortKey);
        });
        // 모바일 카드형 목록은 표 헤더가 숨겨지므로 선택 칸으로 정렬한다.
        const sortSelect = $('mobile-sort-key');
        sortSelect?.addEventListener('change', () => sortBy(sortSelect.value));
        $('mobile-sort-order')?.addEventListener('click', () => sortBy(currentSort.key));
    }

    function bindTableAndActions() {
        const input = $('nickname-input');
        const addBtn = $('add-btn');
        const pTable = $('player-table-body');
        const resetBtn = $('reset-btn');
        const undoBtn = $('undo-btn');
        const redoBtn = $('redo-btn');
        const quickBtn = $('quick-match-btn');
        const cancelSelBtn = $('cancel-select-btn');

        if (input) input.onkeydown = e => { if (e.key === 'Enter') addPlayerUI(input.value); };
        if (addBtn) addBtn.onclick = () => addPlayerUI(input ? input.value : '');

        if (quickBtn) {
            quickBtn.onclick = () => {
                if (recordLocked()) return;
                const { map: scoreMap } = Store.computeScores();
                const queue = Store.priorityOrder(scoreMap);
                if (queue.length < 2) return;
                Store.pushUndo();
                if (!Store.recordMatch(queue[0].nickname, queue[1].nickname)) Store.popUndo();
                Store.clearSelected();
                refresh();
            };
        }
        if (cancelSelBtn) {
            cancelSelBtn.onclick = () => {
                if (!Store.selected.length) return;
                Store.clearSelected();
                refresh({ save: false });
            };
        }

        if (pTable) {
            pTable.onclick = e => {
                const nick = e.target.closest('tr')?.dataset.nickname;
                if (!nick) return;
                if (e.target.classList.contains('small-delete')) {
                    Store.removePlayer(nick);
                    refresh();
                    return;
                }
                if (e.target.classList.contains('small-hold')) {
                    Store.toggleHold(nick);
                    refresh();
                    return;
                }
                if (recordLocked() || Store.room.players.find(p => p.nickname === nick)?.onHold) return;
                const sel = Store.toggleSelect(nick);
                if (sel.length === 2) {
                    Store.pushUndo();
                    if (!Store.recordMatch(sel[0], sel[1])) Store.popUndo();
                    Store.clearSelected();
                    refresh();
                } else {
                    refresh({ save: false });
                }
            };
        }

        if (resetBtn) {
            resetBtn.onclick = () => {
                if (!confirm('전체 초기화하시겠습니까?')) return;
                Store.resetRoom();
                refresh();
            };
        }
        if (undoBtn) undoBtn.onclick = () => doUndo(false);
        if (redoBtn) redoBtn.onclick = () => doRedo(false);

        document.addEventListener('keydown', e => {
            if (window.VMH?.Tabs && window.VMH.Tabs.active !== 'match') return;
            if (e.key === 'Escape' && Store.selected.length) {
                e.preventDefault();
                Store.clearSelected();
                refresh({ save: false });
                return;
            }
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const k = e.key.toLowerCase();
            if (k === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(true); }
            else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(true); }
        });

        const newcomerToggle = $('newcomer-toggle');
        const safeguardToggle = $('safeguard-toggle');
        newcomerToggle?.addEventListener('change', () => {
            Store.setOption('newcomer', !!newcomerToggle.checked);
            refresh();
        });
        safeguardToggle?.addEventListener('change', () => {
            Store.setOption('safeguard', !!safeguardToggle.checked);
            refresh();
        });
    }

    let inited = false;
    function init() {
        if (inited) return;
        inited = true;

        registerPopup();
        logCollapsible = window.VMH.UI?.bindCollapsible(
            $('log-toggle-btn'),
            $('log-content'),
            $('log-toggle-icon'),
            {
                onToggle(open) {
                    Store.setLogCollapsed(!open);
                    Store.saveState();
                }
            }
        );

        Store.loadState();
        syncOptionDom();
        if (logCollapsible) logCollapsible.setOpen(!Store.uiState.logCollapsed, true);

        bindTableAndActions();
        bindMoreColumns();
        bindLogFilters();
        bindSortHeader();
        window.VMH.Match.WeightsUI?.init();
        window.VMH.Tabs?.init();
        window.VMH.CaptureHub?.onChange(() => {
            if (recordLocked()) Store.clearSelected();
            refresh({ save: false });
        });
        refresh();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.VMH.Match.UI = {
        refresh,
        renderLog,
        addPlayer: addPlayerUI,
        setBotId: setBotIdUI,
        doUndo,
        doRedo,
        init
    };

    // 하위 호환 전역 별칭 (auto-host.js 등이 Phase 6에서 직접 VMH.Match를 쓰기 전까지 유지)
    window.refreshUI = refresh;
    window.addPlayer = addPlayerUI;
    window.setBotId = setBotIdUI;
    window.showInlineMsg = (el, text) => window.VMH.UI?.showInlineMsg(el, text, 1500);
    window.fallbackCopyText = text => window.VMH.Clipboard?.fallbackCopyText(text);
    window.copyToClipboard = text => window.VMH.Clipboard?.copyText(text);
})();
