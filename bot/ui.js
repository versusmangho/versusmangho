/* 자동 방장 봇 — 방장 봇 탭 UI · 체크리스트 · 봇 계정 선택 · 이벤트 바인딩 (VMH.BotUI). */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Hub = global.VMH.CaptureHub;
    const D = global.VMH.BotDriver;
    const { opts, state } = D;
    const $ = (id) => document.getElementById(id);

    const esc = (s) => (global.VMH.escapeHtml ? global.VMH.escapeHtml(s) : (global.escapeHtml ? global.escapeHtml(s) : String(s)));
    const getRoom = () => (global.VMH.Match && global.VMH.Match.Store && global.VMH.Match.Store.room)
        || (typeof global.room !== 'undefined' ? global.room : null);
    const getPlateHtml = (nick, cls) => {
        const fn = (global.VMH.Match && global.VMH.Match.UI && global.VMH.Match.UI.plateHtml)
            || (typeof global.plateHtml === 'function' ? global.plateHtml : null);
        return fn ? fn(nick, cls) : null;
    };
    const setBotId = (nick) => {
        const fn = (global.VMH.Match && global.VMH.Match.UI && global.VMH.Match.UI.setBotId)
            || (typeof global.setBotId === 'function' ? global.setBotId : null);
        if (fn) fn(nick);
    };
    const refreshMatchUI = () => {
        const fn = (global.VMH.Match && global.VMH.Match.UI && global.VMH.Match.UI.refreshUI)
            || (typeof global.refreshUI === 'function' ? global.refreshUI : null);
        if (fn) fn();
    };

    function renderChecks() {
        const el = $('auto-host-helper');
        const H = global.VMH.Helper, S = global.VMH.Scan;
        const getHtml = H?.statusHtml || S?.helperHtml;
        if (!el || !getHtml) return;

        const h = D.helperInfo();
        const helperReady = !!h && h.version >= 9 && h.windows;
        const running = Hub.isRunning(), seen = Hub.receiving('room');

        let screenHtml = '';
        if (!running) {
            screenHtml = '게임 화면이 연결되지 않았습니다 <button type="button" class="secondary scan-inline-btn" data-act="screen-connect">화면 연결</button>';
        } else if (!seen) {
            screenHtml = '게임 화면을 층수 측정기에만 주고 있어 봇이 로비를 못 봅니다 — 옵션 탭의 <b>화면 공유를 줄 곳</b>';
        } else {
            screenHtml = '게임 화면 연결됨' + (opts.song && Hub.target !== 'both'
                ? ' — 곡 안내는 옵션 탭의 <b>화면 공유를 줄 곳</b>이 <b>둘 다</b>여야 합니다' : '');
        }

        const curRoom = getRoom();
        const botNick = (curRoom && curRoom.botId) ? curRoom.botId : null;
        let botHtml = '';
        if (botNick) {
            const label = getPlateHtml(botNick, 'plate-thumb-sm') || ('<b>' + esc(botNick) + '</b>');
            botHtml = '지정됨: ' + label + ' <button type="button" class="secondary scan-inline-btn" data-act="clear-bot">봇 해제</button>';
        } else {
            botHtml = '아래 목록에서 봇으로 쓸 계정을 선택하세요';
        }

        global.VMH.UI.renderCheckList(el, [
            { ready: helperReady, name: '도우미', html: getHtml('봇이 게임에 키를 누르려면 필요합니다.', true) },
            { ready: seen, name: '게임 화면', html: screenHtml },
            { ready: !!botNick, name: '봇 지정', html: botHtml }
        ]);
    }

    function renderBotPicker() {
        const el = $('auto-host-bot-picker');
        if (!el) return;
        const curRoom = getRoom();
        const players = (curRoom && Array.isArray(curRoom.players)) ? curRoom.players : [];
        const botNick = (curRoom && curRoom.botId) ? curRoom.botId : null;
        if (!players.length) {
            el.innerHTML = '<div class="bot-picker-title">봇 계정 선택</div>'
                + '<p class="bot-picker-empty">현재 방에 인식된 플레이어가 없습니다. 게임 화면을 연결하거나 플레이어를 추가하면 목록이 표시됩니다.</p>';
            return;
        }
        el.innerHTML = '<div class="bot-picker-title">봇 계정 선택 <span class="bot-picker-sub">클릭해서 지정 · 다시 클릭하면 해제</span></div>'
            + '<div class="bot-picker-list">'
            + players.map(p => {
                const isBot = p.nickname === botNick;
                const label = getPlateHtml(p.nickname, 'plate-thumb-sm') || ('<span>' + esc(p.nickname) + '</span>');
                return '<button type="button" class="bot-picker-item' + (isBot ? ' is-selected' : '') + '" data-bot-nick="' + esc(p.nickname) + '">'
                    + label
                    + (isBot ? '<span class="tag tag-bot">봇</span>' : '')
                    + '</button>';
            }).join('')
            + '</div>';
    }

    function render() {
        renderChecks();
        renderBotPicker();
        const el = $('auto-host-note');
        if (!el) return;
        if (!opts.on) {
            el.innerHTML = '<span class="bot-status-tag off">꺼짐</span><span class="bot-status-text">자동 방장 봇이 꺼져 있습니다</span>';
            return;
        }
        const h = D.helperInfo();
        const helperOk = !!h && h.version >= 9 && h.windows;
        const screenOk = Hub.receiving('room');
        const curRoom = getRoom();
        const botOk = !!(curRoom && curRoom.botId);

        const missing = [];
        if (!helperOk) missing.push('도우미');
        if (!screenOk) missing.push('게임 화면');
        if (!botOk) missing.push('봇 지정');

        const last = state.note ? ' · ' + esc(state.note) : '';
        const what = '대기 중' + (opts.chat ? ' · 순서 안내' : '') + (opts.song ? ' · 곡 안내' : '') + (opts.cmd ? ' · 명령어' : '');

        if (missing.length > 0) {
            el.innerHTML = '<span class="bot-status-tag warn">준비 필요</span><span class="bot-status-text">필요: ' + missing.join(', ') + '</span>'
                + (last ? '<span class="bot-status-last">' + last + '</span>' : '');
        } else if (Hub.isStale && Hub.isStale()) {
            el.innerHTML = '<span class="bot-status-tag warn">일시 정지</span><span class="bot-status-text">화면이 멈춰 대기 중</span>'
                + (last ? '<span class="bot-status-last">' + last + '</span>' : '');
        } else {
            el.innerHTML = '<span class="bot-status-tag live">동작 중</span><span class="bot-status-text">' + what + '</span>'
                + (last ? '<span class="bot-status-last">' + last + '</span>' : '');
        }
    }

    function bind() {
        D.loadOpts();
        const map = { 'auto-host-toggle': 'on', 'auto-host-chat': 'chat', 'auto-host-song': 'song', 'auto-host-cmd': 'cmd' };
        for (const [id, k] of Object.entries(map)) {
            const el = $(id);
            if (!el) continue;
            el.checked = !!opts[k];
            el.addEventListener('change', () => {
                opts[k] = el.checked;
                if (k === 'on') {
                    D.cancel();
                    state.restartDone = false;
                    state.restartTries = 0;
                    state.restartRetryAt = 0;
                }
                state.latched = false;
                state.retryAt = 0;
                state.handoffRetryAt = 0;
                state.readyRetryAt = 0;
                D.saveOpts();
                render();
                if (k === 'on' && el.checked) D.ensureHelper(true);
                if (k === 'on') refreshMatchUI();
            });
        }
        for (const [id, k] of [['auto-host-text', 'text'], ['auto-host-text-p2', 'textP2'],
                               ['auto-host-text-ask', 'textAsk'], ['auto-host-text-song', 'textSong']]) {
            const el = $(id);
            if (!el) continue;
            el.value = opts[k];
            el.addEventListener('change', () => { opts[k] = el.value.trim() || D.DEFAULTS[k]; el.value = opts[k]; D.saveOpts(); });
        }
        for (const [id, k] of [['auto-host-room-name', 'roomName'], ['auto-host-room-pw', 'roomPw']]) {
            const el = $(id);
            if (!el) continue;
            el.value = opts[k];
            el.addEventListener('change', () => { opts[k] = el.value.trim(); el.value = opts[k]; D.saveOpts(); });
        }

        Hub.onChange(() => { D.cancel(); render(); });

        const box = $('auto-host-helper');
        if (box) {
            box.addEventListener('click', (e) => {
                const act = e.target.dataset.act;
                if (act === 'screen-connect') {
                    Hub.toggle();
                } else if (act === 'clear-bot') {
                    setBotId(null);
                } else if (global.VMH.Helper && global.VMH.Helper.onClick) {
                    global.VMH.Helper.onClick(e);
                } else if (global.VMH.Scan && global.VMH.Scan.onHelperClick) {
                    global.VMH.Scan.onHelperClick(e);
                }
            });
        }
        const picker = $('auto-host-bot-picker');
        if (picker) {
            picker.addEventListener('click', (e) => {
                const btn = e.target.closest('[data-bot-nick]');
                if (!btn) return;
                setBotId(btn.dataset.botNick);
            });
        }

        const onHelperChange = (global.VMH.Helper && global.VMH.Helper.onChange) || (global.VMH.Scan && global.VMH.Scan.onHelper);
        if (onHelperChange) {
            onHelperChange(render);
            const look = () => {
                if (global.VMH.Tabs && global.VMH.Tabs.active === 'bot'
                    && !D.helperInfo() && !global.VMH.Scan?.state?.running && !D.helperLaunching()) {
                    D.helperCheck();
                }
            };
            if (global.VMH.Tabs) global.VMH.Tabs.onChange(look);
            if (typeof global.addEventListener === 'function') global.addEventListener('focus', look);
            look();
        }
        if (global.VMH.Tabs) {
            global.VMH.Tabs.onChange(() => { if (global.VMH.Tabs.active === 'bot') render(); });
        }
        if (typeof global.addEventListener === 'function') global.addEventListener('focus', render);

        D.ensureHelper(true);
        render();
        refreshMatchUI();
    }

    D.setOnRender(render);

    global.VMH.BotUI = { renderChecks, renderBotPicker, render, bind };
})(typeof window !== 'undefined' ? window : globalThis);
