/* 백그라운드 탭 스로틀링을 피하는 Web Worker 기반 타이머(createTicker · sleep).
   게임이 앞에 있고 브라우저 탭이 가려져 있어도 제시간에 깨어난다. */
(function (global) {
    'use strict';

    // Worker가 스크립트를 받은 뒤에는 Blob URL을 보관할 이유가 없다.
    function scriptWorker(src) {
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        try { return new Worker(url); }
        finally { URL.revokeObjectURL(url); }
    }

    /* setInterval은 탭이 백그라운드로 가면 1초까지 느려진다. Worker 타이머는 그대로 돈다 */
    function createTicker(ms, fn) {
        try {
            const src = 'setInterval(() => postMessage(0), ' + ms + ');';
            const w = scriptWorker(src);
            w.onmessage = fn;
            return () => w.terminate();
        } catch (e) {
            const id = setInterval(fn, ms);
            return () => clearInterval(id);
        }
    }

    /* 백그라운드에서도 제시간에 깨는 sleep — 성과 스캔·자동 방장 봇이 쓴다 */
    let sleepWorker = null, sleepSeq = 0;
    const sleepWaits = new Map();
    function sleep(ms) {
        if (sleepWorker === null) {
            try {
                const src = 'onmessage = e => setTimeout(() => postMessage(e.data.id), e.data.ms);';
                sleepWorker = scriptWorker(src);
                sleepWorker.onmessage = e => { const r = sleepWaits.get(e.data); sleepWaits.delete(e.data); if (r) r(); };
                sleepWorker.onerror = () => {
                    try { sleepWorker.terminate(); } catch { /* ignore */ }
                    sleepWorker = false;
                    const pending = Array.from(sleepWaits.values());
                    sleepWaits.clear();
                    pending.forEach(r => r());
                };
            } catch (e) { sleepWorker = false; }
        }
        if (!sleepWorker) return new Promise(r => setTimeout(r, ms));
        const id = ++sleepSeq;
        return new Promise(r => { sleepWaits.set(id, r); sleepWorker.postMessage({ id, ms: Math.max(0, ms) }); });
    }

    const WorkerTimer = { scriptWorker, createTicker, sleep };
    if (global) {
        global.VMH = global.VMH || {};
        global.VMH.WorkerTimer = WorkerTimer;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = WorkerTimer;
})(typeof window !== 'undefined' ? window : globalThis);
