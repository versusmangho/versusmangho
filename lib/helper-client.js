/* 로컬 도우미(helper.py / vmh-helper.exe) 공용 클라이언트.
   성과 스캔(scan/)과 자동 방장 봇(auto-host.js)이 함께 사용한다. */
(function (global) {
    'use strict';

    const sleep = (ms) => (global.VMH?.ScreenCapture?.sleep
        ? global.VMH.ScreenCapture.sleep(ms)
        : global.VMH?.WorkerTimer?.sleep
            ? global.VMH.WorkerTimer.sleep(ms)
            : new Promise(r => setTimeout(r, ms)));
    const esc = (s) => (global.VMH?.escapeHtml ? global.VMH.escapeHtml(s) : String(s));

    const HELPER_URL = 'http://127.0.0.1:8777';
    const HELPER_DOWNLOAD = 'download/vmh-helper.exe?v=10';
    const HELPER_MIN_VERSION = 9;
    const HELPER_SCHEME = 'vmh://start';
    const LAUNCH_WAIT_MS = 15000;
    const LAUNCH_STEP = 600;
    const NO_HELPER = '도우미를 실행한 뒤 다시 시도하세요. 처음이라면 준비 목록에서 다운로드하세요.';

    const isWindows = () => /Windows/.test(global.navigator?.userAgent || '');
    const isSameOrigin = () => {
        const loc = global.location;
        return !!(loc && loc.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(loc.hostname));
    };
    const getBases = () => (isSameOrigin() ? ['', HELPER_URL] : [HELPER_URL]);

    const state = {
        helper: null,
        helperChecked: false,
        launching: false,
        launchFailed: false,
        lnaAsking: false,
        lnaDenied: false,
        base: getBases()[0]
    };

    const listeners = [];
    function notify() {
        listeners.forEach(cb => { try { cb(); } catch (e) { console.error('[Helper]', e); } });
    }

    async function fetchJson(url, init, timeoutMs) {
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

    async function call(path, body, base = state.base, timeoutMs = path === '/helper/upload' ? 30000 : 8000) {
        const init = { headers: { 'X-VMH': '1' }, cache: 'no-store' };
        if (body) {
            init.method = 'POST';
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }
        const { res, data } = await fetchJson(base + path, init, timeoutMs);
        if (!res.ok && res.status === 404) throw new Error('no-helper');
        if (!data || typeof data !== 'object') throw new Error('bad-helper-response');
        return data;
    }

    async function lnaState() {
        if (!global.navigator?.permissions) return null;
        for (const name of ['loopback-network', 'local-network-access']) {
            try { return (await global.navigator.permissions.query({ name })).state; } catch { /* 모르는 이름 */ }
        }
        return null;
    }

    async function probe(deadline = Infinity) {
        for (const base of getBases()) {
            if (Date.now() >= deadline) break;
            try {
                const s = await call('/helper/status', null, base, Math.min(8000, deadline - Date.now()));
                if (s && s.ok) { state.base = base; return s; }
            } catch { /* 다음 주소 */ }
        }
        return null;
    }

    let checking = null;
    function check() {
        if (checking) return checking;
        checking = checkOnce().finally(() => { checking = null; });
        return checking;
    }

    async function checkOnce() {
        const sameOrigin = isSameOrigin();
        state.helper = null;
        state.lnaAsking = !sameOrigin && (await lnaState()) === 'prompt';
        if (state.lnaAsking) notify();
        state.helper = await probe();
        state.lnaDenied = !state.helper && !sameOrigin && (await lnaState()) === 'denied';
        state.lnaAsking = false;
        state.helperChecked = true;
        notify();
        return state.helper;
    }

    async function launch() {
        if (state.launching) return null;
        state.launching = true;
        state.launchFailed = false;
        notify();
        const until = Date.now() + LAUNCH_WAIT_MS;
        try {
            global.location.href = HELPER_SCHEME;
            while (Date.now() < until) {
                await new Promise(r => setTimeout(r, LAUNCH_STEP));
                const s = await probe(until);
                if (s) { state.helper = s; state.helperChecked = true; return s; }
            }
            state.launchFailed = true;
            return null;
        } finally {
            state.launching = false;
            notify();
        }
    }

    function invalidate() {
        if (state.helper === null) return;
        state.helper = null;
        notify();
    }

    function statusHtml(need, compact = false) {
        const h = state.helper;
        const name = compact ? '' : '도우미 ';
        if (h && !(h.version >= HELPER_MIN_VERSION)) {
            return '<div>도우미 업데이트 필요'
                + '<div class="scan-helper-actions"><button type="button" class="secondary" data-act="helper-download">새 버전 다운로드</button>'
                + '<button type="button" class="secondary" data-act="helper-retry">다시 확인</button></div>'
                + '<small>기존 도우미를 종료하고 새 버전을 실행하세요.</small></div>';
        }
        return h
            ? '<button type="button" class="secondary" disabled>도우미 연결됨</button>' + (h.windows ? '' : ' · 자동 키 입력은 Windows에서만 지원')
            : state.lnaAsking ? '<span>연결 권한을 허용해 주세요.<br><small>브라우저의 <b>"이 기기의 다른 앱 및 서비스에 액세스"</b>에서 <b>허용</b>을 선택하세요.</small></span>'
            : !state.helperChecked ? name + '연결 확인 중…'
            : state.lnaDenied ? '<span>연결 권한이 차단되어 있습니다.<br><small>주소창의 <b>사이트 설정</b>에서 로컬 네트워크 접근을 허용한 뒤 새로고침하세요.</small></span>'
            : state.launching ? '<div><button type="button" class="scan-helper-connect" disabled>연결 중…</button><br><small>프로그램을 열지 묻는 창이 나타나면 <b>열기</b>를 누르세요.</small></div>'
            : '<div>' + name + '실행 필요<div class="scan-helper-actions">'
              + (isWindows() ? '<button type="button" class="scan-helper-connect" data-act="helper-open">도우미 연결</button>' : '')
              + '<button type="button" class="secondary" data-act="helper-download">처음 사용: 다운로드</button>'
              + '<button type="button" class="secondary" data-act="helper-retry">다시 확인</button></div>'
              + '<small>' + (state.launchFailed
                ? '실행을 확인하지 못했습니다. 받은 파일을 직접 실행한 뒤 <b>다시 확인</b>을 누르세요.'
                : '처음에는 다운로드한 파일을 직접 실행하세요. ' + esc(need)) + '</small></div>';
    }

    function onClick(e) {
        const button = e.target.closest('button[data-act]');
        if (!button || button.disabled) return;
        if (button.dataset.act === 'helper-retry') check();
        else if (button.dataset.act === 'helper-open') launch();
        else if (button.dataset.act === 'helper-download') {
            if (global.VMH?.UI?.downloadUrl) global.VMH.UI.downloadUrl(HELPER_DOWNLOAD, 'vmh-helper.exe');
            else {
                const link = document.createElement('a');
                link.href = HELPER_DOWNLOAD;
                link.download = 'vmh-helper.exe';
                document.body.appendChild(link);
                link.click();
                link.remove();
            }
        }
    }

    const Helper = {
        URL: HELPER_URL,
        DOWNLOAD: HELPER_DOWNLOAD,
        MIN_VERSION: HELPER_MIN_VERSION,
        NO_HELPER,
        state,
        fetchJson,
        call,
        probe,
        check,
        launch,
        lnaState,
        invalidate,
        isReady: (minVer = HELPER_MIN_VERSION) => !!(state.helper && state.helper.version >= minVer),
        statusHtml,
        onClick,
        onChange: (cb) => { if (typeof cb === 'function') listeners.push(cb); }
    };

    global.VMH = global.VMH || {};
    global.VMH.Helper = Helper;
})(typeof window !== 'undefined' ? window : globalThis);
