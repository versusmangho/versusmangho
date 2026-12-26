/* 층수 측정기 상태·좌표 상수·스샷 히스토리·행 메타데이터 모델 (VMH.Floor.State).
   DOM 노드에 임의 프로퍼티를 덧붙이지 않고 WeakMap으로 행 데이터를 관리해
   playingSong()·copyRowInfo()·팝업이 구조화된 데이터에서 직접 읽을 수 있게 한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const BASE_W = 2560, BASE_H = 1440;
    const RATIO_X_START = 307 / BASE_W, RATIO_THUMB_W = 240 / BASE_W, RATIO_GAP = 186.75 / BASE_W;
    const RATIO_Y_START = 545 / BASE_H, RATIO_THUMB_H = 240 / BASE_H, RATIO_BAR_H = 43 / BASE_H;
    const RATIO_GENERAL_X = 885 / BASE_W, RATIO_GENERAL_Y = 711 / BASE_H;
    const RATIO_GENERAL_W = 80 / BASE_W, RATIO_GENERAL_H = 80 / BASE_H;
    const RATIO_FREESTYLE_X = 947 / BASE_W;
    const BAR_SPLIT = 0.5;

    const AUTO_INTERVAL_MS = 500;
    const GENERAL_HOLD_MS = 1000;
    const AUTO_MAX_SCORE = 140;
    const AUTO_MIN_GAP = 60;
    const AUTO_MIN_CONFIDENT = 5;
    const AUTO_STABLE_TICKS = 3;
    const AUTO_VERIFY_INTERVAL_MS = 300;

    const SHOT_HISTORY_MAX = 20;
    const COOLDOWN_MS = 3000;

    let currentMode = 'versus';
    let workVersion = 0;
    let isProcessing = false;
    let lastImageHash = null;
    let lastProcessTime = 0;
    let statusLogs = [];
    let msgTimer = null;

    const shotHistory = { versus: [], general: [], freestyle: [] };
    const shotIndex = { versus: -1, general: -1, freestyle: -1 };
    const rowModels = new WeakMap();

    function getMode() { return currentMode; }
    function setModeValue(mode) { currentMode = mode; }
    function isSoloMode(mode = currentMode) { return mode === 'general' || mode === 'freestyle'; }
    function bumpWork() { return ++workVersion; }
    function workContext() { return { mode: currentMode, version: workVersion }; }
    function isWorkCurrent(ctx) { return ctx.mode === currentMode && ctx.version === workVersion; }

    function getRowModel(el) {
        if (!el || typeof el !== 'object') return null;
        let m = rowModels.get(el);
        if (!m) { m = {}; rowModels.set(el, m); }
        return m;
    }

    function addShot(src, rows, hash, mode = currentMode) {
        const list = shotHistory[mode];
        const entry = { src, rows, hash: hash || null };
        list.push(entry);
        while (list.length > SHOT_HISTORY_MAX) {
            const dropped = list.shift();
            if (dropped.src && dropped.src.startsWith('blob:')) URL.revokeObjectURL(dropped.src);
        }
        return entry;
    }

    function currentMatchEntry() {
        const list = shotHistory.versus;
        const entry = list[list.length - 1];
        return (entry && entry.rows.some(r => getRowModel(r)?.jacketSig)) ? entry : null;
    }

    function circledLevel(level) {
        const l = parseInt(level, 10);
        if (!l || l < 1 || l > 20) return '';
        return String.fromCodePoint(0x2460 + (l - 1));
    }

    function patternFloorName(p) {
        if (!p) return 'NO DATA';
        const fV = p.floor ?? '-';
        return p.floorName ?? (fV !== '-' ? String(fV) : 'NO FLOOR');
    }

    function getDifficultyBgColor(level, diff, floor) {
        if (!floor || floor === '-' || isNaN(parseFloat(floor))) return 'rgba(71, 85, 105, 0.85)';
        const f = Math.floor(parseFloat(floor) / 10), l = parseInt(level, 10);
        const adj = (diff === 'SC') ? l : (l - 11) * 2;
        if (adj === f) return 'var(--lv-even, rgba(234, 179, 8, 0.85))';
        if (adj > f) return 'var(--lv-hard, rgba(56, 189, 248, 0.85))';
        return 'var(--lv-easy, rgba(239, 68, 68, 0.85))';
    }

    function showTemporaryMessage(msg, duration = 2500) {
        const z = typeof document !== 'undefined' ? document.getElementById('messageZone') : null;
        if (!z) return;
        z.textContent = msg;
        if (msgTimer) clearTimeout(msgTimer);
        msgTimer = setTimeout(() => {
            if (z.textContent === msg) z.textContent = '';
            msgTimer = null;
        }, duration);
    }

    global.VMH.Floor.State = {
        BASE_W, BASE_H,
        RATIO_X_START, RATIO_THUMB_W, RATIO_GAP, RATIO_Y_START, RATIO_THUMB_H, RATIO_BAR_H,
        RATIO_GENERAL_X, RATIO_GENERAL_Y, RATIO_GENERAL_W, RATIO_GENERAL_H, RATIO_FREESTYLE_X,
        BAR_SPLIT,
        AUTO_INTERVAL_MS, GENERAL_HOLD_MS, AUTO_MAX_SCORE, AUTO_MIN_GAP, AUTO_MIN_CONFIDENT, AUTO_STABLE_TICKS, AUTO_VERIFY_INTERVAL_MS,
        SHOT_HISTORY_MAX, COOLDOWN_MS,
        shotHistory, shotIndex,
        getMode, setModeValue, isSoloMode,
        bumpWork, workContext, isWorkCurrent,
        get isProcessing() { return isProcessing; },
        set isProcessing(v) { isProcessing = !!v; },
        get lastImageHash() { return lastImageHash; },
        set lastImageHash(v) { lastImageHash = v; },
        get lastProcessTime() { return lastProcessTime; },
        set lastProcessTime(v) { lastProcessTime = v; },
        get statusLogs() { return statusLogs; },
        set statusLogs(v) { statusLogs = v; },
        getRowModel,
        addShot,
        currentMatchEntry,
        circledLevel,
        patternFloorName,
        getDifficultyBgColor,
        showTemporaryMessage
    };
})(typeof window !== 'undefined' ? window : globalThis);
