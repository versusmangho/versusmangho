/* 성과 스캔 캡처·스캔 루프·스샷 파일 읽기 (VMH.ScanCapture).
   실시간 공유 프레임 판독(readNow/readFrame), 자동 키 입력 루프(runScan),
   파일·클립보드 이미지 판독(readImages)을 담당한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Reader = global.VMH.ScanReader;
    const Store = global.VMH.ScanStore;
    const Hub = global.VMH.CaptureHub;
    const Helper = global.VMH.Helper;
    const sleep = (ms) => global.VMH.ScreenCapture.sleep(ms);
    const { state, opts } = Store;

    const baseTitle = typeof document !== 'undefined' ? document.title : '';
    const setTitle = (t) => { if (typeof document !== 'undefined') document.title = t ? t + ' · ' + baseTitle : baseTitle; };

    let lastJacketY = null;   // 직전에 찾은 선택 줄 자리 — 다음 읽기는 그 근처부터 찾는다
    function resetHint() { lastJacketY = null; }

    async function readNow() {
        const g = await Hub.grab();
        if (!g || g.stale) return { ok: false, reason: 'no-frame' };
        const r = Reader.read(g.frame, g.W, g.H, Store.jackets(), lastJacketY);
        if (r.ok) lastJacketY = r.jacket.y;
        return r;
    }

    // 한 장만 읽는다 — 읽힌 값은 그대로 믿고, 못 읽은 프레임일 때만 조금 뒤 다시 받아 본다.
    // deps는 단위 테스트에서 주입할 때만 사용한다.
    async function readFrame(deps = {}) {
        const doRead = deps.readNow || readNow;
        const doSleep = deps.sleep || sleep;
        const tries = deps.tries !== undefined ? deps.tries : Store.READ_TRIES;
        const gap = deps.retryGapMs !== undefined ? deps.retryGapMs : Store.RETRY_GAP_MS;
        if (state.stopAsked) throw new Error('stop');
        let r = await doRead();
        for (let i = 1; i < tries && !r.ok && !state.stopAsked; i++) {
            await doSleep(gap);
            r = await doRead();
        }
        if (state.stopAsked) throw new Error('stop');
        return r;
    }

    async function pressDown(onStatus) {
        for (let attempt = 0; attempt <= Store.SCAN_RETRY_MAX; attempt++) {
            if (state.stopAsked) throw new Error('stop');
            let k;
            try { k = await Helper.call('/helper/key', { key: 'down', hold: opts.hold }); }
            catch { k = { ok: false, error: 'no-helper' }; }
            // 포커스 이탈(브라우저 클릭 = 멈춤)·권한/환경 오류는 즉시 멈추고, 일시적 도우미 연결 오류만 재시도한다
            if (k.ok || k.error !== 'no-helper' || attempt === Store.SCAN_RETRY_MAX) return k;
            if (onStatus) onStatus('도우미 응답 대기 중… 재시도 (' + (attempt + 1) + '/' + Store.SCAN_RETRY_MAX + ')', 'warn');
            await sleep(Store.SCAN_RETRY_WAIT_MS);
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

    async function runScan(cb = {}) {
        const onStatus = cb.onStatus || (() => {});
        const onRenderButtons = cb.onRenderButtons || (() => {});
        const onRenderAll = cb.onRenderAll || (() => {});
        const onAutoFinish = cb.onAutoFinish || null;

        if (Store.isBusy()) return;
        if (global.VMH.AutoHost && global.VMH.AutoHost.busy()) {
            onStatus('방장 봇이 작업 중입니다 — 끝난 뒤 스캔을 시작하세요', 'warn');
            return;
        }
        Store.setPhase('scanning');
        state.stopAsked = false;
        onRenderButtons();
        let added = 0, read = 0, endNote = '';
        let prepared = false;
        let done = false;
        try {
            await Helper.check();
            if (state.stopAsked) throw new Error('stop');
            if (!Hub.isRunning()) { endNote = '먼저 오른쪽 위 "게임 화면 연결"로 게임 화면을 공유하세요'; return; }
            if (!Store.dbReady()) { endNote = '곡 정보·자켓 해시를 아직 못 받았습니다 — 층수 측정기 탭의 상태를 확인하세요'; return; }
            if (!state.helper) { endNote = Helper.NO_HELPER + '. 스샷 파일로 읽기는 프로그램 없이도 됩니다'; return; }
            if (!state.helper.windows) { endNote = '도우미가 Windows가 아니라 키를 보낼 수 없습니다'; return; }
            if (!(state.helper.version >= Helper.MIN_VERSION)) { endNote = '도우미 프로그램이 오래되었습니다 — 새로 받아 켜 주세요'; return; }
            prepared = true;
            await Hub.setFrameRate(Store.SCAN_FPS);
            for (let s = Store.COUNTDOWN_S; s > 0; s--) {
                if (state.stopAsked) throw new Error('stop');
                onStatus(s + '초 안에 게임 창을 클릭하세요', 'live');
                setTitle(s + '초');
                await sleep(1000);
            }
            let r = await readFrame();
            if (!r.ok) { endNote = readFailText(r); throw new Error('read'); }
            let prevId = r.id, same = 0;
            const scanFirst = r.id;   // 파일로 읽은 첫 곡은 이번 스캔 목록의 시작점이 아니다
            if (Store.addReading(r) === 'added') added++;
            read++;
            while (!state.stopAsked) {
                onStatus('읽는 중 — ' + read + '곡 (새로 ' + added + ') · 멈추려면 브라우저를 클릭', 'live');
                setTitle(read + '곡');
                const k = await pressDown(onStatus);
                if (!k.ok) { endNote = stopReason(k); break; }
                await sleep(opts.delay);
                r = await readFrame();
                if (r.ok && r.id === prevId) {
                    // 화면이 늦게 바뀌는 중일 수 있다 — 조금 더 지켜본다
                    const until = performance.now() + Store.LAG_WAIT_MS;
                    while (r.ok && r.id === prevId && performance.now() < until && !state.stopAsked) {
                        await sleep(Store.RETRY_GAP_MS);
                        r = await readFrame();
                    }
                }
                for (let attempt = 0; !r.ok && attempt < Store.SCAN_RETRY_MAX && !state.stopAsked; attempt++) {
                    onStatus(readFailText(r) + ' — 재시도 (' + (attempt + 1) + '/' + Store.SCAN_RETRY_MAX + ')', 'warn');
                    await sleep(Store.SCAN_RETRY_WAIT_MS);
                    r = await readFrame();
                }
                if (!r.ok) { endNote = readFailText(r) + ' — 멈췄습니다'; break; }
                if (r.id === prevId) {
                    if (++same >= Store.END_SAME) { endNote = '목록 끝'; break; }
                    continue;
                }
                same = 0;
                if (r.id === scanFirst && read > 1) { endNote = '목록 끝 (첫 곡으로 돌아옴)'; break; }
                prevId = r.id;
                if (Store.addReading(r) === 'added') added++;
                read++;
            }
            if (state.stopAsked && !endNote) endNote = '멈춤';
        } catch (e) {
            if (e.message === 'stop') endNote = '멈춤';
            else if (e.message !== 'read') { console.error('[Scan]', e); endNote = '오류로 멈췄습니다: ' + e.message; }
        } finally {
            if (prepared) await Hub.setFrameRate(Store.IDLE_FPS);
            if (state.phase === 'scanning') Store.setPhase('idle');
            setTitle('');
            done = /^목록 끝/.test(endNote);
            onStatus(
                endNote + ' — 이번에 ' + read + '곡 읽음, 새로 ' + added + '곡. 모두 ' + state.items.length + '곡' +
                (done ? '' : ' (다시 누르면 지금 곡부터 이어서 읽습니다)'),
                done ? 'hit' : 'warn'
            );
            onRenderAll();
        }
        if (done && opts.autoUpload && state.items.length && onAutoFinish) await onAutoFinish();
    }

    async function readImages(files, cb = {}) {
        const onStatus = cb.onStatus || (() => {});
        const onRenderButtons = cb.onRenderButtons || (() => {});
        const onRenderAll = cb.onRenderAll || (() => {});

        if (Store.isBusy()) return;
        if (!Store.dbReady()) {
            onStatus('곡 정보·자켓 해시를 아직 못 받았습니다 — 층수 측정기 탭의 상태를 확인하세요', 'warn');
            return;
        }
        Store.setPhase('reading');
        onRenderButtons();
        let added = 0, fail = 0, same = 0;
        try {
            for (const f of files) {
                let bmp = null;
                try {
                    bmp = await createImageBitmap(f);
                    // 창 테두리·21:9 여백이 있으면 게임 화면만 (실시간 공유와 같은 보정)
                    const r0 = global.VMH.ScreenCapture.findGameRect(bmp, bmp.width, bmp.height);
                    const src = r0 && !global.VMH.ScreenCapture.isFullRect(r0, bmp.width, bmp.height)
                        ? global.VMH.ImgHash.cropToCanvas(bmp, r0.x, r0.y, r0.w, r0.h)
                        : bmp;
                    const r = Reader.read(src, src.width, src.height, Store.jackets());
                    if (!r.ok) { fail++; continue; }
                    Store.addReading(r) === 'added' ? added++ : same++;
                } catch (e) { console.error('[Scan] image', e); fail++; }
                finally { if (bmp) bmp.close(); }
            }
            onStatus(
                '스샷 ' + files.length + '장: 새로 ' + added + '곡' +
                (same ? ', 이미 있음 ' + same : '') +
                (fail ? ', 못 읽음 ' + fail + ' (컬렉션 MUSIC DATA 화면이 아님)' : '') +
                ' · 모두 ' + state.items.length + '곡',
                fail ? 'warn' : 'hit'
            );
        } finally {
            if (state.phase === 'reading') Store.setPhase('idle');
            onRenderAll();
        }
    }

    global.VMH.ScanCapture = {
        readNow,
        readFrame,
        pressDown,
        stopReason,
        readFailText,
        runScan,
        readImages,
        resetHint
    };
})(typeof window !== 'undefined' ? window : globalThis);
