/* 놀이터 탭 —
   1) 닮은 자켓 찾기: 유저가 올린 이미지를 정사각형으로 크롭해 가장 닮은 DJMAX 자켓과 해밍 일치도(0~100%) 표시
   2) 태그 채보 맞추기: V-ARCHIVE + 로페봇 태그 3개 이상인 SC 채보 5지선다 퀴즈 (4B/5B/6B/8B 선택)
   3) 결과 이미지화: 두 기능 모두 html2canvas로 PNG 저장 및 클립보드 복사 지원 */
(function (global) {
    'use strict';

    const CROP_SIZE = 240;
    const TOTAL_HAMMING_BITS = 512; // aHash 256bit + dHash 256bit
    const TOP_COUNT = 10;
    const ALL_BUTTONS = ['4B', '5B', '6B', '8B'];
    const MIN_QUIZ_TAGS = 3;
    const QUIZ_CHOICE_COUNT = 5;
    const BTN_HEX_FALLBACK = { '4B': '#059669', '5B': '#0284c7', '6B': '#d97706', '8B': '#4f46e5' };

    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    function escapeText(s) {
        if (global.VMH && global.VMH.Util && typeof global.VMH.Util.escapeHtml === 'function') {
            return global.VMH.Util.escapeHtml(s);
        }
        return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function isLightTheme() {
        return typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light';
    }

    // classic script 최상위 const/let은 window 프로퍼티가 아니므로 lexical scope를 우선 조회한다
    const getSongDb = () => (typeof songDatabase !== 'undefined' ? songDatabase : global.songDatabase);
    const getTagDb = () => (typeof songTagsDatabase !== 'undefined' ? songTagsDatabase : global.songTagsDatabase);
    const getThumbRefs = () => (typeof thumbRefs !== 'undefined' ? thumbRefs : global.thumbRefs);
    const getSigById = () => (typeof sigById !== 'undefined' ? sigById : global.sigById);
    const getBtnHex = () => (typeof BTN_HEX !== 'undefined' ? BTN_HEX : (global.BTN_HEX || BTN_HEX_FALLBACK));
    const getVaLabels = () => (typeof VA_TAG_LABELS !== 'undefined' ? VA_TAG_LABELS : (global.VA_TAG_LABELS || FALLBACK_VA_LABELS));

    function jacketUrl(id) {
        const base = typeof VA_IMG_BASE === 'string' ? VA_IMG_BASE : (typeof global.VA_IMG_BASE === 'string' ? global.VA_IMG_BASE : 'https://v-archive.net/s3/images/jackets/');
        return `${base}${id}.jpg`;
    }

    function corsJacketUrl(id) {
        const base = typeof LOPE_IMG_BASE === 'string' ? LOPE_IMG_BASE : (typeof global.LOPE_IMG_BASE === 'string' ? global.LOPE_IMG_BASE : 'https://img.xn--2o2bk9ff9x.com/');
        return `${base}${encodeURIComponent(String(id))}.webp`;
    }

    /* html2canvas가 외부 자켓을 빈 칸 없이 그릴 수 있도록 CORS 허용 호스트에서 DataURL로 변환한다 */
    async function fetchCorsJacketDataUrl(id) {
        try {
            const res = await fetch(corsJacketUrl(id), { mode: 'cors' });
            if (!res.ok) return null;
            const blob = await res.blob();
            return await new Promise((resolve) => {
                const fr = new FileReader();
                fr.onload = () => resolve(fr.result);
                fr.onerror = () => resolve(null);
                fr.readAsDataURL(blob);
            });
        } catch {
            return null;
        }
    }

    function getSongInfo(id) {
        const db = getSongDb();
        const s = (db && (db[id] || db[String(id)])) || null;
        return {
            name: s?.name || `곡 #${id}`,
            composer: s?.composer || '',
            dlc: s?.dlc || s?.dlcCode || ''
        };
    }

    function openInFloor(id) {
        if (global.VMH && global.VMH.Tabs) global.VMH.Tabs.show('floor');
        if (typeof global.setMode === 'function') global.setMode('general');
        if (typeof global.selectSongFromSearch === 'function') global.selectSongFromSearch(String(id));
    }

    function shuffleArray(arr, rng = Math.random) {
        const out = arr.slice();
        for (let i = out.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
        }
        return out;
    }

    // ── 1. 닮은 자켓 찾기 핵심 로직 ─────────────────────────────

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

    function rankMatches(cropCanvas, refs, sortMode = 'combo') {
        const IH = global.VMH && global.VMH.ImgHash;
        if (!IH || !Array.isArray(refs) || !refs.length) return [];
        const ah = IH.aHashFromCanvas(cropCanvas);
        const dh = IH.dHashFromCanvas(cropCanvas);
        const color = IH.getColorGridFromCanvas(cropCanvas);
        const sigMap = getSigById();
        const useSig = typeof global.jacketSig === 'function' && typeof global.sigDist === 'function' &&
            sigMap && sigMap.size > 0;
        const sig = useSig ? global.jacketSig(cropCanvas, 0, 0, cropCanvas.width, cropCanvas.height) : null;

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
                if (refSig) sDist = global.sigDist(sig, refSig.sig);
            }
            const comboScore = hamTotal + cDist * 2.0 + (sDist !== null ? sDist * 1.5 : 0);
            return { id: ref.id, hamA, hamD, hamTotal, hamPct, cDist, colorPct, sDist, comboScore };
        });

        list.sort((a, b) => sortMode === 'hamming'
            ? (a.hamTotal - b.hamTotal) || (a.cDist - b.cDist)
            : (a.comboScore - b.comboScore) || (a.hamTotal - b.hamTotal));
        return list.slice(0, TOP_COUNT);
    }

    // ── 2. SC 태그 채보 맞추기 핵심 로직 ─────────────────────────

    const FALLBACK_VA_LABELS = {
        'random:half': '하랜 추천', 'random:random': '랜덤 추천', 'random:max': '맥랜 추천',
        'svam:accelFast': '급가속', 'svam:accel': '가속', 'svam:variable': '변속', 'svam:decel': '감속', 'svam:decelFast': '급감속',
        'assist:max': '보조키 자주', 'assist:half': '보조키 약간', 'based:six': '6B위주', 'individual:individual': '개인차'
    };

    function extractCombinedScTags(song, btn, tagEntry) {
        const p = song?.patterns?.[btn]?.SC;
        if (!p) return [];
        const id = song.title;
        const songDbRef = getSongDb();
        const tagDbRef = getTagDb();
        let vaTags;
        if (typeof global.getVarchivePatternTags === 'function' && songDbRef && songDbRef[parseInt(id, 10)] === song) {
            vaTags = global.getVarchivePatternTags(id, btn, 'SC');
        } else {
            const labels = getVaLabels();
            vaTags = [];
            (Array.isArray(p.tags) ? p.tags : []).forEach(t => {
                if (!t || !t.tagGroup || !t.tagCode) return;
                const label = labels[`${t.tagGroup}:${t.tagCode}`];
                if (label && !vaTags.includes(label)) vaTags.push(label);
            });
            if (p.standard && !vaTags.includes('기준곡')) vaTags.push('기준곡');
        }

        let lopeTags;
        if (typeof global.getLopePatternTags === 'function' && tagDbRef && tagDbRef[String(id)] === tagEntry) {
            lopeTags = global.getLopePatternTags(id, btn, 'SC', vaTags);
        } else {
            const seen = new Set(vaTags);
            lopeTags = [];
            const pTags = tagEntry?.pattern_tags?.[btn];
            if (Array.isArray(pTags)) {
                pTags.forEach(pt => {
                    if (!pt || !pt.name) return;
                    if (pt.diff && pt.diff !== 'SC') return;
                    if (seen.has(pt.name)) return;
                    seen.add(pt.name);
                    lopeTags.push(pt.name);
                });
            }
        }

        return [
            ...vaTags.map(text => ({ text, source: 'va' })),
            ...lopeTags.map(text => ({ text, source: 'lope' }))
        ];
    }

    /* 선택한 버튼(SC 한정) 중 V-ARCHIVE + 로페봇 합산 태그가 minTags(3)개 이상인 채보 풀과
       5지선다 오답용 전체 SC 채보 풀을 함께 만든다. */
    function buildTagQuizPool(buttons, songDb = getSongDb(), tagDb = getTagDb(), minTags = MIN_QUIZ_TAGS) {
        const btnSet = new Set((buttons || ALL_BUTTONS).filter(b => ALL_BUTTONS.includes(b)));
        const eligible = [];
        const allSc = [];
        if (!songDb || typeof songDb !== 'object') return { eligible, allSc };

        for (const key of Object.keys(songDb)) {
            const song = songDb[key];
            if (!song || song.title === undefined || !song.name) continue;
            const id = String(song.title);
            const tagEntry = tagDb ? tagDb[id] : null;
            for (const btn of ALL_BUTTONS) {
                if (!btnSet.has(btn)) continue;
                const p = song.patterns?.[btn]?.SC;
                if (!p) continue;
                const item = {
                    key: `${id}:${btn}:SC`,
                    id,
                    name: song.name,
                    composer: song.composer || '',
                    dlc: song.dlc || song.dlcCode || '',
                    button: btn,
                    level: Number(p.level) || 0,
                    floorName: p.floorName || (p.floor ? String(p.floor) : ''),
                    tags: extractCombinedScTags(song, btn, tagEntry)
                };
                allSc.push(item);
                if (item.tags.length >= minTags) eligible.push(item);
            }
        }
        return { eligible, allSc };
    }

    /* 정답 1개 + 오답 4개 = 5지선다 문제 생성.
       오답은 정답과 같은 버튼·비슷한 레벨(±3) SC 채보를 우선 선택해 변별력을 높인다. */
    function buildQuizQuestion(answer, allScPool, rng = Math.random) {
        const sameBtn = allScPool.filter(c => c.button === answer.button && c.id !== answer.id);
        const nearLevel = shuffleArray(sameBtn.filter(c => Math.abs(c.level - answer.level) <= 3), rng);
        const otherLevel = shuffleArray(sameBtn.filter(c => Math.abs(c.level - answer.level) > 3), rng);
        const otherBtn = shuffleArray(allScPool.filter(c => c.button !== answer.button && c.id !== answer.id), rng);

        const picked = [answer];
        const usedSongIds = new Set([answer.id]);
        for (const cand of [...nearLevel, ...otherLevel, ...otherBtn]) {
            if (picked.length >= QUIZ_CHOICE_COUNT) break;
            if (usedSongIds.has(cand.id)) continue;
            usedSongIds.add(cand.id);
            picked.push(cand);
        }
        return {
            answer,
            choices: shuffleArray(picked, rng)
        };
    }

    // ── 3. html2canvas 결과 이미지 생성 ─────────────────────────

    async function exportSheet(sheet, opts) {
        if (global.VMH && global.VMH.ScanExport && typeof global.VMH.ScanExport.renderSheetToImage === 'function') {
            return global.VMH.ScanExport.renderSheetToImage(sheet, opts);
        }
        throw new Error('이미지 내보내기 모듈(ScanExport)을 찾을 수 없습니다.');
    }

    async function exportJacketResultImage(mode, cropDataUrl, results, sortMode) {
        if (!results || !results.length) return '';
        const light = isLightTheme();
        const bg = light ? '#f8fafc' : '#0f172a';
        const cardBg = light ? '#ffffff' : '#1e293b';
        const border = light ? '#cbd5e1' : '#334155';
        const textMain = light ? '#0f172a' : '#f8fafc';
        const textSub = light ? '#475569' : '#94a3b8';
        const accent = light ? '#2563eb' : '#38bdf8';

        const top = results[0];
        const runners = results.slice(1, 5);
        const topInfo = getSongInfo(top.id);
        const topMeta = [topInfo.composer, topInfo.dlc, `#${top.id}`].filter(Boolean).join(' · ');

        const [topJacket, ...runnerJackets] = await Promise.all([
            fetchCorsJacketDataUrl(top.id),
            ...runners.map(r => fetchCorsJacketDataUrl(r.id))
        ]);

        const dateStr = global.VMH?.ScanExport?.dateText ? global.VMH.ScanExport.dateText() : '';
        const sheet = document.createElement('div');
        sheet.style.cssText = `position:fixed;left:-99999px;top:0;width:680px;padding:24px;box-sizing:border-box;background:${bg};color:${textMain};font-family:'Pretendard','Noto Sans KR',sans-serif;`;
        sheet.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
                <div style="font-size:16px;font-weight:800;color:${accent};">버망호 놀이터 · 닮은 자켓 찾기</div>
                <div style="font-size:12px;color:${textSub};">${escapeText(sortMode === 'hamming' ? '해밍거리순' : '종합 유사도순')} · ${escapeText(dateStr)}</div>
            </div>
            <div style="background:${cardBg};border:1px solid ${border};border-radius:16px;padding:20px;display:flex;gap:20px;align-items:center;">
                <div style="display:flex;align-items:center;gap:12px;flex-shrink:0;">
                    <div style="text-align:center;">
                        <img src="${cropDataUrl}" style="width:128px;height:128px;border-radius:12px;object-fit:cover;border:2px solid ${border};display:block;" />
                        <div style="font-size:11px;color:${textSub};margin-top:6px;font-weight:600;">내 이미지</div>
                    </div>
                    <div style="font-size:20px;font-weight:900;color:${accent};">≈</div>
                    <div style="text-align:center;">
                        ${topJacket
                            ? `<img src="${topJacket}" style="width:128px;height:128px;border-radius:12px;object-fit:cover;border:2px solid ${border};display:block;" />`
                            : `<div style="width:128px;height:128px;border-radius:12px;border:2px solid ${border};display:flex;align-items:center;justify-content:center;font-size:12px;color:${textSub};">#${escapeText(top.id)}</div>`}
                        <div style="font-size:11px;color:${textSub};margin-top:6px;font-weight:600;">1위 자켓</div>
                    </div>
                </div>
                <div style="flex:1;min-width:0;">
                    <div style="font-size:11px;font-weight:800;color:${accent};margin-bottom:4px;">TOP 1 · 가장 닮은 자켓</div>
                    <div style="font-size:20px;font-weight:800;line-height:1.25;margin-bottom:4px;word-break:keep-all;">${escapeText(topInfo.name)}</div>
                    <div style="font-size:12px;color:${textSub};margin-bottom:10px;">${escapeText(topMeta)}</div>
                    <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:6px;">
                        <span style="font-family:'Orbitron',monospace;font-size:32px;font-weight:900;color:${accent};">${top.hamPct.toFixed(1)}%</span>
                        <span style="font-size:12px;color:${textSub};">해밍 일치도 (${TOTAL_HAMMING_BITS - top.hamTotal}/${TOTAL_HAMMING_BITS} bit)</span>
                    </div>
                    <div style="height:10px;border-radius:999px;background:rgba(148,163,184,0.25);overflow:hidden;margin-bottom:10px;">
                        <div style="height:100%;width:${top.hamPct.toFixed(1)}%;background:linear-gradient(90deg,#3b82f6,#06b6d4);"></div>
                    </div>
                    <div style="font-size:12px;color:${textSub};">해밍거리 <b style="color:${textMain};">${top.hamTotal}</b> (aHash ${top.hamA} · dHash ${top.hamD}) · 색감 <b style="color:${textMain};">${top.colorPct.toFixed(1)}%</b></div>
                </div>
            </div>
            ${runners.length ? `
            <div style="margin-top:14px;display:grid;grid-template-columns:repeat(4,1fr);gap:10px;">
                ${runners.map((r, i) => {
                    const ri = getSongInfo(r.id);
                    const j = runnerJackets[i];
                    return `<div style="background:${cardBg};border:1px solid ${border};border-radius:12px;padding:10px;">
                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                            ${j ? `<img src="${j}" style="width:42px;height:42px;border-radius:8px;object-fit:cover;flex-shrink:0;" />` : ''}
                            <div>
                                <div style="font-size:10px;color:${textSub};font-weight:700;">#${i + 2}</div>
                                <div style="font-family:'Orbitron',monospace;font-size:14px;font-weight:800;color:${accent};">${r.hamPct.toFixed(1)}%</div>
                            </div>
                        </div>
                        <div style="font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeText(ri.name)}</div>
                    </div>`;
                }).join('')}
            </div>` : ''}
        `;

        return exportSheet(sheet, {
            mode,
            isLight: light,
            filenamePrefix: '놀이터_닮은자켓',
            dj: topInfo.name.slice(0, 24)
        });
    }

    async function exportQuizResultImage(mode, quizState) {
        const { history, buttons, correctCount, maxStreak } = quizState;
        if (!history || !history.length) return '';
        const light = isLightTheme();
        const bg = light ? '#f8fafc' : '#0f172a';
        const cardBg = light ? '#ffffff' : '#1e293b';
        const border = light ? '#cbd5e1' : '#334155';
        const textMain = light ? '#0f172a' : '#f8fafc';
        const textSub = light ? '#475569' : '#94a3b8';
        const accent = light ? '#2563eb' : '#38bdf8';
        const pct = ((correctCount / history.length) * 100).toFixed(1);
        const dateStr = global.VMH?.ScanExport?.dateText ? global.VMH.ScanExport.dateText() : '';
        const btnColors = getBtnHex();

        const shown = history.slice(-20);
        const sheet = document.createElement('div');
        sheet.style.cssText = `position:fixed;left:-99999px;top:0;width:680px;padding:24px;box-sizing:border-box;background:${bg};color:${textMain};font-family:'Pretendard','Noto Sans KR',sans-serif;`;
        sheet.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                <div style="font-size:16px;font-weight:800;color:${accent};">버망호 놀이터 · SC 태그 채보 맞추기</div>
                <div style="font-size:12px;color:${textSub};">${escapeText(buttons.join('·'))} SC · ${escapeText(dateStr)}</div>
            </div>
            <div style="background:${cardBg};border:1px solid ${border};border-radius:16px;padding:18px 20px;display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                <div>
                    <div style="font-size:12px;color:${textSub};font-weight:700;">최종 성적</div>
                    <div style="font-family:'Orbitron',monospace;font-size:34px;font-weight:900;color:${accent};line-height:1.15;">${correctCount} / ${history.length}</div>
                </div>
                <div style="display:flex;gap:18px;text-align:right;">
                    <div>
                        <div style="font-size:11px;color:${textSub};">정답률</div>
                        <div style="font-family:'Orbitron',monospace;font-size:22px;font-weight:800;">${pct}%</div>
                    </div>
                    <div>
                        <div style="font-size:11px;color:${textSub};">최대 연승</div>
                        <div style="font-family:'Orbitron',monospace;font-size:22px;font-weight:800;color:#22c55e;">${maxStreak}</div>
                    </div>
                </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;">
                ${shown.map((h, idx) => {
                    const mark = h.correct ? 'O' : 'X';
                    const markColor = h.correct ? '#22c55e' : '#ef4444';
                    const bCol = btnColors[h.answer.button] || '#3b82f6';
                    const tagStr = h.answer.tags.map(t => '#' + t.text).join(' ');
                    return `<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:10px;background:${cardBg};border:1px solid ${border};font-size:12px;">
                        <span style="width:18px;text-align:center;font-weight:900;color:${markColor};">${mark}</span>
                        <span style="padding:2px 7px;border-radius:6px;background:${bCol};color:#fff;font-size:10px;font-weight:800;">${escapeText(h.answer.button)} SC${h.answer.level ? ' ' + h.answer.level : ''}</span>
                        <div style="flex:1;min-width:0;">
                            <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${idx + 1}. ${escapeText(h.answer.name)}${!h.correct && h.picked ? ` <span style="color:#f87171;font-weight:500;">(선택: ${escapeText(h.picked.name)})</span>` : ''}</div>
                            <div style="font-size:11px;color:${textSub};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeText(tagStr)}</div>
                        </div>
                    </div>`;
                }).join('')}
            </div>
        `;

        return exportSheet(sheet, {
            mode,
            isLight: light,
            filenamePrefix: '놀이터_태그퀴즈',
            dj: `${correctCount}of${history.length}`,
            maxTallFor2x: 1800
        });
    }

    // ── 4. UI 바인딩 ────────────────────────────────────────────

    const jacketState = {
        img: null, zoom: 1, panX: 0, panY: 0, sortMode: 'combo',
        dragging: false, dragStartX: 0, dragStartY: 0, dragBasePanX: 0, dragBasePanY: 0,
        waitTimer: null, rafId: 0, lastResults: [], lastCropDataUrl: ''
    };

    const quizState = {
        activeMode: 'jacket', // 'jacket' | 'tagquiz'
        buttons: new Set(ALL_BUTTONS),
        totalCount: 10,       // 0 = 무한
        queue: [],
        allSc: [],
        index: 0,
        current: null,
        answered: false,
        hintShown: false,
        correctCount: 0,
        streak: 0,
        maxStreak: 0,
        history: [],
        finished: false,
        waitTimer: null
    };

    function initUI() {
        // 서브탭 전환
        const subtabs = document.querySelectorAll('[data-pg-mode]');
        const panelJacket = document.getElementById('pg-panel-jacket');
        const panelQuiz = document.getElementById('pg-panel-tagquiz');
        const sortWrap = document.getElementById('pg-jacket-sort-wrap');

        function setPgMode(mode) {
            quizState.activeMode = mode === 'tagquiz' ? 'tagquiz' : 'jacket';
            subtabs.forEach(btn => {
                const on = btn.dataset.pgMode === quizState.activeMode;
                btn.classList.toggle('active', on);
                btn.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            if (panelJacket) panelJacket.hidden = quizState.activeMode !== 'jacket';
            if (panelQuiz) panelQuiz.hidden = quizState.activeMode !== 'tagquiz';
            if (sortWrap) sortWrap.hidden = quizState.activeMode !== 'jacket';
            if (quizState.activeMode === 'tagquiz') refreshQuizPoolInfo();
        }
        subtabs.forEach(btn => btn.addEventListener('click', () => setPgMode(btn.dataset.pgMode)));

        initJacketUI();
        initTagQuizUI();
    }

    function initJacketUI() {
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

        const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
        const setStatus = (msg) => { if (statusEl) statusEl.textContent = msg || ''; };

        function drawCrop() {
            if (!jacketState.img) return null;
            const rect = computeSquareCropRect(jacketState.img.naturalWidth || jacketState.img.width, jacketState.img.naturalHeight || jacketState.img.height, jacketState.zoom, jacketState.panX, jacketState.panY);
            ctx.clearRect(0, 0, CROP_SIZE, CROP_SIZE);
            ctx.drawImage(jacketState.img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, CROP_SIZE, CROP_SIZE);
            return rect;
        }

        async function handleExport(mode) {
            try {
                setStatus('결과 이미지를 생성하는 중…');
                const msg = await exportJacketResultImage(mode, jacketState.lastCropDataUrl, jacketState.lastResults, jacketState.sortMode);
                setStatus(msg);
            } catch (err) {
                setStatus(err?.message || '이미지 생성에 실패했습니다.');
            }
        }

        function renderResults(results) {
            if (!results.length) return;
            const top = results[0];
            const info = getSongInfo(top.id);
            const cropDataUrl = cropCanvas.toDataURL('image/jpeg', 0.9);
            jacketState.lastResults = results;
            jacketState.lastCropDataUrl = cropDataUrl;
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
                            <img src="${escapeText(jacketUrl(top.id))}" alt="${escapeText(info.name)}" />
                            <span>1위 자켓</span>
                        </div>
                    </div>
                    <div class="pg-hero-info">
                        <span class="pg-rank-badge">TOP 1 · 가장 닮은 자켓</span>
                        <h3 class="pg-song-title">${escapeText(info.name)}</h3>
                        <p class="pg-song-meta">${escapeText(metaParts.join(' · '))}</p>
                        <div class="pg-score-row">
                            <span class="pg-pct pg-mono">${top.hamPct.toFixed(1)}%</span>
                            <span class="pg-pct-label">해밍 일치도 (${TOTAL_HAMMING_BITS - top.hamTotal} / ${TOTAL_HAMMING_BITS} bit)</span>
                        </div>
                        <div class="pg-bar" role="progressbar" aria-valuenow="${top.hamPct.toFixed(1)}" aria-valuemin="0" aria-valuemax="100">
                            <div class="pg-bar-fill" style="width:${top.hamPct.toFixed(1)}%"></div>
                        </div>
                        <div class="pg-metrics">
                            <span class="pg-metric-chip">해밍거리 <b class="pg-mono">${top.hamTotal}</b> (aHash ${top.hamA} · dHash ${top.hamD})</span>
                            <span class="pg-metric-chip">색감 유사도 <b class="pg-mono">${top.colorPct.toFixed(1)}%</b></span>
                        </div>
                        <div class="pg-hero-actions">
                            <button type="button" class="primary pg-open-floor" data-song-id="${escapeText(top.id)}">층수 측정기에서 보기</button>
                            <button type="button" class="secondary pg-export-copy">📋 이미지 복사</button>
                            <button type="button" class="secondary pg-export-save">📷 이미지 저장</button>
                        </div>
                    </div>
                </div>
            `;

            const runners = results.slice(1);
            rankingWrap.hidden = runners.length === 0;
            rankingEl.innerHTML = runners.map((r, idx) => {
                const ri = getSongInfo(r.id);
                return `
                    <button type="button" class="pg-item" data-song-id="${escapeText(r.id)}">
                        <div class="pg-item-top">
                            <img class="pg-item-img" src="${escapeText(jacketUrl(r.id))}" alt="${escapeText(ri.name)}" loading="lazy" />
                            <div>
                                <div class="pg-item-rank">#${idx + 2}</div>
                                <div class="pg-item-pct pg-mono">${r.hamPct.toFixed(1)}%</div>
                            </div>
                        </div>
                        <div class="pg-item-name" title="${escapeText(ri.name)}">${escapeText(ri.name)}</div>
                        <div class="pg-item-sub">해밍거리 ${r.hamTotal} · 색감 ${r.colorPct.toFixed(0)}%</div>
                    </button>
                `;
            }).join('');

            heroEl.querySelector('.pg-open-floor')?.addEventListener('click', () => openInFloor(top.id));
            heroEl.querySelector('.pg-export-copy')?.addEventListener('click', () => handleExport('copy'));
            heroEl.querySelector('.pg-export-save')?.addEventListener('click', () => handleExport('download'));
            rankingEl.querySelectorAll('.pg-item').forEach(btn => {
                btn.addEventListener('click', () => openInFloor(btn.dataset.songId));
            });
        }

        function runMatch() {
            if (!jacketState.img) return;
            const rect = drawCrop();
            const refs = getThumbRefs();
            if (!Array.isArray(refs) || !refs.length) {
                setStatus('자켓 해시 DB를 불러오는 중입니다… 잠시 후 자동으로 계산됩니다.');
                if (!jacketState.waitTimer) {
                    jacketState.waitTimer = setInterval(() => {
                        const r = getThumbRefs();
                        if (Array.isArray(r) && r.length) {
                            clearInterval(jacketState.waitTimer);
                            jacketState.waitTimer = null;
                            runMatch();
                        }
                    }, 300);
                }
                return;
            }
            const matchSide = Math.max(16, Math.min(Math.round(rect.side), CROP_SIZE));
            let matchCanvas = cropCanvas;
            if (matchSide < CROP_SIZE) {
                matchCanvas = document.createElement('canvas');
                matchCanvas.width = matchSide;
                matchCanvas.height = matchSide;
                matchCanvas.getContext('2d', { willReadFrequently: true })
                    .drawImage(jacketState.img, rect.sx, rect.sy, rect.side, rect.side, 0, 0, matchSide, matchSide);
            }
            const t0 = performance.now();
            const results = rankMatches(matchCanvas, refs, jacketState.sortMode);
            const ms = (performance.now() - t0).toFixed(1);
            setStatus(`전체 ${refs.length}곡 비교 완료 (${ms}ms) · 원본 ${jacketState.img.naturalWidth}×${jacketState.img.naturalHeight} → ${matchSide}×${matchSide} 정사각형 크롭`);
            renderResults(results);
        }

        function scheduleMatch() {
            if (jacketState.rafId) return;
            jacketState.rafId = requestAnimationFrame(() => {
                jacketState.rafId = 0;
                runMatch();
            });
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
                jacketState.img = img;
                jacketState.zoom = 1;
                jacketState.panX = 0;
                jacketState.panY = 0;
                zoomSlider.value = '1';
                zoomVal.textContent = '1.00×';
                dropEmpty.hidden = true;
                cropWrap.hidden = false;
                controls.hidden = false;
                dropzone.classList.add('has-image');
                runMatch();
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                setStatus('이미지를 읽지 못했습니다. 다른 파일로 시도해 주세요.');
            };
            img.src = url;
        }

        dropzone.addEventListener('click', () => { if (!jacketState.img) fileInput.click(); });
        dropzone.addEventListener('keydown', (e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !jacketState.img) { e.preventDefault(); fileInput.click(); }
        });
        fileInput.addEventListener('change', () => {
            if (fileInput.files && fileInput.files[0]) loadImageFile(fileInput.files[0]);
            fileInput.value = '';
        });
        pickBtn.addEventListener('click', () => fileInput.click());

        ['dragenter', 'dragover'].forEach(ev => {
            dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('is-dragover'); });
        });
        ['dragleave', 'drop'].forEach(ev => {
            dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('is-dragover'); });
        });
        dropzone.addEventListener('drop', (e) => {
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) loadImageFile(file);
        });

        global.addEventListener('paste', (e) => {
            if (!global.VMH || !global.VMH.Tabs || global.VMH.Tabs.active !== 'playground' || quizState.activeMode !== 'jacket') return;
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (const item of items) {
                if (item.type && item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) { e.preventDefault(); loadImageFile(file); }
                    break;
                }
            }
        });

        cropCanvas.addEventListener('pointerdown', (e) => {
            if (!jacketState.img) return;
            jacketState.dragging = true;
            jacketState.dragStartX = e.clientX;
            jacketState.dragStartY = e.clientY;
            jacketState.dragBasePanX = jacketState.panX;
            jacketState.dragBasePanY = jacketState.panY;
            dropzone.classList.add('is-dragging');
            cropCanvas.setPointerCapture(e.pointerId);
        });
        cropCanvas.addEventListener('pointermove', (e) => {
            if (!jacketState.dragging || !jacketState.img) return;
            const rect = computeSquareCropRect(jacketState.img.naturalWidth, jacketState.img.naturalHeight, jacketState.zoom, jacketState.panX, jacketState.panY);
            const dxPx = e.clientX - jacketState.dragStartX;
            const dyPx = e.clientY - jacketState.dragStartY;
            const scale = rect.side / Math.max(1, cropCanvas.clientWidth || CROP_SIZE);
            if (rect.maxOffsetX > 0) jacketState.panX = clamp(jacketState.dragBasePanX - (dxPx * scale) / rect.maxOffsetX, -1, 1);
            if (rect.maxOffsetY > 0) jacketState.panY = clamp(jacketState.dragBasePanY - (dyPx * scale) / rect.maxOffsetY, -1, 1);
            scheduleMatch();
        });
        const endDrag = () => {
            if (!jacketState.dragging) return;
            jacketState.dragging = false;
            dropzone.classList.remove('is-dragging');
        };
        cropCanvas.addEventListener('pointerup', endDrag);
        cropCanvas.addEventListener('pointercancel', endDrag);

        cropCanvas.addEventListener('wheel', (e) => {
            if (!jacketState.img) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.1 : -0.1;
            jacketState.zoom = clamp(+(jacketState.zoom + delta).toFixed(2), 1, 3);
            zoomSlider.value = String(jacketState.zoom);
            zoomVal.textContent = `${jacketState.zoom.toFixed(2)}×`;
            scheduleMatch();
        }, { passive: false });

        zoomSlider.addEventListener('input', () => {
            jacketState.zoom = clamp(parseFloat(zoomSlider.value) || 1, 1, 3);
            zoomVal.textContent = `${jacketState.zoom.toFixed(2)}×`;
            scheduleMatch();
        });

        resetBtn.addEventListener('click', () => {
            if (!jacketState.img) return;
            jacketState.zoom = 1;
            jacketState.panX = 0;
            jacketState.panY = 0;
            zoomSlider.value = '1';
            zoomVal.textContent = '1.00×';
            runMatch();
        });

        document.querySelectorAll('input[name="pg-sort"]').forEach(radio => {
            radio.addEventListener('change', () => {
                if (!radio.checked) return;
                jacketState.sortMode = radio.value === 'hamming' ? 'hamming' : 'combo';
                if (jacketState.img) runMatch();
            });
        });
    }

    let refreshQuizPoolInfo = () => {};

    function initTagQuizUI() {
        const btnGroup = document.getElementById('pg-quiz-buttons');
        const poolInfoEl = document.getElementById('pg-quiz-pool-info');
        const startBtn = document.getElementById('pg-quiz-start');
        const statusEl = document.getElementById('pg-quiz-status');
        const stageEl = document.getElementById('pg-quiz-stage');
        if (!btnGroup || !stageEl) return;

        const setQStatus = (msg) => { if (statusEl) statusEl.textContent = msg || ''; };
        const selectedButtons = () => ALL_BUTTONS.filter(b => quizState.buttons.has(b));
        const btnColors = () => getBtnHex();

        refreshQuizPoolInfo = function () {
            const sdb = getSongDb(), tdb = getTagDb();
            const songReady = sdb && Object.keys(sdb).length > 0;
            const tagReady = tdb && Object.keys(tdb).length > 0;
            if (!songReady || !tagReady) {
                if (poolInfoEl) poolInfoEl.textContent = '곡·태그 DB 불러오는 중…';
                if (!quizState.waitTimer) {
                    quizState.waitTimer = setInterval(() => {
                        const s = getSongDb(), t = getTagDb();
                        const sr = s && Object.keys(s).length > 0;
                        const tr = t && Object.keys(t).length > 0;
                        if (sr && tr) {
                            clearInterval(quizState.waitTimer);
                            quizState.waitTimer = null;
                            refreshQuizPoolInfo();
                        }
                    }, 350);
                }
                return null;
            }
            const pool = buildTagQuizPool(selectedButtons());
            if (poolInfoEl) poolInfoEl.textContent = `출제 풀: SC ${pool.eligible.length}채보 (태그 3개↑)`;
            return pool;
        };

        async function handleQuizExport(mode) {
            try {
                setQStatus('결과 이미지를 생성하는 중…');
                const msg = await exportQuizResultImage(mode, {
                    history: quizState.history,
                    buttons: selectedButtons(),
                    correctCount: quizState.correctCount,
                    maxStreak: quizState.maxStreak
                });
                setQStatus(msg);
            } catch (err) {
                setQStatus(err?.message || '이미지 생성에 실패했습니다.');
            }
        }

        function renderEmptyStage() {
            stageEl.innerHTML = `<div class="pg-empty-result"><p style="margin:0">
                원하는 버튼(4B/5B/6B/8B)과 문제 수를 고른 뒤 <b>새 게임 시작</b>을 누르세요.<br>
                V-ARCHIVE + 로페봇 태그를 <b>3개 이상</b> 가진 <b>SC 채보</b>만 출제됩니다.
            </p></div>`;
        }

        function renderSummary() {
            quizState.finished = true;
            const total = quizState.history.length;
            const pct = total ? ((quizState.correctCount / total) * 100).toFixed(1) : '0.0';
            const bCols = btnColors();
            stageEl.innerHTML = `
                <div class="pg-quiz-card">
                    <div class="pg-quiz-summary-head">
                        <div>
                            <span class="pg-rank-badge">${escapeText(selectedButtons().join(' · '))} SC 결과</span>
                            <div class="pg-quiz-score-big pg-mono" style="margin-top:8px;">${quizState.correctCount} / ${total}</div>
                            <p class="pg-song-meta" style="margin-top:4px;">정답률 <b class="pg-mono">${pct}%</b> · 최대 연승 <b class="pg-mono">${quizState.maxStreak}</b></p>
                        </div>
                        <div class="pg-hero-actions">
                            <button type="button" class="primary pg-q-restart">다시 풀기</button>
                            <button type="button" class="secondary pg-q-export-copy">📋 이미지 복사</button>
                            <button type="button" class="secondary pg-q-export-save">📷 이미지 저장</button>
                        </div>
                    </div>
                    <div class="pg-quiz-history">
                        ${quizState.history.map((h, i) => {
                            const bCol = bCols[h.answer.button] || '#3b82f6';
                            const tagsText = h.answer.tags.map(t => '#' + t.text).join(' ');
                            return `<div class="pg-quiz-hist-row">
                                <span class="pg-quiz-hist-mark ${h.correct ? 'ok' : 'no'}">${h.correct ? 'O' : 'X'}</span>
                                <span class="pg-badge-btn" style="background:${bCol};font-size:10px;padding:2px 7px;">${escapeText(h.answer.button)} SC${h.answer.level ? ' ' + h.answer.level : ''}</span>
                                <div class="pg-quiz-hist-main">
                                    <div class="pg-quiz-hist-title">${i + 1}. ${escapeText(h.answer.name)}${!h.correct && h.picked ? ` <span style="color:#f87171;font-weight:500;">(선택: ${escapeText(h.picked.name)})</span>` : ''}</div>
                                    <div class="pg-quiz-hist-tags">${escapeText(tagsText)}</div>
                                </div>
                                <button type="button" class="secondary pg-q-floor" data-song-id="${escapeText(h.answer.id)}" style="padding:4px 8px;font-size:11px;">층수</button>
                            </div>`;
                        }).join('')}
                    </div>
                </div>
            `;
            stageEl.querySelector('.pg-q-restart')?.addEventListener('click', startQuiz);
            stageEl.querySelector('.pg-q-export-copy')?.addEventListener('click', () => handleQuizExport('copy'));
            stageEl.querySelector('.pg-q-export-save')?.addEventListener('click', () => handleQuizExport('download'));
            stageEl.querySelectorAll('.pg-q-floor').forEach(b => b.addEventListener('click', () => openInFloor(b.dataset.songId)));
        }

        function renderQuestion() {
            const q = quizState.current;
            if (!q) { renderSummary(); return; }
            const ans = q.answer;
            const bCol = btnColors()[ans.button] || '#3b82f6';
            const totalLabel = quizState.totalCount > 0 ? `${quizState.index + 1} / ${quizState.totalCount}` : `Q ${quizState.index + 1} (무한)`;
            const isLast = quizState.totalCount > 0 && (quizState.index + 1) >= quizState.totalCount;

            stageEl.innerHTML = `
                <div class="pg-quiz-card">
                    <div class="pg-quiz-meta">
                        <span class="pg-quiz-progress pg-mono">${escapeText(totalLabel)}</span>
                        <div class="pg-quiz-stats">
                            <span>정답 <b class="pg-mono">${quizState.correctCount}</b></span>
                            <span>연승 <b class="pg-mono">${quizState.streak}</b></span>
                            ${quizState.totalCount === 0 && quizState.history.length > 0 ? '<button type="button" class="secondary pg-q-finish-now" style="padding:3px 9px;font-size:11px;">결과 보기</button>' : ''}
                        </div>
                    </div>

                    <div class="pg-quiz-prompt">
                        <div class="pg-quiz-badges">
                            <span class="pg-badge-btn" style="background:${bCol};">${escapeText(ans.button)}</span>
                            <span class="pg-badge-sc">SC</span>
                            ${quizState.hintShown
                                ? `<span class="pg-badge-hint">SC ${ans.level || '?'}${ans.floorName ? ' · ' + escapeText(ans.floorName) + '층' : ''}</span>`
                                : '<button type="button" class="secondary pg-q-hint" style="padding:3px 9px;font-size:11px;">레벨 힌트</button>'}
                        </div>
                        <div class="pg-quiz-tags">
                            ${ans.tags.map(t => `<span class="pg-qtag ${t.source === 'va' ? 'va' : 'lope'}">#${escapeText(t.text)}</span>`).join('')}
                        </div>
                    </div>

                    <div class="pg-choices">
                        ${q.choices.map((c, idx) => {
                            let cls = 'pg-choice';
                            if (quizState.answered) {
                                if (c.key === ans.key) cls += ' is-correct';
                                else if (quizState.lastPickedKey === c.key) cls += ' is-wrong';
                                else cls += ' is-dim';
                            }
                            const sub = quizState.answered
                                ? `${c.button} SC ${c.level || '?'}${c.floorName ? ' · ' + c.floorName + '층' : ''}${c.dlc ? ' · ' + c.dlc : ''}`
                                : `${c.button} SC${c.dlc ? ' · ' + c.dlc : ''}`;
                            return `<button type="button" class="${cls}" data-choice-idx="${idx}" ${quizState.answered ? 'disabled' : ''}>
                                <span class="pg-choice-num pg-mono">${idx + 1}</span>
                                <img class="pg-choice-img" src="${escapeText(jacketUrl(c.id))}" alt="" />
                                <div class="pg-choice-body">
                                    <div class="pg-choice-name">${escapeText(c.name)}</div>
                                    <div class="pg-choice-sub">${escapeText(sub)}</div>
                                </div>
                            </button>`;
                        }).join('')}
                    </div>

                    <div class="pg-quiz-foot">
                        <span class="pg-quiz-feedback ${quizState.answered ? (quizState.lastCorrect ? 'ok' : 'no') : ''}">
                            ${quizState.answered
                                ? (quizState.lastCorrect ? '정답입니다!' : `오답! 정답은 「${escapeText(ans.name)}」 (${escapeText(ans.button)} SC ${ans.level || '?'})`)
                                : '단축키: 1~5 선택'}
                        </span>
                        <div class="pg-hero-actions" style="margin-top:0;">
                            ${quizState.answered ? `<button type="button" class="secondary pg-q-open-ans">층수 보기</button>` : ''}
                            ${quizState.answered ? `<button type="button" class="primary pg-q-next">${isLast ? '결과 보기' : '다음 문제 →'}</button>` : ''}
                        </div>
                    </div>
                </div>
            `;

            stageEl.querySelector('.pg-q-hint')?.addEventListener('click', () => {
                quizState.hintShown = true;
                renderQuestion();
            });
            stageEl.querySelector('.pg-q-finish-now')?.addEventListener('click', renderSummary);
            stageEl.querySelectorAll('.pg-choice').forEach(btn => {
                btn.addEventListener('click', () => answerChoice(parseInt(btn.dataset.choiceIdx, 10)));
            });
            stageEl.querySelector('.pg-q-open-ans')?.addEventListener('click', () => openInFloor(ans.id));
            stageEl.querySelector('.pg-q-next')?.addEventListener('click', nextQuestion);
        }

        function answerChoice(idx) {
            if (quizState.answered || !quizState.current) return;
            const picked = quizState.current.choices[idx];
            if (!picked) return;
            const correct = picked.key === quizState.current.answer.key;
            quizState.answered = true;
            quizState.hintShown = true;
            quizState.lastPickedKey = picked.key;
            quizState.lastCorrect = correct;
            if (correct) {
                quizState.correctCount++;
                quizState.streak++;
                if (quizState.streak > quizState.maxStreak) quizState.maxStreak = quizState.streak;
            } else {
                quizState.streak = 0;
            }
            quizState.history.push({ answer: quizState.current.answer, picked, correct });
            renderQuestion();
        }

        function nextQuestion() {
            if (quizState.totalCount > 0 && (quizState.index + 1) >= quizState.totalCount) {
                renderSummary();
                return;
            }
            quizState.index++;
            if (quizState.index >= quizState.queue.length) {
                if (quizState.totalCount === 0) {
                    quizState.queue = shuffleArray(quizState.queue);
                    quizState.index = 0;
                } else {
                    renderSummary();
                    return;
                }
            }
            quizState.answered = false;
            quizState.hintShown = false;
            quizState.lastPickedKey = null;
            quizState.current = buildQuizQuestion(quizState.queue[quizState.index], quizState.allSc);
            renderQuestion();
        }

        function startQuiz() {
            setQStatus('');
            const pool = refreshQuizPoolInfo();
            if (!pool) {
                setQStatus('곡·태그 DB를 아직 불러오는 중입니다. 잠시 후 다시 눌러주세요.');
                return;
            }
            if (pool.eligible.length < 1 || pool.allSc.length < QUIZ_CHOICE_COUNT) {
                setQStatus('선택한 버튼에서 출제할 수 있는 SC 채보(태그 3개 이상)가 부족합니다.');
                return;
            }
            const checkedRadio = document.querySelector('input[name="pg-qcount"]:checked');
            const selectedCount = checkedRadio ? (parseInt(checkedRadio.value, 10) || 0) : quizState.totalCount;
            const shuffled = shuffleArray(pool.eligible);
            quizState.queue = shuffled;
            quizState.allSc = pool.allSc;
            quizState.index = 0;
            quizState.answered = false;
            quizState.hintShown = false;
            quizState.lastPickedKey = null;
            quizState.correctCount = 0;
            quizState.streak = 0;
            quizState.maxStreak = 0;
            quizState.history = [];
            quizState.finished = false;
            quizState.totalCount = selectedCount > 0 ? Math.min(selectedCount, shuffled.length) : 0;
            quizState.current = buildQuizQuestion(quizState.queue[0], quizState.allSc);
            renderQuestion();
        }

        btnGroup.querySelectorAll('[data-qbtn]').forEach(btn => {
            btn.addEventListener('click', () => {
                const code = btn.dataset.qbtn;
                if (quizState.buttons.has(code)) {
                    if (quizState.buttons.size <= 1) return; // 최소 1개 버튼 유지
                    quizState.buttons.delete(code);
                    btn.classList.remove('active');
                    btn.setAttribute('aria-pressed', 'false');
                } else {
                    quizState.buttons.add(code);
                    btn.classList.add('active');
                    btn.setAttribute('aria-pressed', 'true');
                }
                refreshQuizPoolInfo();
            });
        });

        document.querySelectorAll('input[name="pg-qcount"]').forEach(radio => {
            radio.addEventListener('change', () => {
                if (radio.checked) quizState.totalCount = parseInt(radio.value, 10) || 0;
            });
        });

        startBtn.addEventListener('click', startQuiz);

        // 키보드 단축키 (놀이터 > 태그 채보 맞추기 활성 시 1~5 선택, Enter/Space 다음 문제)
        document.addEventListener('keydown', (e) => {
            if (!global.VMH || !global.VMH.Tabs || global.VMH.Tabs.active !== 'playground' || quizState.activeMode !== 'tagquiz') return;
            if (quizState.finished || !quizState.current) return;
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (!quizState.answered && e.key >= '1' && e.key <= '5') {
                e.preventDefault();
                answerChoice(parseInt(e.key, 10) - 1);
            } else if (quizState.answered && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                nextQuestion();
            }
        });

        renderEmptyStage();
        refreshQuizPoolInfo();
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUI);
        else initUI();
    }

    global.VMH = global.VMH || {};
    global.VMH.Playground = {
        computeSquareCropRect,
        hammingToPercent,
        rankMatches,
        buildTagQuizPool,
        buildQuizQuestion
    };
})(typeof window !== 'undefined' ? window : globalThis);
