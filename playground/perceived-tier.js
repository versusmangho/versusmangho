/* 놀이터 서브 3: 내 체감 서열표 (VMH.Playground.PerceivedTier).
   SC 12 이상 채보를 대상으로 동티어 최근 활동 유저 표본과 비교해
   체감 층수 재배치 서열표와 로페봇 태그 기반 성향을 한눈에 보여준다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const Calc = global.VMH.Playground.PerceivedTierCalc;
    const esc = s => (global.VMH.escapeHtml ? global.VMH.escapeHtml(s) : String(s ?? ''));

    const PEER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
    const MIN_SC_LEVEL = 12;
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

    /* 로페봇 패턴 특징 태그만 반환 (V-ARCHIVE 태그 제외) */
    function getLopeOnlyTags(item) {
        const SongDB = global.VMH.SongDB;
        if (!SongDB || !SongDB.getLopeTags) return [];
        const btn = item.buttonLabel || `${item.button}B`;
        return SongDB.getLopeTags(item.title, btn, item.pattern, []);
    }

    function getJacketSrc(item) {
        const SongDB = global.VMH.SongDB;
        const song = SongDB?.songs?.[item.title] || SongDB?.songs?.[String(item.title)];
        return SongDB ? SongDB.jacketUrl(item.title, !!song?.fromLope) : `https://v-archive.net/s3/images/jackets/${item.title}.jpg`;
    }

    function formatShiftShort(item) {
        if (!item.floorName) return '';
        if (!item.shiftSteps) return `${item.floorName}`;
        const arrow = item.shiftSteps > 0 ? '▲' : '▼';
        return `${item.floorName} → ${item.perceivedFloorName} ${arrow}`;
    }

    function formatShiftDetail(item) {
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

    /* ── 결과 이미지 내보내기 (체감 층수 재배치 보드) ── */
    async function exportResultImage(mode, state, filteredItems, shared) {
        if (!state.result || !filteredItems.length) return '';
        const theme = shared.exportTheme();
        const { dj, button, tierInfo, peerMeta } = state.result;
        const tierName = tierInfo?.tier?.name || '티어 미산정';
        const ratingTxt = Number.isFinite(peerMeta?.targetRating) ? `${fmtPts(peerMeta.targetRating)}pt` : '';

        const byFloor = new Map();
        filteredItems.forEach(it => {
            if (it.perceivedFloor === null) return;
            if (state.onlyShifted && !it.shiftSteps) return;
            const k = it.perceivedFloor;
            if (!byFloor.has(k)) byFloor.set(k, { floor: k, name: it.perceivedFloorName || String(k), items: [] });
            byFloor.get(k).items.push(it);
        });
        const sections = Array.from(byFloor.values())
            .sort((a, b) => b.floor - a.floor)
            .slice(0, 14)
            .map(g => ({
                title: g.name,
                count: g.items.length,
                items: g.items.slice().sort((a, b) => (b.shiftSteps - a.shiftSteps) || (a.z - b.z)).slice(0, 12)
            }));

        if (!sections.length) throw new Error('내보낼 층수 항목이 없습니다.');

        const uniqueIds = Array.from(new Set(sections.flatMap(s => s.items.map(it => it.title))));
        const jacketMap = new Map();
        for (let i = 0; i < uniqueIds.length; i += 6) {
            const batch = uniqueIds.slice(i, i + 6);
            const urls = await Promise.all(batch.map(id => shared.fetchCorsJacketDataUrl(id)));
            batch.forEach((id, idx) => { if (urls[idx]) jacketMap.set(id, urls[idx]); });
        }

        const aff = Calc.aggregateTagAffinity(filteredItems, getLopeOnlyTags, { minSongs: 3 });
        const sheet = shared.createExportSheet(theme);
        sheet.style.width = '920px';
        sheet.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1px solid ${theme.border};padding-bottom:12px;margin-bottom:14px;">
                <div>
                    <div style="font-size:12px;font-weight:700;color:${theme.accent};letter-spacing:.04em;">DJMAX RESPECT V · 내 체감 서열표 (SC 12+)</div>
                    <div style="font-size:24px;font-weight:900;margin-top:4px;">${esc(dj)} <span style="font-family:'Orbitron',monospace;font-size:18px;color:${theme.accent};">${button}B</span></div>
                </div>
                <div style="text-align:right;font-size:12px;color:${theme.textSub};line-height:1.5;">
                    <div><b style="color:${theme.textMain};">${esc(tierName)}</b>${ratingTxt ? ` (${ratingTxt})` : ''}</div>
                    <div>동티어 ${peerMeta.fetchedCount}명 비교 · SC 12+ ${filteredItems.length}채보</div>
                </div>
            </div>
            ${(aff.strengths.length || aff.weaknesses.length) ? `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;">
                <div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:10px;padding:10px 12px;">
                    <div style="font-size:11px;font-weight:800;color:#10b981;margin-bottom:6px;">강점 성향 (물렙)</div>
                    <div style="display:flex;flex-wrap:wrap;gap:5px;">
                        ${aff.strengths.length ? aff.strengths.slice(0, 6).map(t => `<span style="padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:rgba(16,185,129,.16);color:${theme.light ? '#047857' : '#6ee7b7'};">#${esc(t.tag)}</span>`).join('') : `<span style="font-size:11px;color:${theme.textSub};">해당 없음</span>`}
                    </div>
                </div>
                <div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:10px;padding:10px 12px;">
                    <div style="font-size:11px;font-weight:800;color:#ef4444;margin-bottom:6px;">약점 성향 (불렙)</div>
                    <div style="display:flex;flex-wrap:wrap;gap:5px;">
                        ${aff.weaknesses.length ? aff.weaknesses.slice(0, 6).map(t => `<span style="padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:rgba(239,68,68,.16);color:${theme.light ? '#b91c1c' : '#fca5a5'};">#${esc(t.tag)}</span>`).join('') : `<span style="font-size:11px;color:${theme.textSub};">해당 없음</span>`}
                    </div>
                </div>
            </div>` : ''}
            <div style="display:flex;flex-direction:column;gap:8px;">
                ${sections.map(sec => `
                    <div style="display:grid;grid-template-columns:72px minmax(0,1fr);border:1px solid ${theme.border};border-radius:11px;overflow:hidden;background:${theme.cardBg};">
                        <div style="background:linear-gradient(160deg,#4f46e5,#3730a3);color:#fff;padding:8px 6px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;">
                            <div style="font-family:'Orbitron',monospace;font-size:14px;font-weight:900;">${esc(sec.title)}</div>
                            <div style="font-size:10px;opacity:.88;margin-top:2px;">${sec.count}곡</div>
                        </div>
                        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding:8px;">
                            ${sec.items.map(it => {
                                const jUrl = jacketMap.get(it.title);
                                const shiftColor = it.shiftSteps > 0
                                    ? (theme.light ? '#b91c1c' : '#f87171')
                                    : (it.shiftSteps < 0 ? (theme.light ? '#047857' : '#34d399') : theme.textSub);
                                return `
                                <div style="display:flex;align-items:center;gap:7px;padding:5px 7px;border-radius:8px;background:${theme.bg};border:1px solid ${theme.border};min-width:0;">
                                    ${jUrl ? `<img src="${jUrl}" style="width:32px;height:32px;border-radius:6px;object-fit:cover;flex-shrink:0;" />` : `<div style="width:32px;height:32px;border-radius:6px;background:${theme.border};flex-shrink:0;"></div>`}
                                    <div style="min-width:0;flex:1;">
                                        <div style="font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.name)}</div>
                                        <div style="font-size:10px;margin-top:2px;display:flex;align-items:center;gap:4px;">
                                            <span style="padding:1px 4px;border-radius:4px;background:#7e22ce;color:#fff;font-weight:800;font-size:9px;">SC ${it.level}</span>
                                            <span style="font-weight:700;color:${shiftColor};">${esc(formatShiftShort(it))}</span>
                                        </div>
                                    </div>
                                </div>`;
                            }).join('')}
                        </div>
                    </div>`).join('')}
            </div>
            <div style="margin-top:12px;text-align:right;font-size:11px;color:${theme.textSub};">버망호 도우미 · V-ARCHIVE 동티어 표본 비교 (SC 12+)</div>
        `;

        const stamp = new Date().toISOString().slice(0, 10);
        return await shared.exportSheet(sheet, {
            filename: `perceived-tier-${dj}-${button}B-SC12-${stamp}.png`,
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
            result: null,
            floorMin: '',
            floorMax: '',
            search: '',
            tagFilter: '',
            onlyShifted: false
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
                const [myRecData, tierInfo, floorsList] = await Promise.all([
                    VA.fetchUserButtonRecords(dj, button, { shouldAbort }),
                    VA.fetchUserTier(dj, button, { shouldAbort }),
                    VA.fetchFloors({ shouldAbort }).catch(() => [])
                ]);
                if (shouldAbort()) return;

                const mySc12 = myRecData.records.filter(r =>
                    Calc.normPat(r.pattern) === 'SC' && (Number(r.level) || 0) >= MIN_SC_LEVEL
                );
                if (!mySc12.length) {
                    setStatus(`${dj}님의 ${button}B SC ${MIN_SC_LEVEL} 이상 기록이 없습니다.`, 'err');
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

                    const peerRecordLists = [];
                    const total = selection.peers.length;
                    for (let i = 0; i < total; i++) {
                        if (shouldAbort()) return;
                        const peer = selection.peers[i];
                        const pct = 20 + Math.round((i / total) * 72);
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

                setProgress(96, '체감 층수 서열표를 계산하는 중…');
                const minPeers = Math.min(Calc.DEFAULT_MIN_PEERS, Math.max(3, Math.floor(peerMeta.fetchedCount * 0.25)));
                const analysis = Calc.analyzePerceivedTiers(myRecData.records, peerStatsMap, floorsList, {
                    minPeers,
                    button,
                    onlyPattern: 'SC',
                    minLevel: MIN_SC_LEVEL
                });

                state.result = {
                    dj: myRecData.nickname || dj,
                    button,
                    tierInfo,
                    peerMeta,
                    analysis,
                    minPeers
                };
                state.floorMin = '';
                state.floorMax = '';
                state.search = '';
                state.tagFilter = '';
                state.onlyShifted = false;

                if (forceRefreshChk) forceRefreshChk.checked = false;
                setStatus(
                    `${state.result.dj} (${button}B SC ${MIN_SC_LEVEL}+) · ${analysis.items.length}채보 분석 완료` +
                    (peerMeta.fromCache ? ' (표본 캐시)' : ''),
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
                if (fMin !== null && (it.perceivedFloor === null || it.perceivedFloor < fMin)) return false;
                if (fMax !== null && (it.perceivedFloor === null || it.perceivedFloor > fMax)) return false;
                if (q && !it.name.toLowerCase().includes(q)) return false;
                if (tagFilter && !getLopeOnlyTags(it).includes(tagFilter)) return false;
                return true;
            });
        }

        function renderCardHtml(it) {
            const jSrc = getJacketSrc(it);
            const shiftCls = it.shiftSteps > 0 ? 'up' : (it.shiftSteps < 0 ? 'down' : 'same');
            const shiftLabel = !it.floorName
                ? '층수 없음'
                : (!it.shiftSteps
                    ? `${it.floorName} 유지`
                    : `${it.floorName} → ${it.perceivedFloorName} ${it.shiftSteps > 0 ? '▲' : '▼'}`);
            return `
                <button type="button" class="pg-pt-item tone-${it.band}" data-pt-key="${esc(it.key)}" title="${esc(it.name)} 상세 보기">
                    <img class="pg-pt-jacket" src="${esc(jSrc)}" data-pg-song-id="${it.title}" alt="" loading="lazy" />
                    <div class="pg-pt-item-body">
                        <div class="pg-pt-item-title">${esc(it.name)}</div>
                        <div class="pg-pt-item-meta">
                            <span class="pg-pt-pat pat-SC">SC ${it.level}</span>
                            <span class="pg-pt-shift ${shiftCls}">${esc(shiftLabel)}</span>
                        </div>
                    </div>
                </button>`;
        }

        function renderFloorsBoard(items) {
            const byFloor = new Map();
            items.forEach(it => {
                if (it.perceivedFloor === null) return;
                if (state.onlyShifted && !it.shiftSteps) return;
                const k = it.perceivedFloor;
                if (!byFloor.has(k)) byFloor.set(k, { floor: k, name: it.perceivedFloorName || String(k), items: [] });
                byFloor.get(k).items.push(it);
            });
            const groups = Array.from(byFloor.values()).sort((a, b) => b.floor - a.floor);
            if (!groups.length) {
                return `<div class="pg-empty-result"><p>표시할 채보가 없습니다.${state.onlyShifted ? '<br>‘이동한 곡만’ 체크를 해제해 보세요.' : ''}</p></div>`;
            }
            return `
                <div class="pg-pt-board">
                    ${groups.map(g => {
                        const sorted = g.items.slice().sort((a, b) => (b.shiftSteps - a.shiftSteps) || (a.z - b.z));
                        return `
                        <div class="pg-pt-row">
                            <div class="pg-pt-row-head tone-floor">
                                <div class="pg-pt-row-label pg-mono">${esc(g.name)}</div>
                                <div class="pg-pt-row-count">${sorted.length}곡</div>
                            </div>
                            <div class="pg-pt-row-body">
                                <div class="pg-pt-grid">${sorted.map(renderCardHtml).join('')}</div>
                            </div>
                        </div>`;
                    }).join('')}
                </div>`;
        }

        function renderStage() {
            if (!stageEl) return;
            if (!state.result) {
                stageEl.innerHTML = `
                    <div class="pg-empty-result">
                        <p>V-ARCHIVE 닉네임과 버튼을 고르고 <b>분석 시작</b>을 누르면<br>
                        <b>SC ${MIN_SC_LEVEL} 이상</b> 채보를 동티어 표본과 비교해 <b>체감 층수 재배치 서열표</b>를 만들어 드립니다.</p>
                    </div>`;
                return;
            }

            const { dj, button, tierInfo, peerMeta, analysis, minPeers } = state.result;
            const filtered = getFilteredItems();

            const floorOpts = Array.from(new Map(
                analysis.items
                    .filter(it => it.perceivedFloor !== null)
                    .map(it => [it.perceivedFloor, it.perceivedFloorName || String(it.perceivedFloor)])
            ).entries()).sort((a, b) => a[0] - b[0]);

            const aff = Calc.aggregateTagAffinity(filtered, getLopeOnlyTags, { minSongs: 3 });
            const tierName = tierInfo?.tier?.name || '티어 미산정';
            const shiftedUp = filtered.filter(it => it.shiftSteps > 0).length;
            const shiftedDown = filtered.filter(it => it.shiftSteps < 0).length;

            stageEl.innerHTML = `
                <div class="pg-pt-summary">
                    <div class="pg-pt-hero">
                        <div>
                            <div class="pg-pt-hero-title">
                                <span>${esc(dj)}</span>
                                <span class="pg-pt-hero-btn btn-${button}">${button}B</span>
                                <span class="pg-pt-hero-tier">${esc(tierName)}</span>
                                <span class="pg-pt-scope-pill">SC ${MIN_SC_LEVEL}+</span>
                            </div>
                            <div class="pg-pt-hero-meta">
                                동티어 <b class="pg-mono">${peerMeta.fetchedCount}</b>명 비교 (${fmtPts(peerMeta.minRating)}~${fmtPts(peerMeta.maxRating)}pt)
                                · <b class="pg-mono">${filtered.length}</b>채보
                                (<span class="pg-pt-meta-up">▲불렙 ${shiftedUp}</span> · <span class="pg-pt-meta-down">▼물렙 ${shiftedDown}</span>)
                                ${analysis.lowSample.length ? ` · 표본 부족(&lt;${minPeers}명) ${analysis.lowSample.length}` : ''}
                            </div>
                        </div>
                        <div class="pg-pt-hero-actions">
                            <button type="button" class="secondary" id="pg-pt-copy-img">이미지 복사</button>
                            <button type="button" class="primary" id="pg-pt-save-img">PNG 저장</button>
                        </div>
                    </div>

                    ${(aff.strengths.length || aff.weaknesses.length) ? `
                    <div class="pg-pt-tags-box">
                        <div class="pg-pt-tags-col">
                            <span class="pg-pt-tags-title pos">강점 태그 · 물렙 경향</span>
                            <div class="pg-pt-tag-chips">
                                ${aff.strengths.length ? aff.strengths.map(t => `
                                    <button type="button" class="pg-pt-tag-chip pos${state.tagFilter === t.tag ? ' active' : ''}" data-pt-tag="${esc(t.tag)}">
                                        #${esc(t.tag)} <small>(${t.count})</small>
                                    </button>`).join('') : `<span class="pg-pt-empty-mini">해당 없음</span>`}
                            </div>
                        </div>
                        <div class="pg-pt-tags-col">
                            <span class="pg-pt-tags-title neg">약점 태그 · 불렙 경향</span>
                            <div class="pg-pt-tag-chips">
                                ${aff.weaknesses.length ? aff.weaknesses.map(t => `
                                    <button type="button" class="pg-pt-tag-chip neg${state.tagFilter === t.tag ? ' active' : ''}" data-pt-tag="${esc(t.tag)}">
                                        #${esc(t.tag)} <small>(${t.count})</small>
                                    </button>`).join('') : `<span class="pg-pt-empty-mini">해당 없음</span>`}
                            </div>
                        </div>
                    </div>` : ''}
                </div>

                <div class="pg-pt-toolbar">
                    ${floorOpts.length ? `
                    <div class="pg-pt-floor-range">
                        <select id="pg-pt-fmin" aria-label="최소 체감 층수">
                            <option value="">최소 층</option>
                            ${floorOpts.map(([f, name]) => `<option value="${f}" ${String(state.floorMin) === String(f) ? 'selected' : ''}>${esc(name)}층</option>`).join('')}
                        </select>
                        <span>~</span>
                        <select id="pg-pt-fmax" aria-label="최대 체감 층수">
                            <option value="">최대 층</option>
                            ${floorOpts.map(([f, name]) => `<option value="${f}" ${String(state.floorMax) === String(f) ? 'selected' : ''}>${esc(name)}층</option>`).join('')}
                        </select>
                    </div>` : ''}

                    <input type="text" id="pg-pt-search" class="pg-pt-search" placeholder="곡 제목 검색…" value="${esc(state.search)}" aria-label="곡 제목 검색" />

                    <label class="pg-pt-check"><input type="checkbox" id="pg-pt-only-shifted" ${state.onlyShifted ? 'checked' : ''} /><span>이동한 곡만</span></label>

                    ${state.tagFilter ? `
                        <button type="button" class="pg-pt-active-tag" id="pg-pt-clear-tag">#${esc(state.tagFilter)} ✕</button>
                    ` : ''}
                </div>

                <div class="pg-pt-board-wrap">
                    ${filtered.length
                        ? renderFloorsBoard(filtered)
                        : `<div class="pg-empty-result"><p>선택한 조건에 맞는 SC ${MIN_SC_LEVEL}+ 채보가 없습니다.</p></div>`}
                </div>
            `;

            bindStageEvents(filtered);
        }

        function bindStageEvents(filtered) {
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

        /* ── 곡 상세 모달 (클릭 시 세부 수치 + 로페봇 태그 + 전체 티어 99% 맥콤률) ── */
        function closeDetailModal() {
            if (modalEl) modalEl.hidden = true;
        }

        function openDetailModal(item) {
            if (!modalEl || !modalBody) return;
            const jSrc = getJacketSrc(item);
            const lopeTags = getLopeOnlyTags(item);
            const myTierName = state.result?.tierInfo?.tier?.name || '';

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
                            <span class="pg-pt-pat pat-SC">SC ${item.level}</span>
                            <span class="pg-pt-band-pill tone-${item.band}">${esc(formatBandBadge(item.band))}</span>
                        </div>
                        <h3 class="pg-pt-detail-title">${esc(item.name)}</h3>
                        <p class="pg-pt-detail-sub">${esc(formatShiftDetail(item))} · 동티어 표본 ${item.peerCount}명 중 ${rankText}</p>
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

                ${lopeTags.length ? `
                <div class="pg-pt-detail-tags">
                    ${lopeTags.map(t => `<span class="pg-qtag lope">#${esc(t)}</span>`).join('')}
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
                    target.innerHTML = `<div class="pg-pt-tierstat-head">전체 티어별 99% 맥스콤보 달성률</div><p class="pg-pt-empty-mini">해당 패턴의 전체 티어 통계가 제공되지 않습니다.</p>`;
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
