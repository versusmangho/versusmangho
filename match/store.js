/* 매칭 방 상태 저장소 — room · undo/redo · 선택 · 옵션 · LocalStorage 단일 소유자.
   plateBook의 대용량 base64 thumb 문자열은 undo 스냅샷 간 참조를 공유해 메모리와 직렬화 비용을 줄인다.
   변경(reset/undo/redo 등)은 onChange 리스너로 전파해 auto-room 추적 상태가 어긋나지 않게 한다. */
(function () {
    'use strict';

    window.VMH = window.VMH || {};
    window.VMH.Match = window.VMH.Match || {};

    const Storage = window.VMH.Storage || {
        getItem() { return null; },
        setItem() { return false; }
    };
    const Scoring = window.VMH.Match.Scoring;
    const escapeHtml = window.VMH.escapeHtml || (s => String(s));

    const STORAGE_KEY = 'roomStateV3';
    const MAX_UNDO = 50;
    const MAX_LOG = 100;

    function createEmptyRoom() {
        return {
            round: 0,
            players: [],
            eventLog: [],
            seen: [],
            playerHistory: {},
            plateBook: {},
            autoSeq: 0,
            botId: null
        };
    }

    let room = createEmptyRoom();
    let undoStack = [];
    let redoStack = [];
    let selected = [];
    const options = { newcomer: true, safeguard: true };
    const uiState = { logCollapsed: true };
    const listeners = [];

    function emit(type, detail) {
        const ev = { type, detail };
        for (const fn of listeners) {
            try { fn(ev); } catch (e) { console.error('[Match.Store]', e); }
        }
    }

    function onChange(cb) {
        if (typeof cb === 'function') listeners.push(cb);
    }

    function normalizePlayer(p) {
        if (!p) return p;
        for (const key of ['matchCount', 'chooserCount', 'lastPlay', 'joinedAt', 'waitSum', 'heldRounds']) {
            const n = Number(p[key]);
            p[key] = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
        }
        if (p.holdStart !== null && p.holdStart !== undefined && Number.isFinite(Number(p.holdStart))) {
            p.holdStart = Math.max(0, Math.floor(Number(p.holdStart)));
        } else {
            p.holdStart = null;
        }
        return p;
    }

    // plateBook의 thumb(불변 base64 문자열)만 참조 공유하고 나머지 가변 필드는 깊은 복사한다.
    function clonePlateBook(pb) {
        if (!pb || typeof pb !== 'object') return {};
        const out = {};
        for (const id of Object.keys(pb)) {
            const e = pb[id];
            if (!e) continue;
            const copy = {
                fp: e.fp ? JSON.parse(JSON.stringify(e.fp)) : e.fp,
                thumb: e.thumb
            };
            if (Array.isArray(e.apart)) copy.apart = e.apart.slice();
            out[id] = copy;
        }
        return out;
    }

    function cloneRoom(src) {
        const hist = {};
        for (const [k, v] of Object.entries(src.playerHistory || {})) {
            hist[k] = Object.assign({}, v);
        }
        return {
            round: src.round || 0,
            players: (src.players || []).map(p => Object.assign({}, p)),
            eventLog: (src.eventLog || []).map(ev => Object.assign({}, ev)),
            seen: Array.isArray(src.seen) ? src.seen.slice() : [],
            playerHistory: hist,
            plateBook: clonePlateBook(src.plateBook),
            autoSeq: typeof src.autoSeq === 'number' ? src.autoSeq : 0,
            botId: src.botId || null
        };
    }

    function pushUndo() {
        undoStack.push(cloneRoom(room));
        redoStack = [];
        if (undoStack.length > MAX_UNDO) undoStack.shift();
    }

    function popUndo() {
        if (!undoStack.length) return false;
        room = undoStack.pop();
        return true;
    }

    function undo() {
        if (!undoStack.length) return false;
        redoStack.push(cloneRoom(room));
        room = undoStack.pop();
        selected = [];
        emit('undo');
        return true;
    }

    function redo() {
        if (!redoStack.length) return false;
        undoStack.push(cloneRoom(room));
        room = redoStack.pop();
        selected = [];
        emit('redo');
        return true;
    }

    function canUndo() { return undoStack.length > 0; }
    function canRedo() { return redoStack.length > 0; }

    function setOption(key, val) {
        if (!(key in options) || typeof val !== 'boolean') return;
        options[key] = val;
    }

    function setLogCollapsed(collapsed) {
        uiState.logCollapsed = !!collapsed;
    }

    function saveState() {
        const data = {
            room,
            uiState: { logCollapsed: uiState.logCollapsed },
            toggles: { newcomer: options.newcomer, safeguard: options.safeguard }
        };
        if (!Storage.setItem(STORAGE_KEY, JSON.stringify(data))) {
            console.error('Failed to save state: storage unavailable or full');
            return false;
        }
        return true;
    }

    function loadState() {
        const raw = Storage.getItem(STORAGE_KEY);
        if (!raw) return null;
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
            if (parsed.room) {
                const saved = parsed.room;
                const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
                // 검사가 끝나기 전에 room을 바꾸면 catch 뒤에도 깨진 상태가 남는다.
                if (!isObj(saved) || !Array.isArray(saved.players) ||
                    !saved.players.every(p => isObj(p) && typeof p.nickname === 'string') ||
                    (saved.eventLog !== undefined && (!Array.isArray(saved.eventLog) || !saved.eventLog.every(isObj))) ||
                    (saved.matchLog !== undefined && !Array.isArray(saved.matchLog)) ||
                    (saved.seen !== undefined && (!Array.isArray(saved.seen) || !saved.seen.every(n => typeof n === 'string'))) ||
                    (saved.playerHistory !== undefined && (!isObj(saved.playerHistory) || !Object.values(saved.playerHistory).every(isObj))) ||
                    (saved.plateBook !== undefined && (!isObj(saved.plateBook) || !Object.values(saved.plateBook).every(isObj)))) {
                    return null;
                }
                const restored = Object.assign(createEmptyRoom(), room, saved);
                restored.players.forEach(normalizePlayer);
                restored.round = Number.isSafeInteger(Number(saved.round)) && Number(saved.round) >= 0 ? Number(saved.round) : 0;
                restored.playerHistory = restored.playerHistory || {};
                Object.values(restored.playerHistory).forEach(normalizePlayer);
                if (saved.matchLog && !saved.eventLog) {
                    restored.eventLog = saved.matchLog.map(log => Object.assign({ type: 'match' }, log));
                    delete restored.matchLog;
                }
                if (!restored.eventLog) restored.eventLog = [];
                room = restored;
            }
            if (parsed.uiState && typeof parsed.uiState.logCollapsed === 'boolean') {
                uiState.logCollapsed = parsed.uiState.logCollapsed;
            } else if (typeof parsed.logCollapsed === 'boolean') {
                uiState.logCollapsed = parsed.logCollapsed;
            }
            if (parsed.toggles) {
                if (typeof parsed.toggles.newcomer === 'boolean') options.newcomer = parsed.toggles.newcomer;
                if (typeof parsed.toggles.safeguard === 'boolean') options.safeguard = parsed.toggles.safeguard;
            }
            return parsed;
        } catch {
            return null;
        }
    }

    function autoHostOn() {
        return !!(window.VMH.AutoHost && window.VMH.AutoHost.opts && window.VMH.AutoHost.opts.on);
    }

    function setHold(p, on) {
        if (!p) return;
        if (on) {
            p.onHold = true;
            p.holdStart = room.round;
            selected = selected.filter(x => x !== p.nickname);
            return;
        }
        p.onHold = false;
        if (p.holdStart !== null) {
            const d = room.round - p.holdStart;
            if (d > 0) {
                p.lastPlay += d;
                p.heldRounds = (p.heldRounds || 0) + d;
            }
            p.holdStart = null;
        }
    }

    function toggleHold(nick) {
        const p = room.players.find(x => x.nickname === nick);
        if (!p) return false;
        pushUndo();
        if (!p.onHold) {
            setHold(p, true);
            p.botHold = false;
            room.eventLog.push({ type: 'hold', round: room.round, nickname: nick });
        } else {
            setHold(p, false);
            p.botHold = false;
            room.eventLog.push({ type: 'return', round: room.round, nickname: nick });
        }
        return true;
    }

    function setBotId(nick) {
        const next = (nick && nick !== room.botId) ? nick : null;
        if (next === room.botId) return false;
        pushUndo();
        room.botId = next;
        return true;
    }

    /* 봇의 보류를 기능 켜짐/꺼짐에 맞춘다 — 켜져 있으면 봇은 늘 보류, 꺼지면 봇 지정으로 건 보류만 푼다. */
    function syncBotHold() {
        if (!window.VMH.AutoHost) return;
        const on = autoHostOn();
        for (const p of room.players) {
            if (p.nickname === room.botId && p.onHold && p.botHold === undefined) p.botHold = true;
            if (on && p.nickname === room.botId) {
                if (!p.onHold) setHold(p, true);
                p.botHold = true;
            } else if (p.botHold) {
                if (p.onHold) setHold(p, false);
                p.botHold = false;
            }
        }
    }

    function trimLog() {
        if (room.eventLog && room.eventLog.length > MAX_LOG) {
            room.eventLog.splice(0, room.eventLog.length - MAX_LOG);
        }
    }

    function addPlayer(n, opts) {
        n = String(n == null ? '' : n).trim();
        if (!n) return { ok: false, reason: 'empty' };
        opts = opts || {};
        if (room.players.some(p => p.nickname === n)) return { ok: false, reason: 'exists' };
        if (!opts.force && room.players.filter(p => !p.onHold).length >= 8) return { ok: false, reason: 'full' };
        if (!opts.silent) pushUndo();

        const isRejoin = room.seen.includes(n);
        const history = (isRejoin && room.playerHistory[n])
            ? room.playerHistory[n]
            : { matchCount: 0, chooserCount: 0, waitSum: 0 };

        room.players.push({
            nickname: n,
            joinOrder: room.seen.indexOf(n) === -1 ? room.seen.length : room.seen.indexOf(n),
            lastPlay: room.round,
            joinedAt: room.round,
            matchCount: history.matchCount,
            chooserCount: history.chooserCount,
            waitSum: history.waitSum,
            heldRounds: 0,
            onHold: false,
            holdStart: null,
            rejoined: isRejoin,
            auto: !!opts.auto
        });

        if (!isRejoin) room.seen.push(n);
        if (!room.playerHistory[n]) room.playerHistory[n] = { matchCount: 0, chooserCount: 0, waitSum: 0 };
        room.eventLog.push({ type: 'join', round: room.round, nickname: n });
        return { ok: true };
    }

    function removePlayer(nick, opts) {
        opts = opts || {};
        if (!opts.silent) pushUndo();
        room.players = room.players.filter(p => p.nickname !== nick);
        selected = selected.filter(x => x !== nick);
        room.eventLog.push({ type: 'leave', round: room.round, nickname: nick });
        return true;
    }

    function recordMatch(chooserNick, opponentNick) {
        const c = room.players.find(p => p.nickname === chooserNick);
        const o = room.players.find(p => p.nickname === opponentNick);
        if (!c || !o || c === o) return false;

        const nextRound = room.round + 1;
        const cWait = Math.max(0, nextRound - (c.lastPlay || 0) - 1);
        const oWait = Math.max(0, nextRound - (o.lastPlay || 0) - 1);
        c.waitSum = (c.waitSum || 0) + cWait;
        o.waitSum = (o.waitSum || 0) + oWait;

        room.round = nextRound;
        c.lastPlay = room.round;
        o.lastPlay = room.round;
        c.matchCount = (c.matchCount || 0) + 1;
        o.matchCount = (o.matchCount || 0) + 1;
        c.chooserCount = (c.chooserCount || 0) + 1;
        c.rejoined = false;
        o.rejoined = false;

        room.playerHistory[c.nickname] = { matchCount: c.matchCount, chooserCount: c.chooserCount, waitSum: c.waitSum };
        room.playerHistory[o.nickname] = { matchCount: o.matchCount, chooserCount: o.chooserCount, waitSum: o.waitSum };
        room.eventLog.push({ type: 'match', round: room.round, chooser: c.nickname, opponent: o.nickname });
        return true;
    }

    /* 둘로 갈린 자동 인식 플레이어(drop → keep)의 방 전적·로그·선택·봇 지정 합치기.
       pushUndo와 plateBook 병합은 호출부(auto-room)가 한 트랜잭션으로 묶는다. */
    function mergePlayerIds(keep, drop, live) {
        const p = room.players.find(x => x.nickname === live);
        const other = live === keep ? drop : keep;
        const hist = room.playerHistory[other] || { matchCount: 0, chooserCount: 0, waitSum: 0 };
        if (p) {
            const sinceJoin = p.matchCount || 0;
            p.matchCount = (p.matchCount || 0) + (hist.matchCount || 0);
            p.chooserCount = (p.chooserCount || 0) + (hist.chooserCount || 0);
            p.waitSum = (p.waitSum || 0) + (hist.waitSum || 0);
            if (live === drop && !sinceJoin) p.rejoined = true;
            const iKeep = room.seen.indexOf(keep), iDrop = room.seen.indexOf(drop);
            if (iKeep >= 0 || iDrop >= 0) p.joinOrder = Math.min(...[iKeep, iDrop].filter(i => i >= 0));
            p.nickname = keep;
            room.playerHistory[keep] = { matchCount: p.matchCount, chooserCount: p.chooserCount, waitSum: p.waitSum };
        }
        delete room.playerHistory[drop];
        room.seen = room.seen.filter(x => x !== drop);
        if (!room.seen.includes(keep)) room.seen.push(keep);
        const ren = x => x === drop ? keep : x;
        for (const ev of room.eventLog) {
            if (ev.nickname !== undefined) ev.nickname = ren(ev.nickname);
            if (ev.chooser !== undefined) ev.chooser = ren(ev.chooser);
            if (ev.opponent !== undefined) ev.opponent = ren(ev.opponent);
        }
        selected = [...new Set(selected.map(ren))];
        if (room.botId === drop) room.botId = keep;
    }

    function resetRoom() {
        pushUndo();
        room = createEmptyRoom();
        selected = [];
        emit('reset');
    }

    function toggleSelect(nick) {
        if (selected.includes(nick)) selected = selected.filter(x => x !== nick);
        else selected.push(nick);
        return selected.slice();
    }

    function clearSelected() {
        selected = [];
    }

    function scoringContext(scoreMap) {
        const ctx = {
            round: room.round,
            weights: Scoring.weights,
            newcomerOn: options.newcomer,
            safeguardOn: options.safeguard
        };
        if (scoreMap) ctx.scoreMap = scoreMap;
        else ctx.maxScore = Scoring.computeMaxExperiencedScore(room.players, room.round, Scoring.weights);
        return ctx;
    }

    function computeScores() {
        return Scoring.computeScoreMap(room.players, {
            round: room.round,
            weights: Scoring.weights,
            newcomerOn: options.newcomer
        });
    }

    function calculateScore(p) {
        return Scoring.calculateScore(p, scoringContext());
    }

    function getSortedPlayers(sortConfig, scoreMap) {
        return Scoring.getSortedPlayers(room.players, sortConfig, scoringContext(scoreMap));
    }

    function priorityOrder(scoreMap) {
        syncBotHold();
        return getSortedPlayers({ key: 'priority', order: 'desc' }, scoreMap).filter(p => !p.onHold);
    }

    function thumbFor(nickname) {
        const t = room.plateBook && room.plateBook[nickname] && room.plateBook[nickname].thumb;
        return (typeof t === 'string' && t.startsWith('data:image/')) ? t : null;
    }

    function plateHtml(nickname, extraClass) {
        const t = thumbFor(nickname);
        if (!t) return escapeHtml(nickname);
        return `<img class="plate-thumb ${extraClass || ''}" src="${escapeHtml(t)}" alt="${escapeHtml(nickname)}" title="${escapeHtml(nickname)}">`;
    }

    const Store = {
        STORAGE_KEY,
        get room() { return room; },
        set room(v) { room = v; },
        get selected() { return selected; },
        set selected(v) { selected = Array.isArray(v) ? v : []; },
        options,
        uiState,
        onChange,
        normalizePlayer,
        pushUndo,
        popUndo,
        undo,
        redo,
        canUndo,
        canRedo,
        setOption,
        setLogCollapsed,
        saveState,
        loadState,
        autoHostOn,
        setHold,
        toggleHold,
        setBotId,
        syncBotHold,
        trimLog,
        addPlayer,
        removePlayer,
        recordMatch,
        mergePlayerIds,
        resetRoom,
        toggleSelect,
        clearSelected,
        computeScores,
        calculateScore,
        getSortedPlayers,
        priorityOrder,
        thumbFor,
        plateHtml
    };

    window.VMH.Match.Store = Store;

    // 하위 호환 전역 별칭 (auto-host.js 등이 Phase 6에서 직접 Store를 쓰기 전까지 유지)
    Object.defineProperty(window, 'room', {
        configurable: true,
        get() { return room; },
        set(v) { room = v; }
    });
    window.priorityOrder = () => Store.priorityOrder();
    window.calculateScore = (p) => Store.calculateScore(p);
    window.safeguardThreshold = () => Scoring.safeguardThreshold();
    window.plateHtml = (nick, cls) => Store.plateHtml(nick, cls);
    window.saveState = () => Store.saveState();
    window.recordMatch = (c, o) => Store.recordMatch(c, o);
    window.pushUndo = () => Store.pushUndo();
})();
