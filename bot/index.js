/* 자동 방장 봇 조립 진입점 (VMH.AutoHost).
   auto-room.js가 매 프레임 부르는 onLobby / onScreen을 받아
   방장 넘기기(BotHandoff)·방 재생성(BotRecreate)·채팅 명령어(BotCommands)·UI(BotUI)로 분배한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Room = global.VMH.Room;
    const D = global.VMH.BotDriver;
    const Handoff = global.VMH.BotHandoff;
    const Recreate = global.VMH.BotRecreate;
    const Commands = global.VMH.BotCommands;
    const UI = global.VMH.BotUI;
    const { opts, state } = D;

    /* auto-room.js가 로비 명단을 확정할 때마다 부른다.
       back = 판이 끝나고 로비로 돌아온 첫 프레임. waiting = 딜레이가 덜 찬 입·퇴장 수. */
    function onLobby(frm, W, H, back, waiting = 0) {
        state.vsStreak = 0; state.songDone = false;
        state.disbandStreak = 0; state.restartDone = false;
        state.restartPending = false; state.restartTries = 0; state.restartRetryAt = 0;
        state.restartSubmitted = false; state.restartLabel = '';
        if (back) {
            state.readyRetryAt = 0;
            state.askPending = true;
            state.askTries = 0;
            state.askRetryAt = 0;
            state.chatSeeded = false;
        }
        // 선장 호출 오류 안내 — 로비가 확인된 기회에 보낸다
        if (state.problemPending && Date.now() >= state.problemRetryAt && D.ready()) {
            state.problemRetryAt = Date.now() + 30000;
            D.run(async () => {
                const g = await D.frame();
                if (!g || !D.LOBBY_CHAT.on(g.frame, g.W, g.H)) D.stop('오류 안내를 보낼 로비가 아닙니다');
                await D.sendChat('문제가 발생했습니다. 선장을 호출해주세요.', D.LOBBY_CHAT);
                state.problemPending = false;
                state.problemSentAt = Date.now();
                return '선장 호출 안내를 보냈습니다';
            }, '선장 호출 안내 중…');
            return;
        }
        // 대결 관전 중 명령어가 쓸 수 있게 마지막 로비 자리·티어를 캐시해 둔다
        const marks = Room.lobbyMarks(frm, W, H);
        const curSeats = Handoff.seatsOf(frm, W, H);
        if (curSeats) { state.lastSeats = curSeats; state.lastYouRow = marks.youRow; }
        if (Room.readLobbyTier) { const t = Room.readLobbyTier(frm, W, H); if (t) state.lastTier = t; }
        state.vsChatSeeded = false;

        if (marks.youRow === 0 && marks.hostBadge) {
            if (!state.latched && Date.now() >= state.handoffRetryAt
                && D.ready() && Handoff.hasTarget(frm, W, H, 0) && Handoff.settled(waiting)) {
                state.latched = true;
                D.run(Handoff.cycle, '방장 넘기는 중…', () => { state.latched = false; },
                    () => { state.latched = false; state.handoffRetryAt = Date.now() + D.HANDOFF_RETRY_MS; });
            }
            state.unready = 0; state.p2Streak = 0; state.p2Ready = 0; state.askPending = false;
            if (!state.busy) Commands.watchLobbyChat(frm, W, H, marks, false);
            return;
        }
        state.latched = false; state.settleSince = 0; state.handoffRetryAt = 0;

        if (state.askPending && marks.youRow > 0 && Date.now() >= state.askRetryAt && D.ready()) {
            state.askPending = false;
            D.run(Handoff.askHost, '방장을 넘겨 달라고 알리는 중…', () => { state.askPending = true; }, () => {
                if (++state.askTries >= D.ASK_TRIES) return false;
                state.askPending = true;
                state.askRetryAt = Date.now() + D.ASK_RETRY_MS;
            });
        }
        Handoff.watchP2(frm, W, H, marks);
        Handoff.maybeReady(frm, W, H, marks);
        if (!state.busy) Commands.watchLobbyChat(frm, W, H, marks, false);
    }

    /* 로비가 아닌 화면 (kind: 'round' | 'result' | null) */
    function onScreen(frm, W, H, kind) {
        if (kind === 'round') {
            state.vsStreak = 0; state.songDone = false;
            state.vsChatSeeded = false; state.vsChatPrev = [];
            return;
        }
        if (kind === 'result') { state.vsStreak = 0; return; }

        if (!state.restartDone && Room.isDisbandBox(frm, W, H)) {
            state.vsStreak = 0;
            if (++state.disbandStreak >= D.DISBAND_TICKS && Date.now() >= state.restartRetryAt && D.ready()) {
                state.disbandStreak = 0;
                Recreate.startRecreate();
            }
            return;
        }
        state.disbandStreak = 0;

        if (state.restartPending && !state.restartDone && Date.now() >= state.restartRetryAt
            && (state.restartSubmitted || Room.isRoomList(frm, W, H) || Room.createRoom(frm, W, H))) {
            state.vsStreak = 0;
            if (D.ready()) Recreate.startRecreate();
            return;
        }
        if (!Room.isVersusScreen(frm, W, H)) { state.vsStreak = 0; return; }
        if (++state.vsStreak < D.VS_TICKS) return;

        if (opts.song && !state.songDone) {
            const text = Commands.songText();
            if (text && D.ready()) {
                state.songDone = true;
                D.run(() => Commands.tellSong(text), '이번 곡 안내 중…', () => { state.songDone = false; });
                return;
            }
        }
        if (!state.busy) Commands.watchVersusChat(frm, W, H);
    }

    global.VMH.AutoHost = {
        opts,
        state,
        groups: D.groups,
        render: UI.render,
        onLobby,
        onScreen,
        busy: () => state.busy,
        cancel: D.cancel,
        _cancel: D.cancel,
        _cycle: Handoff.cycle,
        _askHost: Handoff.askHost,
        _tellSong: Commands.tellSong,
        _recreate: Recreate.recreate,
        _roomText: Recreate.roomText,
        _songText: Commands.songText,
        _chatText: Handoff.chatText,
        _settledYouRow: Handoff.settledYouRow,
        _watchChat: Commands.watchLobbyChat,
        _watchVersusChat: Commands.watchVersusChat,
        _cmdReply: Commands.buildCmdReply,
        _diffNewChatLines: Commands.diffNewChatLines
    };

    // 붙인 뒤에 bind — bind가 부르는 refreshMatchUI가 VMH.AutoHost를 본다
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', UI.bind);
        else UI.bind();
    }
})(typeof window !== 'undefined' ? window : globalThis);
