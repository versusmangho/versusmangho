/* 성과 스캔 상태·옵션·계정·비교 데이터 저장소 (VMH.ScanStore).
   실행 단계는 단일 상태기계(phase)로 관리해 스캔·이미지 읽기·서버 비교·업로드가 겹치지 않게 막고,
   기존 테스트·외부 모듈과 호환되도록 boolean 게터/세터도 함께 제공한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Reader = global.VMH.ScanReader;
    const ScanStats = global.VMH.ScanStats;
    const Helper = global.VMH.Helper;
    const Storage = global.VMH.Storage;

    const OPT_KEY = 'scanOptionsV1';
    const ACCOUNT_KEY = 'scanAccountV1';
    const DIFF_COL_OPTIONS = [
        { key: 'old', label: '이전 기록' },
        { key: 'delta', label: '갱신폭' },
        { key: 'top', label: 'TOP50' },
        { key: 'rating', label: '티어포인트' },
        { key: 'djpower', label: 'DJ파워' },
        { key: 'result', label: '결과' }
    ];
    const DEFAULT_COLS = { old: true, delta: true, top: true, rating: true, djpower: true, result: true };
    const OPT_DEFAULT = { dj: '', delay: 60, hold: 40, autoUpload: false, cols: DEFAULT_COLS };

    const COUNTDOWN_S = 5;
    const SCAN_FPS = 60;              // 스캔하는 동안만 공유 프레임률을 올린다 (평소 5)
    const IDLE_FPS = 5;
    const DELAY_MIN = 60;             // 곡 넘긴 뒤 기다림의 하한 — 더 줄이면 앞 곡이 읽힌다
    const READ_TRIES = 8;             // 못 읽은 프레임이면 다시 받아 보는 횟수
    const RETRY_GAP_MS = 50;          // 그 간격
    const LAG_WAIT_MS = 1500;         // ↓ 뒤에도 같은 곡이면 이만큼 더 지켜본다
    const END_SAME = 2;               // 그러고도 같은 곡이 이만큼 이어지면 목록 끝
    const UPLOAD_GAP_MS = 150;        // 업로드 사이 간격 (한꺼번에 많이 보내면 V-ARCHIVE가 끊는다)
    const SCAN_RETRY_MAX = 2;         // 스캔 중 일시적 화면 읽기·도우미 응답 실패 재시도 횟수
    const SCAN_RETRY_WAIT_MS = 500;   // 스캔 재시도 전 기다림
    const NET_RETRY_MAX = 3;          // 서버 비교·업로드 일시적 오류(연결 끊김·429·5xx) 재시도 횟수

    const PAT_FULL = { NM: 'NORMAL', HD: 'HARD', MX: 'MAXIMUM', SC: 'SC' };
    const PAT_SHORT = { NORMAL: 'NM', HARD: 'HD', MAXIMUM: 'MX', SC: 'SC', NM: 'NM', HD: 'HD', MX: 'MX' };
    const PAT_RANK = { NM: 0, HD: 1, MX: 2, SC: 3 };

    const DIFF_SORT_OPTIONS = [
        { key: 'default', label: '스캔 순', dir: 'asc' },
        { key: 'name', label: '곡 이름', dir: 'asc' },
        { key: 'button', label: '버튼', dir: 'asc' },
        { key: 'pattern', label: '난이도', dir: 'asc' },
        { key: 'level', label: '레벨', dir: 'desc' },
        { key: 'old', label: '서버 기록', dir: 'desc' },
        { key: 'rate', label: '읽은 기록', dir: 'desc' },
        { key: 'delta', label: '기록 갱신폭', dir: 'desc' },
        { key: 'top', label: 'TOP 순위', dir: 'asc' },
        { key: 'rating', label: '티어포인트', dir: 'desc' },
        { key: 'djpower', label: 'DJ파워', dir: 'desc' },
        { key: 'result', label: '결과', dir: 'desc' }
    ];
    const DIFF_FLAG_OPTIONS = [
        { key: 'top', label: 'TOP50' },
        { key: 'max', label: 'MAX' },
        { key: 'new', label: 'NEW' }
    ];

    function storageGet(key) {
        if (Storage) return Storage.getItem(key);
        try { return global.localStorage.getItem(key); } catch { return null; }
    }
    function storageSet(key, val) {
        if (Storage) { Storage.setItem(key, val); return; }
        try { global.localStorage.setItem(key, val); } catch { /* 이번 세션에만 */ }
    }
    function storageRemove(key) {
        if (Storage) { Storage.removeItem(key); return; }
        try { global.localStorage.removeItem(key); } catch { /* 이번 세션에만 */ }
    }

    function loadOpts() {
        try {
            const raw = storageGet(OPT_KEY);
            const o = Object.assign({}, OPT_DEFAULT, JSON.parse(raw || '{}'));
            // 예전 기본값이 저장된 것 — 한 번만 새 기본값으로 올린다
            if (!o.delayV && (o.delay === 300 || o.delay === 100 || o.delay === 25)) o.delay = OPT_DEFAULT.delay;
            o.delayV = 2;
            const delay = Number(o.delay), hold = Number(o.hold);
            o.delay = Number.isFinite(delay) ? Math.min(3000, Math.max(DELAY_MIN, Math.round(delay))) : OPT_DEFAULT.delay;
            o.hold = Number.isFinite(hold) ? Math.min(500, Math.max(10, Math.round(hold))) : OPT_DEFAULT.hold;
            o.dj = typeof o.dj === 'string' ? o.dj.trim() : '';
            o.autoUpload = !!o.autoUpload;
            const rawCols = o.cols && typeof o.cols === 'object' ? o.cols : {};
            o.cols = {};
            DIFF_COL_OPTIONS.forEach(c => { o.cols[c.key] = rawCols[c.key] !== undefined ? !!rawCols[c.key] : true; });
            o.statSections = ScanStats ? ScanStats.normalizeSections(o.statSections) : {};
            return o;
        } catch {
            return Object.assign({}, OPT_DEFAULT, {
                cols: Object.assign({}, DEFAULT_COLS),
                statSections: ScanStats ? ScanStats.normalizeSections(null) : {}
            });
        }
    }

    const opts = loadOpts();
    const showCol = (key) => !opts.cols || opts.cols[key] !== false;
    function saveOpts() { storageSet(OPT_KEY, JSON.stringify(opts)); }
    const clampInt = (v, lo, hi, def) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
    };

    const state = {
        items: [],
        seq: 0,
        phase: 'idle',        // 'idle' | 'scanning' | 'reading' | 'comparing' | 'uploading'
        stopAsked: false,
        uploadStopAsked: false,
        get running() { return this.phase === 'scanning'; },
        set running(v) { if (v) this.phase = 'scanning'; else if (this.phase === 'scanning') this.phase = 'idle'; },
        get readingImages() { return this.phase === 'reading'; },
        set readingImages(v) { if (v) this.phase = 'reading'; else if (this.phase === 'reading') this.phase = 'idle'; },
        get comparing() { return this.phase === 'comparing'; },
        set comparing(v) { if (v) this.phase = 'comparing'; else if (this.phase === 'comparing') this.phase = 'idle'; },
        get uploading() { return this.phase === 'uploading'; },
        set uploading(v) { if (v) this.phase = 'uploading'; else if (this.phase === 'uploading') this.phase = 'idle'; },
        get helper() { return Helper ? Helper.state.helper : null; },
        set helper(v) { if (Helper) Helper.state.helper = v; },
        get helperChecked() { return Helper ? Helper.state.helperChecked : false; },
        set helperChecked(v) { if (Helper) Helper.state.helperChecked = v; },
        get launching() { return Helper ? Helper.state.launching : false; },
        set launching(v) { if (Helper) Helper.state.launching = v; },
        get launchFailed() { return Helper ? Helper.state.launchFailed : false; },
        set launchFailed(v) { if (Helper) Helper.state.launchFailed = v; },
        server: null,         // 'id|button|pattern' → { rate, max, rating, djpower }
        serverDj: '',
        before: null,         // { top50: Map, summary: { [btn]: { tier, djClass } } }
        after: null,          // { records: Map, top50: Map, summary: { [btn]: { tier, djClass } } }
        afterLoading: false,
        skip: new Set(),
        results: new Map(),   // 계정·칸·정확도·MAX → 업로드 결과 { ok, text }
        account: null,        // { userNo, token }
        diffSort: { key: 'default', dir: 'asc' },
        diffFilter: { buttons: new Set(), patterns: new Set(), flags: new Set() },
        showStats: false,
        exporting: false,
        exportMsg: '',
        exportTone: ''
    };

    const isBusy = () => state.phase !== 'idle';
    function setPhase(next) { state.phase = next; }

    // ── 계정 파싱 및 저장 ─────────────────
    function parseAccount(text) {
        const m = String(text || '').split(/\r?\n/)[0].trim().match(
            /^(\d+)\s+([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})$/
        );
        const userNo = m ? Number(m[1]) : 0;
        return Number.isSafeInteger(userNo) && userNo > 0 ? { userNo, token: m[2] } : null;
    }
    function loadRememberedAccount() { return storageGet(ACCOUNT_KEY); }
    function persistAccount(remember) {
        if (remember && state.account) storageSet(ACCOUNT_KEY, state.account.userNo + ' ' + state.account.token);
        else storageRemove(ACCOUNT_KEY);
    }

    // ── 공용 곡 DB 브릿지 (VMH.SongDB 직접 참조, 단독 테스트 폴백 포함) ─────────────────
    function songMap() {
        return (global.VMH.SongDB && global.VMH.SongDB.songs) || global.songDatabase || {};
    }
    function songOf(id) {
        const m = songMap();
        return m[id] || null;
    }
    function jackets() {
        return (global.VMH.SongDB && global.VMH.SongDB.sigTable) || global.sigTable || [];
    }
    function dbReady() {
        if (global.VMH.SongDB) return global.VMH.SongDB.isReady();
        return jackets().length > 0 && Object.keys(songMap()).length > 0;
    }
    function jacketUrl(id) {
        const s = songOf(id);
        if (global.VMH.SongDB) return global.VMH.SongDB.jacketUrl(id, !!(s && s.fromLope));
        return (global.VA_IMG_BASE || 'https://v-archive.net/s3/images/jackets/') + id + '.jpg';
    }

    // 제목이 같은 곡이 둘 이상이면 업로드 때 작곡가를 같이 보내야 V-ARCHIVE가 가린다
    let dupNameCache = { len: -1, set: new Set() };
    function isDupName(name) {
        const vals = Object.values(songMap());
        if (vals.length !== dupNameCache.len) {
            const counts = new Map(), dups = new Set();
            for (const s of vals) {
                const n = (counts.get(s.name) || 0) + 1;
                counts.set(s.name, n);
                if (n === 2) dups.add(s.name);
            }
            dupNameCache = { len: vals.length, set: dups };
        }
        return dupNameCache.set.has(name);
    }

    // ── 읽은 곡 관리 ─────────────────
    const cellKey = (id, c) => id + '|' + c.button + '|' + c.pattern;
    const cellKeyOf = (item, c) => cellKey(item.id, c);

    function itemReasons(item) {
        const out = [];
        if (!songOf(item.id)) out.push('곡 정보 없음');
        if (!item.sure) out.push('곡 확인 필요');
        if (item.dup) out.push('같은 곡이 두 번 읽힘');
        item.cells.forEach(c => { if (c.flags.length) out.push(c.button + 'B ' + c.pattern + ' ' + c.flags.join('·')); });
        return out;
    }
    // 한 칸을 고쳤다고 다른 칸의 숫자·MAX나 자켓까지 확인된 것은 아니다.
    const needsCheck = (item) => !item.checked && itemReasons(item).length > 0;

    function tableBlobUrl(canvas) {
        const c = document.createElement('canvas');
        c.width = Math.round(canvas.width * 0.75);
        c.height = Math.round(canvas.height * 0.75);
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, c.width, c.height);
        return new Promise(r => c.toBlob(b => r(b ? URL.createObjectURL(b) : ''), 'image/jpeg', 0.8));
    }

    // 결과: 'added' | 'same'(이미 같은 값으로 있음)
    function addReading(r) {
        const sameId = state.items.filter(it => it.id === r.id);
        if (sameId.some(it => it.key === r.key)) return 'same';
        const item = {
            seq: ++state.seq, id: r.id, key: r.key, sure: r.sure, jd: r.jacket.d, jratio: r.jacket.ratio,
            thumb: r.jacket.thumb.toDataURL('image/png'), table: '',
            cells: r.cells.map(c => ({ button: c.button, pattern: c.pattern, score: c.score, rate: c.rate, max: c.max, flags: c.flags.slice() })),
            include: false, checked: false, edited: false, dup: false
        };
        if (sameId.length) { item.dup = true; sameId.forEach(it => { it.dup = true; it.checked = false; it.include = false; }); }
        item.include = !needsCheck(item);
        state.items.push(item);
        // JPEG로 굳히는 데 곡당 시간이 걸리므로 뒤에서 만들고, 펼쳐 둔 줄이 있으면 그때 채운다
        tableBlobUrl(r.table).then(url => {
            if (!state.items.includes(item)) { if (url) URL.revokeObjectURL(url); return; }
            item.table = url;
            const img = document.querySelector('.scan-item[data-seq="' + item.seq + '"] .scan-table-img');
            if (img) img.src = url;
        });
        return 'added';
    }

    function clearItems() {
        state.items.forEach(it => { if (it.table) URL.revokeObjectURL(it.table); });
        state.items = [];
        state.results.clear();
        state.skip.clear();
        state.after = null;
        resetDiffFilter();
        state.exportMsg = '';
        state.exportTone = '';
    }

    // ── 비교·정렬·필터·지표 계산 ─────────────────
    function diffRows() {
        const up = [], lower = [];
        const candidates = new Map(), conflicts = new Set();
        if (!state.server || state.serverDj !== opts.dj) return { up, lower, conflicts };
        state.items.filter(it => it.include && !needsCheck(it) && songOf(it.id)).forEach(item => {
            item.cells.forEach(c => {
                if (!Number.isInteger(c.score) || c.score < 0 || c.score > 1000000 || !Number.isFinite(c.rate)) return;
                const key = cellKeyOf(item, c), old = state.server.get(key);
                const max = c.max || c.rate >= 100;
                const row = { key, item, cell: c, rate: c.rate, max, old };
                const prev = candidates.get(key);
                if (prev && (prev.rate !== row.rate || prev.max !== row.max)) conflicts.add(key);
                else if (!prev) candidates.set(key, row);
            });
        });
        // 같은 칸의 상충하는 두 판독을 임의로 고르지 않는다.
        for (const row of candidates.values()) {
            if (conflicts.has(row.key)) continue;
            const old = row.old;
            if (!old || row.rate > old.rate + 1e-6 || (Math.abs(row.rate - old.rate) < 1e-6 && row.max && !old.max)) up.push(row);
            else if (row.rate < old.rate - 1e-6 || (!row.max && old.max && Math.abs(row.rate - old.rate) < 1e-6)) lower.push(row);
        }
        return { up, lower, conflicts };
    }

    const resultKey = (row, account = state.account) => account ? account.userNo + '|' + row.key + '|' + row.rate + '|' + (row.max ? 1 : 0) : null;
    const resultOf = (row) => state.results.get(resultKey(row));
    const pickedRows = (up) => up.filter(r => !state.skip.has(r.key) && !(resultOf(r) || {}).ok);

    function afterRecOf(row) {
        return (state.after && state.after.records.get(row.key)) || null;
    }
    function rowTopRank(row) {
        const b = row.cell.button;
        if (state.after && state.after.summary[b]) return state.after.top50.get(row.key) || null;
        if (state.before) return state.before.top50.get(row.key) || null;
        return null;
    }
    function rowMetric(row, field) {
        const after = afterRecOf(row);
        const av = after && after[field] !== null && after[field] !== undefined ? after[field] : null;
        const bv = row.old && row.old[field] !== null && row.old[field] !== undefined ? row.old[field] : null;
        const val = av !== null ? av : bv;
        const delta = av !== null ? (bv !== null ? av - bv : (!row.old ? av : null)) : null;
        return { val, before: bv, after: av, delta };
    }
    function patternMeta(row) {
        const s = songOf(row.item.id);
        const p = s && s.patterns && s.patterns[row.cell.button + 'B'] && s.patterns[row.cell.button + 'B'][row.cell.pattern];
        const level = p && Number.isFinite(Number(p.level)) ? Number(p.level) : null;
        const floor = p && Number.isFinite(Number(p.floor)) ? Number(p.floor) : null;
        return { level, floor };
    }
    function rowDeltaValue(row) {
        if (!row.old) return 1000 + row.rate;
        return (row.rate - row.old.rate) + (row.max && !row.old.max ? 1e-4 : 0);
    }
    function resultRank(row) {
        const res = resultOf(row);
        if (!res) return 0;
        if (!res.ok) return 3;
        return res.text === '갱신됨' ? 2 : 1;
    }
    function cmpSeq(a, b) {
        return (a.item.seq - b.item.seq)
            || (a.cell.button - b.cell.button)
            || ((PAT_RANK[a.cell.pattern] ?? 9) - (PAT_RANK[b.cell.pattern] ?? 9));
    }
    function sortDiffRows(rows) {
        const { key, dir } = state.diffSort;
        const sign = dir === 'desc' ? -1 : 1;
        return rows.slice().sort((a, b) => {
            let d = 0;
            if (key === 'name') {
                const sa = songOf(a.item.id), sb = songOf(b.item.id);
                const na = (sa?.name || ''), nb = (sb?.name || '');
                d = na.localeCompare(nb, 'ko', { sensitivity: 'base' })
                    || (sa?.composer || '').localeCompare(sb?.composer || '', 'ko', { sensitivity: 'base' });
            } else if (key === 'button') {
                d = a.cell.button - b.cell.button;
            } else if (key === 'pattern') {
                d = (PAT_RANK[a.cell.pattern] ?? 9) - (PAT_RANK[b.cell.pattern] ?? 9);
                if (!d) {
                    const la = patternMeta(a).level, lb = patternMeta(b).level;
                    if (la !== null && lb !== null) d = la - lb;
                }
            } else if (key === 'level') {
                const la = patternMeta(a).level, lb = patternMeta(b).level;
                if (la === null && lb === null) d = 0;
                else if (la === null) return 1;
                else if (lb === null) return -1;
                else d = (la - lb) || ((PAT_RANK[a.cell.pattern] ?? 9) - (PAT_RANK[b.cell.pattern] ?? 9));
            } else if (key === 'old') {
                const oa = a.old ? a.old.rate + (a.old.max ? 1e-4 : 0) : -1;
                const ob = b.old ? b.old.rate + (b.old.max ? 1e-4 : 0) : -1;
                d = oa - ob;
            } else if (key === 'rate') {
                d = (a.rate + (a.max ? 1e-4 : 0)) - (b.rate + (b.max ? 1e-4 : 0));
            } else if (key === 'delta') {
                d = rowDeltaValue(a) - rowDeltaValue(b);
            } else if (key === 'top') {
                const ta = rowTopRank(a), tb = rowTopRank(b);
                if (ta === null && tb === null) d = 0;
                else if (ta === null) return 1;
                else if (tb === null) return -1;
                else d = ta - tb;
            } else if (key === 'rating' || key === 'djpower') {
                const va = rowMetric(a, key).val, vb = rowMetric(b, key).val;
                if (va === null && vb === null) d = 0;
                else if (va === null) return 1;
                else if (vb === null) return -1;
                else d = va - vb;
            } else if (key === 'result') {
                d = resultRank(a) - resultRank(b);
            } else {
                d = cmpSeq(a, b);
            }
            return (d * sign) || cmpSeq(a, b);
        });
    }

    function hasDiffFilter() {
        const f = state.diffFilter;
        return f.buttons.size > 0 || f.patterns.size > 0 || f.flags.size > 0;
    }
    function resetDiffFilter() {
        state.diffFilter.buttons.clear();
        state.diffFilter.patterns.clear();
        state.diffFilter.flags.clear();
    }
    function filterDiffRows(rows) {
        if (!hasDiffFilter()) return rows;
        const { buttons, patterns, flags } = state.diffFilter;
        return rows.filter(r => {
            if (buttons.size && !buttons.has(r.cell.button)) return false;
            if (patterns.size && !patterns.has(r.cell.pattern)) return false;
            if (flags.has('top') && rowTopRank(r) === null) return false;
            if (flags.has('max') && !r.max) return false;
            if (flags.has('new') && r.old) return false;
            return true;
        });
    }
    function diffFilterSummaryText() {
        const f = state.diffFilter;
        const parts = [];
        const buttons = Reader ? Reader.BUTTONS : [4, 5, 6, 8];
        const patterns = Reader ? Reader.PATTERNS : ['NM', 'HD', 'MX', 'SC'];
        if (f.buttons.size) parts.push(buttons.filter(b => f.buttons.has(b)).map(b => b + 'B').join('·'));
        if (f.patterns.size) parts.push(patterns.filter(p => f.patterns.has(p)).join('·'));
        if (f.flags.size) parts.push(DIFF_FLAG_OPTIONS.filter(o => f.flags.has(o.key)).map(o => o.label).join('·'));
        return parts.join(' / ');
    }
    function summaryButtonsFor(rows) {
        const fromRows = [];
        rows.forEach(r => { if (!fromRows.includes(r.cell.button)) fromRows.push(r.cell.button); });
        if (fromRows.length) return fromRows.sort((a, b) => a - b);
        if (!state.before) return [];
        const buttons = Reader ? Reader.BUTTONS : [4, 5, 6, 8];
        return buttons.filter(b => {
            const s = state.before.summary[b];
            return s && (s.tier || s.djClass);
        });
    }

    function hasUnsavedReadings() {
        if (isBusy()) return true;
        if (!state.items.length) return false;
        if (!state.server || state.serverDj !== opts.dj || state.items.some(needsCheck)) return true;
        const { up, conflicts } = diffRows();
        return conflicts.size > 0 || up.some(row => !(resultOf(row) || {}).ok);
    }

    global.VMH.ScanStore = {
        OPT_KEY, ACCOUNT_KEY, DIFF_COL_OPTIONS, DEFAULT_COLS, OPT_DEFAULT,
        DIFF_SORT_OPTIONS, DIFF_FLAG_OPTIONS, PAT_FULL, PAT_SHORT, PAT_RANK,
        COUNTDOWN_S, SCAN_FPS, IDLE_FPS, DELAY_MIN, READ_TRIES, RETRY_GAP_MS,
        LAG_WAIT_MS, END_SAME, UPLOAD_GAP_MS, SCAN_RETRY_MAX, SCAN_RETRY_WAIT_MS, NET_RETRY_MAX,
        opts, state,
        isBusy, setPhase, showCol, saveOpts, clampInt,
        parseAccount, loadRememberedAccount, persistAccount,
        songMap, songOf, jackets, dbReady, jacketUrl, isDupName,
        cellKey, cellKeyOf, itemReasons, needsCheck, tableBlobUrl, addReading, clearItems,
        diffRows, pickedRows, resultKey, resultOf, afterRecOf, rowTopRank, rowMetric,
        patternMeta, rowDeltaValue, resultRank, cmpSeq, sortDiffRows,
        hasDiffFilter, resetDiffFilter, filterDiffRows, diffFilterSummaryText, summaryButtonsFor,
        hasUnsavedReadings
    };
})(typeof window !== 'undefined' ? window : globalThis);
