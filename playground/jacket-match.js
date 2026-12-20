/* 놀이터 서브 1: 닮은 자켓 찾기 (VMH.Playground.JacketMatch).
   정사각형 크롭 계산, 해밍+색상+시그니처 복합 유사도 순위, 드래그/줌/붙여넣기 UI, PNG 내보내기. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const CROP_SIZE = 240;
    const TOTAL_HAMMING_BITS = 512;
    const TOP_COUNT = 10;

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const esc = s => (global.VMH.escapeHtml ? global.VMH.escapeHtml(s) : String(s ?? ''));

    function computeSquareCropRect(imgW, imgH, zoom = 1, panX = 0, panY = 0) {
        const w = Math.max(1, imgW), h = Math.max(1, imgH);
        const z = clamp(Number(zoom) || 1, 1, 3);
        const side = Math.min(w, h) / z;
        const maxOffsetX = Math.max(0, (w - side) / 2);
        const maxOffsetY = Math.max(0, (h - side) / 2);
        const cx = w / 2 + clamp(panX, -1, 1) * maxOffsetX;
        const cy = h / 2 + clamp(panY, -1, 1) * maxOffsetY;
        const sx = clamp(cx - side / 2, 0, Math.max(0, w - side));
        const sy = clamp(cy - side / 2, 0, Math.max(0, h - side));
        return { sx, sy, side, maxOffsetX, maxOffsetY };
    }

    function hammingToPercent(hamTotal, totalBits = TOTAL_HAMMING_BITS) {
        if (!Number.isFinite(hamTotal) || totalBits <= 0) return 0;
        return clamp(((totalBits - hamTotal) / totalBits) * 100, 0, 100);
    }

    function rankMatches(cropCanvas, refs) {
        const IH = global.VMH.ImgHash;
        const SongDB = global.VMH.SongDB;
        if (!IH || !Array.isArray(refs) || !refs.length) return [];
        const ah = IH.aHashFromCanvas(cropCanvas);
        const dh = IH.dHashFromCanvas(cropCanvas);
        const color = IH.getColorGridFromCanvas(cropCanvas);
        const sigMap = SongDB?.sigById;
        const sig = (IH.jacketSig && IH.sigDist && sigMap && sigMap.size > 0)
            ? IH.jacketSig(cropCanvas, 0, 0, cropCanvas.width, cropCanvas.height)
            : null;

        const list = refs.map(ref => {
            const hamA = IH.hamDist(ah, ref.ah);
            const hamD = IH.hamDist(dh, ref.dh);
            const hamTotal = hamA + hamD;
            const hamPct = hammingToPercent(hamTotal, TOTAL_HAMMING_BITS);
            const cDist = IH.colorDist(color, ref.color);
            const colorPct = clamp((1 - cDist / 255) * 100, 0, 100);
            let sDist = null;
            if (sig) {
                const refSig = sigMap.get(ref.id);
                if (refSig) sDist = IH.sigDist(sig, refSig.sig);
            }
            const comboScore = hamTotal + cDist * 2.0 + (sDist !== null ? sDist * 1.5 : 0);
            const maxScore = TOTAL_HAMMING_BITS + 510 + (sDist !== null ? 382.5 : 0);
            const simPct = clamp((1 - comboScore / maxScore) * 100, 0, 100);
            return { id: ref.id, hamA, hamD, hamTotal, hamPct, cDist, colorPct, sDist, comboScore, simPct };
        });

        list.sort((a, b) => (a.comboScore - b.comboScore) || (a.hamTotal - b.hamTotal));
        return list.slice(0, TOP_COUNT);
    }

    async function exportResultImage(mode, cropDataUrl, results, shared) {
        if (!results || !results.length) return '';
        const theme = shared.exportTheme();
        const top = results[0];
        const runners = results.slice(1, 5);
        const topInfo = shared.getSongInfo(top.id);
        const topMeta = [topInfo.composer, topInfo.dlc, `#${top.id}`].filter(Boolean).join(' · ');

        const [topJacket, ...runnerJackets] = await Promise.all([
            shared.fetchCorsJacketDataUrl(top.id),
            ...runners.map(r => shared.fetchCorsJacketDataUrl(r.id))
        ]);

        const sheet = shared.createExportSheet(theme);
        sheet.innerHTML = `
            <div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:16px;padding:20px;display:flex;gap:20px;align-items:center;">
                <div style="display:flex;align-items:center;gap:12px;flex-shrink:0;">
                    <div style="text-align:center;">
                        <img src="${cropDataUrl}" style="width:128px;height:128px;border-radius:12px;object-fit:cover;border:2px solid ${theme.border};display:block;" />
                        <div style="font-size:11px;color:${theme.textSub};margin-top:6px;font-weight:600;">내 이미지</div>
                    </div>
                    <div style="font-size:20px;font-weight:900;color:${theme.accent};">≈</div>
                    <div style="text-align:center;">
                        ${topJacket
                            ? `<img src="${topJacket}" style="width:128px;height:128px;border-radius:12px;object-fit:cover;border:2px solid ${theme.border};display:block;" />`
                            : `<div style="width:128px;height:128px;border-radius:12px;border:2px solid ${theme.border};display:flex;align-items:center;justify-content:center;font-size:12px;color:${theme.textSub};">#${esc(top.id)}</div>`}
                        <div style="font-size:11px;color:${theme.textSub};margin-top:6px;font-weight:600;">1위 자켓</div>
                    </div>
                </div>
                <div style="flex:1;min-width:0;">
                    <div style="font-size:11px;font-weight:800;color:${theme.accent};margin-bottom:4px;">TOP 1 · 가장 닮은 자켓</div>
                    <div style="font-size:20px;font-weight:800;line-height:1.25;margin-bottom:4px;word-break:keep-all;">${esc(topInfo.name)}</div>
                    <div style="font-size:12px;color:${theme.textSub};margin-bottom:10px;">${esc(topMeta)}</div>
                    <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:6px;">
                        <span style="font-family:'Orbitron',monospace;font-size:32px;font-weight:900;color:${theme.accent};">${top.simPct.toFixed(1)}%</span>
                        <span style="font-size:12px;color:${theme.textSub};">유사도</span>
                    </div>
                    <div style="height:10px;border-radius:999px;background:rgba(148,163,184,0.25);overflow:hidden;">
                        <div style="height:100%;width:${top.simPct.toFixed(1)}%;background:linear-gradient(90deg,#3b82f6,#06b6d4);"></div>
                    </div>
                </div>
            </div>
            ${runners.length ? `
            <div style="margin-top:14px;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;">
                ${runners.map((r, i) => {
                    const ri = shared.getSongInfo(r.id);
                    const j = runnerJackets[i];
                    return `<div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:12px;padding:10px;">
                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                            ${j ? `<img src="${j}" style="width:42px;height:42px;border-radius:8px;object-fit:cover;flex-shrink:0;" />` : ''}
                            <div>
                                <div style="font-size:10px;color:${theme.textSub};font-weight:700;">#${i + 2}</div>
                                <div style="font-family:'Orbitron',monospace;font-size:14px;font-weight:800;color:${theme.accent};">${r.simPct.toFixed(1)}%</div>
                            </div>
                        </div>
                        <div style="font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(ri.name)}</div>
                    </div>`;
                }).join('')}
            </div>` : ''}
        `;
        return shared.exportSheet(sheet, {
            mode,
            isLight: theme.light,
            filenamePrefix: '놀이터_닮은자켓',
            dj: topInfo.name.slice(0, 24)
        });
    }

    function init(shared) {
        const dropzone = document.getElementById('pg-dropzone');
        const fileInput = document.getElementById('pg-file-input');
        const dropEmpty = document.getElementById('pg-drop-empty');
        const cropWrap = document.getElementById('pg-crop-wrap');
        const cropCanvas = document.getElementById('pg-crop-canvas');
        const controls = document.getElementById('pg-controls');
        const zoomSlider = document.getElementById('pg-zoom-slider');
        const zoomVal = document.getElementById('pg-zoom-val');
        const resetBtn = document.getElementById('pg-reset-crop');
        const pickBtn = document.getElementById('pg-pick-again');
        const statusEl = document.getElementById('pg-status');
        const emptyResult = document.getElementById('pg-empty-result');
        const heroEl = document.getElementById('pg-hero');
        const rankingWrap = document.getElementById('pg-ranking-wrap');
        const rankingEl = document.getElementById('pg-ranking');
        if (!dropzone || !cropCanvas) return;

        const state = {
            img: null, zoom: 1, panX: 0, panY: 0,
            dragging: false, dragStartX: 0, dragStartY: 0, dragBasePanX: 0, dragBasePanY: 0,
            waitingDb: false, rafId: 0, lastResults: [], lastCropDataUrl: ''
        };

        const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
        const setStatus = msg => { if (statusEl) statusEl.textContent = msg || ''; };
        const SongDB = global.VMH.SongDB;

        shared.bindJacketFallback(heroEl);
        shared.bindJacketFallback(rankingEl);

        function drawCrop() {
            if (!state.img) return null;
            const rect = computeSquareCropRect(state.img.naturalWidth || state.img.width, state.img.naturalHeight || state.img.height, state.zoom, state.panX, state.panY);
            ctx.clearRect(0, 0, CROP_SIZE, CROP_SIZE);
            ctx.drawImage(state.img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, CROP_SIZE, CROP_SIZE);
            return rect;
        }

        async function handleExport(mode) {
            try {
                setStatus('결과 이미지를 생성하는 중…');
                setStatus(await exportResultImage(mode, state.lastCropDataUrl, state.lastResults, shared));
            } catch (err) {
                setStatus(err?.message || '이미지 생성에 실패했습니다.');
            }
        }

        function renderResults(results) {
            if (!results.length) return;
            const top = results[0];
            const info = shared.getSongInfo(top.id);
            const cropDataUrl = cropCanvas.toDataURL('image/jpeg', 0.9);
            state.lastResults = results;
            state.lastCropDataUrl = cropDataUrl;
            const metaParts = [info.composer, info.dlc, `#${top.id}`].filter(Boolean);

            emptyResult.hidden = true;
            heroEl.hidden = false;
            heroEl.innerHTML = `
                <div class="pg-hero-top">
                    <div class="pg-compare">
                        <div class="pg-compare-box">
                            <img src="${cropDataUrl}" alt="내 크롭 이미지" />
                            <span>내 이미지</span>
                        </div>
                        <div class="pg-vs-arrow">≈</div>
                        <div class="pg-compare-box">
                            <img src="${esc(SongDB.jacketUrl(top.id, info.fromLope))}" data-pg-song-id="${esc(top.id)}" alt="${esc(info.name)}" />
                            <span>1위 자켓</span>
                        </div>
                    </div>
                    <div class="pg-hero-info">
                        <span class="pg-rank-badge">TOP 1 · 가장 닮은 자켓</span>
                        <h3 class="pg-song-title">${esc(info.name)}</h3>
                        <p class="pg-song-meta">${esc(metaParts.join(' · '))}</p>
                        <div class="pg-score-row">
                            <span class="pg-pct pg-mono">${top.simPct.toFixed(1)}%</span>
                            <span class="pg-pct-label">유사도</span>
                        </div>
                        <div class="pg-bar" role="progressbar" aria-valuenow="${top.simPct.toFixed(1)}" aria-valuemin="0" aria-valuemax="100">
                            <div class="pg-bar-fill" style="width:${top.simPct.toFixed(1)}%"></div>
                        </div>
                        <div class="pg-hero-actions">
                            <button type="button" class="secondary pg-export-copy">📋 이미지 복사</button>
                            <button type="button" class="secondary pg-export-save">📷 이미지 저장</button>
                        </div>
                    </div>
                </div>
            `;

            const runners = results.slice(1);
            rankingWrap.hidden = runners.length === 0;
            rankingEl.innerHTML = runners.map((r, idx) => {
                const ri = shared.getSongInfo(r.id);
                return `
                    <button type="button" class="pg-item" data-song-id="${esc(r.id)}">
                        <div class="pg-item-top">
                            <img class="pg-item-img" src="${esc(SongDB.jacketUrl(r.id, ri.fromLope))}" data-pg-song-id="${esc(r.id)}" alt="${esc(ri.name)}" loading="lazy" />
                            <div>
                                <div class="pg-item-rank">#${idx + 2}</div>
                                <div class="pg-item-pct pg-mono">${r.simPct.toFixed(1)}%</div>
                            </div>
                        </div>
                        <div class="pg-item-name" title="${esc(ri.name)}">${esc(ri.name)}</div>
                    </button>
                `;
            }).join('');

            heroEl.querySelector('.pg-export-copy')?.addEventListener('click', () => handleExport('copy'));
            heroEl.querySelector('.pg-export-save')?.addEventListener('click', () => handleExport('download'));
            rankingEl.querySelectorAll('.pg-item').forEach(btn => {
                btn.addEventListener('click', () => shared.openInFloor(btn.dataset.songId));
            });
        }

        function runMatch() {
            if (!state.img) return;
            const rect = drawCrop();
            const refs = SongDB?.thumbRefs;
            if (!Array.isArray(refs) || !refs.length) {
                state.waitingDb = true;
                setStatus('자켓 해시 DB를 불러오는 중입니다… 잠시 후 자동으로 계산됩니다.');
                return;
            }
            state.waitingDb = false;
            const matchSide = Math.max(16, Math.min(Math.round(rect.side), CROP_SIZE));
            let matchCanvas = cropCanvas;
            if (matchSide < CROP_SIZE) {
                matchCanvas = document.createElement('canvas');
                matchCanvas.width = matchSide;
                matchCanvas.height = matchSide;
                matchCanvas.getContext('2d', { willReadFrequently: true })
                    .drawImage(state.img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, matchSide, matchSide);
            }
            const results = rankMatches(matchCanvas, refs);
            setStatus('');
            renderResults(results);
        }

        SongDB?.onChange(kind => {
            if (kind === 'hashes' && state.waitingDb && state.img) runMatch();
        });

        function scheduleMatch() {
            if (state.rafId) return;
            state.rafId = requestAnimationFrame(() => { state.rafId = 0; runMatch(); });
        }

        function loadImageFile(file) {
            if (!file || !file.type || !file.type.startsWith('image/')) {
                setStatus('이미지 파일만 올릴 수 있습니다.');
                return;
            }
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                URL.revokeObjectURL(url);
                state.img = img; state.zoom = 1; state.panX = 0; state.panY = 0;
                zoomSlider.value = '1'; zoomVal.textContent = '1.00×';
                dropEmpty.hidden = true; cropWrap.hidden = false; controls.hidden = false;
                dropzone.classList.add('has-image');
                runMatch();
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                setStatus('이미지를 읽지 못했습니다. 다른 파일로 시도해 주세요.');
            };
            img.src = url;
        }

        dropzone.addEventListener('click', () => { if (!state.img) fileInput.click(); });
        dropzone.addEventListener('keydown', e => {
            if ((e.key === 'Enter' || e.key === ' ') && !state.img) { e.preventDefault(); fileInput.click(); }
        });
        fileInput.addEventListener('change', () => {
            if (fileInput.files && fileInput.files[0]) loadImageFile(fileInput.files[0]);
            fileInput.value = '';
        });
        pickBtn.addEventListener('click', () => fileInput.click());

        ['dragenter', 'dragover'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.add('is-dragover'); }));
        ['dragleave', 'drop'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.remove('is-dragover'); }));
        dropzone.addEventListener('drop', e => {
            const file = e.dataTransfer?.files?.[0];
            if (file) loadImageFile(file);
        });

        global.addEventListener('paste', e => {
            if (global.VMH.Tabs?.active !== 'playground' || shared.getActiveMode() !== 'jacket') return;
            const items = e.clipboardData?.items;
            if (!items) return;
            for (const item of items) {
                if (item.type && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) { e.preventDefault(); loadImageFile(file); }
                    break;
                }
            }
        });

        cropCanvas.addEventListener('pointerdown', e => {
            if (!state.img) return;
            state.dragging = true;
            state.dragStartX = e.clientX; state.dragStartY = e.clientY;
            state.dragBasePanX = state.panX; state.dragBasePanY = state.panY;
            dropzone.classList.add('is-dragging');
            cropCanvas.setPointerCapture(e.pointerId);
        });
        cropCanvas.addEventListener('pointermove', e => {
            if (!state.dragging || !state.img) return;
            const rect = computeSquareCropRect(state.img.naturalWidth, state.img.naturalHeight, state.zoom, state.panX, state.panY);
            const scale = rect.side / Math.max(1, cropCanvas.clientWidth || CROP_SIZE);
            if (rect.maxOffsetX > 0) state.panX = clamp(state.dragBasePanX - ((e.clientX - state.dragStartX) * scale) / rect.maxOffsetX, -1, 1);
            if (rect.maxOffsetY > 0) state.panY = clamp(state.dragBasePanY - ((e.clientY - state.dragStartY) * scale) / rect.maxOffsetY, -1, 1);
            scheduleMatch();
        });
        const endDrag = () => { if (state.dragging) { state.dragging = false; dropzone.classList.remove('is-dragging'); } };
        cropCanvas.addEventListener('pointerup', endDrag);
        cropCanvas.addEventListener('pointercancel', endDrag);

        cropCanvas.addEventListener('wheel', e => {
            if (!state.img) return;
            e.preventDefault();
            state.zoom = clamp(+(state.zoom + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2), 1, 3);
            zoomSlider.value = String(state.zoom);
            zoomVal.textContent = `${state.zoom.toFixed(2)}×`;
            scheduleMatch();
        }, { passive: false });

        zoomSlider.addEventListener('input', () => {
            state.zoom = clamp(parseFloat(zoomSlider.value) || 1, 1, 3);
            zoomVal.textContent = `${state.zoom.toFixed(2)}×`;
            scheduleMatch();
        });

        resetBtn.addEventListener('click', () => {
            if (!state.img) return;
            state.zoom = 1; state.panX = 0; state.panY = 0;
            zoomSlider.value = '1'; zoomVal.textContent = '1.00×';
            runMatch();
        });
    }

    global.VMH.Playground.JacketMatch = { computeSquareCropRect, hammingToPercent, rankMatches, init };
})(typeof window !== 'undefined' ? window : globalThis);
