/* 층수 측정기 메인 컨트롤러 및 이벤트 위임 (VMH.Floor).
   모드 전환, 스크린샷 분석, 라운드/결과 표시 적용, Recheck/패턴 보정,
   그리고 층수 탭의 모든 DOM 이벤트를 위임(인라인 on* 완전 제거)으로 연결한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const IH = global.VMH.ImgHash;
    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;
    const Memo = global.VMH.Floor.Memo;
    const Tags = global.VMH.Floor.Tags;
    const Vision = global.VMH.Floor.Vision;
    const Render = global.VMH.Floor.Render;
    const Search = global.VMH.Floor.Search;
    const Auto = global.VMH.Floor.AutoCapture;
    const esc = global.VMH.escapeHtml || (s => String(s));

    const resultList = () => document.getElementById('resultList');

    function setMode(mode) {
        if (!['versus', 'general', 'freestyle'].includes(mode) || mode === State.getMode()) return;
        State.bumpWork();
        State.setModeValue(mode);
        document.querySelectorAll('.mode-btn').forEach(btn => btn.classList.remove('active'));
        document.getElementById(`mode-${mode}`)?.classList.add('active');

        const host = resultList();
        if (host) {
            host.classList.toggle('versus-grid', mode === 'versus');
            host.classList.toggle('space-y-4', mode !== 'versus');
        }
        document.getElementById('generalSearchContainer')?.classList.toggle('hidden', !State.isSoloMode(mode));
        Auto.resetOnModeChange();
        document.getElementById('songSearchResults')?.classList.add('hidden');
        const searchInput = document.getElementById('songSearchInput');
        if (searchInput) {
            searchInput.value = '';
            if (State.isSoloMode(mode) && global.VMH.Tabs?.active === 'floor') {
                requestAnimationFrame(() => searchInput.focus());
            }
        }

        State.lastImageHash = null;
        if (State.shotHistory[mode].length > 0) {
            const idx = State.shotIndex[mode] >= 0 ? State.shotIndex[mode] : State.shotHistory[mode].length - 1;
            Render.showShot(idx);
        } else {
            Render.renderStatus();
            const sc = document.getElementById('screenshotContainer'), dz = document.getElementById('dropZone');
            if (sc) sc.style.display = 'none';
            if (dz) dz.style.display = 'block';
            Render.updateShotNav();
        }
    }

    function rejectNotDjmaxShot(img, msg) {
        if (img && img.src && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
        const host = resultList();
        if (host) {
            host.innerHTML = `<div class="col-span-full text-center py-10 px-6 rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 text-amber-300 text-sm font-semibold">${esc(msg)}</div>`;
        }
        const sc = document.getElementById('screenshotContainer'), dz = document.getElementById('dropZone');
        if (sc) sc.style.display = 'none';
        if (dz) dz.style.display = 'block';
        Render.updateShotNav();
    }

    async function displayMatch(row, index, context = State.workContext()) {
        const m = State.getRowModel(row);
        const request = m.renderRequest = (m.renderRequest || 0) + 1;
        const current = () => State.isWorkCurrent(context) && m.renderRequest === request;
        if (m.patternUnknown) {
            const id = m.matches[index].id, d = await SongDB.ensureSong(id), ok = !!(d && d.success);
            if (!current()) return;
            Render.updateRow(row, {
                titleId: id, name: ok ? d.name : 'NO DATA',
                button: m.patternButton, difficulty: 'SC',
                floorName: 'NO DATA', floor: '-', level: 0,
                fromLope: ok && d.fromLope, noData: !ok
            });
            return;
        }
        const hit = m.matches[index];
        const bM = SongDB.bestMatch(m.btnPh, m.btnColor, SongDB.buttonRefs);
        const dM = m.diffBox ? null : SongDB.bestMatch(m.diffPh, null, SongDB.diffRefs);
        const btn = bM.key || '4B', diff = m.diffBox || dM.key || 'SC', tId = hit.id;
        const d = await SongDB.ensureSong(tId);
        if (!current()) return;
        if (d && d.success) {
            m.apiData = d;
            const p = d.patterns?.[btn]?.[diff], fV = p?.floor ?? '-', fN = State.patternFloorName(p);
            Render.updateRow(row, { titleId: tId, name: d.name, button: btn, difficulty: diff, floorName: fN, floor: fV, level: p?.level || 0, fromLope: d.fromLope });
        } else {
            Render.updateRow(row, { titleId: tId, name: 'NO DATA', button: btn, difficulty: diff, floorName: 'NO DATA', floor: '-', level: 0, noData: true });
        }
    }

    async function processImage(img, hash) {
        const context = State.workContext();
        State.statusLogs = [];
        const host = resultList();
        if (host) host.innerHTML = '';
        const W = img.width, H = img.height, rows = [];

        if (State.getMode() === 'versus') {
            const scanned = [];
            let okCount = 0;
            const table = SongDB.sigTable;
            for (let i = 0; i < 5; i++) {
                const { x, y, w: tw, h: th } = Vision.versusSlotRect(i, W, H);
                const by = (State.RATIO_Y_START + State.RATIO_THUMB_H) * H, bh = State.RATIO_BAR_H * H;
                const sigRes = table.length ? Vision.nearestSigWithShift(img, { x, y, w: tw, h: th }, table) : null;
                const sr = sigRes ? sigRes.rect : { x, y, w: tw, h: th };
                const slotSig = sigRes ? sigRes.sig : IH.jacketSig(img, sr.x, sr.y, sr.w, sr.h);
                const thumb = IH.cropToCanvas(img, sr.x, sr.y, sr.w, sr.h);
                const matches = SongDB.getSortedMatches(IH.aHashFromCanvas(thumb), IH.dHashFromCanvas(thumb), IH.getColorGridFromCanvas(thumb), slotSig);
                if (sigRes) {
                    const idx = matches.findIndex(m => String(m.id) === String(sigRes.hit.item.id));
                    if (idx > 0) matches.unshift(...matches.splice(idx, 1));
                }
                const conf = !!sigRes || (matches.length > 1 && matches[0].score <= State.AUTO_MAX_SCORE && (matches[1].score - matches[0].score) >= State.AUTO_MIN_GAP);
                if (conf) okCount++;
                scanned.push({ matches, slotSig, bar: Vision.barFeatures(img, x, by, tw, bh) });
            }
            if (okCount === 0) {
                rejectNotDjmaxShot(img, 'DJMAX 밴픽 스크린샷이 아닌 것 같습니다. (일망호·프리스타일 화면이라면 상단 모드를 전환해 주세요)');
                return;
            }
            const readyPromises = [];
            for (let i = 0; i < 5; i++) {
                const row = Render.createLoadingRow();
                host?.appendChild(row);
                rows.push(row);
                const m = State.getRowModel(row);
                m.matches = scanned[i].matches;
                m.matchIndex = 0;
                m.jacketSig = scanned[i].slotSig;
                Object.assign(m, scanned[i].bar);
                readyPromises.push(displayMatch(row, 0, context));
            }
            await Promise.all(readyPromises);
        } else {
            const g = Vision.readGeneralJacket(img, W, H);
            const roomOk = Vision.isGeneralRoomScreen(img, W, H);
            if (!g.confident && !roomOk) {
                rejectNotDjmaxShot(img, 'DJMAX 선곡 스크린샷이 아닌 것 같습니다. (화면 전체 16:9 스크린샷을 넣어주세요)');
                return;
            }
            const row = Render.createLoadingRow();
            host?.appendChild(row);
            rows.push(row);
            const best = g.matches[0], data = await SongDB.ensureSong(best.id);
            if (!State.isWorkCurrent(context)) { URL.revokeObjectURL(img.src); return; }
            const m = State.getRowModel(row);
            m.matches = g.matches; m.matchIndex = 0;
            Render.updateGeneralRow(row, data, best.id);
        }

        if (!State.isWorkCurrent(context)) { URL.revokeObjectURL(img.src); return; }
        State.addShot(img.src, rows, hash, context.mode);
        if (context.mode === State.getMode()) Render.showShot(State.shotHistory[context.mode].length - 1);
    }

    function applyMatchMarks(info) {
        const changes = [];
        const name = h => SongDB.getSongSync(h.id).name || State.getRowModel(h.row)?.name || h.row?.querySelector?.('h3')?.innerText || '';
        const once = (row, key) => {
            const m = State.getRowModel(row);
            m.autoMarks = m.autoMarks || new Set();
            if (m.autoMarks.has(key)) return false;
            m.autoMarks.add(key);
            return true;
        };
        info.bans.forEach(h => {
            const r = h.row; if (!r || !once(r, 'ban')) return;
            r.classList.add('banned'); r.classList.remove('played');
            delete r.dataset.round; delete State.getRowModel(r).round;
            Render.renderRoundBadge(r);
            changes.push(`밴 ${name(h)}`);
        });
        info.rounds.forEach((h, i) => {
            const r = h.row; if (!r || !once(r, `round${i + 1}`)) return;
            r.classList.add('played'); r.classList.remove('banned');
            r.dataset.round = i + 1; State.getRowModel(r).round = i + 1;
            Render.renderRoundBadge(r);
            changes.push(`R${i + 1} ${name(h)}`);
        });
        return changes;
    }

    function createIdentifiedRow(h, banButton, context) {
        const row = Render.createLoadingRow();
        row.setAttribute('data-title-id', h.id);
        const m = State.getRowModel(row);
        m.titleId = String(h.id);
        m.jacketSig = h.sig;
        m.matches = SongDB.sigTable.map(t => ({ id: t.id, score: IH.sigDist(h.sig, t.sig) })).sort((a, b) => a.score - b.score).slice(0, 10);
        if (String(m.matches[0]?.id) !== h.id) m.matches.unshift({ id: h.id, score: h.d });
        m.matchIndex = 0;
        if (h.bar) Object.assign(m, h.bar);
        else { m.patternUnknown = true; m.patternButton = banButton; }
        m.ready = displayMatch(row, 0, context);
        return row;
    }

    async function applyMatchScreen(info, src, getPreviewSrc) {
        const context = State.workContext();
        const cancelled = () => ({ changes: [], created: 0, partial: false, cancelled: true });
        if (context.mode !== 'versus' || State.isProcessing) return cancelled();
        State.isProcessing = true;
        let preview = null, previewStored = false;
        try {
            let entry = State.currentMatchEntry();
            const anchored = !!(entry && info.rounds[0].row);
            if (!anchored) { entry = null; [...info.rounds, ...info.bans].forEach(h => { h.row = null; }); }
            const missing = [...info.rounds, ...info.bans].filter(h => !h.row);
            let created = 0;
            if (missing.length && (!entry || entry.partial)) {
                missing.filter(h => info.rounds.includes(h)).forEach(h => { h.bar = Vision.overlayBarFeatures(src, h.rect); });
                const r1 = info.rounds[0].bar || Vision.barFeatures(src, info.rounds[0].rect.x, info.rounds[0].rect.y + info.rounds[0].rect.h * 0.82, info.rounds[0].rect.w, info.rounds[0].rect.h * 0.18);
                const banButton = SongDB.bestMatch(r1.btnPh, r1.btnColor, SongDB.buttonRefs).key || '4B';
                preview = await getPreviewSrc();
                if (!State.isWorkCurrent(context)) return cancelled();
                const fresh = [];
                for (const h of missing) {
                    h.row = (entry?.rows || []).concat(fresh).find(r => String(State.getRowModel(r)?.titleId || r.getAttribute('data-title-id')) === h.id) || null;
                    if (h.row) continue;
                    h.row = createIdentifiedRow(h, info.bans.includes(h) ? banButton : null, context);
                    fresh.push(h.row);
                }
                created = fresh.length;
                await Promise.all(fresh.map(r => State.getRowModel(r).ready));
                if (!State.isWorkCurrent(context)) return cancelled();
                if (!entry) { entry = State.addShot(preview, fresh, null, context.mode); entry.partial = true; }
                else {
                    entry.rows.push(...fresh);
                    if (preview) { if (entry.src && entry.src.startsWith('blob:') && entry.src !== preview) URL.revokeObjectURL(entry.src); entry.src = preview; }
                }
                previewStored = true;
            }
            if (!State.isWorkCurrent(context)) return cancelled();
            const changes = applyMatchMarks(info);
            if (entry.partial) {
                const rank = r => (State.getRowModel(r)?.round || r.dataset.round) ? +(State.getRowModel(r)?.round || r.dataset.round) : r.classList.contains('banned') ? 10 : 20;
                entry.rows.sort((a, b) => rank(a) - rank(b));
            }
            if (created || changes.length) Render.showShot(State.shotHistory.versus.length - 1);
            return { changes, created, partial: !!entry.partial };
        } finally {
            if (preview && !previewStored) URL.revokeObjectURL(preview);
            State.isProcessing = false;
        }
    }

    function analyzeScreenshot(img, force = false) {
        if (State.isProcessing || !SongDB.thumbRefs.length) { URL.revokeObjectURL(img.src); return; }
        if (!img.width || !img.height) { URL.revokeObjectURL(img.src); State.showTemporaryMessage('이 이미지는 분석할 수 없습니다'); return; }
        const prev = document.getElementById('screenshotPreview');
        const cont = document.getElementById('screenshotContainer');
        const drop = document.getElementById('dropZone');
        let hash;
        try {
            const full = document.createElement('canvas'); full.width = img.width; full.height = img.height;
            full.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0);
            hash = IH.dHashFromCanvas(full);
        } catch (err) {
            URL.revokeObjectURL(img.src);
            console.error('[Analyze]', err);
            State.showTemporaryMessage('이 이미지는 분석할 수 없습니다');
            return;
        }
        if (!force && State.lastImageHash && IH.hamDist(State.lastImageHash, hash) === 0) {
            URL.revokeObjectURL(img.src);
            State.showTemporaryMessage('동일 이미지');
            return;
        }
        const info = State.getMode() === 'versus' ? Vision.readMatchScreen(img, img.width, img.height, State.currentMatchEntry()?.rows || []) : null;
        if (info) {
            let used = false;
            applyMatchScreen(info, img, async () => { used = true; return img.src; }).then(({ changes, created }) => {
                State.showTemporaryMessage(changes.length ? `자동 표시: ${changes.join(' · ')}` : created ? '라운드 화면에서 곡 확인' : '이미 반영된 라운드 화면', 4000);
            }).catch(e => console.error('[MatchScreen]', e)).finally(() => { if (!used) URL.revokeObjectURL(img.src); });
            return;
        }
        if (drop) drop.style.display = 'none';
        const viewer = document.getElementById('shotViewer');
        if (viewer) viewer.style.display = 'flex';
        if (cont) cont.style.display = 'flex';
        if (prev) prev.src = img.src;
        State.isProcessing = true;
        State.lastImageHash = hash;
        State.lastProcessTime = Date.now();
        processImage(img, hash)
            .catch(err => {
                URL.revokeObjectURL(img.src);
                State.lastImageHash = null;
                if (prev && prev.src === img.src) { prev.removeAttribute('src'); if (cont) cont.style.display = 'none'; }
                const mode = State.getMode();
                if (State.shotHistory[mode].length) Render.showShot(State.shotIndex[mode]);
                else { const h = resultList(); if (h) h.innerHTML = ''; if (drop) drop.style.display = ''; }
                console.error('[Analyze]', err);
                State.showTemporaryMessage('이 이미지는 분석할 수 없습니다');
            })
            .finally(() => { State.isProcessing = false; });
    }

    async function handleRecheck(btn) {
        const r = btn.closest('.track-row');
        const m = State.getRowModel(r);
        if (!r || !m?.matches) return;
        m.matchIndex = (m.matchIndex + 1) % Math.min(m.matches.length, 10);
        const prevText = btn.textContent;
        btn.disabled = true; btn.textContent = '조회 중…';
        try {
            if (State.isSoloMode()) {
                const context = State.workContext(), request = m.renderRequest = (m.renderRequest || 0) + 1;
                const hit = m.matches[m.matchIndex], d = await SongDB.ensureSong(hit.id);
                if (State.isWorkCurrent(context) && m.renderRequest === request) Render.updateGeneralRow(r, d, hit.id);
            } else {
                await displayMatch(r, m.matchIndex);
            }
        } finally {
            if (btn.isConnected) { btn.disabled = false; btn.textContent = prevText; }
        }
    }

    function handleCorrection(el) {
        const row = el.closest('.track-row');
        if (!row) return;
        const bS = row.querySelector('.btn-select'), dS = row.querySelector('.diff-select');
        const btn = bS.value, diff = dS.value;
        Render.updateSelectColors(bS, dS);
        const m = State.getRowModel(row);
        m.button = btn; m.difficulty = diff;
        const tId = m.titleId || row.getAttribute('data-title-id');
        const d = SongDB.getSongSync(tId);
        const tC = row.querySelector('.tags-container');
        if (tC) tC.innerHTML = Tags.getSongTagsHtml(tId, btn, diff);
        const p = d.patterns?.[btn]?.[diff], fE = row.querySelector('.floor-value'), fA = row.querySelector('.floor-area');
        if (fE) {
            const fV = p?.floor ?? '-', fN = State.patternFloorName(p), l = p?.level || 0;
            m.floorName = fN; m.floor = fV; m.level = l;
            row.dataset.floorName = fN;
            row.dataset.level = l;
            fE.textContent = `${State.circledLevel(l)} ${fN}`;
            if (fA) fA.style.backgroundColor = State.getDifficultyBgColor(l, diff, fV);
        }
        global.VMH.Popup?.update();
    }

    function handleHashUpload(input) {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        const host = resultList();
        if (host) host.innerHTML = '<div class="text-center py-20 text-slate-600 italic">데이터 처리 중...</div>';
        reader.onload = e => {
            try {
                const d = JSON.parse(e.target.result);
                SongDB.applyHashData(d);
                document.getElementById('hashUploadContainer')?.classList.add('hidden');
                if (State.statusLogs.length > 0) {
                    State.statusLogs[State.statusLogs.length - 1] = State.statusLogs[State.statusLogs.length - 1]
                        .replace(/<span.*>.*<\/span>/, "<span class='text-green-500 font-bold'>완료!</span>");
                }
                Render.updateStatus("<div class='mt-6 text-blue-400 font-bold text-lg'>준비 완료!</div>");
            } catch (err) {
                Render.renderStatus();
                State.showTemporaryMessage('해시 파일을 읽을 수 없습니다: ' + err.message, 4000);
            }
        };
        reader.onerror = () => { Render.renderStatus(); State.showTemporaryMessage('해시 파일을 읽을 수 없습니다', 4000); };
        reader.onloadend = () => { input.value = ''; };
        reader.readAsText(file);
    }

    function clearRoundIfNotPlayed(r) {
        const m = State.getRowModel(r);
        if (!r.classList.contains('played') && (m?.round || r.dataset.round)) {
            delete r.dataset.round;
            if (m) delete m.round;
            Render.renderRoundBadge(r);
        }
    }

    function bindEvents() {
        document.querySelectorAll('[data-floor-mode]').forEach(btn => {
            btn.addEventListener('click', () => setMode(btn.dataset.floorMode));
        });
        document.getElementById('hashFileInput')?.addEventListener('change', e => handleHashUpload(e.target));
        document.getElementById('shotPrev')?.addEventListener('click', () => Render.navigateShot(-1));
        document.getElementById('shotNext')?.addEventListener('click', () => Render.navigateShot(1));
        document.getElementById('screenshotPreview')?.addEventListener('click', function () { this.classList.toggle('expanded'); });

        const host = resultList();
        if (host) {
            // 자켓 이미지 로드 실패 시 로페봇 → '?' 폴백 (error 이벤트는 버블링하지 않아 capture 단계에서 수신)
            host.addEventListener('error', e => {
                if (e.target && e.target.tagName === 'IMG' && e.target.dataset.songId) Render.handleJacketError(e.target);
            }, true);

            host.addEventListener('change', e => {
                const sel = e.target.closest('[data-floor-action="correct"]');
                if (sel) { e.stopPropagation(); handleCorrection(sel); }
            });

            host.addEventListener('click', e => {
                const actionEl = e.target.closest('[data-floor-action]');
                if (actionEl) {
                    const act = actionEl.dataset.floorAction;
                    if (act === 'open-song') {
                        e.stopPropagation();
                        window.open('https://b300.vercel.app/?m=song&s=' + encodeURIComponent(actionEl.dataset.songId), '_blank', 'noopener');
                        return;
                    }
                    if (act === 'recheck') { e.stopPropagation(); handleRecheck(actionEl); return; }
                    if (act === 'copy-row') { e.stopPropagation(); Render.copyRowInfo(actionEl.closest('.track-row')); return; }
                    if (act === 'memo-row') {
                        e.stopPropagation();
                        const row = actionEl.closest('.track-row'), m = State.getRowModel(row) || {};
                        Memo.openEditor(m.titleId || row.getAttribute('data-title-id'), m.button || row.querySelector('.btn-select')?.value, m.difficulty || row.querySelector('.diff-select')?.value, m.name || row.querySelector('h3')?.innerText);
                        return;
                    }
                    if (act === 'memo-cell') {
                        e.stopPropagation();
                        const cell = actionEl.closest('.grid-cell'), row = cell.closest('.track-row');
                        Memo.openEditor(State.getRowModel(row)?.titleId || row.getAttribute('data-title-id'), cell.dataset.btn, cell.dataset.diff);
                        return;
                    }
                    if (act === 'copy-cell') { Render.copyGeneralCell(actionEl); return; }
                }
                if (State.getMode() !== 'versus') return;
                const r = e.target.closest('.track-row');
                if (r && !e.target.closest('select') && !e.target.closest('button')) {
                    r.classList.toggle('played'); r.classList.remove('banned');
                    clearRoundIfNotPlayed(r);
                    global.VMH.Popup?.update();
                }
            });

            host.addEventListener('contextmenu', e => {
                if (State.isSoloMode()) {
                    const cell = e.target.closest('.grid-cell[data-btn]');
                    if (cell) {
                        e.preventDefault();
                        const row = cell.closest('.track-row');
                        Memo.openEditor(State.getRowModel(row)?.titleId || row.getAttribute('data-title-id'), cell.dataset.btn, cell.dataset.diff);
                    }
                    return;
                }
                if (State.getMode() !== 'versus') return;
                const r = e.target.closest('.track-row');
                if (r && !e.target.closest('select') && !e.target.closest('button')) {
                    e.preventDefault();
                    r.classList.toggle('banned'); r.classList.remove('played');
                    clearRoundIfNotPlayed(r);
                    global.VMH.Popup?.update();
                }
            });
        }

        window.addEventListener('paste', async e => {
            if (global.VMH.Tabs?.active !== 'floor') return;
            if (Memo.isOpen()) return;
            if (e.target && e.target.closest('input, textarea, [contenteditable="true"]')) return;
            const now = Date.now();
            if (State.isProcessing) return;
            if (now - State.lastProcessTime < State.COOLDOWN_MS) { State.showTemporaryMessage('쿨다운 중...'); return; }
            const items = e.clipboardData?.items || [];
            for (const item of items) {
                if (item.type.indexOf('image') !== -1) {
                    const blob = item.getAsFile();
                    if (!blob) continue;
                    e.preventDefault();
                    const context = State.workContext(), img = new Image();
                    img.onerror = () => URL.revokeObjectURL(img.src);
                    img.onload = async () => {
                        let fitted = img;
                        try {
                            fitted = await global.VMH.ScreenCapture.fitGameArea(img, State.showTemporaryMessage);
                            if (!State.isWorkCurrent(context)) { URL.revokeObjectURL(fitted.src); return; }
                            analyzeScreenshot(fitted);
                        } catch (err) {
                            URL.revokeObjectURL(fitted.src);
                            console.error('[Paste]', err);
                        }
                    };
                    img.src = URL.createObjectURL(blob);
                    break;
                }
            }
        });
    }

    let inited = false;
    function init() {
        if (inited) return;
        inited = true;

        Auto.configure({ setMode, analyzeScreenshot, applyMatchScreen });
        Render.registerPopup();
        Memo.bind();
        Search.bind(setMode);
        Auto.bind();
        bindEvents();

        State.statusLogs = [];
        SongDB.loadAll({
            onStatus: msg => Render.updateStatus(msg),
            onHashToggle: ok => document.getElementById('hashUploadContainer')?.classList.toggle('hidden', ok)
        }).then(ok => {
            if (ok) Render.updateStatus("<div class='mt-6 text-blue-400 font-bold text-lg'>준비 완료!</div>");
        });
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
        else init();
    }

    Object.assign(global.VMH.Floor, {
        setMode,
        selectSong: Search.selectSong,
        playingSong: Render.playingSong,
        displayMatch,
        processImage,
        analyzeScreenshot,
        applyMatchScreen,
        handleRecheck,
        handleCorrection,
        handleHashUpload,
        init
    });
})(typeof window !== 'undefined' ? window : globalThis);
