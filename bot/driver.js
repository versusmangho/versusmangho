/* 자동 방장 봇 공통 드라이버 (VMH.BotDriver).
   옵션·그룹화된 상태·취소 토큰(workVersion)·도우미 키/클립보드 전송·화면 대기·채팅 열기/전송·작업 실행기(run)를 맡는다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Hub = global.VMH.CaptureHub;
    const Room = global.VMH.Room;
    const sleep = (ms) => global.VMH.ScreenCapture.sleep(ms);
    const Storage = global.VMH.Storage;

    const OPT_KEY = 'autoHostV1';
    const DEFAULTS = {
        on: false,
        chat: true,
        song: true,
        cmd: true,
        text: '다음 순서: {목록}',
        textP2: '2픽은 봇입니다 — 다른 분을 골라주세요. 다음 순서: {목록}',
        textAsk: '게임이 종료되었습니다. 제게 방장을 넘겨주십시오. 명령어는 !도움말 명령어로 볼 수 있습니다.',
        textSong: '{라운드} {곡} {패턴} {층수} {태그}',
        roomName: '버망호',
        roomPw: '{날짜}'
    };
    const opts = Object.assign({}, DEFAULTS);

    const HOLD_MS = 40;
    const STEP_MS = 160;
    const STEP_TRIES = 6;
    const CLOSE_TRIES = 16;
    const RANKS = 2;
    const OPEN_TRIES = 16;
    const OPEN_WAIT = 3;
    const VS_TICKS = 3;
    const READY_TICKS = 4;
    const DISBAND_TICKS = 2;
    const LIST_TRIES = 40;
    const CLEAR_ROUNDS = 5, CLEAR_KEYS = 8;
    const BUSY_FPS = 30, IDLE_FPS = 5;
    const FOCUS_RETRY_MS = 2000;
    const SETTLE_MAX_MS = 15000;
    const READY_RETRY_MS = 3000;
    const HANDOFF_RETRY_MS = 8000;
    const ASK_RETRY_MS = 8000, ASK_TRIES = 3;
    const RESTART_RETRY_MS = 10000, RESTART_TRIES = 3;
    const HELPER_PROBE_MS = 10000;
    const CMD_COOLDOWN_MS = 4000;
    const CMD_READY_COOLDOWN_MS = 2000;
    const CHAT_SIG_SAME = 12;
    const CHAT_QUIET_MS = 1500;

    // 역할별 상태 그룹
    const groups = {
        runtime: { busy: false, note: '', at: null, lastFail: '', focusLost: false, retryAt: 0 },
        handoff: { latched: false, handoffRetryAt: 0, settleSince: 0 },
        ready:   { unready: 0, readyRetryAt: 0 },
        p2:      { p2Streak: 0, p2Ready: 0, p2Told: false },
        restart: { disbandStreak: 0, restartDone: false, restartPending: false, restartTries: 0, restartRetryAt: 0, restartSubmitted: false, restartLabel: '' },
        ask:     { askPending: false, askTries: 0, askRetryAt: 0 },
        problem: { problemPending: false, problemRetryAt: 0, problemSentAt: 0 },
        chat:    { chatSeeded: false, chatPrev: [], chatQuietUntil: 0, vsChatSeeded: false, vsChatPrev: [], vsChatQuietUntil: 0, cmdAt: 0 },
        versus:  { vsStreak: 0, songDone: false, lastSongText: '' },
        cache:   { lastSeats: null, lastYouRow: -1, lastTier: null }
    };

    // 기존 평탄한 state 인터페이스 호환 (각 필드는 groups에 직접 연결된다)
    const state = {};
    for (const grp of Object.values(groups)) {
        for (const k of Object.keys(grp)) {
            Object.defineProperty(state, k, {
                enumerable: true,
                get() { return grp[k]; },
                set(v) { grp[k] = v; }
            });
        }
    }

    // ── 설정 영속화 ─────────────────
    function loadOpts() {
        try {
            const raw = Storage ? Storage.getItem(OPT_KEY) : global.localStorage.getItem(OPT_KEY);
            if (raw) Object.assign(opts, JSON.parse(raw));
            for (const k of ['handoff', 'ready', 'ask', 'restart', 'focus']) delete opts[k];
            if (typeof opts.textP2 === 'string' && opts.textP2.includes('{봇}')) opts.textP2 = opts.textP2.replace(/\{봇\}/g, '2');
            if (opts.textAsk === '게임이 종료되었습니다. 제게 방장을 넘겨주십시오') opts.textAsk = DEFAULTS.textAsk;
        } catch { /* 사생활 보호 모드 등 — 기본값으로 */ }
    }
    function saveOpts() {
        try {
            if (Storage) Storage.setItem(OPT_KEY, JSON.stringify(opts));
            else global.localStorage.setItem(OPT_KEY, JSON.stringify(opts));
        } catch { /* 무시 */ }
    }

    // ── 도우미 접근 (lib/helper-client.js 우선, 단독 테스트 시 VMH.Scan 폴백) ─────────────────
    const Helper = () => global.VMH.Helper;
    const Scan = () => global.VMH.Scan;
    const helperInfo = () => Helper()?.state?.helper ?? Scan()?.state?.helper ?? null;
    const helperLaunching = () => !!(Helper()?.state?.launching ?? Scan()?.state?.launching);
    const helperCall = (p, b) => (Helper()?.call ? Helper().call(p, b) : Scan().helperCall(p, b));
    const helperCheck = () => (Helper()?.check ? Helper().check() : Scan()?.checkHelper?.());
    const helperInvalidate = () => {
        if (Helper()?.invalidate) Helper().invalidate();
    };

    let renderCb = () => {};
    function setOnRender(fn) { if (typeof fn === 'function') renderCb = fn; }
    function notifyRender() { renderCb(); }

    function log(text, tone) {
        const A = global.VMH.AutoRoom;
        if (A && A.log) A.log('자동 방장 — ' + text, tone);
    }

    function stop(reason, focus) {
        const e = new Error(reason);
        e.quiet = true;
        e.focus = !!focus;
        throw e;
    }

    // 끄기·공유 변경 후 다시 켜져도, 이전 비동기 작업은 되살리지 않는다.
    let workVersion = 0, activeVersion = null;
    function cancel() {
        workVersion++;
        groups.handoff.latched = false;
        groups.handoff.settleSince = 0;
        groups.ready.unready = 0;
        groups.p2.p2Streak = 0;
        groups.p2.p2Ready = 0;
        groups.p2.p2Told = false;
        groups.ask.askPending = false;
        groups.versus.vsStreak = 0;
        groups.versus.songDone = false;
        groups.restart.disbandStreak = 0;
        groups.restart.restartPending = false;
        groups.restart.restartSubmitted = false;
        groups.restart.restartLabel = '';
        groups.problem.problemPending = false;
        groups.chat.chatSeeded = false;
        groups.chat.chatPrev = [];
        groups.chat.chatQuietUntil = 0;
        groups.chat.vsChatSeeded = false;
        groups.chat.vsChatPrev = [];
        groups.chat.vsChatQuietUntil = 0;
    }

    function assertWork() {
        if (!opts.on || !Hub.receiving('room') || (activeVersion !== null && activeVersion !== workVersion)) {
            const e = new Error('봇이 꺼졌거나 화면 공유가 변경되어 작업을 취소했습니다');
            e.cancelled = true;
            throw e;
        }
    }

    async function helper(path, body, onDispatch) {
        assertWork();
        if (Hub.isStale()) stop('공유 화면이 멈춰 입력을 중단했습니다');
        if (!(helperInfo()?.version >= 9)) stop('도우미 프로그램을 새로 받아 실행하세요 (v9 이상 필요)');
        if (Scan()?.state?.running) stop('성과 스캔이 진행 중입니다');
        let r;
        try {
            if (onDispatch) onDispatch();
            r = await helperCall(path, body);
        } catch {
            assertWork();
            helperInvalidate();
            stop('도우미 프로그램에 연결하지 못했습니다');
        }
        assertWork();
        if (!r || !r.ok) {
            if (r && r.error === 'focus') stop('게임 창이 앞에 없습니다' + (r.foreground ? ' — ' + r.foreground : ''), true);
            if (r && r.error === 'bad key') stop('도우미 프로그램이 오래되었습니다 — 성과 스캔 탭에서 새로 받아주세요');
            stop('도우미가 거절했습니다 (' + ((r && r.error) || '알 수 없음') + ')');
        }
        return r;
    }

    const key = (name, onDispatch) => helper('/helper/key', { key: name, hold: HOLD_MS, activate: true }, onDispatch);
    const clip = (text) => helper('/helper/clipboard', { text, activate: true });

    // ── 화면 취득 및 대기 ─────────────────
    async function frame() {
        assertWork();
        const g = await Hub.grab();
        assertWork();
        if (!g || g.stale) return null;
        return g;
    }

    async function waitFor(check, tries = STEP_TRIES) {
        for (let i = 0; i < tries; i++) {
            await sleep(STEP_MS);
            const g = await frame();
            if (!g) continue;
            const r = check(g.frame, g.W, g.H, g);
            if (r) return r;
        }
        return null;
    }

    async function closeMenu() {
        try {
            const g = await frame();
            if (!g) return;
            const covered = !Room.isLobbyScreen(g.frame, g.W, g.H)
                && !Room.isRoundScreen(g.frame, g.W, g.H) && !Room.isResultScreen(g.frame, g.W, g.H);
            if (covered) await key('esc');
        } catch { /* 이미 멈추는 중이다 */ }
    }

    /* 한 화면(from)에서 다음 화면(to)으로 넘어갈 때까지 같은 키를 다시 친다.
       from이 보이는 프레임에서만 키를 치고, 모르는 화면에서는 한 번도 안 친다. */
    async function pressUntil(name, from, to) {
        for (let i = 0; i < OPEN_TRIES; i++) {
            const g = await frame();
            if (g) {
                const done = to(g.frame, g.W, g.H);
                if (done) return done;
                if (from(g.frame, g.W, g.H)) await key(name);
            }
            const done = await waitFor(to, OPEN_WAIT);
            if (done) return done;
        }
        return null;
    }

    // ── 채팅 열기·전송 ─────────────────
    const LOBBY_CHAT = { open: (f, W, H) => Room.isChatOpen(f, W, H), on: (f, W, H) => Room.isLobbyScreen(f, W, H) };
    const VERSUS_CHAT = { open: (f, W, H) => Room.isVersusChatOpen(f, W, H), on: (f, W, H) => Room.isVersusScreen(f, W, H) };

    async function openChat(chat) {
        for (let i = 0; i < OPEN_TRIES; i++) {
            const g = await frame();
            if (!g) { await sleep(STEP_MS); continue; }
            if (chat.open(g.frame, g.W, g.H)) return true;
            if (!chat.on(g.frame, g.W, g.H)) return false;
            await key('enter');
            if (await waitFor((f, W, H) => chat.open(f, W, H) || null, OPEN_WAIT)) return true;
        }
        return false;
    }

    async function sendChat(text, chat) {
        if (!await openChat(chat)) stop('채팅칸이 열리지 않았습니다');
        await clip(text);
        await key('paste');
        await sleep(STEP_MS);
        const g = await frame();
        if (!g || !chat.open(g.frame, g.W, g.H)) stop('전송 직전 채팅칸이 닫혔습니다');
        await key('enter');
        const until = Date.now() + CHAT_QUIET_MS;
        if (chat === LOBBY_CHAT) groups.chat.chatQuietUntil = until;
        else if (chat === VERSUS_CHAT) groups.chat.vsChatQuietUntil = until;
    }

    // ── 준비 검사 및 직렬 실행기 ─────────────────
    let probing = false, probeAt = 0;
    function ensureHelper(now) {
        const hasCheck = !!(Helper()?.check || Scan()?.checkHelper);
        if (!opts.on || !hasCheck || helperInfo() || Scan()?.state?.running || helperLaunching() || probing) return;
        if (!now && Date.now() < probeAt) return;
        probing = true;
        probeAt = Date.now() + HELPER_PROBE_MS;
        Promise.resolve().then(() => helperCheck()).catch(() => {}).finally(() => { probing = false; notifyRender(); });
    }

    function ready() {
        if (!opts.on) return false;
        if (groups.runtime.busy || !Hub.receiving('room') || Hub.isStale()) return false;
        if (Date.now() < groups.runtime.retryAt) return false;
        const h = helperInfo();
        if (!h) { ensureHelper(); return false; }
        if (!h.windows) return false;
        if (!(h.version >= 9)) return false;
        return !Scan()?.state?.running;
    }

    async function run(job, startNote, retry, onFail) {
        if (groups.runtime.busy) return;
        activeVersion = workVersion;
        groups.runtime.busy = true;
        groups.runtime.note = startNote;
        groups.runtime.at = new Date();
        notifyRender();
        let note;
        try {
            await Hub.setFrameRate(BUSY_FPS);
            assertWork();
            note = await job();
            if (groups.runtime.focusLost) {
                groups.runtime.focusLost = false;
                log('게임 창에 다시 입력할 수 있어 재개합니다', 'hit');
            }
            log(note, 'hit');
            groups.runtime.lastFail = '';
        } catch (e) {
            if (e.cancelled) {
                note = '작업 취소 — ' + e.message;
                groups.handoff.latched = false;
                if (groups.restart.restartPending) groups.restart.restartDone = false;
            } else if (e.focus && retry) {
                retry();
                groups.runtime.retryAt = Date.now() + FOCUS_RETRY_MS;
                note = '기다리는 중 — ' + e.message;
                if (!groups.runtime.focusLost) log(note + ' (게임 창을 앞으로 불러오지 못했습니다) — 게임 창을 누르면 이어서 합니다', 'warn');
                groups.runtime.focusLost = true;
            } else {
                note = '중단 — ' + e.message;
                const again = onFail ? onFail() !== false : false;
                if (note !== groups.runtime.lastFail) log('자동 방장 ' + note + (again ? ' — 잠시 뒤 다시 해 봅니다' : ''), 'warn');
                groups.runtime.lastFail = note;
                if (!again && (!groups.problem.problemSentAt || Date.now() - groups.problem.problemSentAt >= 60000)) {
                    groups.problem.problemPending = true;
                }
            }
        } finally {
            try { await helperCall('/helper/restore', {}); } catch { /* 옛 도우미 */ }
            try { await Hub.setFrameRate(IDLE_FPS); } catch { /* 공유가 종료된 경우 */ }
            activeVersion = null;
            groups.runtime.busy = false;
            groups.runtime.note = note;
            groups.runtime.at = new Date();
            notifyRender();
        }
    }

    global.VMH.BotDriver = {
        OPT_KEY, DEFAULTS, opts, state, groups,
        HOLD_MS, STEP_MS, STEP_TRIES, CLOSE_TRIES, RANKS, OPEN_TRIES, OPEN_WAIT,
        VS_TICKS, READY_TICKS, DISBAND_TICKS, LIST_TRIES, CLEAR_ROUNDS, CLEAR_KEYS,
        BUSY_FPS, IDLE_FPS, FOCUS_RETRY_MS, SETTLE_MAX_MS, READY_RETRY_MS,
        HANDOFF_RETRY_MS, ASK_RETRY_MS, ASK_TRIES, RESTART_RETRY_MS, RESTART_TRIES,
        HELPER_PROBE_MS, CMD_COOLDOWN_MS, CMD_READY_COOLDOWN_MS, CHAT_SIG_SAME, CHAT_QUIET_MS,
        LOBBY_CHAT, VERSUS_CHAT,
        loadOpts, saveOpts,
        helperInfo, helperLaunching, helperCall, helperCheck, helperInvalidate,
        setOnRender, notifyRender, log, stop, cancel, assertWork,
        helper, key, clip, frame, waitFor, closeMenu, pressUntil, openChat, sendChat,
        ready, ensureHelper, run, sleep
    };
})(typeof window !== 'undefined' ? window : globalThis);
