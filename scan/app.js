/* 성과 스캔 탭 컨트롤러 (VMH.Scan).
   검토 목록 렌더링·옵션/계정 바인딩·이벤트 연결을 맡고,
   상태(ScanStore)·캡처(ScanCapture)·비교뷰(ScanDiffView)·업로드(ScanUpload)를 조합한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Reader = global.VMH.ScanReader;
    const Store = global.VMH.ScanStore;
    const Capture = global.VMH.ScanCapture;
    const DiffView = global.VMH.ScanDiffView;
    const Upload = global.VMH.ScanUpload;
    const Hub = global.VMH.CaptureHub;
    const Helper = global.VMH.Helper;
    const VArchive = global.VMH.VArchive;
    const SongDB = global.VMH.SongDB;
    const esc = global.VMH.escapeHtml;
    const $ = (id) => document.getElementById(id);
    const { state, opts } = Store;

    const sameOriginHelper = location.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    const helperCall = (...a) => Helper.call(...a);
    const checkHelper = () => Helper.check();
    const helperHtml = (...a) => Helper.statusHtml(...a);
    const onHelperClick = (e) => Helper.onClick(e);

    function setStatus(text, tone) {
        const el = $('scan-status');
        if (!el) return;
        el.textContent = text;
        el.className = 'auto-status' + (tone ? ' ' + tone : '');
    }

    // ── 옵션·계정 UI ─────────────────
    function bindOptions() {
        const dj = $('scan-dj-input'), delay = $('scan-delay-input'), hold = $('scan-hold-input'), autoUpload = $('scan-auto-upload');
        dj.value = opts.dj; delay.value = opts.delay; hold.value = opts.hold;
        if (autoUpload) {
            autoUpload.checked = opts.autoUpload;
            autoUpload.addEventListener('change', () => { opts.autoUpload = autoUpload.checked; Store.saveOpts(); DiffView.renderProgress(); });
        }
        dj.addEventListener('change', () => { opts.dj = dj.value.trim(); dj.value = opts.dj; Store.saveOpts(); });
        delay.addEventListener('change', () => { opts.delay = Store.clampInt(delay.value, Store.DELAY_MIN, 3000, Store.OPT_DEFAULT.delay); delay.value = opts.delay; Store.saveOpts(); });
        hold.addEventListener('change', () => { opts.hold = Store.clampInt(hold.value, 10, 500, Store.OPT_DEFAULT.hold); hold.value = opts.hold; Store.saveOpts(); });
    }

    function renderAccount(msg) {
        const a = state.account;
        const rem = $('scan-account-remember');
        $('scan-account-note').textContent = msg || (a
            ? '계정 번호 ' + a.userNo + (rem && rem.checked ? ' — 이 브라우저에 기억함' : ' — 페이지를 닫으면 잊습니다')
            : '고른 파일이 없습니다');
        $('scan-account-clear').hidden = !a;
        $('scan-account-state').innerHTML = '<button type="button" class="secondary" data-scan-options>업로드 설정</button>';
        DiffView.updateUploadBtn(Store.diffRows().up);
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
            const a = Store.parseAccount(reader.result);
            if (!a) {
                renderAccount('V-ARCHIVE 클라이언트 폴더의 account.txt를 선택하세요.' + (state.account ? ' 기존 계정 ' + state.account.userNo + '은 유지됩니다.' : ''));
                return;
            }
            state.account = a;
            state.skip.clear();
            Store.persistAccount($('scan-account-remember').checked);
            renderAccount();
            DiffView.renderDiff();
        };
        reader.readAsText(file);
    }

    function bindAccount() {
        const saved = Store.loadRememberedAccount();
        $('scan-account-remember').checked = !!saved;
        if (saved) state.account = Store.parseAccount(saved);
        $('scan-account-file').addEventListener('change', (e) => {
            const f = e.target.files && e.target.files[0];
            e.target.value = '';
            if (f) readAccount(f);
        });
        $('scan-account-remember').addEventListener('change', () => {
            Store.persistAccount($('scan-account-remember').checked);
            renderAccount();
        });
        $('scan-account-clear').addEventListener('click', () => {
            if (state.uploading) return;
            state.account = null;
            state.skip.clear();
            Store.persistAccount(false);
            renderAccount();
            DiffView.renderDiff();
        });
        renderAccount();
    }

    // ── 검토 목록 렌더링 ─────────────────
    const filter = () => (document.querySelector('input[name="scan-filter"]:checked') || {}).value || 'check';

    function renderChecks() {
        const h = state.helper;
        global.VMH.UI.renderCheckList($('scan-checks'), [
            { ready: !!h && h.version >= Helper.MIN_VERSION, name: '도우미', html: helperHtml('자동 스캔과 업로드에 필요합니다.', true) },
            { ready: Hub.isRunning(), name: '게임 화면', html: Hub.isRunning() ? '연결됨' : '헤더의 <b>게임 화면 연결</b>을 누르세요.' },
            { ready: Store.dbReady(), name: '곡 정보', html: Store.dbReady() ? '준비됨' : '불러오는 중…' }
        ]);
    }

    function renderButtons(cachedUp) {
        const locked = Store.isBusy();
        $('scan-start-btn').disabled = locked;
        $('scan-start-btn').textContent = state.items.length ? '▶ 이어서 스캔' : '▶ 스캔 시작';
        $('scan-stop-btn').disabled = !state.running;
        $('scan-clear-btn').disabled = locked || !state.items.length;
        $('scan-files').disabled = locked;
        $('scan-compare-btn').disabled = state.uploading || state.comparing;
        ['scan-account-file', 'scan-account-clear', 'scan-dj-input'].forEach(id => { $(id).disabled = state.uploading; });
        document.querySelectorAll('#scan-list input, #scan-list [data-act="confirm"]').forEach(el => { el.disabled = state.uploading; });
        DiffView.updateUploadBtn(cachedUp || Store.diffRows().up);
    }

    function itemHtml(item) {
        const s = Store.songOf(item.id), reasons = Store.itemReasons(item), check = Store.needsCheck(item);
        const recN = item.cells.filter(c => c.score !== null).length;
        const badges = (item.edited ? '<span class="tag scan-tag-edit">고침</span>' : '') +
            (reasons.length ? reasons.map(r => '<span class="tag scan-tag-warn">' + esc(r) + '</span>').join('')
            : '<span class="tag scan-tag-ok">판독 완료</span>');
        return '<div class="scan-item' + (check ? ' need' : '') + '" data-seq="' + item.seq + '">' +
            '<label class="scan-inc" title="업로드할 곡 선택"><input type="checkbox" data-act="include"' + (item.include ? ' checked' : '') + '></label>' +
            '<img class="scan-thumb" src="' + item.thumb + '" alt="" title="찍힌 자켓">' +
            '<img class="scan-jacket" src="' + esc(Store.jacketUrl(item.id)) + '" alt="" title="맞춘 곡의 자켓" loading="lazy">' +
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

    function renderList(cachedUp) {
        DiffView.renderProgress(cachedUp);
        const f = filter(), items = state.items;
        const inc = items.filter(it => it.include).length;
        $('scan-count').textContent = items.length ? '· ' + items.length + '곡 · 선택 ' + inc + '곡' : '';
        const shown = f === 'all' ? items : items.filter(Store.needsCheck);
        const list = $('scan-list');
        if (!items.length) { list.innerHTML = '<p class="scan-empty">아직 읽은 곡이 없습니다.</p>'; return; }
        if (!shown.length) { list.innerHTML = '<p class="scan-empty">확인이 필요한 곡이 없습니다. 전체를 보려면 위에서 <b>전체</b>를 고르세요.</p>'; return; }
        list.innerHTML = shown.map(itemHtml).join('');
        if (state.uploading) list.querySelectorAll('input, [data-act="confirm"]').forEach(el => { el.disabled = true; });
    }

    function renderAll() {
        const up = Store.diffRows().up;
        renderChecks();
        renderButtons(up);
        renderList(up);
        DiffView.renderDiff();
    }

    function itemBySeq(el) {
        const box = el.closest('.scan-item');
        return box ? state.items.find(it => it.seq === Number(box.dataset.seq)) : null;
    }

    function refreshItem(item, keepOpen) {
        const old = document.querySelector('.scan-item[data-seq="' + item.seq + '"]');
        if (!old) return;
        const active = document.activeElement;
        const focusMeta = active && old.contains(active) ? { act: active.dataset.act, cell: active.dataset.cell } : null;
        const tmp = document.createElement('div');
        tmp.innerHTML = itemHtml(item);
        const box = tmp.firstChild;
        if (keepOpen) {
            const d = box.querySelector('.scan-detail');
            d.innerHTML = detailHtml(item);
            d.hidden = false;
            box.querySelector('[data-act="more"]').textContent = '접기';
        }
        old.replaceWith(box);
        if (focusMeta && focusMeta.act) {
            const sel = '[data-act="' + focusMeta.act + '"]' + (focusMeta.cell ? '[data-cell="' + focusMeta.cell + '"]' : '');
            const target = box.querySelector(sel);
            if (target) target.focus();
        }
        const items = state.items;
        $('scan-count').textContent = '· ' + items.length + '곡 · 선택 ' + items.filter(it => it.include).length + '곡';
        DiffView.renderDiff();
    }

    let songOptionMap = null;
    function resetSongOptions() { songOptionMap = null; }
    function fillSongOptions() {
        if (songOptionMap || !Store.dbReady()) return;
        songOptionMap = new Map();
        const opts2 = Object.values(Store.songMap()).map(s => {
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
            item.checked = !item.checked;
            item.include = item.checked || !Store.needsCheck(item);
            refreshItem(item, true);
        }
    }

    function onListChange(e) {
        if (state.uploading) return;
        const act = e.target.dataset.act, item = itemBySeq(e.target);
        if (!item) return;
        if (act === 'include') {
            item.include = e.target.checked;
            if (item.include && Store.needsCheck(item)) item.checked = true;
            refreshItem(item, !e.target.closest('.scan-item').querySelector('.scan-detail').hidden);
        } else if (act === 'score' || act === 'max') {
            const c = item.cells.find(x => x.button + x.pattern === e.target.dataset.cell);
            if (!c) return;
            if (act === 'score') {
                const v = e.target.value.trim(), n = v === '' ? null : Number(v);
                if (v !== '' && (!/^\d{1,7}$/.test(v) || !Number.isInteger(n) || n > 1000000)) {
                    e.target.value = c.score === null ? '' : c.score;
                    setStatus('점수는 0~1000000 사이의 정수로 넣으세요', 'warn');
                    return;
                }
                c.score = n;
                c.rate = n === null ? undefined : Reader.rateOf(n);
            } else {
                c.max = e.target.checked;
            }
            c.flags = c.flags.filter(f => act === 'max' ? f !== 'MAX' : f !== '숫자' && f !== '자리수');
            item.key = null;
            item.edited = true;
            item.include = !Store.needsCheck(item);
            refreshItem(item, true);
        } else if (act === 'song') {
            const id = songOptionMap && songOptionMap.get(e.target.value);
            if (!id) return;
            const prevId = item.id;
            item.id = id; item.key = null; item.sure = true; item.edited = true;
            if (prevId !== id) {
                const prevGroup = state.items.filter(it => it.id === prevId);
                if (prevGroup.length <= 1) prevGroup.forEach(it => { it.dup = false; it.include = it.checked || !Store.needsCheck(it); });
            }
            const others = state.items.filter(it => it !== item && it.id === id);
            item.dup = others.length > 0;
            if (item.dup) item.checked = false;
            others.forEach(it => { it.dup = true; it.checked = false; it.include = false; });
            item.include = !Store.needsCheck(item);
            renderList();
            DiffView.renderDiff();
        }
    }

    // ── 실행 액션 래퍼 ─────────────────
    const uploadCallbacks = {
        onRenderButtons: () => renderButtons(),
        onRenderDiff: () => DiffView.renderDiff(),
        onRowResult: (rowKey, res, up) => DiffView.patchDiffRow(rowKey, res, up)
    };
    const captureCallbacks = {
        onStatus: setStatus,
        onRenderButtons: () => renderButtons(),
        onRenderAll: renderAll,
        onAutoFinish: () => Upload.autoFinish(uploadCallbacks)
    };
    const runScan = () => Capture.runScan(captureCallbacks);
    const readImages = (files) => Capture.readImages(files, captureCallbacks);
    const loadServer = () => Upload.loadServer({ onRenderButtons: () => renderButtons() });
    const loadAfter = (buttons) => Upload.loadAfter(buttons, { onRenderDiff: () => DiffView.renderDiff() });
    const upload = (failedOnly = false) => Upload.upload(failedOnly, uploadCallbacks);

    Helper.onChange(() => renderChecks());

    // ── 초기화 ─────────────────
    function init() {
        if (!$('scan-card')) return;
        bindOptions();
        $('scan-start-btn').addEventListener('click', runScan);

        // 성과 스캔 단계 바 클릭/키보드 → 해당 카드로 바로 이동
        document.querySelectorAll('#scan-flow li[data-scan-step]').forEach(li => {
            const targets = { scan: 'scan-card', review: 'scan-review-card', compare: 'scan-upload-card', upload: 'scan-upload-card' };
            li.setAttribute('role', 'button');
            li.setAttribute('tabindex', '0');
            const go = () => {
                const el = $(targets[li.dataset.scanStep]);
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            };
            li.addEventListener('click', go);
            li.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
            });
        });

        $('scan-stop-btn').addEventListener('click', () => { state.stopAsked = true; });
        $('scan-clear-btn').addEventListener('click', () => {
            if (Store.isBusy() || !state.items.length) return;
            if (!confirm('읽은 곡 ' + state.items.length + '개를 지울까요?')) return;
            Store.clearItems();
            setStatus('아직 읽은 곡이 없습니다', '');
            renderAll();
        });
        $('scan-files').addEventListener('change', (e) => {
            const fs = Array.from(e.target.files || []);
            e.target.value = '';
            if (fs.length) readImages(fs);
        });
        document.querySelectorAll('input[name="scan-filter"]').forEach(r => r.addEventListener('change', () => renderList()));
        $('scan-list').addEventListener('click', onListClick);
        $('scan-list').addEventListener('change', onListChange);
        $('scan-diff').addEventListener('change', DiffView.onDiffChange);
        $('scan-diff').addEventListener('click', (e) => DiffView.onDiffClick(e, { onRefreshAfter: loadAfter }));
        $('scan-compare-btn').addEventListener('click', async () => {
            state.exportMsg = ''; state.exportTone = '';
            if (await loadServer()) DiffView.renderDiff();
        });
        $('scan-checks').addEventListener('click', onHelperClick);
        $('scan-account-state').addEventListener('click', (e) => {
            if (e.target.closest('[data-scan-options]')) {
                global.VMH.Tabs.show('options');
                $('opt-scan').scrollIntoView({ block: 'start', behavior: 'smooth' });
            }
        });
        $('scan-upload-btn').addEventListener('click', () => {
            if (state.uploading) { state.uploadStopAsked = true; renderButtons(); return; }
            upload();
        });
        if ($('scan-retry-btn')) $('scan-retry-btn').addEventListener('click', () => upload(true));
        $('scan-dj-input').addEventListener('change', () => {
            VArchive.loadMyRecords(true);
            renderChecks();
            DiffView.renderProgress();
            if (state.server || state.serverDj !== opts.dj) {
                state.server = null; state.serverDj = ''; state.before = null; state.after = null;
                DiffView.renderDiff();
                $('scan-compare-note').textContent = 'DJ 이름이 바뀌었습니다 — 다시 비교하세요';
            }
        });

        // 이 탭에서 Ctrl+V로 컬렉션 스샷을 붙여넣으면 읽는다
        window.addEventListener('paste', (e) => {
            if (global.VMH.Tabs.active !== 'scan' || state.running) return;
            if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
            const files = Array.from((e.clipboardData && e.clipboardData.items) || [])
                .filter(i => i.type.startsWith('image/'))
                .map(i => i.getAsFile())
                .filter(Boolean);
            if (files.length) { e.preventDefault(); readImages(files); }
        });

        global.VMH.Tabs.onChange((tab) => { if (tab === 'scan') { checkHelper(); renderAll(); } });
        Hub.onChange(renderChecks);
        if (SongDB && SongDB.onChange) {
            SongDB.onChange((kind) => {
                if (kind === 'songs' || kind === 'lope') resetSongOptions();
                renderChecks();
            });
        }
        // 올리지 않은 결과가 있으면 새로고침·닫기 전에 한 번 묻는다
        window.addEventListener('beforeunload', (e) => {
            if (Store.hasUnsavedReadings()) { e.preventDefault(); e.returnValue = ''; }
        });
        // 웹에서는 127.0.0.1 호출 시 로컬 네트워크 권한을 물을 수 있으므로 탭 진입/복귀 시에만 확인한다
        window.addEventListener('focus', () => {
            if (global.VMH.Tabs.active === 'scan' && !state.helper && !state.running && !state.launching) checkHelper();
        });
        if (sameOriginHelper || global.VMH.Tabs.active === 'scan') checkHelper();
        bindAccount();
        renderAll();
    }

    init();

    // helperCall·checkHelper 등은 자동 방장 봇이 Phase 6 전환 전까지 하위 호환으로 참조할 수 있다
    global.VMH.Scan = {
        state,
        readImages,
        readNow: Capture.readNow,
        helperCall,
        checkHelper,
        helperHtml,
        onHelperClick,
        onHelper: (cb) => Helper.onChange(cb),
        _internal: {
            opts,
            upload,
            runScan,
            loadServer,
            loadAfter,
            diffRows: Store.diffRows,
            pickedRows: Store.pickedRows,
            resultKey: Store.resultKey,
            resultOf: Store.resultOf,
            needsCheck: Store.needsCheck,
            hasUnsavedReadings: Store.hasUnsavedReadings,
            onListChange,
            renderDiff: DiffView.renderDiff,
            patchDiffRow: DiffView.patchDiffRow,
            readFrame: Capture.readFrame
        }
    };
})(window);
