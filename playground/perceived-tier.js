/* 놀이터 서브 3: 내 체감 서열표 (VMH.Playground.PerceivedTier).
   동티어 최근 활동 유저 표본(25명 내외)의 실제 기록과 내 V-ARCHIVE 기록을 비교해
   불렙/물렙 5단 보드, 체감 층수 재배치 서열표, 태그별 강약점, 곡 상세(전체 티어 99% 맥콤률)를 제공한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const Calc = global.VMH.Playground.PerceivedTierCalc;
    const esc = s => (global.VMH.escapeHtml ? global.VMH.escapeHtml(s) : String(s ?? ''));

    const PEER_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6시간 메모리 캐시
    const BAND_DEFAULT_LIMIT = 24;
    const peerStatsCache = new Map();
    const tierPatternCache = new Map();

    function fmtScore(v) {
        return Number.isFinite(v) ? v.toFixed(2) + '%' : '-';
    }

    function fmtDelta(v) {
        if (!Number.isFinite(v)) return '-';
        return (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
    }

    function fmtPts(v) {
        return Number.isFinite(v) ? Math.round(v).toLocaleString('ko-KR') : '-';
    }

    function fmtPct(v) {
        return Number.isFinite(v) ? Math.round(v) + '%' : '-';
    }

    function getCombinedTags(item) {
        const SongDB = global.VMH.SongDB;
        if (!SongDB) return [];
        const btn = item.buttonLabel || `${item.button}B`;
        const va = SongDB.getVarchiveTags ? SongDB.getVarchiveTags(item.title, btn, item.pattern) : [];
        const lope = SongDB.getLopeTags ? SongDB.getLopeTags(item.title, btn, item.pattern, va) : [];
        return [...va, ...lope];
    }

    function getSongTagsBySource(item) {
        const SongDB = global.VMH.SongDB;
        if (!SongDB) return { va: [], lope: [] };
        const btn = item.buttonLabel || `${item.button}B`;
        const va = SongDB.getVarchiveTags ? SongDB.getVarchiveTags(item.title, btn, item.pattern) : [];
        const lope = SongDB.getLopeTags ? SongDB.getLopeTags(item.title, btn, item.pattern, va) : [];
        return { va, lope };
    }

    function getJacketSrc(item) {
        const SongDB = global.VMH.SongDB;
        const song = SongDB?.songs?.[item.title] || SongDB?.songs?.[String(item.title)];
        return SongDB ? SongDB.jacketUrl(item.title, !!song?.fromLope) : `https://v-archive.net/s3/images/jackets/${item.title}.jpg`;
    }

    function formatShiftText(item) {
        if (!item.floorName) return '층수 없음';
        if (!item.shiftSteps) return `${item.floorName}층 유지`;
        const arrow = item.shiftSteps > 0 ? '▲' : '▼';
        const sign = item.shiftSteps > 0 ? '+' : '';
        return `${item.floorName} → ${item.perceivedFloorName} (${arrow}${sign}${item.shiftSteps})`;
    }

    function formatBandBadge(bandKey) {
        const b = Calc.BANDS.find(x => x.key === bandKey);
        return b ? b.label : '';
    }

    /* ── 결과 이미지 내보내기 (html2canvas / SheetExport) ── */
    async function exportResultImage(mode, state, filteredItems, shared) {
        if (!state.result || !filteredItems.length) return '';
        const theme = shared.exportTheme();
        const { dj, button, tierInfo, peerMeta, viewMode } = state.result;
        const tierName = tierInfo?.tier?.name || '티어 미산정';
        const ratingTxt = Number.isFinite(peerMeta?.targetRating) ? `${fmtPts(peerMeta.targetRating)}pt` : '';

        // 이미지 시트에 들어갈 대표 곡들을 먼저 선정해 CORS 자켓을 병렬(6개씩) 미리 로드한다.
        const maxPerBand = 8;
        const maxFloors = 10;
        const maxPerFloor = 8;
        let sections = [];

        if (viewMode === 'floors') {
            const byFloor = new Map();
            filteredItems.forEach(it => {
                if (it.perceivedFloor === null) return;
                if (state.onlyShifted && !it.shiftSteps) return;
                const k = it.perceivedFloor;
                if (!byFloor.has(k)) byFloor.set(k, { floor: k, name: it.perceivedFloorName || String(k), items: [] });
                byFloor.get(k).items.push(it);
            });
            sections = Array.from(byFloor.values())
                .sort((a, b) => b.floor - a.floor)
                .slice(0, maxFloors)
                .map(g => ({
                    title: `${g.name}층`,
                    tone: 'floor',
                    count: g.items.length,
                    items: g.items.slice().sort((a, b) => a.z - b.z).slice(0, maxPerFloor)
                }));
        } else {
            sections = Calc.BANDS.map(b => {
                const list = filteredItems
                    .filter(it => it.band === b.key)
                    .sort((a, c) => (b.key === 'very-easy' || b.key === 'easy') ? (c.z - a.z) : (a.z - c.z));
                return {
                    title: b.label,
                    tone: b.tone,
                    count: list.length,
                    items: list.slice(0, maxPerBand)
                };
            }).filter(s => s.count > 0);
        }

        const uniqueIds = Array.from(new Set(sections.flatMap(s => s.items.map(it => it.title))));
        const jacketMap = new Map();
        for (let i = 0; i < uniqueIds.length; i += 6) {
            const batch = uniqueIds.slice(i, i + 6);
            const urls = await Promise.all(batch.map(id => shared.fetchCorsJacketDataUrl(id)));
            batch.forEach((id, idx) => { if (urls[idx]) jacketMap.set(id, urls[idx]); });
        }

        const toneColor = {
            'very-hard': '#ef4444',
            'hard': '#f97316',
            'fair': '#64748b',
            'easy': '#0ea5e9',
            'very-easy': '#10b981',
            'floor': '#6366f1'
        };

        const aff = Calc.aggregateTagAffinity(filteredItems, getCombinedTags, { minSongs: 3 });
        const sheet = shared.createExportSheet(theme);
        sheet.style.width = '920px';
        sheet.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1px solid ${theme.border};padding-bottom:14px;margin-bottom:16px;">
                <div>
                    <div style="font-size:12px;font-weight:700;color:${theme.accent};letter-spacing:.04em;">DJMAX RESPECT V · 내 체감 서열표</div>
                    <div style="font-size:24px;font-weight:900;margin-top:4px;">${esc(dj)} <span style="font-family:'Orbitron',monospace;font-size:18px;color:${theme.accent};">${button}B</span></div>
                </div>
                <div style="text-align:right;font-size:12px;color:${theme.textSub};line-height:1.5;">
                    <div><b style="color:${theme.textMain};">${esc(tierName)}</b>${ratingTxt ? ` (${ratingTxt})` : ''}</div>
                    <div>동티어 표본 ${peerMeta.fetchedCount}명 (${fmtPts(peerMeta.minRating)}~${fmtPts(peerMeta.maxRating)}pt) · 분석 ${filteredItems.length}채보</div>
                </div>
            </div>
            ${(aff.strengths.length || aff.weaknesses.length) ? `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
                <div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:12px;padding:12px 14px;">
                    <div style="font-size:12px;font-weight:800;color:#10b981;margin-bottom:8px;">강점 성향 (물렙 경향)</div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        ${aff.strengths.length ? aff.strengths.slice(0, 5).map(t => `<span style="padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;background:rgba(16,185,129,.16);color:${theme.light ? '#047857' : '#6ee7b7'};">#${esc(t.tag)} (${fmtDelta(t.medianDelta)})</span>`).join('') : `<span style="font-size:11px;color:${theme.textSub};">뚜렷한 편차 없음</span>`}
                    </div>
                </div>
                <div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:12px;padding:12px 14px;">
                    <div style="font-size:12px;font-weight:800;color:#ef4444;margin-bottom:8px;">약점 성향 (불렙 경향)</div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px;">
                        ${aff.weaknesses.length ? aff.weaknesses.slice(0, 5).map(t => `<span style="padding:3px 8px;border-radius:999px;font-size:11px;font-weight:700;background:rgba(239,68,68,.16);color:${theme.light ? '#b91c1c' : '#fca5a5'};">#${esc(t.tag)} (${fmtDelta(t.medianDelta)})</span>`).join('') : `<span style="font-size:11px;color:${theme.textSub};">뚜렷한 편차 없음</span>`}
                    </div>
                </div>
            </div>` : ''}
            <div style="display:flex;flex-direction:column;gap:10px;">
                ${sections.map(sec => {
                    const col = toneColor[sec.tone] || '#64748b';
                    return `
                    <div style="display:grid;grid-template-columns:86px minmax(0,1fr);border:1px solid ${theme.border};border-radius:12px;overflow:hidden;background:${theme.cardBg};">
                        <div style="background:${col};color:#fff;padding:10px 8px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;">
                            <div style="font-size:14px;font-weight:900;">${esc(sec.title)}</div>
                            <div style="font-size:11px;opacity:.9;margin-top:2px;">${sec.count}곡</div>
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:10px;">
                            ${sec.items.map(it => {
                                const jUrl = jacketMap.get(it.title);
                                const dCol = it.delta >= 0 ? (theme.light ? '#047857' : '#34d399') : (theme.light ? '#b91c1c' : '#f87171');
                                return `
                                <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:${theme.bg};border:1px solid ${theme.border};min-width:0;">
                                    ${jUrl ? `<img src="${jUrl}" style="width:36px;height:36px;border-radius:6px;object-fit:cover;flex-shrink:0;" />` : `<div style="width:36px;height:36px;border-radius:6px;background:${theme.border};flex-shrink:0;"></div>`}
                                    <div style="min-width:0;flex:1;">
                                        <div style="font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.name)}</div>
                                        <div style="font-size:10px;color:${theme.textSub};">${esc(it.pattern)}${it.level ? ' ' + it.level : ''}${it.floorName ? ' · ' + esc(it.floorName) + '층' : ''}</div>
                                        <div style="font-size:10px;font-family:'Orbitron',monospace;font-weight:800;color:${dCol};">${fmtScore(it.myScore)} (${fmtDelta(it.delta)})</div>
                                    </div>
                                </div>`;
                            }).join('')}
                        </div>
                    </div>`;
                }).join('')}
            </div>
            <div style="margin-top:14px;text-align:right;font-size:11px;color:${theme.textSub};">버망호 도우미 · V-ARCHIVE 동티어 표본 비교 기반</div>
        `;

        const stamp = new Date().toISOString().slice(0, 10);
        return await shared.exportSheet(sheet, {
            filename: `perceived-tier-${dj}-${button}B-${stamp}.png`,
            mode,
            scale: 2
        });
    }

    function init(shared) {
        const panel = document.getElementById('pg-panel-perceived');
        if (!panel) return null;

        const djInput = document.getElementById('pg-pt-dj');
        const btnChips = panel.querySelectorAll('[data-pt-btn]');
        const sampleRadios = panel.querySelectorAll('input[name="pg-pt-sample"]');
        const runBtn = document.getElementById('pg-pt-run');
        const cancelBtn = document.getElementById('pg-pt-cancel');
        const forceRefreshChk = document.getElementById('pg-pt-force');
        const statusEl = document.getElementById('pg-pt-status');
        const progressWrap = document.getElementById('pg-pt-progress-wrap');
        const progressFill = document.getElementById('pg-pt-progress-fill');
        const progressText = document.getElementById('pg-pt-progress-text');
        const stageEl = document.getElementById('pg-pt-stage');
        const modalEl = document.getElementById('pg-pt-modal');
        const modalBody = document.getElementById('pg-pt-modal-body');
        const modalClose = document.getElementById('pg-pt-modal-close');

        shared.bindJacketFallback(stageEl);
        shared.bindJacketFallback(modalBody);

        const state = {
            button: 6,
            running: false,
            runToken: 0,
            result: null,        // { dj, button, tierInfo, peerMeta, analysis, viewMode }
            viewMode: 'bands',   // 'bands' | 'floors'
            patFilter: 'ALL',    // 'ALL' | 'SC' | 'MX' | 'HD' | 'NM'
            floorMin: '',
            floorMax: '',
            search: '',
            tagFilter: '',
            onlyShifted: false,
            expandedBands: new Set()
        };

        function syncDefaultDj() {
            if (!djInput || djInput.value.trim()) return;
            const saved = global.VMH.VArchive?.readConfiguredDj?.() || '';
            if (saved) djInput.value = saved;
        }
        syncDefaultDj();

        function setStatus(msg, tone = '') {
            if (!statusEl) return;
            statusEl.textContent = msg || '';
            statusEl.className = 'pg-status' + (tone ? ` pg-pt-status-${tone}` : '');
        }

        function setProgress(pct, text) {
            if (!progressWrap) return;
            progressWrap.hidden = pct === null;
            if (pct !== null) {
                if (progressFill) progressFill.style.width = Math.max(0, Math.min(100, pct)) + '%';
                if (progressText) progressText.textContent = text || '';
            }
        }

        function setRunning(on) {
            state.running = on;
            if (runBtn) runBtn.disabled = on;
            if (cancelBtn) cancelBtn.hidden = !on;
            if (djInput) djInput.disabled = on;
            sampleRadios.forEach(r => { r.disabled = on; });
            btnChips.forEach(b => { b.disabled = on; });
            if (!on) setProgress(null, '');
        }

        btnChips.forEach(chip => {
            chip.addEventListener('click', () => {
                if (state.running) return;
                state.button = Number(chip.dataset.ptBtn) || 6;
                btnChips.forEach(b => {
                    const active = Number(b.dataset.ptBtn) === state.button;
                    b.classList.toggle('active', active);
                    b.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
            });
        });

        async function runAnalysis() {
            const VA = global.VMH.VArchive;
            if (!VA || !Calc) {
                setStatus('분석 모듈이 준비되지 않았습니다.', 'err');
                return;
            }
            const dj = (djInput?.value || '').trim();
            if (!dj) {
                setStatus('V-ARCHIVE DJ 이름을 입력해 주세요.', 'err');
                djInput?.focus();
                return;
            }

            const token = ++state.runToken;
            const shouldAbort = () => token !== state.runToken;
            const button = state.button;
            const checkedSample = Array.from(sampleRadios).find(r => r.checked);
            const sampleSize = Number(checkedSample?.value) || Calc.DEFAULT_SAMPLE_SIZE;
            const forceRefresh = !!(forceRefreshChk && forceRefreshChk.checked);

            setRunning(true);
            setStatus('');
            setProgress(5, `${dj} (${button}B) 기록과 티어 정보를 불러오는 중…`);

            try {
                // 1. 내 기록 + 내 티어 + 층수 목록 조회
                const [myRecData, tierInfo, floorsList] = await Promise.all([
                    VA.fetchUserButtonRecords(dj, button, { shouldAbort }),
                    VA.fetchUserTier(dj, button, { shouldAbort }),
                    VA.fetchFloors({ shouldAbort }).catch(() => [])
                ]);
                if (shouldAbort()) return;

                if (!myRecData.records.length) {
                    setStatus(`${dj}님의 ${button}B 기록이 없습니다.`, 'err');
                    return;
                }

                const targetRating = (tierInfo && Number.isFinite(Number(tierInfo.tierPoint)) && Number(tierInfo.tierPoint) > 0)
                    ? Number(tierInfo.tierPoint)
                    : Calc.estimateRatingFromRecords(myRecData.records);

                const ratingBucket = Number.isFinite(targetRating) ? Math.round(targetRating / 50) * 50 : 0;
                const cacheKey = `${button}|${ratingBucket}|${sampleSize}`;
                const cached = !forceRefresh ? peerStatsCache.get(cacheKey) : null;

                let peerStatsMap;
                let peerMeta;

                if (cached && (Date.now() - cached.ts) < PEER_CACHE_TTL_MS) {
                    peerStatsMap = cached.peerStatsMap;
                    peerMeta = Object.assign({}, cached.peerMeta, { targetRating, fromCache: true });
                    setProgress(90, '캐시된 동티어 표본 통계를 불러오는 중…');
                } else {
                    // 2. 최근 활동 유저 목록 조회
                    setProgress(15, `${button}B 최근 활동 유저 목록에서 동티어 표본을 찾는 중…`);
                    const recentData = await VA.fetchRecentUsers(button, {
                        shouldAbort,
                        onRetry: (attempt, waitMs, is429) => {
                            setProgress(15, is429 ? `요청 제한으로 잠시 대기 중 (${Math.ceil(waitMs / 1000)}초)…` : `재시도 중 (${attempt})…`);
                        }
                    });
                    if (shouldAbort()) return;

                    const selection = Calc.selectPeerUsers(recentData.userList, targetRating, {
                        sampleSize,
                        myRecordCount: myRecData.records.length
                    });
                    if (!selection.peers.length) {
                        setStatus('비교할 최근 활동 유저 표본을 찾지 못했습니다.', 'err');
                        return;
                    }

                    // 3. 동티어 표본 기록 순차 1건씩 조회 (공식 API 정책 준수)
                    const peerRecordLists = [];
                    const total = selection.peers.length;
                    for (let i = 0; i < total; i++) {
                        if (shouldAbort()) return;
                        const peer = selection.peers[i];
                        const pct = 20 + Math.round(((i) / total) * 72);
                        setProgress(pct, `동티어 표본 기록 수집 중 (${i + 1} / ${total})…`);
                        try {
                            const rec = await VA.fetchRecentUserRecords(peer.userKey, button, {
                                shouldAbort,
                                onRetry: (attempt, waitMs, is429) => {
                                    setProgress(pct, is429
                                        ? `속도 제한 대기 중 (${i + 1}/${total}, ${Math.ceil(waitMs / 1000)}초)…`
                                        : `표본 재시도 중 (${i + 1}/${total})…`);
                                }
                            });
                            if (rec && Array.isArray(rec.records)) peerRecordLists.push(rec.records);
                        } catch (e) {
                            if (e && e.aborted) return;
                            // 개별 표본 1명 실패는 건너뛰고 계속 수집
                            console.warn('[PerceivedTier] peer fetch skipped:', peer.userKey, e);
                        }
                    }
                    if (shouldAbort()) return;
                    if (peerRecordLists.length < 3) {
                        setStatus('동티어 표본 기록을 충분히 수집하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'err');
                        return;
                    }

                    peerStatsMap = Calc.aggregatePeerStats(peerRecordLists);
                    peerMeta = {
                        targetRating: selection.targetRating,
                        minRating: selection.minRating,
                        maxRating: selection.maxRating,
                        avgRating: selection.avgRating,
                        radius: selection.radius,
                        totalPool: selection.totalPool,
                        fetchedCount: peerRecordLists.length,
                        fromCache: false
                    };
                    peerStatsCache.set(cacheKey, { ts: Date.now(), peerStatsMap, peerMeta });
                }

                // 4. 체감 서열 계산
                setProgress(96, '체감 서열표와 태그 성향을 계산하는 중…');
                const minPeers = Math.min(Calc.DEFAULT_MIN_PEERS, Math.max(3, Math.floor(peerMeta.fetchedCount * 0.25)));
                const analysis = Calc.analyzePerceivedTiers(myRecData.records, peerStatsMap, floorsList, {
                    minPeers,
                    button
                });

                state.result = {
                    dj: myRecData.nickname || dj,
                    button,
                    tierInfo,
                    peerMeta,
                    analysis,
                    minPeers,
                    viewMode: state.viewMode
                };
                state.patFilter = 'ALL';
                state.floorMin = '';
                state.floorMax = '';
                state.search = '';
                state.tagFilter = '';
                state.onlyShifted = false;
                state.expandedBands.clear();

                if (forceRefreshChk) forceRefreshChk.checked = false;
                setStatus(
                    `${state.result.dj} (${button}B) 분석 완료 · ${analysis.items.length}채보 비교` +
                    (peerMeta.fromCache ? ' (표본 캐시 사용)' : ''),
                    'ok'
                );
                renderStage();
            } catch (e) {
                if (e && e.aborted) {
                    setStatus('분석을 중단했습니다.');
                } else {
                    const msg = e?.errorCode === 101 || e?.status === 404
                        ? `'${dj}' 닉네임을 V-ARCHIVE에서 찾을 수 없습니다.`
                        : (e?.message || '분석 중 오류가 발생했습니다.');
                    setStatus(msg, 'err');
                }
            } finally {
                if (token === state.runToken) setRunning(false);
            }
        }

        function getFilteredItems() {
            if (!state.result) return [];
            const q = state.search.trim().toLowerCase();
            const fMin = state.floorMin !== '' ? Number(state.floorMin) : null;
            const fMax = state.floorMax !== '' ? Number(state.floorMax) : null;
            const tagFilter = state.tagFilter;

            return state.result.analysis.items.filter(it => {
                if (state.patFilter !== 'ALL' && it.pattern !== state.patFilter) return false;
                if (fMin !== null && (it.floor === null || it.floor < fMin)) return false;
                if (fMax !== null && (it.floor === null || it.floor > fMax)) return false;
                if (q && !it.name.toLowerCase().includes(q)) return false;
                if (tagFilter && !getCombinedTags(it).includes(tagFilter)) return false;
                return true;
            });
        }

        function renderCardHtml(it, mode) {
            const jSrc = getJacketSrc(it);
            const deltaCls = it.delta >= 0 ? 'is-pos' : 'is-neg';
            const shiftCls = it.shiftSteps > 0 ? 'up' : (it.shiftSteps < 0 ? 'down' : 'same');
            const shiftLabel = !it.floorName
                ? '층수 없음'
                : (!it.shiftSteps
                    ? `${it.floorName}층`
                    : (mode === 'floors'
                        ? `공식 ${it.floorName} ${it.shiftSteps > 0 ? '▲+' + it.shiftSteps : '▼' + it.shiftSteps}`
                        : `${it.floorName} → ${it.perceivedFloorName} ${it.shiftSteps > 0 ? '▲' : '▼'}`));
            return `
                <button type="button" class="pg-pt-item tone-${it.band}" data-pt-key="${esc(it.key)}" title="${esc(it.name)} 상세 보기">
                    <img class="pg-pt-jacket" src="${esc(jSrc)}" data-pg-song-id="${it.title}" alt="" loading="lazy" />
                    <div class="pg-pt-item-body">
                        <div class="pg-pt-item-title">${esc(it.name)}</div>
                        <div class="pg-pt-item-meta">
                            <span class="pg-pt-pat pat-${it.pattern}">${esc(it.pattern)}${it.level ? ' ' + it.level : ''}</span>
                            <span class="pg-pt-shift ${shiftCls}">${esc(shiftLabel)}</span>
                        </div>
                        <div class="pg-pt-item-scores pg-mono">
                            <span class="pg-pt-my">${fmtScore(it.myScore)}${it.myMaxCombo ? '<b class="pg-pt-mc">MC</b>' : ''}</span>
                            <span class="pg-pt-delta ${deltaCls}">${fmtDelta(it.delta)}</span>
                        </div>
                        <div class="pg-pt-item-peer">동티어 중앙 ${fmtScore(it.peerMedian)} · ${it.peerCount}명</div>
                    </div>
                </button>`;
        }

        function renderBandsBoard(items) {
            return `
                <div class="pg-pt-board">
                    ${Calc.BANDS.map(b => {
                        const list = items
                            .filter(it => it.band === b.key)
                            .sort((a, c) => (b.key === 'very-easy' || b.key === 'easy') ? (c.z - a.z) : (a.z - c.z));
                        const expanded = state.expandedBands.has(b.key);
                        const shown = expanded ? list : list.slice(0, BAND_DEFAULT_LIMIT);
                        const hiddenCount = list.length - shown.length;
                        return `
                        <div class="pg-pt-row">
                            <div class="pg-pt-row-head tone-${b.tone}">
                                <div class="pg-pt-row-label">${esc(b.label)}</div>
                                <div class="pg-pt-row-count pg-mono">${list.length}</div>
                            </div>
                            <div class="pg-pt-row-body">
                                ${list.length
                                    ? `<div class="pg-pt-grid">${shown.map(it => renderCardHtml(it, 'bands')).join('')}</div>`
                                    : `<div class="pg-pt-row-empty">해당 채보가 없습니다</div>`}
                                ${hiddenCount > 0 ? `<button type="button" class="secondary pg-pt-more-btn" data-pt-expand="${b.key}">나머지 ${hiddenCount}곡 더 보기</button>` : ''}
                                ${expanded && list.length > BAND_DEFAULT_LIMIT ? `<button type="button" class="secondary pg-pt-more-btn" data-pt-collapse="${b.key}">접기</button>` : ''}
                            </div>
                        </div>`;
                    }).join('')}
                </div>`;
        }

        function renderFloorsBoard(items) {
            const byFloor = new Map();
            let unflooredCount = 0;
            items.forEach(it => {
                if (it.perceivedFloor === null) { unflooredCount++; return; }
                if (state.onlyShifted && !it.shiftSteps) return;
                const k = it.perceivedFloor;
                if (!byFloor.has(k)) byFloor.set(k, { floor: k, name: it.perceivedFloorName || String(k), items: [] });
                byFloor.get(k).items.push(it);
            });
            const groups = Array.from(byFloor.values()).sort((a, b) => b.floor - a.floor);
            if (!groups.length) {
                return `<div class="pg-empty-result"><p>표시할 층수 채보가 없습니다.${state.onlyShifted ? '<br>‘이동한 곡만 보기’를 해제해 보세요.' : ''}</p></div>`;
            }
            return `
                <div class="pg-pt-board">
                    ${groups.map(g => {
                        const sorted = g.items.slice().sort((a, b) => (b.shiftSteps - a.shiftSteps) || (a.z - b.z));
                        return `
                        <div class="pg-pt-row">
                            <div class="pg-pt-row-head tone-floor">
                                <div class="pg-pt-row-label pg-mono">${esc(g.name)}</div>
                                <div class="pg-pt-row-count pg-mono">${sorted.length}곡</div>
                            </div>
                            <div class="pg-pt-row-body">
                                <div class="pg-pt-grid">${sorted.map(it => renderCardHtml(it, 'floors')).join('')}</div>
                            </div>
                        </div>`;
                    }).join('')}
                </div>
                ${unflooredCount ? `<p class="pg-pt-footnote">공식 층수가 배정되지 않은 저레벨 채보 ${unflooredCount}개는 층수 보드에서 제외되었습니다.</p>` : ''}`;
        }

        function renderStage() {
            if (!stageEl) return;
            if (!state.result) {
                stageEl.innerHTML = `
                    <div class="pg-empty-result">
                        <p>V-ARCHIVE 닉네임과 버튼을 고르고 <b>분석 시작</b>을 누르면<br>
                        내 티어와 비슷한 최근 활동 유저들의 실제 기록과 비교해 <b>내 체감 서열표</b>를 만들어 드립니다.</p>
                    </div>`;
                return;
            }

            const { dj, button, tierInfo, peerMeta, analysis, minPeers } = state.result;
            state.result.viewMode = state.viewMode;
            const filtered = getFilteredItems();

            // 필터용 고유 층수 목록
            const floorOpts = Array.from(new Map(
                analysis.items
                    .filter(it => it.floor !== null)
                    .map(it => [it.floor, it.floorName || String(it.floor)])
            ).entries()).sort((a, b) => a[0] - b[0]);

            const patCounts = { ALL: analysis.items.length, SC: 0, MX: 0, HD: 0, NM: 0 };
            analysis.items.forEach(it => { if (patCounts[it.pattern] !== undefined) patCounts[it.pattern]++; });

            const aff = Calc.aggregateTagAffinity(filtered, getCombinedTags, { minSongs: 3 });
            const topHard = filtered.slice().filter(it => it.z < 0).sort((a, b) => (a.z - b.z) || (a.delta - b.delta)).slice(0, 5);
            const topEasy = filtered.slice().filter(it => it.z > 0).sort((a, b) => (b.z - a.z) || (b.delta - a.delta)).slice(0, 5);
            const tierName = tierInfo?.tier?.name || '티어 미산정';
            const bandCounts = {};
            Calc.BANDS.forEach(b => { bandCounts[b.key] = 0; });
            filtered.forEach(it => { bandCounts[it.band] = (bandCounts[it.band] || 0) + 1; });

            stageEl.innerHTML = `
                <!-- 요약 헤더 -->
                <div class="pg-pt-summary">
                    <div class="pg-pt-hero">
                        <div>
                            <div class="pg-pt-hero-title">
                                <span>${esc(dj)}</span>
                                <span class="pg-pt-hero-btn btn-${button}">${button}B</span>
                                <span class="pg-pt-hero-tier">${esc(tierName)}</span>
                            </div>
                            <div class="pg-pt-hero-meta">
                                내 티어 점수 <b class="pg-mono">${fmtPts(peerMeta.targetRating)}</b>pt
                                · 동티어 표본 <b class="pg-mono">${peerMeta.fetchedCount}</b>명 (${fmtPts(peerMeta.minRating)}~${fmtPts(peerMeta.maxRating)}pt)
                                · 비교 채보 <b class="pg-mono">${analysis.items.length}</b>개
                                ${analysis.lowSample.length ? ` · 표본 부족(&lt;${minPeers}명) ${analysis.lowSample.length}개` : ''}
                            </div>
                        </div>
                        <div class="pg-pt-hero-actions">
                            <button type="button" class="secondary" id="pg-pt-copy-img">이미지 복사</button>
                            <button type="button" class="primary" id="pg-pt-save-img">PNG 저장</button>
                        </div>
                    </div>

                    <div class="pg-pt-kpis">
                        ${Calc.BANDS.map(b => `
                            <div class="pg-pt-kpi tone-${b.tone}">
                                <span class="pg-pt-kpi-label">${esc(b.label)}</span>
                                <span class="pg-pt-kpi-val pg-mono">${bandCounts[b.key]}</span>
                            </div>
                        `).join('')}
                    </div>

                    <div class="pg-pt-highlights">
                        <div class="pg-pt-hi-card">
                            <h4 class="pg-pt-hi-head neg">체감 불렙 TOP 5</h4>
                            ${topHard.length ? `<div class="pg-pt-hi-list">${topHard.map((it, idx) => `
                                <button type="button" class="pg-pt-hi-row" data-pt-key="${esc(it.key)}">
                                    <span class="pg-pt-hi-rank pg-mono">${idx + 1}</span>
                                    <span class="pg-pt-hi-name">${esc(it.name)} <small>${esc(it.pattern)}${it.floorName ? ' ' + esc(it.floorName) : ''}</small></span>
                                    <span class="pg-pt-hi-val neg pg-mono">${fmtDelta(it.delta)}</span>
                                </button>`).join('')}</div>` : `<p class="pg-pt-empty-mini">불렙 판정 곡이 없습니다.</p>`}
                        </div>
                        <div class="pg-pt-hi-card">
                            <h4 class="pg-pt-hi-head pos">체감 물렙 TOP 5</h4>
                            ${topEasy.length ? `<div class="pg-pt-hi-list">${topEasy.map((it, idx) => `
                                <button type="button" class="pg-pt-hi-row" data-pt-key="${esc(it.key)}">
                                    <span class="pg-pt-hi-rank pg-mono">${idx + 1}</span>
                                    <span class="pg-pt-hi-name">${esc(it.name)} <small>${esc(it.pattern)}${it.floorName ? ' ' + esc(it.floorName) : ''}</small></span>
                                    <span class="pg-pt-hi-val pos pg-mono">${fmtDelta(it.delta)}</span>
                                </button>`).join('')}</div>` : `<p class="pg-pt-empty-mini">물렙 판정 곡이 없습니다.</p>`}
                        </div>
                    </div>

                    ${(aff.strengths.length || aff.weaknesses.length) ? `
                    <div class="pg-pt-tags-box">
                        <div class="pg-pt-tags-col">
                            <span class="pg-pt-tags-title pos">강점 태그 · 중앙 Δ (클릭해 필터)</span>
                            <div class="pg-pt-tag-chips">
                                ${aff.strengths.length ? aff.strengths.map(t => `
                                    <button type="button" class="pg-pt-tag-chip pos${state.tagFilter === t.tag ? ' active' : ''}" data-pt-tag="${esc(t.tag)}">
                                        #${esc(t.tag)} <span class="pg-mono">${fmtDelta(t.medianDelta)}</span> <small>(${t.count})</small>
                                    </button>`).join('') : `<span class="pg-pt-empty-mini">해당 없음</span>`}
                            </div>
                        </div>
                        <div class="pg-pt-tags-col">
                            <span class="pg-pt-tags-title neg">약점 태그 · 중앙 Δ (클릭해 필터)</span>
                            <div class="pg-pt-tag-chips">
                                ${aff.weaknesses.length ? aff.weaknesses.map(t => `
                                    <button type="button" class="pg-pt-tag-chip neg${state.tagFilter === t.tag ? ' active' : ''}" data-pt-tag="${esc(t.tag)}">
                                        #${esc(t.tag)} <span class="pg-mono">${fmtDelta(t.medianDelta)}</span> <small>(${t.count})</small>
                                    </button>`).join('') : `<span class="pg-pt-empty-mini">해당 없음</span>`}
                            </div>
                        </div>
                    </div>` : ''}
                </div>

                <!-- 필터 · 뷰 전환 바 -->
                <div class="pg-pt-toolbar">
                    <div class="seg" role="radiogroup" aria-label="서열표 보기 방식">
                        <label><input type="radio" name="pg-pt-view" value="bands" ${state.viewMode === 'bands' ? 'checked' : ''} /><span>불렙 ↔ 물렙 5단</span></label>
                        <label><input type="radio" name="pg-pt-view" value="floors" ${state.viewMode === 'floors' ? 'checked' : ''} /><span>체감 층수 재배치</span></label>
                    </div>

                    <div class="pg-pt-pat-filters" role="group" aria-label="패턴 필터">
                        ${['ALL', 'SC', 'MX', 'HD', 'NM'].filter(p => p === 'ALL' || patCounts[p] > 0).map(p => `
                            <button type="button" class="pg-pt-filter-chip${state.patFilter === p ? ' active' : ''}" data-pt-pat="${p}">
                                ${p === 'ALL' ? '전체' : p} <small>${patCounts[p]}</small>
                            </button>`).join('')}
                    </div>

                    ${floorOpts.length ? `
                    <div class="pg-pt-floor-range">
                        <select id="pg-pt-fmin" aria-label="최소 층수">
                            <option value="">최소 층</option>
                            ${floorOpts.map(([f, name]) => `<option value="${f}" ${String(state.floorMin) === String(f) ? 'selected' : ''}>${esc(name)}층</option>`).join('')}
                        </select>
                        <span>~</span>
                        <select id="pg-pt-fmax" aria-label="최대 층수">
                            <option value="">최대 층</option>
                            ${floorOpts.map(([f, name]) => `<option value="${f}" ${String(state.floorMax) === String(f) ? 'selected' : ''}>${esc(name)}층</option>`).join('')}
                        </select>
                    </div>` : ''}

                    <input type="text" id="pg-pt-search" class="pg-pt-search" placeholder="곡 제목 검색…" value="${esc(state.search)}" aria-label="곡 제목 검색" />

                    ${state.viewMode === 'floors' ? `
                        <label class="pg-pt-check"><input type="checkbox" id="pg-pt-only-shifted" ${state.onlyShifted ? 'checked' : ''} /><span>이동한 곡만</span></label>
                    ` : ''}

                    ${state.tagFilter ? `
                        <button type="button" class="pg-pt-active-tag" id="pg-pt-clear-tag">#${esc(state.tagFilter)} ✕</button>
                    ` : ''}
                </div>

                <!-- 서열표 본문 -->
                <div class="pg-pt-board-wrap">
                    ${filtered.length
                        ? (state.viewMode === 'floors' ? renderFloorsBoard(filtered) : renderBandsBoard(filtered))
                        : `<div class="pg-empty-result"><p>선택한 필터 조건에 맞는 채보가 없습니다.</p></div>`}
                </div>
            `;

            bindStageEvents(filtered);
        }

        function bindStageEvents(filtered) {
            stageEl.querySelectorAll('input[name="pg-pt-view"]').forEach(r => {
                r.addEventListener('change', () => {
                    if (!r.checked) return;
                    state.viewMode = r.value === 'floors' ? 'floors' : 'bands';
                    renderStage();
                });
            });

            stageEl.querySelectorAll('[data-pt-pat]').forEach(btn => {
                btn.addEventListener('click', () => {
                    state.patFilter = btn.dataset.ptPat;
                    renderStage();
                });
            });

            stageEl.querySelectorAll('[data-pt-tag]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const tag = btn.dataset.ptTag;
                    state.tagFilter = state.tagFilter === tag ? '' : tag;
                    renderStage();
                });
            });

            const clearTagBtn = document.getElementById('pg-pt-clear-tag');
            if (clearTagBtn) {
                clearTagBtn.addEventListener('click', () => { state.tagFilter = ''; renderStage(); });
            }

            const fMinEl = document.getElementById('pg-pt-fmin');
            const fMaxEl = document.getElementById('pg-pt-fmax');
            if (fMinEl) fMinEl.addEventListener('change', () => { state.floorMin = fMinEl.value; renderStage(); });
            if (fMaxEl) fMaxEl.addEventListener('change', () => { state.floorMax = fMaxEl.value; renderStage(); });

            const searchEl = document.getElementById('pg-pt-search');
            if (searchEl) {
                searchEl.addEventListener('input', () => {
                    state.search = searchEl.value;
                    const pos = searchEl.selectionStart;
                    renderStage();
                    const nextInput = document.getElementById('pg-pt-search');
                    if (nextInput) {
                        nextInput.focus();
                        if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
                    }
                });
            }

            const shiftedEl = document.getElementById('pg-pt-only-shifted');
            if (shiftedEl) shiftedEl.addEventListener('change', () => { state.onlyShifted = shiftedEl.checked; renderStage(); });

            stageEl.querySelectorAll('[data-pt-expand]').forEach(btn => {
                btn.addEventListener('click', () => { state.expandedBands.add(btn.dataset.ptExpand); renderStage(); });
            });
            stageEl.querySelectorAll('[data-pt-collapse]').forEach(btn => {
                btn.addEventListener('click', () => { state.expandedBands.delete(btn.dataset.ptCollapse); renderStage(); });
            });

            stageEl.querySelectorAll('[data-pt-key]').forEach(btn => {
                btn.addEventListener('click', () => {
                    const key = btn.dataset.ptKey;
                    const item = state.result?.analysis?.items?.find(x => x.key === key);
                    if (item) openDetailModal(item);
                });
            });

            const saveBtn = document.getElementById('pg-pt-save-img');
            const copyBtn = document.getElementById('pg-pt-copy-img');
            const handleExport = async (mode, triggerBtn) => {
                if (!triggerBtn || triggerBtn.disabled) return;
                const orig = triggerBtn.textContent;
                triggerBtn.disabled = true;
                triggerBtn.textContent = '생성 중…';
                try {
                    const msg = await exportResultImage(mode, state, filtered, shared);
                    setStatus(msg || (mode === 'copy' ? '클립보드에 이미지를 복사했습니다.' : '이미지를 저장했습니다.'), 'ok');
                } catch (e) {
                    setStatus('이미지 생성 실패: ' + (e?.message || e), 'err');
                } finally {
                    triggerBtn.disabled = false;
                    triggerBtn.textContent = orig;
                }
            };
            if (saveBtn) saveBtn.addEventListener('click', () => handleExport('download', saveBtn));
            if (copyBtn) copyBtn.addEventListener('click', () => handleExport('copy', copyBtn));
        }

        /* ── 곡 상세 모달 (+ 온디맨드 전체 티어 99% 맥콤 통계) ── */
        function closeDetailModal() {
            if (modalEl) modalEl.hidden = true;
        }

        function openDetailModal(item) {
            if (!modalEl || !modalBody) return;
            const jSrc = getJacketSrc(item);
            const { va, lope } = getSongTagsBySource(item);
            const myTierName = state.result?.tierInfo?.tier?.name || '';

            // 분포 막대 위치 계산 (min~max 또는 myScore 포함 범위)
            const lo = Math.min(item.peerMin, item.myScore);
            const hi = Math.max(item.peerMax, item.myScore, lo + 0.1);
            const toPct = v => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
            const q25Pos = toPct(item.peerQ25);
            const q75Pos = toPct(item.peerQ75);
            const medPos = toPct(item.peerMedian);
            const myPos = toPct(item.myScore);

            const rankText = item.percentile >= 50
                ? `상위 ${Math.max(1, Math.round(100 - item.percentile))}%`
                : `하위 ${Math.max(1, Math.round(item.percentile))}%`;

            modalBody.innerHTML = `
                <div class="pg-pt-detail-head">
                    <img class="pg-pt-detail-img" src="${esc(jSrc)}" data-pg-song-id="${item.title}" alt="" />
                    <div class="pg-pt-detail-info">
                        <div class="pg-pt-detail-badges">
                            <span class="pg-pt-hero-btn btn-${item.button}">${item.button}B</span>
                            <span class="pg-pt-pat pat-${item.pattern}">${esc(item.pattern)}${item.level ? ' ' + item.level : ''}</span>
                            <span class="pg-pt-band-pill tone-${item.band}">${esc(formatBandBadge(item.band))}</span>
                        </div>
                        <h3 class="pg-pt-detail-title">${esc(item.name)}</h3>
                        <p class="pg-pt-detail-sub">${esc(formatShiftText(item))} · 동티어 표본 ${item.peerCount}명 중 ${rankText}</p>
                        <div class="pg-pt-detail-actions">
                            <button type="button" class="secondary" id="pg-pt-open-floor">층수 측정기에서 보기</button>
                        </div>
                    </div>
                </div>

                <div class="pg-pt-dist-card">
                    <div class="pg-pt-dist-nums">
                        <div><span>내 기록</span><b class="pg-mono">${fmtScore(item.myScore)}${item.myMaxCombo ? ' MC' : ''}</b></div>
                        <div><span>동티어 중앙</span><b class="pg-mono">${fmtScore(item.peerMedian)}</b></div>
                        <div><span>차이 (Δ)</span><b class="pg-mono ${item.delta >= 0 ? 'pos' : 'neg'}">${fmtDelta(item.delta)}</b></div>
                        <div><span>표본 MC율</span><b class="pg-mono">${fmtPct(item.peerMcRate * 100)}</b></div>
                    </div>
                    <div class="pg-pt-dist-bar">
                        <div class="pg-pt-dist-iqr" style="left:${q25Pos}%;width:${Math.max(2, q75Pos - q25Pos)}%;" title="동티어 25%~75% 구간"></div>
                        <div class="pg-pt-dist-med" style="left:${medPos}%;" title="동티어 중앙값 ${fmtScore(item.peerMedian)}"></div>
                        <div class="pg-pt-dist-me" style="left:${myPos}%;" title="내 점수 ${fmtScore(item.myScore)}"></div>
                    </div>
                    <div class="pg-pt-dist-scale pg-mono">
                        <span>최저 ${fmtScore(item.peerMin)}</span>
                        <span>25% ${fmtScore(item.peerQ25)}</span>
                        <span>75% ${fmtScore(item.peerQ75)}</span>
                        <span>최고 ${fmtScore(item.peerMax)}</span>
                    </div>
                </div>

                ${(va.length || lope.length) ? `
                <div class="pg-pt-detail-tags">
                    ${va.map(t => `<span class="pg-qtag va">#${esc(t)}</span>`).join('')}
                    ${lope.map(t => `<span class="pg-qtag lope">#${esc(t)}</span>`).join('')}
                </div>` : ''}

                <div class="pg-pt-tierstat-box" id="pg-pt-tierstat-box">
                    <div class="pg-pt-tierstat-head">전체 티어별 99% 맥스콤보 달성률 (최근 3개월)</div>
                    <p class="pg-pt-empty-mini">불러오는 중…</p>
                </div>
            `;

            const floorBtn = document.getElementById('pg-pt-open-floor');
            if (floorBtn) {
                floorBtn.addEventListener('click', () => {
                    closeDetailModal();
                    shared.openInFloor(item.title);
                });
            }

            modalEl.hidden = false;
            loadTierPatternStats(item, myTierName);
        }

        async function loadTierPatternStats(item, myTierName) {
            const box = document.getElementById('pg-pt-tierstat-box');
            if (!box) return;
            const VA = global.VMH.VArchive;
            const key = `${item.button}|${item.title}|${item.pattern}`;

            const renderStats = (data) => {
                const target = document.getElementById('pg-pt-tierstat-box');
                if (!target) return;
                if (!data || !Array.isArray(data.stats) || !data.stats.length) {
                    target.innerHTML = `<div class="pg-pt-tierstat-head">전체 티어별 99% 맥스콤보 달성률</div><p class="pg-pt-empty-mini">해당 패턴의 전체 티어 통계가 제공되지 않습니다. (SC 1~15 / 일반 9~15 지원)</p>`;
                    return;
                }
                const rows = data.stats.filter(s => s && Number(s.count) > 0);
                target.innerHTML = `
                    <div class="pg-pt-tierstat-head">전체 티어별 99% 맥스콤보 달성률 <small class="pg-mono">(최근 3개월 · 총 ${Number(data.totalCount || 0).toLocaleString('ko-KR')}명)</small></div>
                    <div class="pg-pt-tierstat-list">
                        ${rows.map(s => {
                            const cnt = Number(s.count) || 0;
                            const mc99 = Number(s.maxCombo99Count) || 0;
                            const rate = cnt ? (mc99 / cnt) * 100 : 0;
                            const isMine = myTierName && String(s.tier).trim().toLowerCase() === myTierName.trim().toLowerCase();
                            return `
                            <div class="pg-pt-tierstat-row${isMine ? ' is-mine' : ''}">
                                <span class="pg-pt-ts-name">${esc(s.tier)}${isMine ? ' ◀' : ''}</span>
                                <span class="pg-pt-ts-track"><span class="pg-pt-ts-fill" style="width:${Math.min(100, rate).toFixed(1)}%;"></span></span>
                                <span class="pg-pt-ts-val pg-mono">${rate.toFixed(1)}% <small>(${mc99}/${cnt})</small></span>
                            </div>`;
                        }).join('')}
                    </div>`;
            };

            const cached = tierPatternCache.get(key);
            if (cached !== undefined) {
                renderStats(cached);
                return;
            }
            try {
                const data = await VA.fetchTierPatternStats(item.button, item.title, item.pattern);
                tierPatternCache.set(key, data);
                renderStats(data);
            } catch {
                tierPatternCache.set(key, null);
                renderStats(null);
            }
        }

        if (runBtn) runBtn.addEventListener('click', runAnalysis);
        if (djInput) djInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !state.running) runAnalysis(); });
        if (cancelBtn) cancelBtn.addEventListener('click', () => {
            if (!state.running) return;
            state.runToken++;
            setRunning(false);
            setStatus('분석을 중단했습니다.');
        });
        if (modalClose) modalClose.addEventListener('click', closeDetailModal);
        if (modalEl) {
            modalEl.addEventListener('click', e => { if (e.target === modalEl) closeDetailModal(); });
        }
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape' && modalEl && !modalEl.hidden) closeDetailModal();
        });

        renderStage();

        return {
            onShow() {
                syncDefaultDj();
            }
        };
    }

    global.VMH.Playground.PerceivedTier = { init };
})(typeof window !== 'undefined' ? window : globalThis);
