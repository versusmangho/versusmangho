/* 게임 화면 받아오기 — 화면 공유(getDisplayMedia) 세션 수명주기와 멈춤 판별.
   타이머(lib/worker-timer.js)와 16:9/21:9 영역 보정(lib/game-rect.js)을 조합해 VMH.ScreenCapture로 노출한다. */
(function (global) {
    'use strict';

    const IH = () => global.VMH && global.VMH.ImgHash;
    const cropToCanvas = (...a) => IH().cropToCanvas(...a);
    const makeCanvas = (w, h) => (IH() && IH().createCanvas ? IH().createCanvas(w, h) : (() => {
        const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
    })());

    // 단독 로드 테스트 호환: worker-timer / game-rect가 먼저 로드되어 있으면 그대로 위임한다.
    const WT = () => global.VMH && global.VMH.WorkerTimer;
    const GR = () => global.VMH && global.VMH.GameRect;

    const createTicker = (ms, fn) => {
        if (WT()) return WT().createTicker(ms, fn);
        const id = setInterval(fn, ms);
        return () => clearInterval(id);
    };
    const sleep = (ms) => (WT() ? WT().sleep(ms) : new Promise(r => setTimeout(r, ms)));
    const GAME_RATIO = 16 / 9;
    const isFullRect = (r, W, H) => (GR() ? GR().isFullRect(r, W, H) : (r.x === 0 && r.y === 0 && r.w === W && r.h === H));
    const cropNote = (r) => (GR() ? GR().cropNote(r) : (r.wide ? '21:9 양옆 여백 제외' : '창 테두리 제외'));
    const findGameRect = (src, W, H) => (GR() ? GR().findGameRect(src, W, H) : (W && H ? { x: 0, y: 0, w: W, h: H, sure: true } : null));

    /* ── 화면 멈춤 판별 ───────────────── */
    const SIG_W = 64, SIG_H = 36;
    const STALE_MS = 3500;
    const GRAB_TIMEOUT_MS = 1000;
    const CONSTRAINTS_TIMEOUT_MS = 500;

    function rawDims(raw) {
        return {
            w: raw.displayWidth || raw.codedWidth || raw.videoWidth || raw.width || 0,
            h: raw.displayHeight || raw.codedHeight || raw.videoHeight || raw.height || 0
        };
    }

    function closeFrame(f) {
        if (f && typeof f.close === 'function') {
            try { f.close(); } catch { /* 이미 닫힘 */ }
        }
    }

    let sigCanvas = null;
    function frameSig(src, W, H) {
        if (!sigCanvas) sigCanvas = makeCanvas(SIG_W, SIG_H);
        const ctx = sigCanvas.getContext('2d', { willReadFrequently: true });
        try { ctx.drawImage(src, 0, 0, W, H, 0, 0, SIG_W, SIG_H); } catch { return null; }
        const d = ctx.getImageData(0, 0, SIG_W, SIG_H).data;
        let a = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { a = (a * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) | 0; b = (b + a) | 0; }
        return a + ':' + b;
    }

    function frameToImage(frame, W, H) {
        const c = makeCanvas(W, H);
        c.getContext('2d').drawImage(frame, 0, 0, W, H);
        return new Promise((resolve, reject) => c.toBlob(blob => {
            if (!blob) return reject(new Error('toBlob failed'));
            const img = new Image(), url = URL.createObjectURL(blob);
            img.onload = () => resolve(img);
            img.onerror = e => { URL.revokeObjectURL(url); reject(e); };
            img.src = url;
        }, 'image/png'));
    }

    async function fitGameArea(img, onNotice) {
        const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height, r = findGameRect(img, W, H);
        if (!r || isFullRect(r, W, H)) return img;
        const cut = cropToCanvas(img, r.x, r.y, r.w, r.h), out = await frameToImage(cut, cut.width, cut.height);
        URL.revokeObjectURL(img.src);
        if (onNotice) onNotice(cropNote(r) + ' (' + W + '×' + H + ' → ' + cut.width + '×' + cut.height + ')');
        return out;
    }

    function createSession(opts) {
        const { intervalMs = 500, onFrame, onStatus = () => {}, onStop = () => {} } = opts || {};
        const state = {
            stream: null, video: null, imageCapture: null, trackReader: null, latestFrame: null,
            stopTicker: null, busy: false,
            rectKey: null, rect: null, cropped: null, sig: null, changedAt: 0
        };
        let starting = null, pendingMedia = null, generation = 0;

        const isRunning = () => !!state.stream;
        const areaNote = () => state.cropped ? ' · ' + cropNote(state.cropped) : '';

        function noteFrame(raw, W, H) {
            const sig = frameSig(raw, W, H);
            if (sig === null || sig === state.sig) return;
            state.sig = sig; state.changedAt = Date.now();
        }
        const frameAge = () => state.changedAt ? Date.now() - state.changedAt : 0;
        const isStale = () => frameAge() > STALE_MS;
        const freshness = () => ({ stale: isStale(), age: frameAge() });

        function gameRect(frame, W, H) {
            const key = W + 'x' + H;
            if (state.rectKey === key) return state.rect;
            const r = findGameRect(frame, W, H);
            if (r && r.sure) { state.rectKey = key; state.rect = r; }
            return r;
        }

        /* 브라우저 창이 게임 뒤에 완전히 가려져도(occluded) <video> 디코딩 정지나
           ImageCapture 타임아웃 없이 MediaStreamTrack의 최신 VideoFrame을 계속 받는다. */
        function startTrackPump(track, gen) {
            if (typeof global.MediaStreamTrackProcessor !== 'function') return null;
            let reader;
            try {
                const proc = new global.MediaStreamTrackProcessor({ track });
                reader = proc.readable.getReader();
            } catch {
                return null;
            }
            (async () => {
                try {
                    while (gen === generation && state.stream) {
                        const res = await reader.read();
                        if (!res || res.done) break;
                        const vf = res.value;
                        if (gen !== generation || !state.stream) {
                            closeFrame(vf);
                            break;
                        }
                        closeFrame(state.latestFrame);
                        state.latestFrame = vf;
                    }
                } catch { /* 트랙 종료 또는 취소 */ }
            })();
            return reader;
        }

        async function grabFrame() {
            if (state.latestFrame && typeof state.latestFrame.clone === 'function') {
                try { return state.latestFrame.clone(); } catch { /* 아래로 폴백 */ }
            }
            const capture = state.imageCapture, video = state.video;
            if (capture) {
                let late = false;
                const p = capture.grabFrame();
                p.then(b => { if (late) closeFrame(b); }, () => { /* 아래 catch가 받는다 */ });
                const bmp = await Promise.race([p.catch(() => null), sleep(GRAB_TIMEOUT_MS).then(() => { late = true; return null; })]);
                if (bmp) return bmp;
            }
            const v = video;
            if (v && v.paused && typeof v.play === 'function') {
                try { v.play().catch(() => {}); } catch { /* 무시 */ }
            }
            return (v && v.videoWidth) ? v : null;
        }

        async function tick() {
            if (state.busy || !state.stream) return;
            const gen = generation;
            state.busy = true;
            let raw = null;
            try {
                raw = await grabFrame(); if (!raw || !state.stream || gen !== generation) return;
                const { w: rawW, h: rawH } = rawDims(raw);
                if (!rawW || !rawH) return;
                noteFrame(raw, rawW, rawH);
                const rect = gameRect(raw, rawW, rawH);
                if (!rect) { onStatus('게임 화면을 찾지 못했습니다 (' + rawW + '×' + rawH + ') — 16:9·21:9 화면이나 게임 창을 공유하세요', 'warn'); return; }
                state.cropped = isFullRect(rect, rawW, rawH) ? null : rect;
                const frame = state.cropped ? cropToCanvas(raw, rect.x, rect.y, rect.w, rect.h) : raw;
                await onFrame(frame, state.cropped ? frame.width : rawW, state.cropped ? frame.height : rawH, freshness());
            } catch (e) {
                console.error('[ScreenCapture]', e);
            } finally {
                closeFrame(raw);
                if (gen === generation) state.busy = false;
            }
        }

        function start() {
            if (state.stream) return Promise.resolve(true);
            if (starting) return starting;
            const gen = ++generation;
            const pending = startAttempt(gen).finally(() => { if (starting === pending) starting = null; });
            starting = pending;
            return pending;
        }

        async function startAttempt(gen) {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
                onStatus('이 브라우저/주소에서는 화면 공유를 쓸 수 없습니다 (localhost나 https로 열어주세요)', 'warn');
                return false;
            }
            let stream, video;
            try {
                stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 5, max: 10 } }, audio: false, selfBrowserSurface: 'exclude' });
                if (gen !== generation) return false;
                const track = stream.getVideoTracks()[0];
                if (!track || track.readyState === 'ended') return false;
                track.addEventListener('ended', () => { if (gen === generation) stop(); });
                video = document.createElement('video');
                video.muted = true; video.playsInline = true; video.srcObject = stream;
                pendingMedia = { stream, video };
                try { await video.play(); } catch { /* ImageCapture로 대신 받는다 */ }
                if (gen !== generation || track.readyState === 'ended') return false;
                let imageCapture = null;
                try { if ('ImageCapture' in global) imageCapture = new ImageCapture(track); } catch { /* 비디오로 대신 받는다 */ }
                Object.assign(state, {
                    stream, video, imageCapture, trackReader: null, latestFrame: null,
                    busy: false, rectKey: null, rect: null, cropped: null, sig: null, changedAt: 0
                });
                state.trackReader = startTrackPump(track, gen);
                pendingMedia = null;
                state.stopTicker = createTicker(intervalMs, tick);
                return true;
            } catch (e) {
                if (e && e.name !== 'NotAllowedError' && e.name !== 'AbortError') console.error('[ScreenCapture]', e);
                if (gen === generation) onStatus('화면 연결이 취소되었습니다', 'warn');
                return false;
            } finally {
                if (pendingMedia?.stream === stream) pendingMedia = null;
                if (stream && state.stream !== stream) {
                    stream.getTracks().forEach(t => t.stop());
                    if (video) video.srcObject = null;
                }
            }
        }

        async function grab() {
            const gen = generation;
            while (state.busy && state.stream) await sleep(5);
            if (!state.stream || gen !== generation) return null;
            state.busy = true;
            let raw = null;
            try {
                raw = await grabFrame(); if (!raw || !state.stream || gen !== generation) return null;
                const { w: rawW, h: rawH } = rawDims(raw);
                if (!rawW || !rawH) return null;
                noteFrame(raw, rawW, rawH);
                const rect = gameRect(raw, rawW, rawH);
                if (!rect) return null;
                const frame = cropToCanvas(raw, rect.x, rect.y, rect.w, rect.h);
                return Object.assign({ frame, W: frame.width, H: frame.height }, freshness());
            } finally {
                closeFrame(raw);
                if (gen === generation) state.busy = false;
            }
        }

        async function setFrameRate(fps) {
            const track = state.stream && state.stream.getVideoTracks()[0];
            if (!track || typeof track.applyConstraints !== 'function') return;
            try {
                await Promise.race([
                    track.applyConstraints({ frameRate: { ideal: fps, max: Math.max(fps, 10) } }),
                    sleep(CONSTRAINTS_TIMEOUT_MS)
                ]);
            } catch { /* 못 바꿔도 읽기는 된다 */ }
        }

        function stop() {
            if (!state.stream && !state.stopTicker && !starting) return;
            generation++;
            starting = null;
            if (pendingMedia) {
                pendingMedia.stream.getTracks().forEach(t => t.stop());
                pendingMedia.video.srcObject = null;
                pendingMedia = null;
            }
            if (state.stopTicker) state.stopTicker();
            if (state.trackReader) {
                try { state.trackReader.cancel().catch(() => {}); } catch { /* 무시 */ }
            }
            closeFrame(state.latestFrame);
            if (state.stream) state.stream.getTracks().forEach(t => t.stop());
            if (state.video) state.video.srcObject = null;
            Object.assign(state, { stream: null, video: null, imageCapture: null, trackReader: null, latestFrame: null, stopTicker: null, busy: false });
            onStop();
        }

        return { start, stop, isRunning, areaNote, grab, setFrameRate, isStale, frameAge };
    }

    global.VMH = global.VMH || {};
    global.VMH.ScreenCapture = {
        createTicker, createSession, sleep,
        findGameRect, isFullRect, fitGameArea, frameToImage,
        GAME_RATIO
    };
})(typeof window !== 'undefined' ? window : globalThis);
