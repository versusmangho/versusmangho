/* V-ARCHIVE 공용 클라이언트 및 내 최고 기록 캐시.
   성과 스캔(scan/)과 층수 측정기(floor/)가 중복 구현하던 /button·/tier·/djClass 조회와
   DJ 이름 변경 동기화를 한곳으로 모은다. */
(function (global) {
    'use strict';

    const API_BASE = 'https://v-archive.net/api/v2/archive/';
    const API_V2_BASE = 'https://v-archive.net/api/v2/';
    const API_V1_BASE = 'https://v-archive.net/api/';
    const DB_BASE = 'https://v-archive.net/db/';
    const OPT_KEY = 'scanOptionsV1';
    const BUTTONS = [4, 5, 6, 8];
    const PAT_FULL = { NM: 'NORMAL', HD: 'HARD', MX: 'MAXIMUM', SC: 'SC' };
    const PAT_SHORT = { NORMAL: 'NM', HARD: 'HD', MAXIMUM: 'MX', SC: 'SC', NM: 'NM', HD: 'HD', MX: 'MX' };
    const PAT_RANK = { NM: 0, HD: 1, MX: 2, SC: 3 };
    const NET_RETRY_MAX = 3;
    let floorsCache = null;

    const sleep = (ms) => (global.VMH?.ScreenCapture?.sleep
        ? global.VMH.ScreenCapture.sleep(ms)
        : global.VMH?.WorkerTimer?.sleep
            ? global.VMH.WorkerTimer.sleep(ms)
            : new Promise(r => setTimeout(r, ms)));

    const numOrNull = (v) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    };

    function readConfiguredDj() {
        const raw = global.VMH?.Storage
            ? global.VMH.Storage.getJson(OPT_KEY, null)
            : (() => { try { return JSON.parse(global.localStorage.getItem(OPT_KEY)); } catch { return null; } })();
        return (raw && typeof raw.dj === 'string') ? raw.dj.trim() : '';
    }

    async function fetchJson(url, init, timeoutMs) {
        if (global.VMH?.Helper?.fetchJson) return global.VMH.Helper.fetchJson(url, init, timeoutMs);
        const controller = new AbortController();
        let done = false;
        sleep(timeoutMs).then(() => { if (!done) controller.abort(); });
        try {
            const res = await fetch(url, Object.assign({}, init, { signal: controller.signal }));
            const data = await res.json().catch(() => null);
            return { res, data };
        } finally {
            done = true;
        }
    }

    async function fetchOptionalJson(url, timeoutMs = 15000) {
        try {
            const { res, data } = await fetchJson(url, { cache: 'no-store' }, timeoutMs);
            if (!res.ok || !data || data.success === false) return null;
            return data;
        } catch {
            return null;
        }
    }

    async function fetchWithRetry(url, opts = {}) {
        const timeoutMs = opts.timeoutMs || 20000;
        const maxRetries = opts.maxRetries ?? NET_RETRY_MAX;
        const shouldAbort = opts.shouldAbort || (() => false);
        const onRetry = opts.onRetry || null;
        const init = Object.assign({ mode: 'cors', cache: 'no-store' }, opts.init || {});

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            if (shouldAbort()) {
                const aborted = new Error('요청이 취소되었습니다');
                aborted.aborted = true;
                throw aborted;
            }
            let err = null, retryable = false, is429 = false;
            try {
                const { res, data } = await fetchJson(url, init, timeoutMs);
                if (res.ok && data && data.success !== false) return data;
                is429 = res.status === 429;
                retryable = is429 || res.status >= 500;
                err = new Error((data && data.message) || ('HTTP ' + res.status));
                err.status = res.status;
                if (data && data.errorCode !== undefined) err.errorCode = data.errorCode;
            } catch (e) {
                err = e;
                retryable = true;
            }
            if (!retryable || attempt === maxRetries || shouldAbort()) {
                if (shouldAbort()) {
                    const aborted = new Error('요청이 취소되었습니다');
                    aborted.aborted = true;
                    throw aborted;
                }
                throw err;
            }
            const waitMs = (is429 ? 2500 : 1500) * Math.pow(2, attempt);
            if (onRetry) onRetry(attempt + 1, waitMs, is429);
            await sleep(waitMs);
        }
        throw new Error('요청에 실패했습니다');
    }

    async function fetchUserButtonRecords(dj, button, opts = {}) {
        const encDj = encodeURIComponent(String(dj || '').trim());
        const data = await fetchWithRetry(API_BASE + encDj + '/button/' + Number(button), opts);
        if (!Array.isArray(data.records)) throw new Error('서버 기록 형식을 확인할 수 없습니다');
        return data;
    }

    async function fetchUserTier(dj, button, opts = {}) {
        const encDj = encodeURIComponent(String(dj || '').trim());
        try {
            return await fetchWithRetry(API_BASE + encDj + '/tier/' + Number(button), Object.assign({ maxRetries: 2 }, opts));
        } catch (e) {
            if (e && (e.status === 404 || e.errorCode === 111)) return null;
            throw e;
        }
    }

    async function fetchFloors(opts = {}) {
        if (floorsCache && !opts.force) return floorsCache;
        const data = await fetchWithRetry(DB_BASE + 'floors.json', Object.assign({ timeoutMs: 12000, maxRetries: 2 }, opts));
        if (!Array.isArray(data)) throw new Error('층수 목록 형식이 올바르지 않습니다');
        floorsCache = data
            .filter(it => it && Number.isFinite(Number(it.floor)) && it.floorName)
            .map(it => ({ floor: Number(it.floor), floorName: String(it.floorName) }))
            .sort((a, b) => a.floor - b.floor);
        return floorsCache;
    }

    async function fetchRecentUsers(button, opts = {}) {
        const data = await fetchWithRetry(API_V1_BASE + 'recentUsers?button=' + Number(button), opts);
        if (!Array.isArray(data.userList)) throw new Error('최근 활동 유저 목록 형식이 올바르지 않습니다');
        return data;
    }

    async function fetchRecentUserRecords(userKey, button, opts = {}) {
        const encKey = encodeURIComponent(String(userKey || ''));
        const data = await fetchWithRetry(API_V2_BASE + 'recentUsers/' + encKey + '/button/' + Number(button), opts);
        if (!Array.isArray(data.records)) throw new Error('표본 유저 기록 형식이 올바르지 않습니다');
        return data;
    }

    async function fetchTierPatternStats(button, title, pattern, opts = {}) {
        const pat = PAT_SHORT[String(pattern || '').toUpperCase()] || String(pattern || '').toUpperCase();
        const url = `${API_V2_BASE}recentUsers/tier-pattern?button=${Number(button)}&title=${Number(title)}&pattern=${encodeURIComponent(pat)}`;
        return await fetchWithRetry(url, Object.assign({ timeoutMs: 25000, maxRetries: 2 }, opts));
    }

    /* DJ의 버튼별 기록·TOP50·티어·DJ클래스 스냅샷을 조회한다.
       shouldAbort()가 참이면 다음 버튼 요청을 중단하고 null을 반환한다. */
    async function fetchSnapshot(dj, opts = {}) {
        const buttons = opts.buttons || BUTTONS;
        const onRetry = opts.onRetry || null;
        const shouldAbort = opts.shouldAbort || (() => false);
        const records = new Map();
        const top50 = new Map();
        const summary = {};
        const encDj = encodeURIComponent(dj);
        for (const b of buttons) {
            if (shouldAbort()) return null;
            let data = null, tierData = null, djData = null;
            for (let attempt = 0; attempt <= NET_RETRY_MAX; attempt++) {
                let err = null, retryable = false, is429 = false;
                try {
                    const [recRes, tData, dData] = await Promise.all([
                        fetchJson(API_BASE + encDj + '/button/' + b, { cache: 'no-store' }, 20000),
                        fetchOptionalJson(API_BASE + encDj + '/tier/' + b, 15000),
                        fetchOptionalJson(API_BASE + encDj + '/djClass/' + b, 15000)
                    ]);
                    const { res, data: recData } = recRes;
                    if (res.ok && recData && recData.success !== false) {
                        if (!Array.isArray(recData.records)) throw new Error('서버 기록 형식을 확인할 수 없습니다');
                        data = recData; tierData = tData; djData = dData;
                        break;
                    }
                    is429 = res.status === 429;
                    retryable = is429 || res.status >= 500;
                    err = new Error((recData && recData.message) || ('HTTP ' + res.status));
                } catch (e) {
                    err = e;
                    retryable = e.message !== '서버 기록 형식을 확인할 수 없습니다';
                }
                if (!retryable || attempt === NET_RETRY_MAX || shouldAbort()) throw err;
                const waitMs = (is429 ? 3000 : 2000) * Math.pow(2, attempt);
                if (onRetry) onRetry(attempt + 1, waitMs);
                await sleep(waitMs);
            }
            const rated = [];
            data.records.forEach(r => {
                const p = PAT_SHORT[String(r.pattern).toUpperCase()];
                if (!p) return;
                const rate = Number(r.score);
                if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error('서버 정확도 형식이 올바르지 않습니다');
                const max = r.maxCombo === true || r.maxCombo === 1 || r.maxCombo === '1';
                const rating = numOrNull(r.rating);
                const djpower = numOrNull(r.djpower);
                const key = r.title + '|' + b + '|' + p;
                records.set(key, { rate, max, rating, djpower, newTab: !!r.newTab });
                if (rating !== null && rating > 0) rated.push({ key, rating, rate, max, title: Number(r.title) || 0 });
            });
            rated.sort((a, b2) => (b2.rating - a.rating) || (b2.rate - a.rate) || (Number(b2.max) - Number(a.max)) || (a.title - b2.title));
            rated.slice(0, 50).forEach((item, idx) => { top50.set(item.key, idx + 1); });
            summary[b] = {
                tier: tierData ? {
                    top50sum: numOrNull(tierData.top50sum),
                    tierPoint: numOrNull(tierData.tierPoint),
                    tierName: tierData.tier && tierData.tier.name ? String(tierData.tier.name) : ''
                } : null,
                djClass: djData ? {
                    djPowerSum: numOrNull(djData.djPowerSum),
                    djPowerConversion: numOrNull(djData.djPowerConversion),
                    djClass: djData.djClass ? String(djData.djClass) : ''
                } : null
            };
        }
        return { records, top50, summary };
    }

    /* ── 내 최고 기록 캐시 (층수 측정기·팝업 표시용) ───────────────── */
    let myRecords = new Map();
    let myDj = '';
    let loadGen = 0;
    const recordListeners = [];

    function emitRecordsChange() {
        recordListeners.forEach(cb => { try { cb(); } catch (e) { console.error('[VArchive]', e); } });
    }

    function getMyRecord(titleId, btn, diff) {
        if (!btn || !diff || !myRecords.size) return null;
        return myRecords.get(`${parseInt(titleId)}|${btn}|${diff}`) || null;
    }

    async function loadMyRecords(force = false) {
        const dj = readConfiguredDj();
        if (!dj) {
            if (myRecords.size || myDj) {
                myRecords = new Map();
                myDj = '';
                emitRecordsChange();
            }
            return;
        }
        if (!force && dj === myDj && myRecords.size > 0) return;
        const gen = ++loadGen;
        const encDj = encodeURIComponent(dj);
        const results = await Promise.allSettled(BUTTONS.map(async b => {
            const { res, data } = await fetchJson(API_BASE + encDj + '/button/' + b, { mode: 'cors', cache: 'no-store' }, 8000);
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return { b, d: data };
        }));
        if (gen !== loadGen || readConfiguredDj() !== dj) return;
        const next = new Map();
        let okCount = 0;
        for (const r of results) {
            if (r.status !== 'fulfilled' || !r.value?.d || r.value.d.success === false || !Array.isArray(r.value.d.records)) continue;
            okCount++;
            const { b, d } = r.value;
            d.records.forEach(rec => {
                const pat = PAT_SHORT[String(rec.pattern || '').toUpperCase()];
                const score = Number(rec.score);
                if (!pat || !Number.isFinite(score) || score < 0 || score > 100) return;
                const maxCombo = rec.maxCombo === true || rec.maxCombo === 1 || rec.maxCombo === '1';
                next.set(`${rec.title}|${b}B|${pat}`, { score, maxCombo });
            });
        }
        if (okCount === 0 && dj === myDj && myRecords.size > 0) return;
        myRecords = next;
        myDj = dj;
        emitRecordsChange();
    }

    function notifyUpdated() {
        loadMyRecords(true);
        try { global.dispatchEvent?.(new CustomEvent('vmh:varchive-updated')); } catch { /* ignore */ }
    }

    if (typeof global.addEventListener === 'function') {
        global.addEventListener('storage', (e) => {
            if (e && e.key === OPT_KEY) loadMyRecords(true);
        });
    }

    const VArchive = {
        API_BASE, API_V2_BASE, API_V1_BASE, DB_BASE,
        OPT_KEY, BUTTONS, PAT_FULL, PAT_SHORT, PAT_RANK, NET_RETRY_MAX,
        numOrNull, readConfiguredDj, fetchJson, fetchOptionalJson, fetchWithRetry,
        fetchSnapshot, fetchUserButtonRecords, fetchUserTier, fetchFloors,
        fetchRecentUsers, fetchRecentUserRecords, fetchTierPatternStats,
        loadMyRecords, getMyRecord, notifyUpdated,
        onRecordsChange: (cb) => { if (typeof cb === 'function') recordListeners.push(cb); }
    };

    global.VMH = global.VMH || {};
    global.VMH.VArchive = VArchive;
})(typeof window !== 'undefined' ? window : globalThis);
