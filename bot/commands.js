/* 자동 방장 봇 — 곡 안내 및 채팅 명령어 (!순서·!정보·!곡·!티어·!추천·!레디·!도움말) (VMH.BotCommands).
   로비와 대결 관전 채팅 감시를 단일 watchChat(area, ...) 파이프라인으로 통합했다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Room = global.VMH.Room;
    const D = global.VMH.BotDriver;
    const Handoff = global.VMH.BotHandoff;
    const { opts, state } = D;

    const PICK_TIERS = ['다이아4', '다이아2', '다이아1', '마스터', '그마'];
    const PICK_BUTTONS = ['4B', '5B', '6B', '8B'];

    function songText() {
        const F = global.VMH.Floor;
        const s = F && F.playingSong();
        if (!s || !s.title) return null;
        const t = opts.textSong
            .replace(/\{라운드\}/g, 'R' + s.round).replace(/\{곡\}/g, s.title)
            .replace(/\{패턴\}/g, s.pattern).replace(/\{층수\}/g, s.floor).replace(/\{태그\}/g, s.tags);
        const out = t.replace(/\s+/g, ' ').trim() || null;
        if (out) state.lastSongText = out;
        return out;
    }

    async function tellSong(text) {
        await D.sendChat(text, D.VERSUS_CHAT);
        return '이번 곡 안내 — ' + text;
    }

    function resolveSeats(frm, W, H, marks, inVersus) {
        if (!inVersus && frm) {
            const s = Handoff.seatsOf(frm, W, H);
            if (s) return { seats: s, youRow: marks ? marks.youRow : -1 };
        }
        return state.lastSeats ? { seats: state.lastSeats, youRow: state.lastYouRow } : null;
    }

    function cmdOrderText(frm, W, H, marks, inVersus) {
        const ctx = resolveSeats(frm, W, H, marks, inVersus);
        if (!ctx) return '로비 인원을 읽지 못했습니다';
        const order = Handoff.queueOf(ctx.seats, ctx.youRow);
        const parts = [];
        for (let i = 0; i < order.length; i++) {
            const s = ctx.seats.find(x => x.id === order[i]);
            if (s) parts.push((i + 1) + '순위 ' + (s.row + 1) + '픽');
        }
        return parts.length ? '매칭 순서: ' + parts.join(' · ') : '대기 중인 플레이어가 없습니다';
    }

    function cmdInfoText(frm, W, H, marks, pickNum, inVersus) {
        const ctx = resolveSeats(frm, W, H, marks, inVersus);
        const row = pickNum - 1;
        if (ctx && ctx.youRow === row) return pickNum + '픽: 방장 봇 (매칭 제외)';
        const seat = ctx && ctx.seats.find(s => s.row === row);

        const MatchStore = global.VMH.Match && global.VMH.Match.Store;
        const curRoom = (MatchStore && MatchStore.room) || (typeof global.room !== 'undefined' ? global.room : null);
        const players = (curRoom && Array.isArray(curRoom.players)) ? curRoom.players : [];
        const p = seat ? players.find(x => x.nickname === seat.id) : null;
        if (!p) return pickNum + '픽에 플레이어가 없습니다';
        if (curRoom && curRoom.botId && curRoom.botId === p.nickname) return pickNum + '픽: 방장 봇 (매칭 제외)';

        if (MatchStore && MatchStore.updateAverageWaitersStat) MatchStore.updateAverageWaitersStat();
        else if (typeof global.updateAverageWaitersStat === 'function') global.updateAverageWaitersStat();

        const order = Handoff.queueOf(ctx.seats, ctx.youRow);
        const rank = order.indexOf(p.nickname);
        const rankStr = p.onHold ? '보류' : (rank >= 0 ? (rank + 1) + '순위' : '대기 외');
        const wait = Math.max(0, ((curRoom && curRoom.round) || 0) - (p.lastPlay || 0));
        const sgOn = (MatchStore && MatchStore.options)
            ? !!MatchStore.options.safeguard
            : !!(typeof document !== 'undefined' && document.getElementById('safeguard-toggle')?.checked);
        const sgTh = (MatchStore && MatchStore.safeguardThreshold)
            ? MatchStore.safeguardThreshold()
            : (typeof global.safeguardThreshold === 'function' ? global.safeguardThreshold() : 4);
        const sgTag = (!p.onHold && sgOn && wait >= sgTh) ? ' [세이프가드]' : '';
        const matchStr = p.matchCount > 0 ? p.matchCount + '판(원디골 ' + (p.chooserCount || 0) + ')' : '신입';

        let scoreStr = '';
        const calcScore = (MatchStore && MatchStore.calculateScore) || (typeof global.calculateScore === 'function' ? global.calculateScore : null);
        if (!p.onHold && calcScore) {
            const sc = calcScore(p);
            const val = typeof sc === 'number' ? sc : sc?.score;
            if (Number.isFinite(val)) scoreStr = ' · 점수 ' + val.toFixed(2);
        }
        return pickNum + '픽: ' + rankStr + sgTag + ' · ' + matchStr + ' · 대기 ' + wait + 'R' + scoreStr;
    }

    function cmdSongText() {
        return songText() || state.lastSongText || '인식된 최근 곡 정보가 없습니다';
    }

    function cmdTierText(frm, W, H, inVersus) {
        let t = (!inVersus && Room.readLobbyTier) ? Room.readLobbyTier(frm, W, H) : null;
        if (t) state.lastTier = t;
        else t = state.lastTier;
        if (!t) return '현재 지정된 티어를 읽지 못했습니다';
        const Tier = global.VMH.Tier;
        const list = (Tier && Tier.TIER_DIFFICULTY) || (typeof global.TIER_DIFFICULTY !== 'undefined' ? global.TIER_DIFFICULTY : []);
        const fmt = (Tier && Tier.formatTierCopyText) || (typeof global.formatTierCopyText === 'function' ? global.formatTierCopyText : null);
        const entry = list.find(x => x.tier === t.tier && x.div === t.div);
        if (!entry || !fmt) return '현재 티어: ' + t.label;
        return '[출제 난이도] ' + fmt(entry);
    }

    function cmdPickText() {
        const tier = PICK_TIERS[Math.floor(Math.random() * PICK_TIERS.length)];
        const count = 1 + Math.floor(Math.random() * PICK_BUTTONS.length);
        const pool = PICK_BUTTONS.slice();
        for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
        }
        const chosen = pool.slice(0, count).sort((a, b) => PICK_BUTTONS.indexOf(a) - PICK_BUTTONS.indexOf(b));
        return '추천: ' + tier + ' · ' + chosen.join('/');
    }

    function cmdHelpText() {
        return '명령어 목록: 순서 · 정보 1~8 · 곡(층수) · 티어 · 추천 · 레디 · 도움말';
    }

    function buildCmdReply(cmd, arg, frm, W, H, marks, inVersus) {
        if (cmd === 'order') return cmdOrderText(frm, W, H, marks, inVersus);
        if (cmd === 'info')  return cmdInfoText(frm, W, H, marks, arg, inVersus);
        if (cmd === 'song')  return cmdSongText();
        if (cmd === 'tier')  return cmdTierText(frm, W, H, inVersus);
        if (cmd === 'pick')  return cmdPickText();
        if (cmd === 'help')  return cmdHelpText();
        return null;
    }

    function lineSigDist(a, b) {
        let best = Room.chatSigDist(a.sig, b.sig);
        if (best <= D.CHAT_SIG_SAME) return best;
        if (b.sigs) {
            for (let i = 0; i < b.sigs.length; i++) {
                const d = Room.chatSigDist(a.sig, b.sigs[i]);
                if (d < best) best = d;
                if (best <= D.CHAT_SIG_SAME) return best;
            }
        }
        if (a.sigs) {
            for (let i = 0; i < a.sigs.length; i++) {
                const d = Room.chatSigDist(a.sigs[i], b.sig);
                if (d < best) best = d;
                if (best <= D.CHAT_SIG_SAME) return best;
            }
        }
        return best;
    }

    function sameChatLine(a, b) {
        if (!a || !b) return false;
        if (a.cmd && b.cmd && (a.cmd !== b.cmd || a.arg !== b.arg)) return false;
        return lineSigDist(a, b) <= D.CHAT_SIG_SAME;
    }

    function diffNewChatLines(prev, cur) {
        if (!cur.length) return [];
        if (!prev.length) return cur;
        const maxOv = Math.min(prev.length, cur.length);
        // 1차: 2줄 이상 완전 일치 오버랩 탐색
        for (let ov = maxOv; ov >= 2; ov--) {
            let match = true;
            for (let i = 0; i < ov; i++) {
                if (!sameChatLine(prev[prev.length - ov + i], cur[i])) { match = false; break; }
            }
            if (match) return cur.slice(ov);
        }
        // 2차: 배경 애니메이션·채팅창 밝기 변화로 한 줄만 흔들린 경우 3줄 이상에서 1줄 오차를 허용한다
        for (let ov = maxOv; ov >= 3; ov--) {
            let misses = 0;
            for (let i = 0; i < ov; i++) {
                if (!sameChatLine(prev[prev.length - ov + i], cur[i]) && ++misses > 1) break;
            }
            if (misses <= 1) return cur.slice(ov);
        }
        // 3차: 1줄 완전 일치 (채팅이 1줄뿐이거나 1줄만 겹치는 경우)
        if (sameChatLine(prev[prev.length - 1], cur[0])) return cur.slice(1);
        // 기존 목록과 전혀 겹치지 않으면 페이드 복귀·화면 변화로 보고 옛 명령어 재실행을 막는다
        return [];
    }

    function resetBotFlags() {
        state.latched = false;
        state.handoffRetryAt = 0;
        state.readyRetryAt = 0;
        state.unready = 0;
        state.p2Streak = 0;
        state.p2Ready = 0;
        state.p2Told = false;
        state.problemPending = false;
        state.lastFail = '';
        state.settleSince = 0;
    }

    /* area: 'lobby' | 'versus' — 로비·대결 관전 채팅 감시 통합 함수 */
    function watchChat(area, frm, W, H, marks, back) {
        const isVersus = area === 'versus';
        const reader = isVersus ? Room.readVersusChat : Room.readLobbyChat;
        if (!opts.cmd || !reader) return false;
        const chat = reader(frm, W, H, { tail: 6 });
        const seedKey = isVersus ? 'vsChatSeeded' : 'chatSeeded';
        const prevKey = isVersus ? 'vsChatPrev' : 'chatPrev';
        const quietKey = isVersus ? 'vsChatQuietUntil' : 'chatQuietUntil';
        if (!state[seedKey] || (!isVersus && back)) {
            state[prevKey] = chat.lines;
            state[seedKey] = true;
            return false;
        }
        // 채팅창이 페이드아웃 등으로 일시 비어 보이면 이전 베이스라인을 유지한다
        if (!chat.lines.length) return false;
        const now = Date.now();
        // 봇이 방금 채팅을 보낸 직후에는 봇 메시지가 베이스라인에 흡수될 때까지 트리거하지 않는다
        if (now < (state[quietKey] || 0)) {
            state[prevKey] = chat.lines;
            return false;
        }
        const added = diffNewChatLines(state[prevKey], chat.lines);
        state[prevKey] = chat.lines;
        let latest = null;
        for (const line of added) {
            if (line.cmd) latest = line;
        }
        if (!latest || !D.ready()) return false;
        const cd = latest.cmd === 'ready' ? D.CMD_READY_COOLDOWN_MS : D.CMD_COOLDOWN_MS;
        if (now - state.cmdAt < cd) return false;
        state.cmdAt = now;

        const targetChat = isVersus ? D.VERSUS_CHAT : D.LOBBY_CHAT;
        if (latest.cmd === 'ready') {
            resetBotFlags();
            if (!isVersus && marks && marks.youRow >= 2 && marks.hostBadge) {
                D.run(() => Handoff.pressReady(marks.youRow, true), '(!레디) 레디 누르는 중…');
            } else if (!isVersus && marks && marks.youRow === 1 && marks.hostBadge && Handoff.rowReady(frm, W, H, 1) === true) {
                D.run(() => Handoff.pressReady(1, false), '(!레디) 2픽 레디 푸는 중…');
            } else {
                D.run(async () => {
                    await D.sendChat('봇 상태를 초기화했습니다', targetChat);
                    return isVersus ? '(!레디) 대결 중 봇 상태 초기화' : '(!레디) 봇 상태 초기화';
                }, '(!레디) 복구 중…');
            }
            return true;
        }

        const reply = buildCmdReply(latest.cmd, latest.arg, frm, W, H, isVersus ? null : marks, isVersus);
        if (!reply) return false;
        const prefix = isVersus ? '대결 채팅 명령어' : '채팅 명령어';
        D.run(async () => {
            await D.sendChat(reply, targetChat);
            return prefix + '(!' + latest.cmd + (latest.arg ? ' ' + latest.arg : '') + ') — ' + reply;
        }, prefix + ' 응답 중…');
        return true;
    }

    const watchLobbyChat = (frm, W, H, marks, back) => watchChat('lobby', frm, W, H, marks, back);
    const watchVersusChat = (frm, W, H) => watchChat('versus', frm, W, H, null, false);

    global.VMH.BotCommands = {
        songText, tellSong,
        resolveSeats, cmdOrderText, cmdInfoText, cmdSongText, cmdTierText, cmdPickText, cmdHelpText,
        buildCmdReply, sameChatLine, diffNewChatLines,
        watchChat, watchLobbyChat, watchVersusChat
    };
})(typeof window !== 'undefined' ? window : globalThis);
