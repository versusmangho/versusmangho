/* 자동 방장 봇 — 방장 넘기기 · 레디 관리 · 2픽 감시 · 방장 요청 (VMH.BotHandoff).
   한 걸음이라도 화면이 기대와 다르면 되돌리려 하지 않고 즉시 멈춘다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Room = global.VMH.Room;
    const D = global.VMH.BotDriver;
    const { opts, state } = D;

    function getPriorityOrder() {
        if (global.VMH.Match && global.VMH.Match.Store && global.VMH.Match.Store.priorityOrder) {
            return global.VMH.Match.Store.priorityOrder();
        }
        return typeof global.priorityOrder === 'function' ? global.priorityOrder() : [];
    }

    /* 지금 로비의 칸 번호 → 사람. sameSlots=false는 방장을 넘겨 목록이 다시 정렬된 뒤. */
    function seatsOf(frm, W, H, sameSlots = true) {
        if (!Room.isLobbyScreen(frm, W, H)) return null;
        return global.VMH.AutoRoom.identifyRows(Room.readLobby(frm, W, H).rows, { sameSlots });
    }

    /* 매칭 순서에서 봇 자신을 뺀 것. */
    function queueOf(seats, youRow) {
        const me = youRow >= 0 ? seats.find(s => s.row === youRow) : null;
        return getPriorityOrder().map(p => p.nickname).filter(id => !me || id !== me.id);
    }

    /* 넘겨받을 사람이 지금 화면에 있는가. */
    function hasTarget(frm, W, H, youRow) {
        const seats = seatsOf(frm, W, H);
        if (!seats) return false;
        const order = queueOf(seats, youRow);
        return seats.some(s => s.row >= 1 && s.row !== youRow && order.indexOf(s.id) >= 0);
    }

    /* 한 칸의 READY 상태 — true / false / 모르면 null */
    function rowReady(frm, W, H, row) {
        const p = Room.readPlate(frm, Room.lobbyRowRect(row, W, H));
        if (!p || p.empty || !p.fp || !p.fp.nameState) return null;
        return p.fp.nameState === 'ready';
    }

    /* 방장을 넘긴 뒤 내 자리를 읽는 검사기 — 같은 칸이 두 번 연속 보여야 답한다. */
    function settledYouRow() {
        let seen = -1;
        return (f, W, H) => {
            if (!Room.isLobbyScreen(f, W, H)) { seen = -1; return null; }
            const row = Room.lobbyMarks(f, W, H).youRow;
            if (!(row > 0)) { seen = -1; return null; }
            if (row !== seen) { seen = row; return null; }
            return { youRow: row, f, W, H };
        };
    }

    /* 채팅 문구 — n픽(1~8)은 넘긴 뒤 읽은 화면에서 센다 */
    function chatText(order, seats, youRow, skip = order[0]) {
        const pickOf = (id) => { const s = seats.find(x => x.id === id); return s ? s.row + 1 : 0; };
        const parts = [];
        for (let i = 0; i < order.length && parts.length < D.RANKS; i++) {
            if (order[i] === skip) continue;
            const n = pickOf(order[i]);
            if (n) parts.push((i + 1) + '순위 ' + n + '픽');
        }
        if (!parts.length) return null;
        const tpl = youRow === 1 ? opts.textP2 : opts.text;
        return tpl.replace(/\{목록\}/g, parts.join(' · ')).replace(/\{봇\}/g, String(youRow + 1));
    }

    /* want — 켜려는가(true) 끄려는가(false) */
    async function pressReady(row, want) {
        const g = await D.frame();
        if (!g || !Room.isLobbyScreen(g.frame, g.W, g.H)) D.stop('레디 전 로비를 확인하지 못했습니다');
        const marks = Room.lobbyMarks(g.frame, g.W, g.H);
        if (!marks.hostBadge || marks.youRow !== row || row < 1 || (want && row < 2)) {
            D.stop('봇의 자리나 방 상태가 바뀌어 레디 입력을 건너뜁니다');
        }
        const current = rowReady(g.frame, g.W, g.H, row);
        if (current === null) D.stop('레디 상태를 읽지 못해 입력을 건너뜁니다');
        if (current === want) return (row + 1) + '픽 — 이미 ' + (want ? '레디' : '비레디');
        await D.key('f5');
        const ok = await D.waitFor((f, W, H) => {
            if (!Room.isLobbyScreen(f, W, H)) return null;
            const m = Room.lobbyMarks(f, W, H);
            return (m.youRow === row && m.hostBadge && rowReady(f, W, H, row) === want) || null;
        });
        return (row + 1) + '픽 — ' + (want ? '레디' : '레디 풀기') + (ok ? '' : ' (바뀌었는지 확인 못 함)');
    }

    /* ── 방장 넘기기 한 사이클 ───────────────── */
    async function cycle() {
        // 1. 지금 로비에서 1순위가 몇 번째 칸인지
        const g0 = await D.frame();
        if (!g0) D.stop('화면을 못 받았습니다 (공유가 멈춰 있을 수 있습니다)');
        const seats = seatsOf(g0.frame, g0.W, g0.H);
        if (!seats) D.stop('로비가 아닙니다');
        if (Room.lobbyMarks(g0.frame, g0.W, g0.H).youRow !== 0) D.stop('봇이 방장 자리(맨 윗칸)에 없습니다');
        const order = queueOf(seats, 0);
        const target = order.find(id => seats.some(s => s.id === id && s.row >= 1));
        if (!target) D.stop('넘길 사람을 못 찾았습니다');
        const targetRow = seats.find(s => s.id === target).row;
        // PLAYER 메뉴는 봇과 빈 슬롯을 제외해 압축된다.
        const menuRows = Room.readLobby(g0.frame, g0.W, g0.H).rows
            .filter(row => row.index !== 0 && !row.empty)
            .sort((a, b) => a.index - b.index);
        const targetMenuRow = menuRows.findIndex(row => row.index === targetRow);
        if (targetMenuRow < 0) D.stop('넘길 사람의 메뉴 위치를 찾지 못했습니다');

        // 2. F9 — 방장 메뉴 확인
        await D.key('f9');
        let menu = await D.waitFor((f, W, H) => Room.hostMenu(f, W, H));
        if (!menu) { await D.closeMenu(); D.stop('F9를 눌렀는데 방장 메뉴가 아닙니다'); }
        if (menu.tab === 'room') {
            await D.key('shift');
            menu = await D.waitFor((f, W, H) => { const m = Room.hostMenu(f, W, H); return m && m.tab === 'player' ? m : null; });
            if (!menu) { await D.closeMenu(); D.stop('PLAYER 탭으로 넘어가지 않았습니다'); }
        }
        if (menu.row !== 0) { await D.closeMenu(); D.stop('메뉴가 첫 줄에서 시작하지 않습니다 (' + menu.row + '번째 줄)'); }

        // 3. ↓ — 대상 메뉴 줄까지 이동
        for (let i = 1; i <= targetMenuRow; i++) {
            await D.key('down');
            menu = await D.waitFor((f, W, H) => { const m = Room.hostMenu(f, W, H); return m && m.row === i ? m : null; });
            if (!menu) { await D.closeMenu(); D.stop('메뉴 줄이 ' + (i + 1) + '번째로 내려가지 않았습니다'); }
        }

        // 4. → 한 번 — 노란 칠이 PLAYER 1 (HOST) 칸으로 옮겨간 것을 확인한 뒤에만 Enter
        await D.key('right');
        menu = await D.waitFor((f, W, H) => {
            const m = Room.hostMenu(f, W, H);
            return m && m.row === targetMenuRow && m.button === Room.BTN_HOST ? m : null;
        });
        if (!menu) { await D.closeMenu(); D.stop('PLAYER 1 (HOST) 칸이 안 잡혔습니다'); }

        // 5. Enter — 방장 지정 후 로비에서 내가 맨 윗칸을 벗어났는지 확인
        await D.key('enter');
        const after = await D.waitFor(settledYouRow(), D.CLOSE_TRIES);
        if (!after) { await D.closeMenu(); D.stop('방장이 넘어갔는지 확인하지 못했습니다'); }

        const seats2 = seatsOf(after.f, after.W, after.H, false) || [];
        const isP2 = after.youRow === 1;
        let done = '방장을 ' + target + '에게 넘김';

        // 6. F5 — 봇이 PLAYER 2가 아니고 비레디일 때만
        if (isP2) {
            done += ' · 봇이 PLAYER 2라 레디는 건너뜀';
        } else if (rowReady(after.f, after.W, after.H, after.youRow) === false) {
            done += ' · ' + await pressReady(after.youRow, true);
        }

        // 7. 채팅 — 2픽 안내는 끌 수 없다
        if (opts.chat || isP2) {
            const text = chatText(order, seats2, after.youRow, target);
            if (text) {
                try { await D.sendChat(text, D.LOBBY_CHAT); }
                catch (e) { if (e.cancelled) throw e; D.stop(done + ' — ' + e.message, e.focus); }
                done += ' · 채팅 안내';
                if (isP2) state.p2Told = true;
            }
        }
        return done;
    }

    async function askHost() {
        await D.sendChat(opts.textAsk, D.LOBBY_CHAT);
        return '방장을 넘겨 달라고 알림';
    }

    function maybeReady(frm, W, H, marks) {
        const row = marks.youRow;
        if (row < 2 || !marks.hostBadge) { state.unready = 0; return; }
        const on = rowReady(frm, W, H, row);
        if (on !== false) { state.unready = 0; return; }
        if (++state.unready < D.READY_TICKS || Date.now() < state.readyRetryAt || !D.ready()) return;
        state.unready = 0;
        state.readyRetryAt = Date.now() + D.READY_RETRY_MS;
        D.run(() => pressReady(row, true), '레디 누르는 중…', () => { state.readyRetryAt = 0; });
    }

    function watchP2(frm, W, H, marks) {
        if (marks.youRow !== 1) {
            if (marks.youRow >= 0) state.p2Told = false;
            state.p2Streak = 0;
            state.p2Ready = 0;
            return;
        }
        if (!marks.hostBadge) { state.p2Streak = 0; state.p2Ready = 0; return; }
        state.p2Streak++;
        if (rowReady(frm, W, H, 1) === true) {
            if (++state.p2Ready >= D.READY_TICKS && Date.now() >= state.readyRetryAt && D.ready()) {
                state.p2Ready = 0;
                state.readyRetryAt = Date.now() + D.READY_RETRY_MS;
                D.run(() => pressReady(1, false), '2픽이라 레디 푸는 중…', () => { state.readyRetryAt = 0; });
            }
            return;
        }
        state.p2Ready = 0;
        if (state.p2Told || state.p2Streak < D.READY_TICKS || !D.ready()) return;
        const seats = seatsOf(frm, W, H);
        if (!seats) return;
        const host = seats.find(s => s.row === 0);
        const text = chatText(queueOf(seats, 1), seats, 1, host ? host.id : null);
        if (!text) return;
        state.p2Told = true;
        D.run(async () => { await D.sendChat(text, D.LOBBY_CHAT); return '2픽이라 다른 분을 골라 달라고 알림'; },
            '2픽 안내 중…', () => { state.p2Told = false; });
    }

    /* 입·퇴장이 다 끝났는가 — SETTLE_MAX_MS 넘게 안 끝나면 지금 명단으로 넘긴다 */
    function settled(waiting) {
        if (!waiting) { state.settleSince = 0; return true; }
        const now = Date.now();
        if (!state.settleSince) {
            state.settleSince = now;
            state.note = '입·퇴장 ' + waiting + '명이 끝나기를 기다렸다가 넘깁니다';
            state.at = new Date();
            D.notifyRender();
            return false;
        }
        if (now - state.settleSince < D.SETTLE_MAX_MS) return false;
        state.settleSince = 0;
        D.log('입·퇴장이 ' + Math.round(D.SETTLE_MAX_MS / 1000) + '초 넘게 안 끝나 지금 명단으로 넘깁니다', 'warn');
        return true;
    }

    global.VMH.BotHandoff = {
        seatsOf, queueOf, hasTarget, rowReady, settledYouRow, chatText,
        pressReady, cycle, askHost, maybeReady, watchP2, settled
    };
})(typeof window !== 'undefined' ? window : globalThis);
