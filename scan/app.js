/* 성과 스캔 탭 — 스캔 루프, 검토 목록, 서버 기록 비교, 업로드.
   읽기 자체는 scan/reader.js. 곡 넘기기(↓)와 업로드는 helper.py(/helper/*)가 한다 — start.bat로 연 페이지는 같은 주소, 웹은 vmh-helper.exe(127.0.0.1:8777).

   스캔 루프: 시작 → 5초 기다림(그 사이 사용자가 게임 창 클릭) → 지금 곡 읽기 → [↓ → 기다림 → 읽기]를 반복.
     - 키는 helper가 맨 앞 창이 DJMAX일 때만 누른다. 그래서 사용자가 브라우저를 클릭하면 다음 키에서 멈춘다.
     - 검증 읽기는 없다: ↓를 누르고 opts.delay(기본 60ms)만 기다렸다가 프레임 한 장을 바로 읽는다.
       못 읽은 프레임(화면이 아님)만 조금 뒤 다시 받아 본다.
     - ↓ 뒤에도 같은 곡이면 바로 끝으로 보지 않고 좀 더 기다린다 (렉). 그래도 같은 곡이 두 번이면 목록 끝.
       맨 끝에서 ↓가 첫 곡으로 돌아가는 경우도 있어서, 이번 스캔의 첫 곡이 다시 나와도 끝이다.
     - 게임이 앞에 있는 동안 이 탭은 가려져 setTimeout이 1초 넘게 늘어진다 — 기다림은 전부 워커 타이머(ScreenCapture.sleep). */
(function (global) {
    'use strict';

    const Reader = global.VMH.ScanReader;
    const ScanStats = global.VMH.ScanStats;
    const Hub = global.VMH.CaptureHub;
    const sleep = global.VMH.ScreenCapture.sleep;
    const esc = global.VMH.escapeHtml;
    const $ = (id) => document.getElementById(id);

    const OPT_KEY = 'scanOptionsV1';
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
    const SCAN_FPS = 60;              // 스캔하는 동안만 공유 프레임률을 올린다 (평소 5) — 기다림 뒤에 받는 프레임이 ↓ 뒤 화면이도록
    const IDLE_FPS = 5;
    const DELAY_MIN = 60;             // 곡 넘긴 뒤 기다림의 하한 — 기본값과 같다. 더 줄이면 앞 곡이 읽힌다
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

    const opts = loadOpts();
    const state = {
        items: [],            // 읽은 곡 (아래 addReading 참고)
        seq: 0,
        running: false, stopAsked: false, readingImages: false, comparing: false,
        helper: null,         // /helper/status 결과, 없으면 null
        helperChecked: false, // 한 번이라도 확인했는지 (웹에서는 이 탭을 열 때 처음 확인한다)
        launching: false,     // vmh://로 도우미를 켜고 뜨기를 기다리는 중
        launchFailed: false,  // 켜 봤는데 안 떴다 (= 아직 한 번도 실행한 적이 없을 가능성)
        server: null,         // 'id|button|pattern' → { rate, max, rating, djpower } (업로드 전 서버 기록)
        serverDj: '',
        before: null,         // { top50: Map, summary: { [btn]: { tier, djClass } } } (업로드 전 스냅샷)
        after: null,          // { records: Map, top50: Map, summary: { [btn]: { tier, djClass } } } (업로드 후 스냅샷)
        afterLoading: false,
        skip: new Set(),      // 올릴 목록에서 사용자가 체크를 뺀 칸
        results: new Map(),   // 계정·칸·정확도·MAX → 업로드 결과 { ok, text }
        account: null,        // { userNo, token } — 옵션 탭에서 고른다 (기억해 두기를 켰을 때만 LocalStorage)
        uploading: false,
        uploadStopAsked: false,
        diffSort: { key: 'default', dir: 'asc' },
        diffFilter: { buttons: new Set(), patterns: new Set(), flags: new Set() },
        showStats: false,
        exporting: false,
        exportMsg: '',
        exportTone: ''
    };

    // ── 옵션 ─────────────────
    function loadOpts() {
        try {
            const o = Object.assign({}, OPT_DEFAULT, JSON.parse(localStorage.getItem(OPT_KEY) || '{}'));
            if (!o.delayV && (o.delay === 300 || o.delay === 100 || o.delay === 25)) o.delay = OPT_DEFAULT.delay;   // 예전 기본값이 저장된 것 — 한 번만 새 기본값으로 올린다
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
        }
        catch {
            return Object.assign({}, OPT_DEFAULT, {
                cols: Object.assign({}, DEFAULT_COLS),
                statSections: ScanStats ? ScanStats.normalizeSections(null) : {}
            });
        }
    }
    const showCol = (key) => !opts.cols || opts.cols[key] !== false;
    function saveOpts() { try { localStorage.setItem(OPT_KEY, JSON.stringify(opts)); } catch { /* 이번 세션에만 */ } }
    const clampInt = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };

    function bindOptions() {
        const dj = $('scan-dj-input'), delay = $('scan-delay-input'), hold = $('scan-hold-input'), autoUpload = $('scan-auto-upload');
        dj.value = opts.dj; delay.value = opts.delay; hold.value = opts.hold;
        if (autoUpload) {
            autoUpload.checked = opts.autoUpload;
            autoUpload.addEventListener('change', () => { opts.autoUpload = autoUpload.checked; saveOpts(); renderProgress(); });
        }
        dj.addEventListener('change', () => { opts.dj = dj.value.trim(); dj.value = opts.dj; saveOpts(); });
        delay.addEventListener('change', () => { opts.delay = clampInt(delay.value, DELAY_MIN, 3000, OPT_DEFAULT.delay); delay.value = opts.delay; saveOpts(); });
        hold.addEventListener('change', () => { opts.hold = clampInt(hold.value, 10, 500, OPT_DEFAULT.hold); hold.value = opts.hold; saveOpts(); });
    }

    // ── 도우미 (helper.py / vmh-helper.exe) ─────────────────
    // start.bat로 연 페이지면 같은 주소에 있다. 웹(GitHub Pages·onrender)·다른 개발 서버에서는 사용자가 켠 도우미 프로그램이
    // 127.0.0.1:8777에 있다 (helper.py가 이 사이트에 CORS를 열어 둔다). 먼저 같은 주소, 안 되면 127.0.0.1:8777
    const HELPER_URL = 'http://127.0.0.1:8777';
    const HELPER_DOWNLOAD = 'download/vmh-helper.exe?v=9';
    const HELPER_MIN_VERSION = 9;   // Netlify 웹 연결을 허용한 버전
    // 도우미를 한 번이라도 실행했으면 이 주소가 그 프로그램 앞으로 등록돼 있다 (helper.py register_scheme)
    const HELPER_SCHEME = 'vmh://start';
    const IS_WIN = /Windows/.test(navigator.userAgent);
    const sameOriginHelper = location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    const helperBases = sameOriginHelper ? ['', HELPER_URL] : [HELPER_URL];
    let helperBase = helperBases[0];

    // 응답 본문까지 제한 시간 안에 받아야 버튼 잠금이 영영 남지 않는다.
    // 키 입력·업로드는 중간에 응답이 끊겨도 이미 적용됐을 수 있으므로 여기서 재시도하지 않는다.
    async function fetchJson(url, init, timeoutMs) {
        const controller = new AbortController();
        let done = false;
        sleep(timeoutMs).then(() => { if (!done) controller.abort(); });
        try {
            const res = await fetch(url, Object.assign({}, init, { signal: controller.signal }));
            const data = await res.json().catch(() => null);
            return { res, data };
        } finally { done = true; }
    }
    async function helperCall(path, body, base = helperBase, timeoutMs = path === '/helper/upload' ? 30000 : 8000) {
        const init = { headers: { 'X-VMH': '1' }, cache: 'no-store' };
        if (body) { init.method = 'POST'; init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
        const { res, data } = await fetchJson(base + path, init, timeoutMs);
        if (!res.ok && res.status === 404) throw new Error('no-helper');
        if (!data || typeof data !== 'object') throw new Error('bad-helper-response');
        return data;
    }
    async function probeHelper(deadline = Infinity) {
        for (const base of helperBases) {
            if (Date.now() >= deadline) break;
            try {
                const s = await helperCall('/helper/status', null, base, Math.min(8000, deadline - Date.now()));
                if (s && s.ok) { helperBase = base; return s; }
            } catch { /* 다음 주소 */ }
        }
        return null;
    }
    let helperChecking = null;
    function checkHelper() {
        if (helperChecking) return helperChecking;
        helperChecking = checkHelperOnce().finally(() => { helperChecking = null; });
        return helperChecking;
    }
    async function checkHelperOnce() {
        state.helper = null;
        // 아직 허락을 안 받았으면 브라우저가 권한 창을 띄우고, 누를 때까지 요청이 멈춰 있다 — 그동안 무엇을 누를지 알려 준다
        state.lnaAsking = !sameOriginHelper && (await lnaState()) === 'prompt';
        if (state.lnaAsking) renderChecks();
        state.helper = await probeHelper();
        state.lnaDenied = !state.helper && !sameOriginHelper && (await lnaState()) === 'denied';
        state.lnaAsking = false;
        state.helperChecked = true;
        renderChecks();
        return state.helper;
    }
    // 웹 페이지는 프로그램을 직접 실행할 수 없다 — 대신 도우미가 등록해 둔 vmh:// 주소를 연다.
    // 브라우저가 "여시겠습니까?"를 한 번 묻고(항상 허용을 체크할 수 있다), 떴는지는 알려 주지 않으므로 상태를 되물어 확인한다.
    // 아직 한 번도 실행한 적이 없으면 주소가 등록돼 있지 않아 아무 일도 일어나지 않는다 — 그때는 받아서 한 번 실행하라고 안내한다.
    // 몇 번이 아니라 몇 초로 센다 — 꺼져 있는 주소로 보낸 요청이 몇 ms 만에 끊길지 몇 초를 끌지는 환경마다 다르다
    const LAUNCH_WAIT_MS = 15000, LAUNCH_STEP = 600;
    async function launchHelper() {
        if (state.launching) return null;
        state.launching = true;
        state.launchFailed = false;
        renderChecks();
        const until = Date.now() + LAUNCH_WAIT_MS;
        try {
            location.href = HELPER_SCHEME;
            while (Date.now() < until) {
                await new Promise(r => setTimeout(r, LAUNCH_STEP));
                const s = await probeHelper(until);
                if (s) { state.helper = s; state.helperChecked = true; return s; }
            }
            state.launchFailed = true;
            return null;
        } finally {
            state.launching = false;
            renderChecks();
        }
    }
    // Chrome 계열(웨일·엣지 포함)은 공개 사이트가 127.0.0.1을 부르려면 허락이 필요하다 — 권한 창 문구는
    // "이 기기의 다른 앱 및 서비스에 액세스". 막아 두면 요청이 나가지도 않아(도우미 로그에 아무것도 안 찍힌다)
    // 꺼진 것과 구별이 안 되므로, 권한 상태를 따로 본다. 권한 이름이 버전마다 다르다 (local-network-access → loopback-network)
    // 'granted' | 'prompt' | 'denied' | null(권한이 없는 브라우저)
    async function lnaState() {
        if (!navigator.permissions) return null;
        for (const name of ['loopback-network', 'local-network-access']) {
            try { return (await navigator.permissions.query({ name })).state; } catch { /* 모르는 이름 */ }
        }
        return null;
    }
    const NO_HELPER = '도우미를 실행한 뒤 다시 시도하세요. 처음이라면 준비 목록에서 다운로드하세요.';

    // ── 곡 DB ─────────────────
    // songDatabase(곡 정보)와 sigTable(자켓)은 층수 측정기가 페이지를 열 때 받아 둔다
    const songOf = (id) => (typeof songDatabase !== 'undefined' && songDatabase[id]) || null;
    const jackets = () => (typeof sigTable !== 'undefined' ? sigTable : []);
    const dbReady = () => jackets().length > 0 && Object.keys(typeof songDatabase !== 'undefined' ? songDatabase : {}).length > 0;
    const jacketUrl = (id) => (typeof VA_IMG_BASE !== 'undefined' ? VA_IMG_BASE : 'https://v-archive.net/s3/images/jackets/') + id + '.jpg';
    // 제목이 같은 곡이 둘 이상이면 업로드 때 작곡가를 같이 보내야 V-ARCHIVE가 가린다 (예: Alone 두 곡)
    let dupNameCache = { len: -1, set: new Set() };
    function isDupName(name) {
        if (typeof songDatabase === 'undefined') return false;
        const vals = Object.values(songDatabase);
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

    // ── 읽은 곡 ─────────────────
    /* item = { seq, id, sure, jd, jratio, thumb(dataURL), table(blob URL), cells: [{button, pattern, score, rate, max, flags}],
                include, checked(사용자가 확인함), edited, dup } */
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
        // 검토 화면용 — 3/4 크기 JPEG면 숫자는 읽히고 800곡이어도 수십 MB 안쪽이다
        const c = document.createElement('canvas');
        c.width = Math.round(canvas.width * 0.75); c.height = Math.round(canvas.height * 0.75);
        const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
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
        // JPEG로 굳히는 데 곡당 1초쯤 걸린다 — 스캔이 기다리지 않게 뒤에서 만들고, 펼쳐 둔 줄이 있으면 그때 채운다
        tableBlobUrl(r.table).then(url => {
            if (!state.items.includes(item)) { if (url) URL.revokeObjectURL(url); return; }
            item.table = url;
            const img = document.querySelector('.scan-item[data-seq="' + item.seq + '"] .scan-table-img');
            if (img) img.src = url;
        });
        return 'added';
    }

    // ── 화면 읽기 ─────────────────
    let lastJacketY = null;   // 직전에 찾은 선택 줄 자리 — 다음 읽기는 그 근처부터 찾는다
    async function readNow() {
        const g = await Hub.grab();
        if (!g || g.stale) return { ok: false, reason: 'no-frame' };
        const r = Reader.read(g.frame, g.W, g.H, jackets(), lastJacketY);
        if (r.ok) lastJacketY = r.jacket.y;
        return r;
    }
    // 한 장만 읽는다 — 읽힌 값은 그대로 믿고, 못 읽은 프레임일 때만 조금 뒤 다시 받아 본다
    async function readFrame() {
        if (state.stopAsked) throw new Error('stop');
        let r = await readNow();
        for (let i = 1; i < READ_TRIES && !r.ok && !state.stopAsked; i++) { await sleep(RETRY_GAP_MS); r = await readNow(); }
        if (state.stopAsked) throw new Error('stop');
        return r;
    }

    // ── 스캔 루프 ─────────────────
    function setStatus(text, tone) {
        const el = $('scan-status');
        el.textContent = text;
        el.className = 'auto-status' + (tone ? ' ' + tone : '');
    }
    const baseTitle = document.title;
    const setTitle = (t) => { document.title = t ? t + ' · ' + baseTitle : baseTitle; };

    async function pressDown() {
        for (let attempt = 0; attempt <= SCAN_RETRY_MAX; attempt++) {
            if (state.stopAsked) throw new Error('stop');
            let k;
            try { k = await helperCall('/helper/key', { key: 'down', hold: opts.hold }); }
            catch (e) { k = { ok: false, error: 'no-helper' }; }
            // 포커스 이탈(브라우저 클릭 = 멈춤)·권한/환경 오류는 즉시 멈추고, 일시적 도우미 연결 오류만 재시도한다
            if (k.ok || k.error !== 'no-helper' || attempt === SCAN_RETRY_MAX) return k;
            setStatus('도우미 응답 대기 중… 재시도 (' + (attempt + 1) + '/' + SCAN_RETRY_MAX + ')', 'warn');
            await sleep(SCAN_RETRY_WAIT_MS);
        }
    }

    function stopReason(k) {
        if (k.error === 'focus') return '게임 창이 맨 앞이 아니라 멈췄습니다' + (k.foreground ? ' (지금 맨 앞: ' + k.foreground + ')' : '');
        if (k.error === 'windows-only') return '도우미가 Windows가 아니라 키를 보낼 수 없습니다';
        if (k.error === 'sendinput') return '키 입력이 거부됐습니다 — 게임을 관리자 권한으로 켰다면 도우미 프로그램(또는 start.bat)도 관리자 권한으로 실행하세요';
        return '도우미 프로그램에 연결할 수 없어 멈췄습니다 — 트레이(시계 옆)에 도우미 아이콘이 있는지 확인하세요';
    }

    function readFailText(r) {
        if (r.reason === 'no-frame') return '게임 화면을 받지 못했습니다';
        if (r.reason === 'ratio') return '게임 화면 비율을 알 수 없습니다';
        if (r.reason === 'table') return '컬렉션 MUSIC DATA 화면이 아닌 것 같습니다 (기록 표가 안 보임)';
        return '컬렉션 MUSIC DATA 화면이 아닌 것 같습니다 (선택된 곡의 자켓을 못 찾음)';
    }

    async function runScan() {
        if (state.running || state.readingImages || state.uploading || state.comparing) return;
        if (global.VMH.AutoHost && global.VMH.AutoHost.busy()) { setStatus('방장 봇이 작업 중입니다 — 끝난 뒤 스캔을 시작하세요', 'warn'); return; }
        state.running = true; state.stopAsked = false; renderButtons();
        let added = 0, read = 0, endNote = '';
        let prepared = false;
        let done = false;
        try {
            await checkHelper();
            if (state.stopAsked) throw new Error('stop');
            if (!Hub.isRunning()) { endNote = '먼저 오른쪽 위 "게임 화면 연결"로 게임 화면을 공유하세요'; return; }
            if (!dbReady()) { endNote = '곡 정보·자켓 해시를 아직 못 받았습니다 — 층수 측정기 탭의 상태를 확인하세요'; return; }
            if (!state.helper) { endNote = NO_HELPER + '. 스샷 파일로 읽기는 프로그램 없이도 됩니다'; return; }
            if (!state.helper.windows) { endNote = '도우미가 Windows가 아니라 키를 보낼 수 없습니다'; return; }
            if (!(state.helper.version >= HELPER_MIN_VERSION)) { endNote = '도우미 프로그램이 오래되었습니다 — 새로 받아 켜 주세요'; return; }
            prepared = true;
            await Hub.setFrameRate(SCAN_FPS);
            for (let s = COUNTDOWN_S; s > 0; s--) {
                if (state.stopAsked) throw new Error('stop');
                setStatus(s + '초 안에 게임 창을 클릭하세요', 'live'); setTitle(s + '초');
                await sleep(1000);
            }
            let r = await readFrame();
            if (!r.ok) { endNote = readFailText(r); throw new Error('read'); }
            let prevId = r.id, same = 0;
            const scanFirst = r.id;   // 파일로 읽은 첫 곡은 이번 스캔 목록의 시작점이 아니다
            if (addReading(r) === 'added') added++;
            read++;
            while (!state.stopAsked) {
                setStatus('읽는 중 — ' + read + '곡 (새로 ' + added + ') · 멈추려면 브라우저를 클릭', 'live'); setTitle(read + '곡');
                const k = await pressDown();
                if (!k.ok) { endNote = stopReason(k); break; }
                await sleep(opts.delay);
                r = await readFrame();
                if (r.ok && r.id === prevId) {
                    // 화면이 늦게 바뀌는 중일 수 있다 — 조금 더 지켜본다
                    const until = performance.now() + LAG_WAIT_MS;
                    while (r.ok && r.id === prevId && performance.now() < until && !state.stopAsked) { await sleep(RETRY_GAP_MS); r = await readFrame(); }
                }
                for (let attempt = 0; !r.ok && attempt < SCAN_RETRY_MAX && !state.stopAsked; attempt++) {
                    setStatus(readFailText(r) + ' — 재시도 (' + (attempt + 1) + '/' + SCAN_RETRY_MAX + ')', 'warn');
                    await sleep(SCAN_RETRY_WAIT_MS);
                    r = await readFrame();
                }
                if (!r.ok) { endNote = readFailText(r) + ' — 멈췄습니다'; break; }
                if (r.id === prevId) {
                    if (++same >= END_SAME) { endNote = '목록 끝'; break; }
                    continue;
                }
                same = 0;
                if (r.id === scanFirst && read > 1) { endNote = '목록 끝 (첫 곡으로 돌아옴)'; break; }
                prevId = r.id;
                if (addReading(r) === 'added') added++;
                read++;
            }
            if (state.stopAsked && !endNote) endNote = '멈춤';
        } catch (e) {
            if (e.message === 'stop') endNote = '멈춤';
            else if (e.message !== 'read') { console.error('[Scan]', e); endNote = '오류로 멈췄습니다: ' + e.message; }
        } finally {
            if (prepared) await Hub.setFrameRate(IDLE_FPS);
            state.running = false; setTitle('');
            done = /^목록 끝/.test(endNote);
            setStatus(endNote + ' — 이번에 ' + read + '곡 읽음, 새로 ' + added + '곡. 모두 ' + state.items.length + '곡' +
                (done ? '' : ' (다시 누르면 지금 곡부터 이어서 읽습니다)'), done ? 'hit' : 'warn');
            renderAll();
        }
        if (done && opts.autoUpload && state.items.length) await autoFinish();
    }

    // 스캔이 목록 끝까지 정상 완료됐을 때 자동으로 서버 비교 → 업로드까지 이어서 실행한다.
    // diffRows()가 확인 필요·상충·서버 미달 항목을 이미 걸러내므로 판독이 확실한 갱신 기록만 올라간다.
    async function autoFinish() {
        const st = $('scan-upload-status');
        if (!opts.dj) {
            $('scan-compare-note').innerHTML = '<b>옵션 탭</b>에서 DJ 이름을 먼저 넣으세요';
            st.hidden = false; st.className = 'auto-status warn';
            st.textContent = '자동 비교·업로드 건너뜀 — 옵션 탭에서 DJ 이름을 먼저 설정하세요';
            return;
        }
        if (!await loadServer()) {
            st.hidden = false; st.className = 'auto-status warn';
            st.textContent = '자동 비교·업로드 중단 — 서버 기록을 받지 못했습니다';
            return;
        }
        renderDiff();
        if (!opts.autoUpload || state.running || state.readingImages || state.uploading || !state.items.length) return;
        const { up } = diffRows();
        const todo = pickedRows(up);
        const checkN = state.items.filter(needsCheck).length;
        if (!todo.length) {
            st.hidden = false; st.className = 'auto-status hit';
            st.textContent = '자동 비교 완료 — 새로 올릴 기록이 없습니다' + (checkN ? ' (확인 필요 ' + checkN + '곡은 검토 후 올려 주세요)' : '');
            return;
        }
        if (!state.account) {
            st.hidden = false; st.className = 'auto-status warn';
            st.textContent = '자동 비교 완료 — 올릴 기록 ' + todo.length + '개가 있지만 옵션 탭에서 계정 파일(account.txt)을 설정해야 업로드됩니다';
            return;
        }
        await upload();
    }

    // ── 스샷 파일 / 붙여넣기 ─────────────────
    async function readImages(files) {
        if (state.running || state.readingImages || state.uploading || state.comparing) return;
        if (!dbReady()) { setStatus('곡 정보·자켓 해시를 아직 못 받았습니다 — 층수 측정기 탭의 상태를 확인하세요', 'warn'); return; }
        state.readingImages = true; renderButtons();
        let added = 0, fail = 0, same = 0;
        try {
        for (const f of files) {
            let bmp = null;
            try {
                bmp = await createImageBitmap(f);
                // 창 테두리·21:9 여백이 있으면 게임 화면만 (실시간 공유와 같은 보정)
                const r0 = VMH.ScreenCapture.findGameRect(bmp, bmp.width, bmp.height);
                const src = r0 && !VMH.ScreenCapture.isFullRect(r0, bmp.width, bmp.height) ? VMH.ImgHash.cropToCanvas(bmp, r0.x, r0.y, r0.w, r0.h) : bmp;
                const r = Reader.read(src, src.width, src.height, jackets());
                if (!r.ok) { fail++; continue; }
                addReading(r) === 'added' ? added++ : same++;
            } catch (e) { console.error('[Scan] image', e); fail++; }
            finally { if (bmp) bmp.close(); }
        }
        setStatus('스샷 ' + files.length + '장: 새로 ' + added + '곡' + (same ? ', 이미 있음 ' + same : '') + (fail ? ', 못 읽음 ' + fail + ' (컬렉션 MUSIC DATA 화면이 아님)' : '') +
            ' · 모두 ' + state.items.length + '곡', fail ? 'warn' : 'hit');
        } finally { state.readingImages = false; renderAll(); }
    }

    // ── 검토 목록 ─────────────────
    const filter = () => (document.querySelector('input[name="scan-filter"]:checked') || {}).value || 'check';

    // 도우미 상태 한 줄 (켜기·받기·다시 확인 단추 포함) — 방장 봇 탭도 같은 줄을 쓴다 (auto-host.js).
    // 연결·다운로드·다시 확인은 모두 버튼으로 제공하고 onHelperClick으로 넘긴다.
    // need = 이 도우미가 어디에 필요한지 (탭마다 다르다)
    function helperHtml(need, compact = false) {
        const h = state.helper;
        const name = compact ? '' : '도우미 ';
        if (h && !(h.version >= HELPER_MIN_VERSION)) return '<div>도우미 업데이트 필요'
            + '<div class="scan-helper-actions"><button type="button" class="secondary" data-act="helper-download">새 버전 다운로드</button>'
            + '<button type="button" class="secondary" data-act="helper-retry">다시 확인</button></div>'
            + '<small>기존 도우미를 종료하고 새 버전을 실행하세요.</small></div>';
        return h
            ? '<button type="button" class="secondary" disabled>도우미 연결됨</button>' + (h.windows ? '' : ' · 자동 키 입력은 Windows에서만 지원')
            : state.lnaAsking ? '<span>연결 권한을 허용해 주세요.<br><small>브라우저의 <b>"이 기기의 다른 앱 및 서비스에 액세스"</b>에서 <b>허용</b>을 선택하세요.</small></span>'
            : !state.helperChecked ? name + '연결 확인 중…'
            : state.lnaDenied ? '<span>연결 권한이 차단되어 있습니다.<br><small>주소창의 <b>사이트 설정</b>에서 로컬 네트워크 접근을 허용한 뒤 새로고침하세요.</small></span>'
            : state.launching ? '<div><button type="button" class="scan-helper-connect" disabled>연결 중…</button><br><small>프로그램을 열지 묻는 창이 나타나면 <b>열기</b>를 누르세요.</small></div>'
            : '<div>' + name + '실행 필요<div class="scan-helper-actions">' +
              (IS_WIN ? '<button type="button" class="scan-helper-connect" data-act="helper-open">도우미 연결</button>' : '') +
              '<button type="button" class="secondary" data-act="helper-download">처음 사용: 다운로드</button>' +
              '<button type="button" class="secondary" data-act="helper-retry">다시 확인</button></div>' +
              '<small>' + (state.launchFailed
                ? '실행을 확인하지 못했습니다. 받은 파일을 직접 실행한 뒤 <b>다시 확인</b>을 누르세요.'
                : '처음에는 다운로드한 파일을 직접 실행하세요. ' + esc(need)) + '</small></div>';
    }
    function onHelperClick(e) {
        const button = e.target.closest('button[data-act]');
        if (!button || button.disabled) return;
        if (button.dataset.act === 'helper-retry') checkHelper();
        else if (button.dataset.act === 'helper-open') launchHelper();
        else if (button.dataset.act === 'helper-download') {
            const link = document.createElement('a');
            link.href = HELPER_DOWNLOAD;
            link.download = 'vmh-helper.exe';
            document.body.appendChild(link);
            link.click();
            link.remove();
        }
    }
    const helperListeners = [];

    function renderChecks() {
        const h = state.helper;
        helperListeners.forEach(cb => { try { cb(); } catch (e) { console.error('[Scan]', e); } });
        global.VMH.UI.renderCheckList($('scan-checks'), [
            { ready: !!h && h.version >= HELPER_MIN_VERSION, name: '도우미', html: helperHtml('자동 스캔과 업로드에 필요합니다.', true) },
            { ready: Hub.isRunning(), name: '게임 화면', html: Hub.isRunning() ? '연결됨' : '헤더의 <b>게임 화면 연결</b>을 누르세요.' },
            { ready: dbReady(), name: '곡 정보', html: dbReady() ? '준비됨' : '불러오는 중…' }
        ]);
    }

    function renderButtons(cachedUp) {
        const locked = state.running || state.readingImages || state.uploading || state.comparing;
        $('scan-start-btn').disabled = locked;
        $('scan-start-btn').textContent = state.items.length ? '▶ 이어서 스캔' : '▶ 스캔 시작';
        $('scan-stop-btn').disabled = !state.running;
        $('scan-clear-btn').disabled = locked || !state.items.length;
        $('scan-files').disabled = locked;
        $('scan-compare-btn').disabled = state.uploading || state.comparing;
        ['scan-account-file', 'scan-account-clear', 'scan-dj-input'].forEach(id => { $(id).disabled = state.uploading; });
        document.querySelectorAll('#scan-list input, #scan-list [data-act="confirm"]').forEach(el => { el.disabled = state.uploading; });
        updateUploadBtn(cachedUp || diffRows().up);
    }

    function renderList(cachedUp) {
        renderProgress(cachedUp);
        const f = filter(), items = state.items;
        const inc = items.filter(it => it.include).length;
        $('scan-count').textContent = items.length ? '· ' + items.length + '곡 · 선택 ' + inc + '곡' : '';
        const shown = f === 'all' ? items : items.filter(needsCheck);
        const list = $('scan-list');
        if (!items.length) { list.innerHTML = '<p class="scan-empty">아직 읽은 곡이 없습니다.</p>'; return; }
        if (!shown.length) { list.innerHTML = '<p class="scan-empty">확인이 필요한 곡이 없습니다. 전체를 보려면 위에서 <b>전체</b>를 고르세요.</p>'; return; }
        list.innerHTML = shown.map(itemHtml).join('');
        if (state.uploading) list.querySelectorAll('input, [data-act="confirm"]').forEach(el => { el.disabled = true; });
    }

    function itemHtml(item) {
        const s = songOf(item.id), reasons = itemReasons(item), check = needsCheck(item);
        const recN = item.cells.filter(c => c.score !== null).length;
        const badges = (item.edited ? '<span class="tag scan-tag-edit">고침</span>' : '') +
            (reasons.length ? reasons.map(r => '<span class="tag scan-tag-warn">' + esc(r) + '</span>').join('')
            : '<span class="tag scan-tag-ok">판독 완료</span>');
        return '<div class="scan-item' + (check ? ' need' : '') + '" data-seq="' + item.seq + '">' +
            '<label class="scan-inc" title="업로드할 곡 선택"><input type="checkbox" data-act="include"' + (item.include ? ' checked' : '') + '></label>' +
            '<img class="scan-thumb" src="' + item.thumb + '" alt="" title="찍힌 자켓">' +
            '<img class="scan-jacket" src="' + esc(jacketUrl(item.id)) + '" alt="" title="맞춘 곡의 자켓" loading="lazy">' +
            '<div class="scan-info"><div class="scan-name">' + esc(s ? s.name : '곡을 확인해 주세요') + '</div>' +
            '<div class="scan-sub">' + (s && s.composer ? esc(s.composer) + ' · ' : '') + '기록 ' + recN + '개</div>' +
            '<div class="scan-badges">' + badges + '</div></div>' +
            '<button class="secondary scan-more" data-act="more">자세히</button>' +
            '<div class="scan-detail" hidden></div></div>';
    }

    function detailHtml(item) {
        const byKey = {};
        item.cells.forEach(c => { byKey[c.button + c.pattern] = c; });
        let grid = '<div class="scan-grid"><span></span>' + Reader.BUTTONS.map(b => '<b class="scan-btn-head btn-' + b + '">' + b + 'B</b>').join('');
        Reader.PATTERNS.forEach(p => {
            grid += '<b>' + p + '</b>';
            Reader.BUTTONS.forEach(b => {
                const c = byKey[b + p];
                if (!c) { grid += '<span class="scan-cell empty">-</span>'; return; }
                grid += '<span class="scan-cell' + (c.flags.length ? ' flag' : '') + '">' +
                    '<input type="text" inputmode="numeric" data-act="score" data-cell="' + b + p + '" value="' + (c.score === null ? '' : c.score) + '">' +
                    '<label><input type="checkbox" data-act="max" data-cell="' + b + p + '"' + (c.max ? ' checked' : '') + '>MAX</label>' +
                    '<small>' + (c.rate !== undefined && c.score !== null ? c.rate.toFixed(2) + '%' : '') + '</small></span>';
            });
        });
        grid += '</div>';
        return '<img class="scan-table-img"' + (item.table ? ' src="' + item.table + '"' : '') + ' alt="찍힌 화면">' + grid +
            '<div class="row scan-song-row"><input type="text" list="scan-song-options" data-act="song" placeholder="곡 바꾸기: 제목을 입력해 고르세요">' +
            '<button class="secondary" data-act="confirm">' + (item.checked ? '확인 취소' : '확인했음') + '</button></div>';
    }

    function renderAll() {
        const up = diffRows().up;
        renderChecks();
        renderButtons(up);
        renderList(up);
        renderDiff();
    }

    function itemBySeq(el) {
        const box = el.closest('.scan-item');
        return box ? state.items.find(it => it.seq === Number(box.dataset.seq)) : null;
    }

    // 한 곡의 줄만 다시 그린다 (펼친 상태와 포커스는 유지)
    function refreshItem(item, keepOpen) {
        const old = document.querySelector('.scan-item[data-seq="' + item.seq + '"]');
        if (!old) return;
        const active = document.activeElement;
        const focusMeta = active && old.contains(active) ? { act: active.dataset.act, cell: active.dataset.cell } : null;
        const tmp = document.createElement('div'); tmp.innerHTML = itemHtml(item);
        const box = tmp.firstChild;
        if (keepOpen) { const d = box.querySelector('.scan-detail'); d.innerHTML = detailHtml(item); d.hidden = false; box.querySelector('[data-act="more"]').textContent = '접기'; }
        old.replaceWith(box);
        if (focusMeta && focusMeta.act) {
            const sel = '[data-act="' + focusMeta.act + '"]' + (focusMeta.cell ? '[data-cell="' + focusMeta.cell + '"]' : '');
            const target = box.querySelector(sel);
            if (target) target.focus();
        }
        const items = state.items;
        $('scan-count').textContent = '· ' + items.length + '곡 · 선택 ' + items.filter(it => it.include).length + '곡';
        renderDiff();
    }

    let songOptionMap = null;
    function fillSongOptions() {
        if (songOptionMap || !dbReady()) return;
        songOptionMap = new Map();
        const opts2 = Object.values(songDatabase).map(s => {
            const label = s.name + ' — ' + (s.composer || '');
            songOptionMap.set(label, String(s.title));
            return '<option value="' + esc(label) + '"></option>';
        });
        $('scan-song-options').innerHTML = opts2.join('');
    }

    function onListClick(e) {
        const act = e.target.dataset.act, item = itemBySeq(e.target);
        if (!item) return;
        if (act === 'more') {
            const d = e.target.closest('.scan-item').querySelector('.scan-detail');
            if (d.hidden) { fillSongOptions(); d.innerHTML = detailHtml(item); }
            d.hidden = !d.hidden;
            if (state.uploading) d.querySelectorAll('input, button').forEach(el => { el.disabled = true; });
            e.target.textContent = d.hidden ? '자세히' : '접기';
        } else if (act === 'confirm') {
            if (state.uploading) return;
            item.checked = !item.checked; item.include = item.checked || !needsCheck(item);
            refreshItem(item, true);
        }
    }

    function onListChange(e) {
        if (state.uploading) return;
        const act = e.target.dataset.act, item = itemBySeq(e.target);
        if (!item) return;
        if (act === 'include') {
            item.include = e.target.checked;
            if (item.include && needsCheck(item)) item.checked = true;   // 체크한 것 자체가 확인했다는 뜻
            refreshItem(item, !e.target.closest('.scan-item').querySelector('.scan-detail').hidden);
        } else if (act === 'score' || act === 'max') {
            const c = item.cells.find(x => x.button + x.pattern === e.target.dataset.cell);
            if (!c) return;
            if (act === 'score') {
                const v = e.target.value.trim(), n = v === '' ? null : Number(v);
                if (v !== '' && (!/^\d{1,7}$/.test(v) || !Number.isInteger(n) || n > 1000000)) {
                    e.target.value = c.score === null ? '' : c.score;
                    setStatus('점수는 0~1000000 사이의 정수로 넣으세요', 'warn'); return;
                }
                c.score = n; c.rate = n === null ? undefined : Reader.rateOf(n);
            } else c.max = e.target.checked;
            c.flags = c.flags.filter(f => act === 'max' ? f !== 'MAX' : f !== '숫자' && f !== '자리수');
            item.key = null; item.edited = true; item.include = !needsCheck(item);
            refreshItem(item, true);
        } else if (act === 'song') {
            const id = songOptionMap && songOptionMap.get(e.target.value);
            if (!id) return;
            const prevId = item.id;
            item.id = id; item.key = null; item.sure = true; item.edited = true;
            // 바꾼 곡의 이전 id에 남아 있던 중복 표시도 다시 계산한다
            if (prevId !== id) {
                const prevGroup = state.items.filter(it => it.id === prevId);
                if (prevGroup.length <= 1) prevGroup.forEach(it => { it.dup = false; it.include = it.checked || !needsCheck(it); });
            }
            // 바꾼 곡이 다른 줄과 겹치면 그 줄도 다시 보게 한다
            const others = state.items.filter(it => it !== item && it.id === id);
            item.dup = others.length > 0;
            if (item.dup) item.checked = false;
            others.forEach(it => { it.dup = true; it.checked = false; it.include = false; });
            item.include = !needsCheck(item);
            renderList();
            renderDiff();
        }
    }

    // ── 서버 기록 비교 ─────────────────
    const numOrNull = (v) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    };

    async function fetchOptionalJson(url, timeoutMs = 15000) {
        try {
            const { res, data } = await fetchJson(url, { cache: 'no-store' }, timeoutMs);
            if (!res.ok || !data || data.success === false) return null;
            return data;
        } catch { return null; }
    }

    async function fetchServerSnapshot(dj, buttons = Reader.BUTTONS, onRetry = null) {
        const records = new Map();
        const top50 = new Map();
        const summary = {};
        const encDj = encodeURIComponent(dj);
        for (const b of buttons) {
            let data = null, tierData = null, djData = null;
            for (let attempt = 0; attempt <= NET_RETRY_MAX; attempt++) {
                let err = null, retryable = false, is429 = false;
                try {
                    const [recRes, tData, dData] = await Promise.all([
                        fetchJson('https://v-archive.net/api/v2/archive/' + encDj + '/button/' + b, { cache: 'no-store' }, 20000),
                        fetchOptionalJson('https://v-archive.net/api/v2/archive/' + encDj + '/tier/' + b, 15000),
                        fetchOptionalJson('https://v-archive.net/api/v2/archive/' + encDj + '/djClass/' + b, 15000)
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
                if (!retryable || attempt === NET_RETRY_MAX || opts.dj !== dj) throw err;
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

    async function loadServer() {
        if (state.comparing || state.uploading) return false;
        const dj = opts.dj;
        if (!dj) { $('scan-compare-note').innerHTML = '<b>옵션 탭</b>에서 DJ 이름을 먼저 넣으세요'; return false; }
        $('scan-compare-note').textContent = '서버 기록을 받는 중…';
        state.comparing = true; renderButtons();
        let snap;
        try {
            snap = await fetchServerSnapshot(dj, Reader.BUTTONS, (n, waitMs) => {
                $('scan-compare-note').textContent = '서버 기록 조회 오류 — ' + Math.round(waitMs / 1000) + '초 후 재시도 (' + n + '/' + NET_RETRY_MAX + ')…';
            });
        } catch (e) {
            $('scan-compare-note').textContent = '서버 기록을 못 받았습니다: ' + e.message + ' (DJ 이름을 확인하세요)';
            return false;
        } finally {
            state.comparing = false; renderButtons();
        }
        // 요청을 기다리는 동안 DJ 이름이 바뀌었으면 옛 계정의 비교 결과로 덮지 않는다.
        if (opts.dj !== dj) return false;
        state.server = snap.records;
        state.serverDj = dj;
        state.before = { top50: snap.top50, summary: snap.summary };
        state.after = null;
        return true;
    }

    async function loadAfter(buttons) {
        const dj = state.serverDj;
        if (!dj || !state.server || state.afterLoading) return false;
        const targetButtons = (buttons && buttons.length ? buttons : Reader.BUTTONS)
            .filter((b, i, a) => Reader.BUTTONS.includes(b) && a.indexOf(b) === i);
        if (!targetButtons.length) return false;
        state.afterLoading = true;
        renderDiff();
        try {
            const snap = await fetchServerSnapshot(dj, targetButtons);
            if (state.serverDj !== dj) return false;
            const prev = state.after || { records: new Map(), top50: new Map(), summary: {} };
            const records = new Map(prev.records);
            const top50 = new Map(prev.top50);
            const summary = Object.assign({}, prev.summary);
            const btnSet = new Set(targetButtons.map(String));
            for (const k of Array.from(records.keys())) { if (btnSet.has(k.split('|')[1])) records.delete(k); }
            for (const k of Array.from(top50.keys())) { if (btnSet.has(k.split('|')[1])) top50.delete(k); }
            snap.records.forEach((v, k) => records.set(k, v));
            snap.top50.forEach((v, k) => top50.set(k, v));
            Object.assign(summary, snap.summary);
            state.after = { records, top50, summary };
            if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                global.dispatchEvent(new CustomEvent('vmh:varchive-updated'));
            }
            return true;
        } catch (e) {
            console.error('[Scan] after-upload fetch', e);
            return false;
        } finally {
            state.afterLoading = false;
            renderDiff();
        }
    }

    // 체크된 곡의 칸 가운데 서버보다 좋아진 것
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
        // 같은 칸의 상충하는 두 판독을 임의로 고르지 않는다. 검토 목록에서 하나만 선택해야 한다.
        for (const row of candidates.values()) {
            if (conflicts.has(row.key)) continue;
            const old = row.old;
            if (!old || row.rate > old.rate + 1e-6 || (Math.abs(row.rate - old.rate) < 1e-6 && row.max && !old.max)) up.push(row);
            else if (row.rate < old.rate - 1e-6 || (!row.max && old.max && Math.abs(row.rate - old.rate) < 1e-6)) lower.push(row);
        }
        return { up, lower, conflicts };
    }

    const fmtRec = (rate, max) => rate.toFixed(2) + '%' + (max ? ' <span class="scan-max">MAX</span>' : '');
    const resultKey = (row, account = state.account) => account ? account.userNo + '|' + row.key + '|' + row.rate + '|' + (row.max ? 1 : 0) : null;
    const resultOf = (row) => state.results.get(resultKey(row));

    function afterRecOf(row) {
        return state.after && state.after.records.get(row.key) || null;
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
    function fmtTopBadge(row) {
        const rank = rowTopRank(row);
        return rank ? ' <span class="scan-top-badge">TOP ' + rank + '</span>' : '';
    }
    function fmtPoint(val, delta) {
        if (val === null) return '<span class="scan-dim">-</span>';
        let out = '<span class="scan-pt-val">' + val.toFixed(2) + '</span>';
        if (delta !== null && Math.abs(delta) >= 0.005) {
            const cls = delta > 0 ? 'up' : 'down';
            const sign = delta > 0 ? '+' : '';
            out += ' <span class="scan-pt-delta ' + cls + '">' + sign + delta.toFixed(2) + '</span>';
        }
        return out;
    }
    function fmtSumDelta(beforeVal, afterVal) {
        if (beforeVal === null && afterVal === null) return '<span class="scan-dim">-</span>';
        const bText = beforeVal !== null ? beforeVal.toFixed(2) : '-';
        if (afterVal === null) return '<span class="scan-sum-num">' + bText + '</span>';
        const aText = afterVal.toFixed(2);
        const d = beforeVal !== null ? afterVal - beforeVal : afterVal;
        const dHtml = Math.abs(d) >= 0.005
            ? ' <span class="scan-pt-delta ' + (d > 0 ? 'up' : 'down') + '">' + (d > 0 ? '+' : '') + d.toFixed(2) + '</span>'
            : ' <span class="scan-dim">(변화 없음)</span>';
        return '<span class="scan-sum-num">' + bText + '</span> <span class="scan-sum-arrow">→</span> <span class="scan-sum-num strong">' + aText + '</span>' + dHtml;
    }
    function summaryButtonsFor(rows) {
        const fromRows = [];
        rows.forEach(r => { if (!fromRows.includes(r.cell.button)) fromRows.push(r.cell.button); });
        if (fromRows.length) return fromRows.sort((a, b) => a - b);
        if (!state.before) return [];
        return Reader.BUTTONS.filter(b => {
            const s = state.before.summary[b];
            return s && (s.tier || s.djClass);
        });
    }
    const TIER_CLASS_RULES = [
        ['GRAND MASTER', 'tier-grand-master'],
        ['MASTER', 'tier-master'],
        ['DIAMOND', 'tier-diamond'],
        ['PLATINUM', 'tier-platinum'],
        ['GOLD', 'tier-gold'],
        ['SILVER', 'tier-silver'],
        ['BRONZE', 'tier-bronze'],
        ['IRON', 'tier-iron'],
        ['AMATEUR', 'tier-iron'],
        ['BEGINNER', 'tier-iron']
    ];
    const DJ_CLASS_RULES = [
        ['THE LORD OF DJMAX', 'dj-lord'],
        ['LORD OF DJMAX', 'dj-lord'],
        ['BEAT MAESTRO', 'dj-beat-maestro'],
        ['SHOWSTOPPER', 'dj-showstopper'],
        ['HEADLINER', 'dj-headliner'],
        ['TREND SETTER', 'dj-trend-setter'],
        ['PROFESSIONAL', 'dj-professional'],
        ['HIGH CLASS', 'dj-high-class'],
        ['PRO DJ', 'dj-pro-dj'],
        ['MIDDLEMAN', 'dj-middleman'],
        ['STREET DJ', 'dj-street-dj'],
        ['ROOKIE', 'dj-rookie'],
        ['AMATEUR', 'dj-amateur'],
        ['TRAINEE', 'dj-trainee'],
        ['BEGINNER', 'dj-beginner']
    ];
    function gradeToneClass(name, rules) {
        const up = String(name || '').trim().toUpperCase();
        if (!up) return '';
        for (const [prefix, cls] of rules) if (up.startsWith(prefix)) return ' ' + cls;
        return '';
    }
    function fmtGradeBadge(beforeName, afterName, rules) {
        const b = beforeName ? String(beforeName) : '';
        const a = afterName ? String(afterName) : '';
        if (b && a && b !== a) {
            return '<span class="scan-sum-grade-change">' +
                '<span class="scan-sum-grade' + gradeToneClass(b, rules) + '">' + esc(b) + '</span>' +
                '<span class="scan-sum-arrow">→</span>' +
                '<span class="scan-sum-grade is-up' + gradeToneClass(a, rules) + '">' + esc(a) + '</span>' +
            '</span>';
        }
        const cur = a || b;
        return cur ? '<span class="scan-sum-grade' + gradeToneClass(cur, rules) + '">' + esc(cur) + '</span>' : '';
    }
    function fmtButton(b) {
        return '<span class="scan-btn-badge btn-' + b + '">' + b + 'B</span>';
    }
    function summaryCompareHtml(rows, forExport = false) {
        if (!state.before) return '';
        const showRating = showCol('rating'), showDj = showCol('djpower');
        if (!showRating && !showDj) return '';
        const btns = summaryButtonsFor(rows);
        if (!btns.length) return '';
        const hasAnyAfter = !!(state.after && btns.some(b => state.after.summary[b]));
        const cards = btns.map(b => {
            const bef = state.before.summary[b] || {};
            const aft = (state.after && state.after.summary[b]) || null;
            const bTier = bef.tier, aTier = aft && aft.tier;
            const bDj = bef.djClass, aDj = aft && aft.djClass;
            const tierBadge = fmtGradeBadge(bTier && bTier.tierName, aTier && aTier.tierName, TIER_CLASS_RULES);
            const djBadge = fmtGradeBadge(bDj && bDj.djClass, aDj && aDj.djClass, DJ_CLASS_RULES);
            return '<div class="scan-sum-item btn-' + b + '">' +
                '<div class="scan-sum-btn btn-' + b + '">' + b + 'B</div>' +
                '<div class="scan-sum-metrics">' +
                    (showRating ? '<div class="scan-sum-row">' +
                        '<div class="scan-sum-row-head"><span class="scan-sum-label">티어포인트 합</span>' + tierBadge + '</div>' +
                        '<div class="scan-sum-val">' + fmtSumDelta(bTier ? bTier.top50sum : null, aTier ? aTier.top50sum : null) + '</div>' +
                    '</div>' : '') +
                    (showDj ? '<div class="scan-sum-row">' +
                        '<div class="scan-sum-row-head"><span class="scan-sum-label">DJ파워 합</span>' + djBadge + '</div>' +
                        '<div class="scan-sum-val">' + fmtSumDelta(bDj ? bDj.djPowerSum : null, aDj ? aDj.djPowerSum : null) + '</div>' +
                    '</div>' : '') +
                '</div>' +
            '</div>';
        }).join('');
        const gridCls = 'scan-sum-grid' + (btns.length === 1 ? ' single' : '');
        if (forExport) {
            const metricTitle = showRating && showDj ? '현재 티어포인트 · DJ파워 합'
                : showRating ? '현재 티어포인트 합' : '현재 DJ파워 합';
            return '<div class="scan-exp-summary">' +
                '<div class="scan-exp-sum-title">' + (hasAnyAfter ? '업로드 전 · 후 비교' : metricTitle) + '</div>' +
                '<div class="' + gridCls + '">' + cards + '</div></div>';
        }
        const statusText = state.afterLoading ? '업로드 후 수치 불러오는 중…'
            : hasAnyAfter ? '업로드 전 · 후 비교'
            : '업로드 전 기준 (업로드 완료 시 자동 비교)';
        const refreshBtn = !state.uploading && !state.afterLoading
            ? '<button type="button" class="secondary scan-sum-refresh" data-act="refresh-after">' + (hasAnyAfter ? '수치 다시 불러오기' : '현재 서버 수치와 비교') + '</button>'
            : '';
        return '<div class="scan-sum-box">' +
            '<div class="scan-sum-head"><span class="scan-sum-title">' + statusText + '</span>' + refreshBtn + '</div>' +
            '<div class="' + gridCls + '">' + cards + '</div></div>';
    }

    function patternMeta(row) {
        const s = songOf(row.item.id);
        const p = s && s.patterns && s.patterns[row.cell.button + 'B'] && s.patterns[row.cell.button + 'B'][row.cell.pattern];
        const level = p && Number.isFinite(Number(p.level)) ? Number(p.level) : null;
        const floor = p && Number.isFinite(Number(p.floor)) ? Number(p.floor) : null;
        return { level, floor };
    }
    function fmtPattern(row) {
        const { level } = patternMeta(row);
        return '<span class="scan-pat scan-pat-' + row.cell.pattern + '">' + row.cell.pattern + '</span>'
            + (level !== null ? ' <span class="scan-lv">' + level + '</span>' : '');
    }
    function rowDeltaValue(row) {
        if (!row.old) return 1000 + row.rate;
        return (row.rate - row.old.rate) + (row.max && !row.old.max ? 1e-4 : 0);
    }
    function fmtDelta(row) {
        if (!row.old) return '<span class="scan-delta new">NEW</span>';
        if (row.rate > row.old.rate + 1e-6) return '<span class="scan-delta up">+' + (row.rate - row.old.rate).toFixed(2) + '%</span>';
        if (row.max && !row.old.max) return '<span class="scan-delta max">MAX</span>';
        if (row.rate < row.old.rate - 1e-6) return '<span class="scan-delta down">' + (row.rate - row.old.rate).toFixed(2) + '%</span>';
        return '<span class="scan-dim">-</span>';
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
    function setDiffSort(key, toggleIfSame = false) {
        const opt = DIFF_SORT_OPTIONS.find(o => o.key === key) || DIFF_SORT_OPTIONS[0];
        if (toggleIfSame && state.diffSort.key === opt.key) {
            state.diffSort.dir = state.diffSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            state.diffSort = { key: opt.key, dir: opt.dir };
        }
        renderDiff();
    }
    const DIFF_FLAG_OPTIONS = [
        { key: 'top', label: 'TOP50' },
        { key: 'max', label: 'MAX' },
        { key: 'new', label: 'NEW' }
    ];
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
        if (f.buttons.size) parts.push(Reader.BUTTONS.filter(b => f.buttons.has(b)).map(b => b + 'B').join('·'));
        if (f.patterns.size) parts.push(Reader.PATTERNS.filter(p => f.patterns.has(p)).join('·'));
        if (f.flags.size) parts.push(DIFF_FLAG_OPTIONS.filter(o => f.flags.has(o.key)).map(o => o.label).join('·'));
        return parts.join(' / ');
    }
    function diffFilterBarHtml(allRows, filteredCount) {
        const f = state.diffFilter;
        const btnCounts = {}, patCounts = {}, flagCounts = { top: 0, max: 0, new: 0 };
        allRows.forEach(r => {
            btnCounts[r.cell.button] = (btnCounts[r.cell.button] || 0) + 1;
            patCounts[r.cell.pattern] = (patCounts[r.cell.pattern] || 0) + 1;
            if (rowTopRank(r) !== null) flagCounts.top++;
            if (r.max) flagCounts.max++;
            if (!r.old) flagCounts.new++;
        });
        const btnChips = Reader.BUTTONS.map(b => {
            const active = f.buttons.has(b), cnt = btnCounts[b] || 0;
            return '<button type="button" class="scan-chip scan-chip-btn-' + b + (active ? ' active' : '') + (!cnt && !active ? ' is-empty' : '') +
                '" data-act="filter-btn" data-val="' + b + '" aria-pressed="' + active + '">' + b + 'B' +
                (cnt ? '<span class="scan-chip-cnt">' + cnt + '</span>' : '') + '</button>';
        }).join('');
        const patChips = Reader.PATTERNS.map(p => {
            const active = f.patterns.has(p), cnt = patCounts[p] || 0;
            return '<button type="button" class="scan-chip scan-chip-' + p + (active ? ' active' : '') + (!cnt && !active ? ' is-empty' : '') +
                '" data-act="filter-pat" data-val="' + p + '" aria-pressed="' + active + '">' + p +
                (cnt ? '<span class="scan-chip-cnt">' + cnt + '</span>' : '') + '</button>';
        }).join('');
        const flagChips = DIFF_FLAG_OPTIONS.map(o => {
            const active = f.flags.has(o.key), cnt = flagCounts[o.key] || 0;
            return '<button type="button" class="scan-chip scan-chip-flag' + (active ? ' active' : '') + (!cnt && !active ? ' is-empty' : '') +
                '" data-act="filter-flag" data-val="' + o.key + '" aria-pressed="' + active + '">' + o.label +
                (cnt ? '<span class="scan-chip-cnt">' + cnt + '</span>' : '') + '</button>';
        }).join('');
        const active = hasDiffFilter();
        return '<div class="scan-filter-bar" role="group" aria-label="결과 필터">' +
            '<div class="scan-filter-group"><span class="scan-filter-label">버튼</span>' + btnChips + '</div>' +
            '<div class="scan-filter-group"><span class="scan-filter-label">난이도</span>' + patChips + '</div>' +
            '<div class="scan-filter-group"><span class="scan-filter-label">조건</span>' + flagChips + '</div>' +
            (active ? '<div class="scan-filter-meta"><span class="scan-filter-count">' + filteredCount + ' / ' + allRows.length + '건</span>' +
                '<button type="button" class="secondary scan-filter-reset" data-act="filter-reset">초기화</button></div>' : '') +
            '</div>' + diffColsBarHtml();
    }
    function diffColsBarHtml() {
        const chips = DIFF_COL_OPTIONS.map(c => {
            const on = showCol(c.key);
            return '<button type="button" class="scan-chip scan-chip-col' + (on ? ' active' : '') +
                '" data-act="toggle-col" data-val="' + c.key + '" aria-pressed="' + on + '">' +
                '<span class="scan-chip-check">' + (on ? '✓' : '') + '</span>' + c.label + '</button>';
        }).join('');
        return '<div class="scan-cols-bar" role="group" aria-label="표시 항목">' +
            '<span class="scan-filter-label">표시</span>' + chips + '</div>';
    }
    function setExportMsg(text, tone = '') {
        state.exportMsg = text;
        state.exportTone = tone;
        const el = $('scan-export-msg');
        if (!el) return;
        el.textContent = text;
        el.className = 'scan-export-msg' + (tone ? ' ' + tone : '');
        el.hidden = !text;
    }

    function hasUnsavedReadings() {
        if (state.running || state.readingImages || state.uploading || state.comparing) return true;
        if (!state.items.length) return false;
        if (!state.server || state.serverDj !== opts.dj || state.items.some(needsCheck)) return true;
        const { up, conflicts } = diffRows();
        // 서버보다 낮거나 같은 칸·빈 칸은 전송 대상이 아니다. 검토·충돌·미전송 갱신만 경고한다.
        return conflicts.size > 0 || up.some(row => !(resultOf(row) || {}).ok);
    }

    function renderDiff() {
        const box = $('scan-diff');
        if (!state.server) { box.innerHTML = ''; updateUploadBtn([]); return; }
        const { up, lower, conflicts } = diffRows();
        const sortedUp = sortDiffRows(up);
        const filteredUp = filterDiffRows(sortedUp);
        const sortedLower = sortDiffRows(lower);
        $('scan-compare-note').textContent = state.serverDj + ' · 갱신 가능 ' + up.length + '개' + (lower.length ? ' · 낮게 읽힌 기록 ' + lower.length + '개 제외' : '')
            + (conflicts.size ? ' · 같은 곡의 기록이 다릅니다. 검토 목록에서 하나만 선택하세요 (' + conflicts.size + '개)' : '');
        const colOld = showCol('old'), colDelta = showCol('delta'), colTop = showCol('top');
        const colRating = showCol('rating'), colDj = showCol('djpower'), colRes = showCol('result');
        const rowHtml = (r, selectable) => {
            const s = songOf(r.item.id), res = resultOf(r);
            const dup = isDupName(s.name);
            const topBadge = colTop ? fmtTopBadge(r) : '';
            const songCell = dup
                ? '<span class="scan-diff-song">' +
                    (r.item.thumb ? '<img class="scan-diff-thumb" src="' + r.item.thumb + '" alt="" title="찍힌 자켓">' : '') +
                    '<span>' + esc(s.name) + (s.composer ? ' <span class="scan-dim">(' + esc(s.composer) + ')</span>' : '') + topBadge + '</span></span>'
                : esc(s.name) + topBadge;
            const rt = colRating ? rowMetric(r, 'rating') : null;
            const dj = colDj ? rowMetric(r, 'djpower') : null;
            return '<tr data-key="' + esc(r.key) + '">' +
                (selectable ? '<td><input type="checkbox" data-act="pick"' + (state.skip.has(r.key) ? '' : ' checked') + (state.uploading || (res && res.ok) ? ' disabled' : '') + '></td>' : '<td></td>') +
                '<td class="scan-song-cell">' + songCell + '</td><td>' + fmtButton(r.cell.button) + '</td><td>' + fmtPattern(r) + '</td>' +
                (colOld ? '<td>' + (r.old ? fmtRec(r.old.rate, r.old.max) : '<span class="scan-dim">없음</span>') + '</td>' : '') +
                '<td>' + fmtRec(r.rate, r.max) + '</td>' +
                (colDelta ? '<td>' + fmtDelta(r) + '</td>' : '') +
                (colRating ? '<td class="scan-pt-cell">' + fmtPoint(rt.val, rt.delta) + '</td>' : '') +
                (colDj ? '<td class="scan-pt-cell">' + fmtPoint(dj.val, dj.delta) + '</td>' : '') +
                (colRes ? '<td class="scan-res' + (res ? (res.ok ? ' ok' : ' fail') : '') + '">' + (res ? esc(res.text) : '') + '</td>' : '') + '</tr>';
        };
        const thSort = (key, label) => {
            const active = state.diffSort.key === key;
            const cls = 'sortable' + (active ? (state.diffSort.dir === 'asc' ? ' sorted-asc' : ' sorted-desc') : '');
            return '<th class="' + cls + '" data-sort="' + key + '">' + label + '</th>';
        };
        const selectableUp = filteredUp.filter(r => !(resultOf(r) || {}).ok);
        const allChecked = selectableUp.length > 0 && selectableUp.every(r => !state.skip.has(r.key));
        const head = (selectable) => '<thead><tr><th>' + (selectable ? '<input type="checkbox" data-act="pick-all" title="모두 선택/해제"' + (allChecked ? ' checked' : '') + (state.uploading ? ' disabled' : '') + '>' : '') +
            '</th>' + thSort('name', '곡') + thSort('button', '버튼') + thSort('pattern', '난이도') +
            (colOld ? thSort('old', '서버') : '') + thSort('rate', '읽은 기록') + (colDelta ? thSort('delta', '갱신폭') : '') +
            (colRating ? thSort('rating', '티어포인트') : '') + (colDj ? thSort('djpower', 'DJ파워') : '') + (colRes ? thSort('result', '결과') : '') + '</tr></thead>';
        const summaryRows = state.diffFilter.buttons.size ? up.filter(r => state.diffFilter.buttons.has(r.cell.button)) : up;
        let html = summaryCompareHtml(summaryRows, false);
        if (sortedUp.length) {
            const sortOptsHtml = DIFF_SORT_OPTIONS.map(o =>
                '<option value="' + o.key + '"' + (state.diffSort.key === o.key ? ' selected' : '') + '>' + o.label + '</option>'
            ).join('');
            const dirText = state.diffSort.dir === 'asc' ? '▲ 오름차순' : '▼ 내림차순';
            const selectedFilteredUp = filteredUp.filter(r => !state.skip.has(r.key));
            html += '<div class="scan-diff-toolbar">' +
                '<div class="scan-sort-ctl">' +
                '<label for="scan-diff-sort">정렬</label>' +
                '<select id="scan-diff-sort" data-act="sort-key">' + sortOptsHtml + '</select>' +
                '<button type="button" class="secondary scan-sort-dir" data-act="sort-dir" title="정렬 방향 바꾸기">' + dirText + '</button>' +
                '</div>' +
                '<div class="scan-export-ctl">' +
                (ScanStats ? '<button type="button" class="secondary' + (state.showStats ? ' is-active' : '') + '" data-act="toggle-stats">' + (state.showStats ? '📊 통계 닫기' : '📊 통계 보기') + '</button>' : '') +
                '<button type="button" class="secondary" data-act="export-png"' + (state.exporting || !filteredUp.length ? ' disabled' : '') + '>🖼 이미지 저장</button>' +
                '<button type="button" class="secondary" data-act="export-copy"' + (state.exporting || !filteredUp.length ? ' disabled' : '') + '>📋 이미지 복사</button>' +
                '</div></div>' +
                diffFilterBarHtml(sortedUp, filteredUp.length) +
                '<div id="scan-export-msg" class="scan-export-msg' + (state.exportTone ? ' ' + state.exportTone : '') + '" role="status"' + (state.exportMsg ? '' : ' hidden') + '>' + esc(state.exportMsg) + '</div>' +
                (state.showStats && ScanStats ? ScanStats.renderPanelHtml(selectedFilteredUp, opts.statSections, statsContext(), state.exporting) : '') +
                (filteredUp.length
                    ? '<table class="scan-diff-table">' + head(true) + '<tbody>' + filteredUp.map(r => rowHtml(r, true)).join('') + '</tbody></table>'
                    : '<p class="scan-empty">선택한 필터에 맞는 기록이 없습니다.</p>');
        } else {
            html += '<p class="scan-empty">서버보다 좋아진 칸이 없습니다.</p>';
        }
        if (sortedLower.length) {
            html += '<details class="scan-lower"><summary>서버보다 낮은 기록 ' + sortedLower.length + '개 · 업로드에서 제외</summary>' +
                '<table class="scan-diff-table">' + head(false) + '<tbody>' + sortedLower.map(r => rowHtml(r, false)).join('') + '</tbody></table></details>';
        }
        box.innerHTML = html;
        updateUploadBtn(up);
    }

    function pickedRows(up) { return up.filter(r => !state.skip.has(r.key) && !(resultOf(r) || {}).ok); }

    function renderProgress(up = diffRows().up) {
        const checkN = state.items.filter(needsCheck).length;
        const compared = !!state.server && state.serverDj === opts.dj;
        const selected = up.filter(r => !state.skip.has(r.key));
        const success = selected.filter(r => (resultOf(r) || {}).ok).length;
        const failed = selected.filter(r => resultOf(r) && !resultOf(r).ok).length;
        const remaining = selected.length - success - failed;
        const current = state.running || state.readingImages ? 'scan' : state.uploading ? 'upload'
            : state.comparing ? 'compare' : !state.items.length ? 'scan' : checkN ? 'review' : !compared ? 'compare' : 'upload';
        const steps = ['scan', 'review', 'compare', 'upload'];
        const flow = $('scan-flow');
        if (flow) flow.querySelectorAll('[data-scan-step]').forEach(el => {
            const step = el.dataset.scanStep;
            el.dataset.state = step === current ? 'active' : steps.indexOf(step) < steps.indexOf(current) ? 'done' : 'pending';
            if (step === current) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
        });
        const summary = $('scan-summary');
        if (summary) summary.textContent = !state.items.length ? '스캔하거나 스크린샷을 불러오세요.'
            : '읽은 곡 ' + state.items.length + ' · 확인 필요 ' + checkN
                + (compared ? ' · 업로드 대상 ' + up.length + '개' : ' · 서버 비교 전');
        const context = $('scan-context');
        if (context) context.textContent = '비교할 DJ: ' + (opts.dj || '설정 필요') + ' · 업로드 계정: '
            + (state.account ? state.account.userNo : '설정 필요') + ' · 선택 ' + selected.length + '개'
            + (opts.autoUpload ? ' · 스캔 후 자동 업로드 켜짐' : '');
        const result = $('scan-upload-summary');
        if (result) {
            result.hidden = !success && !failed && !state.uploading;
            result.textContent = '선택한 기록: 성공 ' + success + ' · 실패 ' + failed + ' · 아직 보내지 않음 ' + remaining;
        }
        const retry = $('scan-retry-btn');
        if (retry) {
            retry.hidden = !failed;
            retry.textContent = '선택한 실패 기록 재시도 (' + failed + ')';
            retry.disabled = state.uploading || state.running || state.readingImages || state.comparing || !state.account;
        }
    }

    function updateUploadBtn(up) {
        const n = pickedRows(up).length, btn = $('scan-upload-btn');
        if (state.uploading) {
            btn.textContent = state.uploadStopAsked ? '중지하는 중…' : '■ 업로드 중지';
            btn.disabled = state.uploadStopAsked;
        } else {
            btn.textContent = '선택한 기록 올리기' + (n ? ' (' + n + ')' : '');
            btn.disabled = state.running || state.readingImages || state.comparing || !n || !state.account;
        }
        renderProgress(up);
    }

    function onDiffChange(e) {
        const act = e.target.dataset.act;
        if (act === 'sort-key') {
            setDiffSort(e.target.value, false);
            return;
        }
        if (state.uploading) return;
        if (act === 'pick') {
            const key = e.target.closest('tr').dataset.key;
            if (e.target.checked) state.skip.delete(key); else state.skip.add(key);
            const { up } = diffRows();
            if (state.showStats) { renderDiff(); return; }
            const pickAll = $('scan-diff').querySelector('input[data-act="pick-all"]');
            if (pickAll) {
                const selectable = filterDiffRows(up).filter(r => !(resultOf(r) || {}).ok);
                pickAll.checked = selectable.length > 0 && selectable.every(r => !state.skip.has(r.key));
            }
            updateUploadBtn(up);
        } else if (act === 'pick-all') {
            const { up } = diffRows();
            filterDiffRows(up).forEach(r => {
                if ((resultOf(r) || {}).ok) return;
                if (e.target.checked) state.skip.delete(r.key); else state.skip.add(r.key);
            });
            renderDiff();
        }
    }

    function onDiffClick(e) {
        const th = e.target.closest('th[data-sort]');
        if (th) { setDiffSort(th.dataset.sort, true); return; }
        const btn = e.target.closest('button[data-act]');
        if (!btn || btn.disabled) return;
        const act = btn.dataset.act;
        if (act === 'sort-dir') {
            state.diffSort.dir = state.diffSort.dir === 'asc' ? 'desc' : 'asc';
            renderDiff();
        } else if (act === 'filter-btn') {
            const v = Number(btn.dataset.val);
            if (state.diffFilter.buttons.has(v)) state.diffFilter.buttons.delete(v); else state.diffFilter.buttons.add(v);
            renderDiff();
        } else if (act === 'filter-pat') {
            const v = btn.dataset.val;
            if (state.diffFilter.patterns.has(v)) state.diffFilter.patterns.delete(v); else state.diffFilter.patterns.add(v);
            renderDiff();
        } else if (act === 'filter-flag') {
            const v = btn.dataset.val;
            if (state.diffFilter.flags.has(v)) state.diffFilter.flags.delete(v); else state.diffFilter.flags.add(v);
            renderDiff();
        } else if (act === 'filter-reset') {
            resetDiffFilter();
            renderDiff();
        } else if (act === 'toggle-col') {
            const k = btn.dataset.val;
            if (opts.cols && k in opts.cols) {
                opts.cols[k] = !opts.cols[k];
                saveOpts();
                renderDiff();
            }
        } else if (act === 'toggle-stats') {
            state.showStats = !state.showStats;
            renderDiff();
        } else if (act === 'toggle-stat-sec') {
            const k = btn.dataset.val;
            if (opts.statSections && k in opts.statSections) {
                opts.statSections[k] = !opts.statSections[k];
                saveOpts();
                renderDiff();
            }
        } else if (act === 'export-stats-png') {
            exportStatsImage('download');
        } else if (act === 'export-stats-copy') {
            exportStatsImage('copy');
        } else if (act === 'refresh-after') {
            loadAfter(summaryButtonsFor(diffRows().up));
        } else if (act === 'export-png') {
            exportDiffImage('download');
        } else if (act === 'export-copy') {
            exportDiffImage('copy');
        }
    }

    function statsContext() {
        return {
            dj: state.serverDj || opts.dj || 'DJ',
            filterText: diffFilterSummaryText(),
            songOf, patternMeta, rowTopRank, rowMetric, summaryCompareHtml, showCol
        };
    }

    async function exportStatsImage(mode) {
        if (state.exporting || !ScanStats) return;
        const rows = filterDiffRows(sortDiffRows(diffRows().up)).filter(r => !state.skip.has(r.key));
        state.exporting = true;
        document.querySelectorAll('#scan-diff [data-act^="export-"]').forEach(b => { b.disabled = true; });
        try {
            await ScanStats.exportStatsImage(rows, opts.statSections, statsContext(), mode, setExportMsg);
        } finally {
            state.exporting = false;
            renderDiff();
        }
    }

    // ── 성과 목록 이미지화 (html2canvas) ─────────────────
    function buildExportSheet(rows, isLight) {
        const now = new Date();
        const pad2 = (n) => String(n).padStart(2, '0');
        const dateText = now.getFullYear() + '.' + pad2(now.getMonth() + 1) + '.' + pad2(now.getDate());
        const maxCount = rows.filter(r => r.max).length;
        const newCount = rows.filter(r => !r.old).length;
        const topCount = rows.filter(r => rowTopRank(r) !== null).length;
        const sortOpt = DIFF_SORT_OPTIONS.find(o => o.key === state.diffSort.key) || DIFF_SORT_OPTIONS[0];
        const sortLabel = sortOpt.label + ' ' + (state.diffSort.dir === 'asc' ? '오름차순' : '내림차순');
        const filterText = diffFilterSummaryText();

        const colOld = showCol('old'), colDelta = showCol('delta'), colTop = showCol('top');
        const colRating = showCol('rating'), colDj = showCol('djpower');
        const sheet = document.createElement('div');
        sheet.className = 'scan-export-sheet' + (isLight ? ' light' : '');
        const rowsHtml = rows.map((r, i) => {
            const s = songOf(r.item.id);
            const composer = s && s.composer ? '<div class="scan-exp-sub">' + esc(s.composer) + '</div>' : '';
            const oldHtml = r.old ? fmtRec(r.old.rate, r.old.max) : '<span class="scan-dim">없음</span>';
            const rt = colRating ? rowMetric(r, 'rating') : null;
            const dj = colDj ? rowMetric(r, 'djpower') : null;
            return '<tr>' +
                '<td class="scan-exp-idx">' + (i + 1) + '</td>' +
                '<td class="scan-exp-song"><div class="scan-exp-song-wrap">' +
                (r.item.thumb ? '<img class="scan-exp-thumb" src="' + r.item.thumb + '" alt="">' : '') +
                '<div class="scan-exp-song-text"><div class="scan-exp-title">' + esc(s ? s.name : r.item.id) + (colTop ? fmtTopBadge(r) : '') + '</div>' + composer + '</div>' +
                '</div></td>' +
                '<td class="scan-exp-btn">' + fmtButton(r.cell.button) + '</td>' +
                '<td class="scan-exp-pat">' + fmtPattern(r) + '</td>' +
                (colOld ? '<td class="scan-exp-score">' + oldHtml + '</td>' : '') +
                '<td class="scan-exp-score strong">' + fmtRec(r.rate, r.max) + '</td>' +
                (colDelta ? '<td class="scan-exp-delta">' + fmtDelta(r) + '</td>' : '') +
                (colRating ? '<td class="scan-exp-pt">' + fmtPoint(rt.val, rt.delta) + '</td>' : '') +
                (colDj ? '<td class="scan-exp-pt">' + fmtPoint(dj.val, dj.delta) + '</td>' : '') +
                '</tr>';
        }).join('');

        const kpiItems = [
            { label: '총 갱신', value: rows.length + '건', cls: 'kpi-total' },
            colTop && topCount ? { label: 'TOP50', value: topCount + '건', cls: 'kpi-top' } : null,
            maxCount ? { label: 'MAX COMBO', value: maxCount + '건', cls: 'kpi-max' } : null,
            newCount ? { label: 'NEW', value: newCount + '건', cls: 'kpi-new' } : null
        ].filter(Boolean);
        const kpiHtml = '<div class="scan-exp-kpis">' +
            kpiItems.map(k =>
                '<div class="scan-exp-kpi ' + k.cls + '">' +
                    '<div class="scan-exp-kpi-label">' + k.label + '</div>' +
                    '<div class="scan-exp-kpi-val">' + k.value + '</div>' +
                '</div>'
            ).join('') +
        '</div>';

        sheet.innerHTML =
            '<div class="scan-exp-head">' +
                '<div>' +
                    '<div class="scan-exp-kicker">DJMAX RESPECT V · 성과 목록</div>' +
                    '<div class="scan-exp-dj">' + esc(state.serverDj || opts.dj || 'DJ') + '</div>' +
                '</div>' +
                '<div class="scan-exp-meta">' +
                    '<div class="scan-exp-date">' + dateText + '</div>' +
                '</div>' +
            '</div>' +
            kpiHtml +
            summaryCompareHtml(rows, true) +
            '<table class="scan-exp-table">' +
                '<thead><tr><th>#</th><th>곡</th><th>버튼</th><th>난이도</th>' +
                    (colOld ? '<th>이전</th>' : '') + '<th>기록</th>' + (colDelta ? '<th>갱신폭</th>' : '') +
                    (colRating ? '<th>티어포인트</th>' : '') + (colDj ? '<th>DJ파워</th>' : '') + '</tr></thead>' +
                '<tbody>' + rowsHtml + '</tbody>' +
            '</table>' +
            '<div class="scan-exp-foot">' +
                '<span>' + (filterText ? '필터: ' + esc(filterText) + ' · ' : '') + '정렬: ' + esc(sortLabel) + '</span>' +
                '<span>버망호 도우미</span>' +
            '</div>';
        return sheet;
    }

    async function exportDiffImage(mode) {
        if (state.exporting) return;
        const rows = filterDiffRows(sortDiffRows(diffRows().up)).filter(r => !state.skip.has(r.key));
        if (!rows.length) {
            setExportMsg(hasDiffFilter() ? '현재 필터에서 이미지화할 기록이 없습니다.' : '이미지화할 기록을 하나 이상 선택하세요.', 'warn');
            return;
        }
        state.exporting = true;
        document.querySelectorAll('#scan-diff [data-act="export-png"], #scan-diff [data-act="export-copy"]').forEach(b => { b.disabled = true; });
        setExportMsg('이미지 만드는 중…', '');

        const isLight = document.documentElement.dataset.theme === 'light';
        const sheet = buildExportSheet(rows, isLight);
        try {
            const msg = await global.VMH.ScanExport.renderSheetToImage(sheet, {
                mode,
                isLight,
                filenamePrefix: '성과',
                dj: state.serverDj || opts.dj || 'record',
                copyLabel: '이미지를 클립보드에 복사했습니다 (' + rows.length + '건)',
                saveLabel: '이미지를 저장했습니다 (' + rows.length + '건)',
                copyUnsupportedMsg: '이 브라우저에서는 이미지 복사를 지원하지 않습니다 — 이미지 저장을 이용하세요',
                maxTallFor2x: 7000
            });
            setExportMsg(msg, 'ok');
        } catch (e) {
            console.error('[Scan] export', e);
            setExportMsg('이미지화 실패: ' + (e && e.message ? e.message : e), 'warn');
        } finally {
            state.exporting = false;
            renderDiff();
        }
    }

    // ── 업로드 ─────────────────
    // 계정 파일은 옵션 탭에서 고른다. '기억해 두기'를 켰을 때만 LocalStorage에 남긴다 (끄면 바로 지운다)
    const ACCOUNT_KEY = 'scanAccountV1';
    const parseAccount = (text) => {
        const m = String(text || '').split(/\r?\n/)[0].trim().match(/^(\d+)\s+([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})$/);
        const userNo = m ? Number(m[1]) : 0;
        return Number.isSafeInteger(userNo) && userNo > 0 ? { userNo, token: m[2] } : null;
    };
    const remembered = () => { try { return localStorage.getItem(ACCOUNT_KEY); } catch { return null; } };
    function storeAccount() {
        try {
            if ($('scan-account-remember').checked && state.account) localStorage.setItem(ACCOUNT_KEY, state.account.userNo + ' ' + state.account.token);
            else localStorage.removeItem(ACCOUNT_KEY);
        } catch { /* 이번 세션에만 */ }
    }
    function renderAccount(msg) {
        const a = state.account;
        $('scan-account-note').textContent = msg || (a ? '계정 번호 ' + a.userNo + ($('scan-account-remember').checked ? ' — 이 브라우저에 기억함' : ' — 페이지를 닫으면 잊습니다') : '고른 파일이 없습니다');
        $('scan-account-clear').hidden = !a;
        $('scan-account-state').innerHTML = '<button type="button" class="secondary" data-scan-options>업로드 설정</button>';
        updateUploadBtn(diffRows().up);
    }
    function readAccount(file) {
        if (state.uploading) return;
        if (file.size > 1024 * 1024) {
            renderAccount('파일이 너무 큽니다 — V-ARCHIVE의 account.txt(수십 바이트)를 선택하세요.');
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => renderAccount('계정 파일을 읽을 수 없습니다.');
        reader.onload = () => {
            if (state.uploading) return;
            const a = parseAccount(reader.result);
            if (!a) { renderAccount('V-ARCHIVE 클라이언트 폴더의 account.txt를 선택하세요.' + (state.account ? ' 기존 계정 ' + state.account.userNo + '은 유지됩니다.' : '')); return; }
            state.account = a; state.skip.clear(); storeAccount(); renderAccount(); renderDiff();
        };
        reader.readAsText(file);
    }
    function bindAccount() {
        const saved = remembered();
        $('scan-account-remember').checked = !!saved;
        if (saved) state.account = parseAccount(saved);
        $('scan-account-file').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) readAccount(f); });
        $('scan-account-remember').addEventListener('change', () => { storeAccount(); renderAccount(); });
        $('scan-account-clear').addEventListener('click', () => { if (state.uploading) return; state.account = null; state.skip.clear(); storeAccount(); renderAccount(); renderDiff(); });
        renderAccount();
    }

    async function upload(failedOnly = false) {
        if (state.uploading || state.running || state.readingImages || state.comparing || !state.account) return;
        const account = Object.assign({}, state.account);
        // 계정·곡·수치는 첫 await 전에 고정한다. 화면을 다시 그리거나 도우미를 기다려도 바뀌지 않는다.
        const rows = pickedRows(diffRows().up).filter(r => !failedOnly || (resultOf(r) && !resultOf(r).ok)).map(r => {
            const s = songOf(r.item.id);
            const record = { name: s.name, button: r.cell.button, pattern: PAT_FULL[r.cell.pattern], score: r.rate, maxCombo: r.max ? 1 : 0 };
            if (isDupName(s.name)) record.composer = s.composer;
            return { key: resultKey(r, account), record };
        });
        if (!rows.length) return;
        state.uploading = true;
        state.uploadStopAsked = false;
        renderButtons(); renderDiff();
        const st = $('scan-upload-status'); st.hidden = false;
        let ok = 0, fail = 0, same = 0, aborted = false;
        const updatedButtons = new Set();
        try {
        await checkHelper();
        if (!state.helper) {
            await sleep(1500);
            await checkHelper();
        }
        if (!state.helper) { st.className = 'auto-status warn'; st.textContent = '업로드는 도우미 프로그램이 대신 보냅니다 — ' + NO_HELPER; return; }
        if (!(state.helper.version >= HELPER_MIN_VERSION)) { st.className = 'auto-status warn'; st.textContent = '도우미 프로그램이 오래되었습니다 — 새로 받아 켜 주세요'; return; }
        const base = helperBase;
        for (let i = 0; i < rows.length; i++) {
            if (state.uploadStopAsked) {
                aborted = true;
                st.className = 'auto-status warn';
                st.textContent = '업로드 중지됨 — 갱신 ' + ok + ' · 변화 없음 ' + same + ' · 실패 ' + fail + ' · 미전송 ' + (rows.length - i);
                break;
            }
            const r = rows[i], record = r.record;
            const label = record.name + (record.composer ? ' (' + record.composer + ')' : '') + ' ' + record.button + 'B ' + record.pattern;
            if (isDupName(record.name) && !record.composer) {
                state.results.set(r.key, { ok: false, text: '실패: 같은 제목의 곡을 구분할 작곡가 정보가 없습니다' });
                fail++; renderDiff(); continue;
            }
            let res = null, body = null, succeeded = false;
            for (let attempt = 0; attempt <= NET_RETRY_MAX; attempt++) {
                if (state.uploadStopAsked) break;
                st.className = 'auto-status live';
                st.textContent = '계정 ' + account.userNo + '에 올리는 중 ' + (i + 1) + ' / ' + rows.length + ' — ' + label + (attempt ? ' (재시도 ' + attempt + '/' + NET_RETRY_MAX + ')' : '');
                try { res = await helperCall('/helper/upload', { userNo: account.userNo, token: account.token, record }, base); }
                catch (e) { res = { ok: false, status: 0, body: '연결이 끊겨 전송 결과를 확인하지 못했습니다. 서버 기록을 다시 비교하세요' }; }
                body = null; try { body = JSON.parse(res.body); } catch { /* 글자 그대로 보여준다 */ }
                if (res.ok && body && body.success === true && typeof body.update === 'boolean') { succeeded = true; break; }
                // 연결 끊김·429(요청 제한)·5xx(서버 오류)는 일시적일 수 있으므로 잠시 뒤 재시도한다.
                // V-ARCHIVE 업로드 API는 더 높은 기록만 갱신하므로 같은 기록을 다시 보내도 안전하다.
                const retryable = !res.status || res.status === 429 || res.status >= 500;
                if (!retryable || attempt === NET_RETRY_MAX || state.uploadStopAsked) break;
                const waitMs = (res.status === 429 ? 3000 : 2000) * Math.pow(2, attempt);
                st.className = 'auto-status warn';
                st.textContent = '전송 오류(' + (res.status || '연결 끊김') + ') — ' + Math.round(waitMs / 1000) + '초 후 재시도 (' + (attempt + 1) + '/' + NET_RETRY_MAX + ') · ' + label;
                await sleep(waitMs);
            }
            if (state.uploadStopAsked && !res) {
                aborted = true;
                st.className = 'auto-status warn';
                st.textContent = '업로드 중지됨 — 갱신 ' + ok + ' · 변화 없음 ' + same + ' · 실패 ' + fail + ' · 미전송 ' + (rows.length - i);
                break;
            }
            if (succeeded) {
                const updated = body.update;
                state.results.set(r.key, { ok: true, text: updated ? '갱신됨' : '변화 없음' });
                if (updated) { ok++; updatedButtons.add(record.button); }
                else same++;
            } else {
                state.results.set(r.key, { ok: false, text: '실패: ' + ((body && body.message) || res.body || res.error || res.status || '응답 형식 확인 필요') });
                fail++;
            }
            renderDiff();
            // 재시도 후에도 연결 끊김·429가 풀리지 않거나 계정 인증 실패(401·403)면 나머지 기록을 계속 보내지 않고 중단한다.
            if (!succeeded && (!res.status || res.status === 401 || res.status === 403 || res.status === 429)) {
                aborted = true;
                st.className = 'auto-status warn';
                st.textContent = '업로드 중단 — 갱신 ' + ok + ' · 변화 없음 ' + same + ' · 실패 ' + fail + ' · 미전송 ' + (rows.length - i - 1) + ' (결과 칸 확인 후 서버 기록을 다시 비교하세요)';
                break;
            }
            await sleep(UPLOAD_GAP_MS);
        }
        if (!aborted) {
            st.className = 'auto-status ' + (fail ? 'warn' : 'hit');
            st.textContent = '끝 — 갱신 ' + ok + (same ? ' · 변화 없음 ' + same : '') + (fail ? ' · 실패 ' + fail + ' (결과 칸 참고)' : '');
        }
        } catch (e) {
            console.error('[Scan] upload', e);
            st.className = 'auto-status warn'; st.textContent = '업로드 중단 — ' + e.message;
        } finally {
            state.uploading = false; state.uploadStopAsked = false; renderButtons(); renderDiff();
        }
        if (ok > 0 && updatedButtons.size && state.server && state.serverDj) {
            await sleep(300);
            await loadAfter(Array.from(updatedButtons));
        }
    }

    // ── 연결 ─────────────────
    function init() {
        if (!$('scan-card')) return;
        bindOptions();
        $('scan-start-btn').addEventListener('click', runScan);
        $('scan-stop-btn').addEventListener('click', () => { state.stopAsked = true; });
        $('scan-clear-btn').addEventListener('click', () => {
            if (state.running || state.readingImages || state.uploading || state.comparing || !state.items.length) return;
            if (!confirm('읽은 곡 ' + state.items.length + '개를 지울까요?')) return;
            state.items.forEach(it => { if (it.table) URL.revokeObjectURL(it.table); });
            state.items = []; state.results.clear(); state.skip.clear();
            state.after = null;
            resetDiffFilter();
            state.exportMsg = ''; state.exportTone = '';
            setStatus('아직 읽은 곡이 없습니다', '');
            renderAll();
        });
        $('scan-files').addEventListener('change', (e) => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) readImages(fs); });
        document.querySelectorAll('input[name="scan-filter"]').forEach(r => r.addEventListener('change', renderList));
        $('scan-list').addEventListener('click', onListClick);
        $('scan-list').addEventListener('change', onListChange);
        $('scan-diff').addEventListener('change', onDiffChange);
        $('scan-diff').addEventListener('click', onDiffClick);
        $('scan-compare-btn').addEventListener('click', async () => { state.exportMsg = ''; state.exportTone = ''; if (await loadServer()) renderDiff(); });
        $('scan-checks').addEventListener('click', onHelperClick);
        $('scan-account-state').addEventListener('click', (e) => {
            if (e.target.closest('[data-scan-options]')) {
                VMH.Tabs.show('options');
                $('opt-scan').scrollIntoView({ block: 'start', behavior: 'smooth' });
            }
        });
        $('scan-upload-btn').addEventListener('click', () => {
            if (state.uploading) { state.uploadStopAsked = true; renderButtons(); return; }
            upload();
        });
        if ($('scan-retry-btn')) $('scan-retry-btn').addEventListener('click', () => upload(true));
        $('scan-dj-input').addEventListener('change', () => {
            renderChecks(); renderProgress();
            if (state.server || state.serverDj !== opts.dj) {
                state.server = null; state.serverDj = ''; state.before = null; state.after = null;
                renderDiff();
                $('scan-compare-note').textContent = 'DJ 이름이 바뀌었습니다 — 다시 비교하세요';
            }
        });

        // 이 탭에서 Ctrl+V로 컬렉션 스샷을 붙여넣으면 읽는다 (다른 탭의 붙여넣기는 각자 자기 탭만 본다)
        window.addEventListener('paste', (e) => {
            if (VMH.Tabs.active !== 'scan' || state.running) return;
            if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
            const files = Array.from((e.clipboardData && e.clipboardData.items) || []).filter(i => i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
            if (files.length) { e.preventDefault(); readImages(files); }
        });
        VMH.Tabs.onChange((tab) => { if (tab === 'scan') { checkHelper(); renderAll(); } });
        Hub.onChange(renderChecks);
        // 올리지 않은 결과가 있으면 새로고침·닫기 전에 한 번 묻는다
        window.addEventListener('beforeunload', (e) => {
            if (hasUnsavedReadings()) { e.preventDefault(); e.returnValue = ''; }
        });
        // 웹에서는 127.0.0.1을 부르는 순간 브라우저가 "로컬 네트워크 접근"을 물을 수 있다 — 매칭만 쓰는 사람에게 묻지 않게
        // 이 탭을 열었을 때만 확인한다. 프로그램을 켜고 브라우저로 돌아오면(focus) 다시 확인한다
        window.addEventListener('focus', () => { if (VMH.Tabs.active === 'scan' && !state.helper && !state.running && !state.launching) checkHelper(); });
        if (sameOriginHelper || VMH.Tabs.active === 'scan') checkHelper();
        bindAccount();
        renderAll();
        // 곡 정보·자켓 해시는 층수 측정기가 페이지를 연 뒤에 받는다 — 다 받으면 상태 줄을 다시 그린다 (최대 60초)
        if (!dbReady()) {
            let tries = 0;
            const t = setInterval(() => {
                if (dbReady() || ++tries >= 60) { clearInterval(t); if (dbReady()) renderChecks(); }
            }, 1000);
        }
    }

    init();
    global.VMH = global.VMH || {};
    // helperCall·checkHelper는 자동 방장 봇(auto-host.js)도 쓴다 — 도우미 주소를 두 곳에서 따로 두드리면
    // 브라우저가 로컬 접근 권한을 또 묻는다
    // helperHtml·onHelperClick·onHelper는 방장 봇 탭의 도우미 줄 (도우미 상태가 바뀌면 onHelper로 알린다)
    global.VMH.Scan = { state, readImages, readNow, helperCall, checkHelper,
                        helperHtml, onHelperClick, onHelper: (cb) => helperListeners.push(cb) };
})(window);
