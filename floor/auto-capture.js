/* 층수 측정기 화면 자동 인식 (VMH.Floor.AutoCapture).
   autoCap 상태와 autoFloorMode 옵션을 소유하고 CaptureHub 프레임을 받아
   밴픽·라운드·결과·일망호·프리스타일 화면을 판별해 Floor 컨트롤러에 위임한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const Storage = global.VMH.Storage;
    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;
    const Vision = global.VMH.Floor.Vision;

    const AUTO_FLOOR_MODE_KEY = 'autoFloorMode';
    let autoFloorMode = (Storage ? Storage.getItem(AUTO_FLOOR_MODE_KEY) : null) === '1';

    const autoCap = {
        lastKey: null, pendingKey: null, pendingCount: 0, markPendingKey: null, statusHold: 0,
        banPickVerifying: false,
        genCandId: null, genSince: 0, genShownId: null,
        genLastSeenAt: 0, genMisses: 0, genPaused: false, genSwitchId: null, genSwitchTicks: 0,
        modeSwitchKey: null, modeSwitchCount: 0
    };
    let banPickVerifyRun = 0;

    const sleep = (ms) => (global.VMH.ScreenCapture?.sleep
        ? global.VMH.ScreenCapture.sleep(ms)
        : new Promise(r => setTimeout(r, ms)));

    const actions = {
        setMode: null,
        analyzeScreenshot: null,
        applyMatchScreen: null
    };

    function configure(cbs) {
        Object.assign(actions, cbs);
    }

    function autoAreaNote() {
        return global.VMH.CaptureHub ? global.VMH.CaptureHub.areaNote() : '';
    }

    function setAutoStatus(text, tone = 'idle') {
        const bar = document.getElementById('autoCaptureBar');
        if (bar && bar.classList) bar.classList.toggle('hidden', !text);
        const el = document.getElementById('autoCaptureStatus');
        if (!el) return;
        const tones = { idle: 'text-slate-400', live: 'text-emerald-400', hit: 'text-blue-400', warn: 'text-yellow-400' };
        el.className = `text-xs font-bold tracking-wide ${tones[tone] || tones.idle}`;
        el.textContent = text;
    }

    function updateUI() {
        const Hub = global.VMH.CaptureHub;
        if (!Hub) return;
        const on = Hub.receiving('floor');
        const general = State.isSoloMode();
        const modeSuffix = autoFloorMode ? ' · 모드 자동 전환' : '';
        if (!on && Hub.isRunning()) {
            setAutoStatus('화면 공유를 매칭 도우미에만 주는 중 — 옵션 탭에서 바꿀 수 있습니다');
        } else if (!on) {
            setAutoStatus('');
        } else {
            autoCap.statusHold = 0;
            setAutoStatus((general ? '● 자동 인식 중 — 선곡 대기' : '● 자동 인식 중 — 밴픽 화면 대기') + modeSuffix, 'live');
        }
    }

    function setAutoFloorMode(on) {
        autoFloorMode = !!on;
        Storage?.setItem(AUTO_FLOOR_MODE_KEY, autoFloorMode ? '1' : '0');
        const box = document.getElementById('auto-floor-mode-toggle');
        if (box) box.checked = autoFloorMode;
        resetModeSwitchProbe();
        updateUI();
    }

    function resetModeSwitchProbe() {
        autoCap.modeSwitchKey = null;
        autoCap.modeSwitchCount = 0;
    }

    function advanceModeSwitchProbe(key) {
        if (key === autoCap.modeSwitchKey) autoCap.modeSwitchCount = (autoCap.modeSwitchCount || 0) + 1;
        else { autoCap.modeSwitchKey = key; autoCap.modeSwitchCount = 1; }
        return autoCap.modeSwitchCount >= 2;
    }

    function cancelBanPickVerify() {
        banPickVerifyRun++;
        autoCap.banPickVerifying = false;
        autoCap.pendingKey = null;
        autoCap.pendingCount = 0;
    }

    function resetOnModeChange() {
        cancelBanPickVerify();
        autoCap.genCandId = null;
        resetModeSwitchProbe();
        updateUI();
    }

    function pauseGeneralCandidate() {
        autoCap.genMisses = (autoCap.genMisses || 0) + 1;
        autoCap.genPaused = true;
        autoCap.genSwitchId = null;
        autoCap.genSwitchTicks = 0;
        if (autoCap.genMisses >= 2) {
            autoCap.genCandId = null;
            autoCap.genSince = 0;
        }
    }

    function acceptGeneralCandidate(id, now) {
        if (autoCap.genCandId && id !== autoCap.genCandId) {
            autoCap.genSwitchTicks = id === autoCap.genSwitchId ? autoCap.genSwitchTicks + 1 : 1;
            autoCap.genSwitchId = id;
            autoCap.genPaused = true;
            if (autoCap.genSwitchTicks < 2) return false;
        }
        if (id !== autoCap.genCandId) {
            autoCap.genCandId = id;
            autoCap.genSince = now;
        } else if (autoCap.genPaused) {
            autoCap.genSince += Math.max(0, now - autoCap.genLastSeenAt - State.AUTO_INTERVAL_MS);
        }
        autoCap.genLastSeenAt = now;
        autoCap.genMisses = 0;
        autoCap.genPaused = false;
        autoCap.genSwitchId = null;
        autoCap.genSwitchTicks = 0;
        return true;
    }

    async function autoCaptureMatchScreen(frame, W, H) {
        const work = State.workContext();
        const info = Vision.readMatchScreen(frame, W, H, State.currentMatchEntry()?.rows || []);
        if (!info) { autoCap.markPendingKey = null; return false; }
        const key = info.rounds.map(h => h.id).join(',') + '|' + info.bans.map(h => h.id).join(',');
        if (key !== autoCap.markPendingKey) { autoCap.markPendingKey = key; return true; }
        const { changes, created, partial } = await actions.applyMatchScreen(
            info, frame, async () => (await global.VMH.ScreenCapture.frameToImage(frame, W, H)).src
        );
        if (!State.isWorkCurrent(work)) return true;
        if (changes.length || created) {
            setAutoStatus(`● ${partial ? '라운드 화면에서 확인' : '자동 표시'}: ${changes.join(' · ')}`, 'hit');
            autoCap.statusHold = Date.now() + 8000;
        }
        return true;
    }

    async function generalAutoTick(frame, W, H) {
        const work = State.workContext();
        if (!Vision.isGeneralRoomScreen(frame, W, H)) {
            pauseGeneralCandidate();
            if (autoFloorMode) {
                const { slots, okCount } = Vision.readVersusBanPick(frame, W, H);
                if (okCount >= State.AUTO_MIN_CONFIDENT) {
                    const vKey = slots.map(s => s.id).join(',');
                    if (advanceModeSwitchProbe('versus:' + vKey)) {
                        resetModeSwitchProbe();
                        actions.setMode?.('versus');
                        await onFrame(frame, W, H);
                        return;
                    }
                } else {
                    resetModeSwitchProbe();
                }
            }
            autoCap.statusHold = 0;
            const reading = global.VMH.GeneralLobbyReading;
            const waitLabel = State.getMode() === 'freestyle' ? '프리스타일 화면 대기' : '일망호 대기방 대기';
            if (reading?.error) setAutoStatus('대기방 판별 자료를 읽지 못했습니다 — 페이지를 새로고침하세요', 'warn');
            else if (reading && !reading.ready) setAutoStatus('일망호 대기방 판별 준비 중…', 'idle');
            else setAutoStatus(`● 자동 인식 중 — ${waitLabel}${autoAreaNote()}`, 'live');
            return;
        }
        if (autoFloorMode) {
            const wantMode = global.VMH.GeneralLobbyReading?.freestyle ? 'freestyle' : 'general';
            if (wantMode !== State.getMode()) {
                actions.setMode?.(wantMode);
                await generalAutoTick(frame, W, H);
                return;
            }
        }
        resetModeSwitchProbe();
        const now = Date.now(), g = Vision.readGeneralJacket(frame, W, H, 'gen:0');
        const idle = () => { if (!autoCap.statusHold || now > autoCap.statusHold) setAutoStatus(`● 자동 인식 중 — 선곡 대기${autoAreaNote()}`, 'live'); };
        if (!g.confident) { pauseGeneralCandidate(); idle(); return; }
        const id = String(g.matches[0].id);
        if (!acceptGeneralCandidate(id, now)) { idle(); return; }
        if (id === autoCap.genShownId) { idle(); return; }

        const name = SongDB.getSongSync(id).name || `ID ${id}`, held = now - autoCap.genSince;
        if (held < State.GENERAL_HOLD_MS) {
            autoCap.statusHold = 0;
            setAutoStatus(`● 선곡 확인 중 — ${name} (${(held / 1000).toFixed(1)}초)`, 'live');
            return;
        }

        const img = await global.VMH.ScreenCapture.frameToImage(frame, W, H);
        if (!State.isWorkCurrent(work) || !State.isSoloMode() || State.isProcessing || !global.VMH.CaptureHub.receiving('floor')) {
            URL.revokeObjectURL(img.src);
            return;
        }
        autoCap.genShownId = id;
        actions.analyzeScreenshot?.(img, true);
        setAutoStatus(`● 곡 인식됨: ${name} (${new Date().toLocaleTimeString('ko-KR')})`, 'hit');
        autoCap.statusHold = Date.now() + 8000;
    }

    async function commitBanPick(key, frame, W, H, work) {
        global.VMH.Tabs?.follow('floor');
        const img = await global.VMH.ScreenCapture.frameToImage(frame, W, H);
        if (!State.isWorkCurrent(work) || State.getMode() !== 'versus' || State.isProcessing || !global.VMH.CaptureHub.receiving('floor')) {
            URL.revokeObjectURL(img.src);
            return;
        }
        autoCap.lastKey = key;
        autoCap.pendingKey = null;
        autoCap.pendingCount = 0;
        actions.analyzeScreenshot?.(img);
        setAutoStatus(`● 밴픽 화면 인식됨 (${new Date().toLocaleTimeString('ko-KR')})`, 'hit');
        autoCap.statusHold = Date.now() + 8000;
        autoCap.markPendingKey = null;
    }

    async function verifyBanPick(key, work) {
        const runId = ++banPickVerifyRun;
        autoCap.banPickVerifying = true;
        autoCap.pendingKey = key;
        autoCap.pendingCount = 1;
        const need = State.AUTO_STABLE_TICKS;
        const intervalMs = State.AUTO_VERIFY_INTERVAL_MS || 300;
        const isAlive = () => runId === banPickVerifyRun
            && State.isWorkCurrent(work)
            && State.getMode() === 'versus'
            && !State.isProcessing
            && global.VMH.CaptureHub.receiving('floor');

        try {
            if (!autoCap.statusHold || Date.now() > autoCap.statusHold) {
                setAutoStatus(`● 밴픽 화면 확인 중… (1/${need})${autoAreaNote()}`, 'live');
            }
            let lastGrab = null;
            while (autoCap.pendingCount < need) {
                await sleep(intervalMs);
                if (!isAlive()) return;
                const grabbed = await global.VMH.CaptureHub.grab();
                if (!isAlive() || !grabbed || grabbed.stale) return;
                const { slots, okCount } = Vision.readVersusBanPick(grabbed.frame, grabbed.W, grabbed.H);
                const nextKey = okCount >= State.AUTO_MIN_CONFIDENT ? slots.map(s => s.id).join(',') : null;
                if (nextKey !== key) return;
                autoCap.pendingCount++;
                lastGrab = grabbed;
                if (autoCap.pendingCount < need && (!autoCap.statusHold || Date.now() > autoCap.statusHold)) {
                    setAutoStatus(`● 밴픽 화면 확인 중… (${autoCap.pendingCount}/${need})${autoAreaNote()}`, 'live');
                }
            }
            if (!isAlive() || !lastGrab) return;
            await commitBanPick(key, lastGrab.frame, lastGrab.W, lastGrab.H, work);
        } catch (e) {
            console.error('[AutoCapture]', e);
        } finally {
            if (runId === banPickVerifyRun) {
                autoCap.banPickVerifying = false;
                autoCap.pendingKey = null;
                autoCap.pendingCount = 0;
            }
        }
    }

    async function onFrame(frame, W, H, info) {
        if (info && info.stale) {
            cancelBanPickVerify();
            Object.assign(autoCap, {
                markPendingKey: null,
                genCandId: null, genSince: 0, modeSwitchKey: null, modeSwitchCount: 0
            });
            Vision.clearSigHistory();
            setAutoStatus('● 화면이 멈춰 있습니다 — 새 화면을 기다리는 중', 'warn');
            return;
        }
        if (State.isProcessing || SongDB.thumbRefs.length === 0) return;
        const work = State.workContext();
        try {
            if (State.isSoloMode()) { await generalAutoTick(frame, W, H); return; }
            if (autoCap.banPickVerifying) return;

            const { slots, okCount } = Vision.readVersusBanPick(frame, W, H);
            if (okCount < State.AUTO_MIN_CONFIDENT) {
                autoCap.pendingKey = null; autoCap.pendingCount = 0;
                if (await autoCaptureMatchScreen(frame, W, H)) { resetModeSwitchProbe(); return; }
                if (autoFloorMode && Vision.isGeneralRoomScreen(frame, W, H)) {
                    const targetMode = global.VMH.GeneralLobbyReading?.freestyle ? 'freestyle' : 'general';
                    const g = Vision.readGeneralJacket(frame, W, H);
                    if (g.confident) {
                        const gId = String(g.matches[0].id);
                        if (advanceModeSwitchProbe(targetMode + ':' + gId)) {
                            resetModeSwitchProbe();
                            actions.setMode?.(targetMode);
                            await generalAutoTick(frame, W, H);
                            return;
                        }
                    } else {
                        resetModeSwitchProbe();
                    }
                } else {
                    resetModeSwitchProbe();
                }
                if (!autoCap.statusHold || Date.now() > autoCap.statusHold) {
                    setAutoStatus(`● 자동 인식 중 — 밴픽 화면 대기 (일치 ${okCount}/5)${autoAreaNote()}`, 'live');
                }
                return;
            }
            resetModeSwitchProbe();

            const key = slots.map(s => s.id).join(',');
            if (key === autoCap.lastKey) { global.VMH.Tabs?.follow('floor'); return; }
            if (typeof global.VMH.CaptureHub?.grab === 'function') {
                verifyBanPick(key, work);
                return;
            }
            if (key === autoCap.pendingKey) autoCap.pendingCount++; else { autoCap.pendingKey = key; autoCap.pendingCount = 1; }
            if (autoCap.pendingCount < State.AUTO_STABLE_TICKS) return;
            await commitBanPick(key, frame, W, H, work);
        } catch (e) {
            console.error('[AutoCapture]', e);
        }
    }

    function bind() {
        const box = document.getElementById('auto-floor-mode-toggle');
        if (box && typeof box.addEventListener === 'function') {
            box.checked = autoFloorMode;
            box.addEventListener('change', () => setAutoFloorMode(box.checked));
        }
        const Hub = global.VMH.CaptureHub;
        if (!Hub) return;
        Hub.subscribe('floor', (frame, W, H, info) => onFrame(frame, W, H, info));
        Hub.onStatus((text, tone) => { if (tone === 'warn' && Hub.target === 'floor') setAutoStatus(text, 'warn'); });
        Hub.onChange(() => {
            State.bumpWork();
            if (!Hub.receiving('floor')) {
                cancelBanPickVerify();
                Object.assign(autoCap, {
                    lastKey: null, markPendingKey: null,
                    genCandId: null, genShownId: null, modeSwitchKey: null, modeSwitchCount: 0
                });
                Vision.clearSigHistory();
            }
            updateUI();
        });
    }

    global.VMH.Floor.AutoCapture = {
        autoCap,
        get autoFloorMode() { return autoFloorMode; },
        setAutoFloorMode,
        configure,
        resetOnModeChange,
        updateUI,
        setAutoStatus,
        pauseGeneralCandidate,
        acceptGeneralCandidate,
        generalAutoTick,
        onFrame,
        bind
    };
})(typeof window !== 'undefined' ? window : globalThis);
