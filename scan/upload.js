/* 성과 스캔 서버 기록 비교 및 V-ARCHIVE 업로드 실행기 (VMH.ScanUpload).
   lib/varchive.js로 서버 스냅샷을 받고, helper.py(/helper/upload)로 갱신 기록을 전송한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Reader = global.VMH.ScanReader;
    const Store = global.VMH.ScanStore;
    const Helper = global.VMH.Helper;
    const VArchive = global.VMH.VArchive;
    const sleep = (ms) => global.VMH.ScreenCapture.sleep(ms);
    const $ = (id) => document.getElementById(id);
    const { state, opts } = Store;

    function fetchServerSnapshot(dj, buttons = Reader.BUTTONS, onRetry = null, checkAbort = true) {
        return VArchive.fetchSnapshot(dj, {
            buttons,
            onRetry,
            shouldAbort: checkAbort ? () => opts.dj !== dj : () => false
        });
    }

    async function loadServer(cb = {}) {
        const onRenderButtons = cb.onRenderButtons || (() => {});
        if (state.comparing || state.uploading) return false;
        const dj = opts.dj;
        if (!dj) {
            $('scan-compare-note').innerHTML = '<b>옵션 탭</b>에서 DJ 이름을 먼저 넣으세요';
            return false;
        }
        $('scan-compare-note').textContent = '서버 기록을 받는 중…';
        Store.setPhase('comparing');
        onRenderButtons();
        let snap;
        try {
            snap = await fetchServerSnapshot(dj, Reader.BUTTONS, (n, waitMs) => {
                $('scan-compare-note').textContent = '서버 기록 조회 오류 — ' + Math.round(waitMs / 1000) + '초 후 재시도 (' + n + '/' + Store.NET_RETRY_MAX + ')…';
            });
        } catch (e) {
            $('scan-compare-note').textContent = '서버 기록을 못 받았습니다: ' + e.message + ' (DJ 이름을 확인하세요)';
            return false;
        } finally {
            if (state.phase === 'comparing') Store.setPhase('idle');
            onRenderButtons();
        }
        // 요청을 기다리는 동안 DJ 이름이 바뀌었으면 옛 계정의 비교 결과로 덮지 않는다.
        if (!snap || opts.dj !== dj) return false;
        state.server = snap.records;
        state.serverDj = dj;
        state.before = { top50: snap.top50, summary: snap.summary };
        state.after = null;
        return true;
    }

    async function loadAfter(buttons, cb = {}) {
        const onRenderDiff = cb.onRenderDiff || (() => {});
        const dj = state.serverDj;
        if (!dj || !state.server || state.afterLoading) return false;
        const targetButtons = (buttons && buttons.length ? buttons : Reader.BUTTONS)
            .filter((b, i, a) => Reader.BUTTONS.includes(b) && a.indexOf(b) === i);
        if (!targetButtons.length) return false;
        state.afterLoading = true;
        onRenderDiff();
        try {
            const snap = await fetchServerSnapshot(dj, targetButtons, null, false);
            if (!snap || state.serverDj !== dj) return false;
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
            VArchive.notifyUpdated();
            return true;
        } catch (e) {
            console.error('[Scan] after-upload fetch', e);
            return false;
        } finally {
            state.afterLoading = false;
            onRenderDiff();
        }
    }

    async function upload(failedOnly = false, cb = {}) {
        const onRenderButtons = cb.onRenderButtons || (() => {});
        const onRenderDiff = cb.onRenderDiff || (() => {});
        const onRowResult = cb.onRowResult || ((_rowKey, _res, _up) => onRenderDiff());

        if (Store.isBusy() || !state.account) return;
        const account = Object.assign({}, state.account);
        const up = Store.diffRows().up;
        // 계정·곡·수치는 첫 await 전에 고정한다.
        const rows = Store.pickedRows(up).filter(r => !failedOnly || (Store.resultOf(r) && !Store.resultOf(r).ok)).map(r => {
            const s = Store.songOf(r.item.id);
            const record = { name: s.name, button: r.cell.button, pattern: Store.PAT_FULL[r.cell.pattern], score: r.rate, maxCombo: r.max ? 1 : 0 };
            if (Store.isDupName(s.name)) record.composer = s.composer;
            return { key: Store.resultKey(r, account), rowKey: r.key, record };
        });
        if (!rows.length) return;
        Store.setPhase('uploading');
        state.uploadStopAsked = false;
        onRenderButtons();
        onRenderDiff();
        const st = $('scan-upload-status');
        st.hidden = false;
        let ok = 0, fail = 0, same = 0, aborted = false;
        const updatedButtons = new Set();
        try {
            await Helper.check();
            if (!state.helper) {
                await sleep(1500);
                await Helper.check();
            }
            if (!state.helper) { st.className = 'auto-status warn'; st.textContent = '업로드는 도우미 프로그램이 대신 보냅니다 — ' + Helper.NO_HELPER; return; }
            if (!(state.helper.version >= Helper.MIN_VERSION)) { st.className = 'auto-status warn'; st.textContent = '도우미 프로그램이 오래되었습니다 — 새로 받아 켜 주세요'; return; }
            const base = Helper.state.base;
            for (let i = 0; i < rows.length; i++) {
                if (state.uploadStopAsked) {
                    aborted = true;
                    st.className = 'auto-status warn';
                    st.textContent = '업로드 중지됨 — 갱신 ' + ok + ' · 변화 없음 ' + same + ' · 실패 ' + fail + ' · 미전송 ' + (rows.length - i);
                    break;
                }
                const r = rows[i], record = r.record;
                const label = record.name + (record.composer ? ' (' + record.composer + ')' : '') + ' ' + record.button + 'B ' + record.pattern;
                if (Store.isDupName(record.name) && !record.composer) {
                    const failRes = { ok: false, text: '실패: 같은 제목의 곡을 구분할 작곡가 정보가 없습니다' };
                    state.results.set(r.key, failRes);
                    fail++;
                    onRowResult(r.rowKey, failRes, up);
                    continue;
                }
                let res = null, body = null, succeeded = false;
                for (let attempt = 0; attempt <= Store.NET_RETRY_MAX; attempt++) {
                    if (state.uploadStopAsked) break;
                    st.className = 'auto-status live';
                    st.textContent = '계정 ' + account.userNo + '에 올리는 중 ' + (i + 1) + ' / ' + rows.length + ' — ' + label + (attempt ? ' (재시도 ' + attempt + '/' + Store.NET_RETRY_MAX + ')' : '');
                    try { res = await Helper.call('/helper/upload', { userNo: account.userNo, token: account.token, record }, base); }
                    catch { res = { ok: false, status: 0, body: '연결이 끊겨 전송 결과를 확인하지 못했습니다. 서버 기록을 다시 비교하세요' }; }
                    body = null; try { body = JSON.parse(res.body); } catch { /* 글자 그대로 보여준다 */ }
                    if (res.ok && body && body.success === true && typeof body.update === 'boolean') { succeeded = true; break; }
                    // 연결 끊김·429(요청 제한)·5xx(서버 오류)는 일시적일 수 있으므로 잠시 뒤 재시도한다.
                    const retryable = !res.status || res.status === 429 || res.status >= 500;
                    if (!retryable || attempt === Store.NET_RETRY_MAX || state.uploadStopAsked) break;
                    const waitMs = (res.status === 429 ? 3000 : 2000) * Math.pow(2, attempt);
                    st.className = 'auto-status warn';
                    st.textContent = '전송 오류(' + (res.status || '연결 끊김') + ') — ' + Math.round(waitMs / 1000) + '초 후 재시도 (' + (attempt + 1) + '/' + Store.NET_RETRY_MAX + ') · ' + label;
                    await sleep(waitMs);
                }
                if (state.uploadStopAsked && !res) {
                    aborted = true;
                    st.className = 'auto-status warn';
                    st.textContent = '업로드 중지됨 — 갱신 ' + ok + ' · 변화 없음 ' + same + ' · 실패 ' + fail + ' · 미전송 ' + (rows.length - i);
                    break;
                }
                let rowRes;
                if (succeeded) {
                    const updated = body.update;
                    rowRes = { ok: true, text: updated ? '갱신됨' : '변화 없음' };
                    state.results.set(r.key, rowRes);
                    if (updated) { ok++; updatedButtons.add(record.button); }
                    else same++;
                } else {
                    rowRes = { ok: false, text: '실패: ' + ((body && body.message) || res.body || res.error || res.status || '응답 형식 확인 필요') };
                    state.results.set(r.key, rowRes);
                    fail++;
                }
                onRowResult(r.rowKey, rowRes, up);
                // 재시도 후에도 연결 끊김·429가 풀리지 않거나 계정 인증 실패(401·403)면 나머지 기록을 계속 보내지 않고 중단한다.
                if (!succeeded && (!res.status || res.status === 401 || res.status === 403 || res.status === 429)) {
                    aborted = true;
                    st.className = 'auto-status warn';
                    st.textContent = '업로드 중단 — 갱신 ' + ok + ' · 변화 없음 ' + same + ' · 실패 ' + fail + ' · 미전송 ' + (rows.length - i - 1) + ' (결과 칸 확인 후 서버 기록을 다시 비교하세요)';
                    break;
                }
                await sleep(Store.UPLOAD_GAP_MS);
            }
            if (!aborted) {
                st.className = 'auto-status ' + (fail ? 'warn' : 'hit');
                st.textContent = '끝 — 갱신 ' + ok + (same ? ' · 변화 없음 ' + same : '') + (fail ? ' · 실패 ' + fail + ' (결과 칸 참고)' : '');
            }
        } catch (e) {
            console.error('[Scan] upload', e);
            st.className = 'auto-status warn';
            st.textContent = '업로드 중단 — ' + e.message;
        } finally {
            if (state.phase === 'uploading') Store.setPhase('idle');
            state.uploadStopAsked = false;
            onRenderButtons();
            onRenderDiff();
        }
        if (ok > 0 && updatedButtons.size && state.server && state.serverDj) {
            await sleep(300);
            await loadAfter(Array.from(updatedButtons), { onRenderDiff });
        }
    }

    // 스캔이 목록 끝까지 정상 완료됐을 때 자동으로 서버 비교 → 업로드까지 이어서 실행한다.
    async function autoFinish(cb = {}) {
        const onRenderButtons = cb.onRenderButtons || (() => {});
        const onRenderDiff = cb.onRenderDiff || (() => {});
        const st = $('scan-upload-status');
        if (!opts.dj) {
            $('scan-compare-note').innerHTML = '<b>옵션 탭</b>에서 DJ 이름을 먼저 넣으세요';
            st.hidden = false; st.className = 'auto-status warn';
            st.textContent = '자동 비교·업로드 건너뜀 — 옵션 탭에서 DJ 이름을 먼저 설정하세요';
            return;
        }
        if (!await loadServer({ onRenderButtons })) {
            st.hidden = false; st.className = 'auto-status warn';
            st.textContent = '자동 비교·업로드 중단 — 서버 기록을 받지 못했습니다';
            return;
        }
        onRenderDiff();
        if (!opts.autoUpload || Store.isBusy() || !state.items.length) return;
        const { up } = Store.diffRows();
        const todo = Store.pickedRows(up);
        const checkN = state.items.filter(Store.needsCheck).length;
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
        await upload(false, cb);
    }

    global.VMH.ScanUpload = {
        fetchServerSnapshot,
        loadServer,
        loadAfter,
        upload,
        autoFinish
    };
})(typeof window !== 'undefined' ? window : globalThis);
