/* 화면 그리기 — 층수 표, 곡 검색, 복사, 보정, 이벤트 연결. */

// 트랙바 이진화는 공용 lib/imghash.js에 있다 (generate-hashes.js와 단일 출처)
function binarizeButton(canvas) { return VMH.ImgHash.binarizeButton(canvas); }
function binarizeDifficulty(canvas) { return VMH.ImgHash.binarizeDifficulty(canvas); }

function rejectNotDjmaxShot(img, msg) {
    if (img && img.src && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    resultList.innerHTML = `<div class="col-span-full text-center py-10 px-6 rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 text-amber-300 text-sm font-semibold">${escapeHtml(msg)}</div>`;
    const sc = document.getElementById('screenshotContainer'), dz = document.getElementById('dropZone');
    if (sc) sc.style.display = 'none';
    if (dz) dz.style.display = 'block';
    updateShotNav();
}

async function processImage(img, hash) {
    const context = floorWorkContext();
    window.lastProcessedImg = img; statusLogs = []; resultList.innerHTML = '';
    const W = img.width, H = img.height, rows = [];
    if (currentMode === 'versus') {
        const scanned = [];
        let okCount = 0;
        for (let i = 0; i < 5; i++) {
            const { x, y, w: tw, h: th } = versusSlotRect(i, W, H), by = (RATIO_Y_START + RATIO_THUMB_H) * H, bh = RATIO_BAR_H * H;
            const sigRes = sigTable.length ? nearestSigWithShift(img, { x, y, w: tw, h: th }, sigTable) : null;
            const sr = sigRes ? sigRes.rect : { x, y, w: tw, h: th };
            const slotSig = sigRes ? sigRes.sig : jacketSig(img, sr.x, sr.y, sr.w, sr.h);
            const thumb = cropToCanvas(img, sr.x, sr.y, sr.w, sr.h), ah = aHashFromCanvas(thumb), dh = dHashFromCanvas(thumb), color = getColorGridFromCanvas(thumb);
            const matches = getSortedMatches(ah, dh, color, slotSig);
            if (sigRes) {
                const idx = matches.findIndex(m => String(m.id) === String(sigRes.hit.item.id));
                if (idx > 0) matches.unshift(...matches.splice(idx, 1));
            }
            const conf = !!sigRes || (matches.length > 1 && matches[0].score <= AUTO_MAX_SCORE && (matches[1].score - matches[0].score) >= AUTO_MIN_GAP);
            if (conf) okCount++;
            scanned.push({ matches, slotSig, bar: barFeatures(img, x, by, tw, bh) });
        }
        if (okCount === 0) {
            rejectNotDjmaxShot(img, 'DJMAX 밴픽 스크린샷이 아닌 것 같습니다. (일망호·프리스타일 화면이라면 상단 모드를 전환해 주세요)');
            return;
        }
        for (let i = 0; i < 5; i++) {
            const row = createLoadingRow(i + 1); resultList.appendChild(row); rows.push(row);
            row.matches = scanned[i].matches;
            row.matchIndex = 0;
            row.jacketSig = scanned[i].slotSig; // 라운드/결과 화면에서 이 곡을 찾을 때 쓰는 기준
            Object.assign(row, scanned[i].bar);
            row.ready = displayMatch(row, 0, context);
        }
        await Promise.all(rows.map(row => row.ready));
    } else {
        const g = readGeneralJacket(img, W, H);
        const roomOk = typeof isGeneralRoomScreen === 'function' && isGeneralRoomScreen(img, W, H);
        if (!g.confident && !roomOk) {
            rejectNotDjmaxShot(img, 'DJMAX 선곡 스크린샷이 아닌 것 같습니다. (화면 전체 16:9 스크린샷을 넣어주세요)');
            return;
        }
        const row = createLoadingRow(1); resultList.appendChild(row); rows.push(row);
        const best = g.matches[0], data = await ensureSongData(best.id);
        if (!floorWorkCurrent(context)) { URL.revokeObjectURL(img.src); return; }
        row.matches = g.matches; row.matchIndex = 0; updateGeneralRow(row, data, best.id);
    }
    if (!floorWorkCurrent(context)) { URL.revokeObjectURL(img.src); return; }
    addShot(img.src, rows, hash, context.mode);
}

function circledLevel(level) {
    const l = parseInt(level);
    if (!l || l < 1 || l > 20) return '';
    return String.fromCodePoint(0x2460 + (l - 1));
}

/* 패턴 자체가 없으면 NO DATA, 패턴은 있는데 층수가 없으면 NO FLOOR */
function patternFloorName(p) {
    if (!p) return 'NO DATA';
    const fV = p.floor ?? '-';
    return p.floorName ?? (fV !== '-' ? String(fV) : 'NO FLOOR');
}

function getDifficultyBgColor(level, diff, floor) {
    if (!floor || floor === '-' || isNaN(parseFloat(floor))) return 'rgba(71, 85, 105, 0.85)';
    const f = Math.floor(parseFloat(floor) / 10), l = parseInt(level);
    const adj = (diff === 'SC') ? l : (l - 11) * 2;
    if (adj === f) return 'rgba(234, 179, 8, 0.85)'; 
    if (adj > f) return 'rgba(56, 189, 248, 0.85)'; 
    return 'rgba(239, 68, 68, 0.85)';
}

function updateGeneralRow(row, data, titleId) {
    row.className = 'track-row p-6 rounded-2xl block opacity-100 shadow-xl relative glass';
    row.setAttribute('data-title-id', titleId);
    const btnList = ['4B', '5B', '6B', '8B'], diffList = ['NM', 'HD', 'MX', 'SC'];

    // v-archive에 곡 정보가 없으면 난이도별 표 대신 한 칸짜리 NO DATA
    if (!data || !data.success) {
        row.innerHTML = `
            <div class="flex items-center space-x-6">
                ${jacketHtml({ noData: true }, 'w-24 h-24 rounded-xl border-2 border-slate-800 shadow-lg', '2.5rem')}
                <div>
                    <h3 class="font-bold text-white text-2xl mb-1">NO DATA</h3>
                    ${row.matches ? `<button class="recheck-btn bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] px-2.5 py-1 rounded-md uppercase font-bold tracking-tighter" onclick="event.stopPropagation(); handleRecheck(this)">Recheck</button>` : ''}
                </div>
            </div>
            <div class="general-grid mt-6" style="grid-template-columns: 1fr">
                <div class="grid-cell flex items-center justify-center h-24 text-slate-400">
                    <span class="grid-value nodata">NO DATA</span>
                </div>
            </div>`;
        return;
    }
    
    // 색상 정의
    const bC = BTN_COLORS, dC = DIFF_COLORS;

    // 헤더 생성 (NM, HD, MX, SC) - 높이 통일을 위해 h-10(40px) 적용
    let grid = `<div class="general-grid mt-6"><div class="grid-cell grid-header flex items-center justify-center h-10"></div>${diffList.map(d => `<div class="grid-cell grid-header ${dC[d]} text-white flex items-center justify-center h-10">${d}</div>`).join('')}`;

    btnList.forEach(btn => {
        // 왼쪽 버튼 라벨 (4B, 5B...) - 행 높이에 맞춰 늘어나도록 최소 높이만 지정
        grid += `<div class="grid-cell grid-row-label ${bC[btn]} text-white flex items-center justify-center min-h-[6rem]">${btn}</div>`;

        diffList.forEach(diff => {
            const p = data.patterns?.[btn]?.[diff];
            const hasPattern = !!p;
            const fVal = p?.floor ?? '-';
            const l = p?.level ?? 0;
            const fName = p?.floorName ?? (fVal !== '-' ? String(fVal) : '-');

            let displayChar = fName;
            let bgColor = '';
            let textColor = 'text-white';
            let opacity = 'opacity-100';

            if (!hasPattern) {
                displayChar = 'NO DATA';
                bgColor = 'background-color: #000000;';
                textColor = 'text-slate-700';
                opacity = 'opacity-40';
            } else if (fVal === '-' || fVal === null) {
                displayChar = 'NO FLOOR';
                bgColor = 'background-color: #334155;';
                textColor = 'text-slate-400';
            } else {
                bgColor = `background-color: ${getDifficultyBgColor(l, diff, fVal)};`;
            }

            // 해당 패턴의 태그 가져오기 (내 메모 태그 + 로페봇 태그)
            const pTagsHtml = generalCellTagsHtml(titleId, btn, diff);

            // 인게임 레벨(원문자) - 커뮤니티 층수와 병기
            const levelChar = hasPattern ? circledLevel(l) : '';

            // 데이터 셀 - 태그가 많아도 잘리지 않도록 최소 높이(min-h-[6rem])로 유연하게 확장
            const copyAttr = hasPattern ? ` data-btn="${btn}" data-diff="${diff}" onclick="copyGeneralCell(this)" title="클릭: 복사 · 우클릭: 내 태그"` : '';
            const memoBtn = hasPattern ? `<button class="memo-cell-btn" title="패턴 메모 (자작 태그)" onclick="event.stopPropagation(); openMemoFromCell(this)">✎</button>` : '';
            grid += `<div class="grid-cell${hasPattern ? ' copyable' : ''} relative flex flex-col items-center justify-start ${textColor} ${opacity} min-h-[6rem]" style="${bgColor}"${copyAttr}>
                ${memoBtn}
                <span class="grid-value${(displayChar === 'NO DATA' || displayChar === 'NO FLOOR') ? ' nodata' : ''}">${levelChar ? `<span class="align-middle opacity-80 ${diff === 'SC' ? 'font-normal' : 'font-light'}">${levelChar}</span> ` : ''}${escapeHtml(displayChar)}</span>
                ${pTagsHtml}
            </div>`;
        });
    });
    grid += `</div>`;
    
    const tagData = songTagsDatabase[String(titleId)];
    const bpmText = tagData?.bpm?.text ? `<span class="floor-bpm-badge px-2 py-0.5 rounded text-xs font-bold border border-blue-700/50 bg-blue-900/40 text-blue-300 ml-3">BPM:${escapeHtml(tagData.bpm.text)}</span>` : '';
    const dlcBadge = data.dlcCode ? `<span class="floor-dlc-badge px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-800/80 text-slate-300 border border-slate-700/60 font-mono">${escapeHtml(data.dlcCode)}</span>` : '';
    const composerText = data.composer ? `<span class="text-slate-400 text-xs font-medium">${escapeHtml(data.composer)}</span>` : '';

    row.innerHTML = `
        <div class="flex items-center justify-between mb-2">
            <div class="flex items-center space-x-6">
                ${jacketHtml({ titleId: titleId, fromLope: data.fromLope }, 'w-24 h-24 rounded-xl border-2 border-slate-800 shadow-lg', '2.5rem')}
                <div>
                    <div class="flex items-center flex-wrap gap-y-1">
                        <h3 class="font-bold text-white text-2xl mb-1">${escapeHtml(data.name)}</h3>
                        ${bpmText}
                    </div>
                    <div class="flex items-center flex-wrap gap-x-2.5 gap-y-1">
                        ${dlcBadge}${composerText}
                        <p class="text-slate-500 text-xs font-mono">ID: ${escapeHtml(titleId)}</p>
                        ${row.matches ? `<button class="recheck-btn bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] px-2.5 py-1 rounded-md uppercase font-bold tracking-tighter" onclick="event.stopPropagation(); handleRecheck(this)">Recheck</button>` : ''}
                    </div>
                </div>
            </div>
        </div>
        ${grid}
    `;
}

async function displayMatch(row, index, context = floorWorkContext()) {
    const request = row.renderRequest = (row.renderRequest || 0) + 1;
    const current = () => floorWorkCurrent(context) && row.renderRequest === request;
    if (row.patternUnknown) {
        // 라운드 화면의 밴 칸은 자켓만 보여서 난이도를 알 수 없다 — 버튼은 같은 판 라운드에서 가져온다
        const id = row.matches[index].id, d = await ensureSongData(id), ok = !!(d && d.success);
        if (!current()) return;
        updateRow(row, { titleId: id, name: ok ? d.name : "NO DATA", button: row.patternButton, difficulty: "SC", floorName: "NO DATA", floor: "-", level: 0, fromLope: ok && d.fromLope, noData: !ok });
        return;
    }
    const m = row.matches[index], bM = bestMatch(row.btnPh, row.btnColor, buttonRefs), dM = row.diffBox ? null : bestMatch(row.diffPh, null, diffRefs), btn = bM.key || "4B", diff = row.diffBox || dM.key || "SC", tId = m.id, d = await ensureSongData(tId);
    if (!current()) return;
    if (d && d.success) {
        row.apiData = d; const p = d.patterns?.[btn]?.[diff], fV = p?.floor ?? "-", fN = patternFloorName(p);
        updateRow(row, { titleId: tId, name: d.name, button: btn, difficulty: diff, floorName: fN, floor: fV, level: p?.level || 0, fromLope: d.fromLope });
    } else updateRow(row, { titleId: tId, name: "NO DATA", button: btn, difficulty: diff, floorName: "NO DATA", floor: "-", level: 0, noData: true });
}

function jacketPlaceholder(boxClass, qSize) {
    return `<div class="${boxClass} bg-slate-800 flex items-center justify-center select-none">
        <span class="header-font font-black text-slate-500" style="font-size:${qSize}; line-height:1;">?</span>
    </div>`;
}

/* 자켓 로딩 실패 시: v-archive → 로페봇 → ? 순으로 한 단계씩 물러난다 */
function handleJacketError(img) {
    if (!img.dataset.triedLope) {
        img.dataset.triedLope = '1';
        img.src = LOPE_IMG_BASE + encodeURIComponent(img.dataset.songId) + '.webp';
        return;
    }
    img.outerHTML = jacketPlaceholder(img.dataset.boxClass, img.dataset.qSize);
}

/* 곡 정보가 없으면 자켓을 아예 불러오지 않는다 (없는 이미지 요청 + 깨진 썸네일 방지) */
function jacketHtml(info, boxClass, qSize) {
    if (info.noData) return jacketPlaceholder(boxClass, qSize);
    const id = encodeURIComponent(info.titleId);
    // 로페봇에서 보충한 곡은 v-archive에 자켓이 없으므로 처음부터 로페봇 이미지를 쓴다
    const src = info.fromLope ? `${LOPE_IMG_BASE}${id}.webp` : `${VA_IMG_BASE}${id}.jpg`;
    const tried = info.fromLope ? ' data-tried-lope="1"' : '';
    return `<img src="${escapeHtml(src)}" data-song-id="${escapeHtml(info.titleId)}" data-box-class="${boxClass}" data-q-size="${qSize}"${tried} onerror="handleJacketError(this)" class="${boxClass} object-cover cursor-pointer hover:opacity-80 transition-opacity" onclick="window.open('https://b300.vercel.app/?m=song&s=' + encodeURIComponent(this.dataset.songId), '_blank', 'noopener'); event.stopPropagation();">`;
}

function updateRow(row, info) {
    row.setAttribute('data-title-id', info.titleId);
    row.dataset.floorName = info.floorName;
    row.dataset.level = info.level;
    // 밴픽 표시는 곡 인식 결과가 아니라 슬롯에 붙은 것이므로 Recheck로 다시 그려도 유지한다
    const marks = ['played', 'banned'].filter(c => row.classList.contains(c));
    row.className = 'track-row rounded-2xl opacity-100 shadow-xl relative glass flex flex-col items-center text-center p-4 space-y-3';
    row.classList.add(...marks);
    row.innerHTML = `
        <h3 class="font-bold text-white text-sm leading-tight h-10 flex items-center justify-center overflow-hidden">${escapeHtml(info.name)}</h3>
        <div class="relative group w-full aspect-square overflow-hidden rounded-xl border border-slate-800 shadow-md">
            ${jacketHtml(info, 'w-full h-full', '3.5rem')}
            <div class="absolute inset-x-0 bottom-0 bg-black/60 backdrop-blur-sm rounded-b-xl p-1 floor-area transition-all duration-300 flex items-center justify-center" style="background-color: ${getDifficultyBgColor(info.level, info.difficulty, info.floor)}">
                <p class="floor-value text-xl font-black text-white">${circledLevel(info.level)} ${escapeHtml(info.floorName)}</p>
            </div>
        </div>
        <div class="flex items-center space-x-1 w-full">
            ${renderPatternSelectsHtml(info.button, info.difficulty, 'flex-1 px-1 py-1 text-xs')}
        </div>
        <div class="tags-container w-full min-h-[40px] flex-1">${getSongTagsHtml(info.titleId, info.button, info.difficulty, 'justify-center')}</div>
        <div class="flex items-center space-x-1 w-full pt-1">
            <button class="recheck-btn flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs py-1.5 rounded-md uppercase font-bold tracking-tighter" onclick="event.stopPropagation(); handleRecheck(this)">Recheck</button>
            <button class="copy-btn flex-1 bg-blue-900/40 hover:bg-blue-800/60 text-blue-300 text-xs py-1.5 rounded-md uppercase font-bold tracking-tighter border border-blue-700/50" onclick="event.stopPropagation(); copyRowInfo(this)">Copy</button>
            <button class="memo-btn flex-none bg-amber-900/30 hover:bg-amber-800/50 text-amber-300 text-xs px-2.5 py-1.5 rounded-md font-bold" title="패턴 메모 (자작 태그)" aria-label="패턴 메모" onclick="event.stopPropagation(); openMemoFromRow(this)">✎</button>
        </div>
    `;
    updateSelectColors(row.querySelector('.btn-select'), row.querySelector('.diff-select'));
    renderRoundBadge(row); // Recheck으로 카드를 다시 그려도 라운드 표시 유지
}

function copyRowInfo(btn) {
    const row = btn.closest('.track-row');
    const title = row.querySelector('h3').textContent.trim();
    const button = row.querySelector('.btn-select').value;
    const diff = row.querySelector('.diff-select').value;
    const floorName = row.dataset.floorName || row.querySelector('.floor-value').textContent.trim();
    const levelChar = circledLevel(row.dataset.level);
    const floor = levelChar ? `${levelChar} ${floorName}` : floorName;
    
    const tagsContainer = row.querySelector('.tags-container');
    const tags = tagsContainer ? Array.from(tagsContainer.querySelectorAll('span:not(.memo-tag):not(.my-record-tag)')).map(s => s.textContent.trim()).join(' ') : '';
    
    const text = `${title} ${button} ${diff} ${floor}${tags ? ' ' + tags : ''}`;
    copyTextWithMessage(text);
}

/* 일망호 표의 칸 클릭 → 버망호 Copy와 같은 '곡제목 버튼 난이도 층수 [BPM] [태그]' 형식 */
function copyGeneralCell(cell) {
    const row = cell.closest('.track-row');
    const titleId = row.getAttribute('data-title-id');
    const data = getSongDataSync(titleId);
    if (!data.success) return;
    const button = cell.dataset.btn, diff = cell.dataset.diff;
    const p = data.patterns?.[button]?.[diff];
    const floorName = patternFloorName(p);
    const levelChar = circledLevel(p?.level);
    const floor = levelChar ? `${levelChar} ${floorName}` : floorName;
    const tags = getSongTagList(titleId, button, diff).filter(t => t.type !== 'custom').map(t => `[${t.text}]`).join(' ');

    const text = `${data.name} ${button} ${diff} ${floor}${tags ? ' ' + tags : ''}`;
    copyTextWithMessage(text);
}

function copyTextWithMessage(text) {
    Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => {
        showTemporaryMessage("정보 복사됨!");
    }).catch(err => {
        showTemporaryMessage("복사 실패");
    });
}

function handleCorrection(el) {
    const row = el.closest('.track-row'), bS = row.querySelector('.btn-select'), dS = row.querySelector('.diff-select'), btn = bS.value, diff = dS.value;
    updateSelectColors(bS, dS); const tId = row.getAttribute('data-title-id'), d = getSongDataSync(tId);
    const tC = row.querySelector('.tags-container'); if (tC) tC.innerHTML = getSongTagsHtml(tId, btn, diff);
    const p = d.patterns?.[btn]?.[diff], fE = row.querySelector('.floor-value'), fA = row.querySelector('.floor-area');
    if (fE) {
        const fV = p?.floor ?? "-", fN = patternFloorName(p), l = p?.level || 0;
        row.dataset.floorName = fN;
        row.dataset.level = l;
        fE.textContent = `${circledLevel(l)} ${fN}`;
        if (fA) {
            fA.style.backgroundColor = getDifficultyBgColor(l, diff, fV);
        }
    }
}

function updateSelectColors(bE, dE) {
    const bC = BTN_COLORS, dC = DIFF_COLORS;
    const all = ['bg-slate-800', 'bg-slate-700', 'bg-slate-600', ...Object.values(bC), ...Object.values(dC)];
    all.forEach(c => { bE.classList.remove(c); dE.classList.remove(c); });
    if (bC[bE.value]) bE.classList.add(bC[bE.value]); if (dC[dE.value]) dE.classList.add(dC[dE.value]);
}

/* 속성값(data-tag="...")에도 넣으므로 따옴표까지 바꾼다 */
// escapeHtml은 lib/util.js에 있다 (매칭 쪽과 같은 것을 쓴다)

let songSearchMatches = [];
let songSearchActiveIndex = -1;
const QUICK_SEARCH_TAGS = ['하랜', '랜덤', '변속', '보조키', '6B위주', '기준곡', '폭타', '트릴', '동치', '연타', '롱잡'];

function applyTagSearchChip(tag) {
    const input = document.getElementById('songSearchInput');
    if (!input) return;
    input.value = '#' + tag;
    input.focus();
    handleSongSearchInput(input.value);
}

function handleSongSearchInput(value) {
    const box = document.getElementById('songSearchResults');
    const q = value.trim().toLowerCase();
    songSearchActiveIndex = -1;
    if (!q) { songSearchMatches = []; box.classList.add('hidden'); box.innerHTML = ''; return; }

    // #태그 검색 모드: V-ARCHIVE·로페봇·내 메모 태그로 곡을 찾는다
    if (q.startsWith('#')) {
        const tagQ = q.slice(1).trim();
        if (!tagQ) {
            songSearchMatches = [];
            box.innerHTML = `<div class="px-5 py-3.5 text-slate-400 text-xs">
                <p class="mb-2 font-medium text-slate-300">태그로 곡 검색 (V-ARCHIVE · 로페봇 · 내 메모)</p>
                <div class="flex flex-wrap gap-1.5">${QUICK_SEARCH_TAGS.map(t => `<button type="button" class="tag-search-chip" onclick="event.stopPropagation(); applyTagSearchChip('${t}')">#${t}</button>`).join('')}</div>
            </div>`;
            box.classList.remove('hidden');
            return;
        }
        const btns = ['4B', '5B', '6B', '8B'], diffs = ['NM', 'HD', 'MX', 'SC'];
        const matches = [];
        for (const idStr of Object.keys(songDatabase)) {
            const song = songDatabase[idStr];
            if (!song || !song.name || !song.patterns) continue;
            let bestRank = -1, bestTag = '', bestType = '';
            const hitPatterns = [];
            for (const btn of btns) {
                const byBtn = song.patterns[btn];
                if (!byBtn) continue;
                for (const diff of diffs) {
                    if (!byBtn[diff]) continue;
                    const va = getVarchivePatternTags(idStr, btn, diff);
                    const lope = getLopePatternTags(idStr, btn, diff, va);
                    const memo = getPatternMemo(idStr, btn, diff);
                    const all = [
                        ...va.map(t => ({ text: t, type: 'va' })),
                        ...lope.map(t => ({ text: t, type: 'lope' })),
                        ...memo.map(t => ({ text: t, type: 'memo' }))
                    ];
                    let patMatched = false;
                    for (const item of all) {
                        const tl = item.text.toLowerCase();
                        let r = -1;
                        if (tl === tagQ) r = 0;
                        else if (tl.startsWith(tagQ)) r = 1;
                        else if (tl.includes(tagQ)) r = 2;
                        if (r !== -1) {
                            patMatched = true;
                            if (bestRank === -1 || r < bestRank) { bestRank = r; bestTag = item.text; bestType = item.type; }
                        }
                    }
                    if (patMatched) hitPatterns.push(`${btn} ${diff}`);
                }
            }
            if (bestRank !== -1) {
                matches.push({ id: idStr, name: song.name, dlcCode: song.dlcCode || '', rank: bestRank, matchedTag: bestTag, matchedType: bestType, hitPatterns });
            }
        }
        matches.sort((a, b) => a.rank - b.rank || b.hitPatterns.length - a.hitPatterns.length || a.name.localeCompare(b.name, 'ko'));
        songSearchMatches = matches.slice(0, 50);
        renderSongSearchResults();
        return;
    }

    const matches = [];
    for (const idStr of Object.keys(songDatabase)) {
        const song = songDatabase[idStr];
        if (!song || !song.name) continue;
        const nameLower = song.name.toLowerCase();
        const composerLower = (song.composer || '').toLowerCase();
        const akaList = songTagsDatabase[idStr]?.aka;
        const akas = Array.isArray(akaList) ? akaList : [];

        let rank = -1, matchedAka = null;
        if (nameLower === q) rank = 0;
        else if (nameLower.startsWith(q)) rank = 1;
        else if (nameLower.includes(q)) rank = 2;
        else {
            for (const a of akas) {
                const aLower = String(a).toLowerCase();
                if (aLower === q) { rank = 0; matchedAka = a; break; }
                if (aLower.startsWith(q)) { rank = 1; matchedAka = a; break; }
                if (aLower.includes(q)) { rank = 2; matchedAka = a; break; }
            }
            if (rank === -1 && composerLower) {
                if (composerLower === q) rank = 2;
                else if (composerLower.startsWith(q)) rank = 3;
                else if (composerLower.includes(q)) rank = 4;
            }
        }
        if (rank !== -1) matches.push({ id: idStr, name: song.name, composer: song.composer || '', dlcCode: song.dlcCode || '', matchedAka, rank });
    }

    matches.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'ko'));
    songSearchMatches = matches.slice(0, 30);
    renderSongSearchResults();
}

function renderSongSearchResults() {
    const box = document.getElementById('songSearchResults');
    if (songSearchMatches.length === 0) {
        box.innerHTML = `<div class="px-5 py-4 text-slate-500 text-xs">검색 결과가 없습니다.</div>`;
    } else {
        box.innerHTML = songSearchMatches.map((m, i) => {
            let rightHtml = '';
            if (m.matchedTag) {
                const tagCls = m.matchedType === 'va' ? 'tag-va'
                    : m.matchedType === 'lope' ? 'tag-lope'
                    : 'bg-slate-900/70 text-amber-300 border-amber-500/60';
                const pats = m.hitPatterns.slice(0, 3).join(' · ') + (m.hitPatterns.length > 3 ? ` +${m.hitPatterns.length - 3}` : '');
                rightHtml = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold border ${tagCls}">${escapeHtml(m.matchedTag)}</span><span class="text-[11px] font-mono text-slate-400 whitespace-nowrap">${escapeHtml(pats)}</span>`;
            } else {
                const sub = [m.composer, m.matchedAka ? String(m.matchedAka) : ''].filter(Boolean).join(' · ');
                rightHtml = `${sub ? `<span class="text-[11px] text-slate-400 whitespace-nowrap">${escapeHtml(sub)}</span>` : ''}${m.dlcCode ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">${escapeHtml(m.dlcCode)}</span>` : ''}`;
            }
            return `
            <div class="song-search-item px-5 py-3 cursor-pointer flex items-center justify-between gap-3 border-b border-slate-800/60 last:border-b-0 ${i === songSearchActiveIndex ? 'is-active bg-slate-800/80' : 'hover:bg-slate-800/80'}"
                data-song-id="${escapeHtml(m.id)}" onclick="selectSongFromSearch(this.dataset.songId)">
                <span class="text-white text-sm font-medium truncate">${escapeHtml(m.name)}</span>
                <span class="flex items-center gap-2 flex-none">${rightHtml}</span>
            </div>`;
        }).join('');
        if (songSearchActiveIndex >= 0 && box.children[songSearchActiveIndex]) {
            box.children[songSearchActiveIndex].scrollIntoView({ block: 'nearest' });
        }
    }
    box.classList.remove('hidden');
}

function updateSongSearchActive(box, prevIdx, nextIdx) {
    const items = box.querySelectorAll('.song-search-item');
    if (prevIdx >= 0 && items[prevIdx]) items[prevIdx].classList.remove('is-active');
    if (nextIdx >= 0 && items[nextIdx]) {
        items[nextIdx].classList.add('is-active');
        items[nextIdx].scrollIntoView({ block: 'nearest' });
    }
}

function handleSongSearchKeydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const box = document.getElementById('songSearchResults');
    if (box.classList.contains('hidden') || songSearchMatches.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        const prev = songSearchActiveIndex;
        songSearchActiveIndex = (songSearchActiveIndex + 1) % songSearchMatches.length;
        updateSongSearchActive(box, prev, songSearchActiveIndex);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = songSearchActiveIndex;
        songSearchActiveIndex = (songSearchActiveIndex - 1 + songSearchMatches.length) % songSearchMatches.length;
        updateSongSearchActive(box, prev, songSearchActiveIndex);
    } else if (e.key === 'Enter') {
        e.preventDefault();
        const idx = songSearchActiveIndex >= 0 ? songSearchActiveIndex : 0;
        selectSongFromSearch(songSearchMatches[idx].id);
    } else if (e.key === 'Escape') {
        box.classList.add('hidden');
    }
}

function selectSongFromSearch(id) {
    const data = getSongDataSync(id);
    if (!data.success) return;
    floorWorkVersion++; // 앞서 시작한 화면 분석이 검색 결과를 나중에 덮지 않는다.
    document.getElementById('songSearchResults').classList.add('hidden');
    document.getElementById('songSearchInput').value = data.name;

    document.getElementById('dropZone').style.display = 'none';
    document.getElementById('screenshotContainer').style.display = 'none';
    window.lastProcessedImg = null; lastImageHash = null;

    statusLogs = []; resultList.innerHTML = '';
    const row = createLoadingRow(1);
    resultList.appendChild(row);
    row.matches = null; row.matchIndex = 0;
    updateGeneralRow(row, data, id);
    addShot(null, [row], null);
}

document.addEventListener('click', (e) => {
    const box = document.getElementById('songSearchResults'), input = document.getElementById('songSearchInput');
    if (box && input && !box.contains(e.target) && e.target !== input) box.classList.add('hidden');
});

async function handleRecheck(btn) {
    const r = btn.closest('.track-row'); if (!r || !r.matches) return;
    r.matchIndex = (r.matchIndex + 1) % Math.min(r.matches.length, 10);
    const prevText = btn.textContent;
    btn.disabled = true; btn.textContent = '조회 중…';
    try {
        if (isSoloMode()) {
            const context = floorWorkContext(), request = r.renderRequest = (r.renderRequest || 0) + 1;
            const m = r.matches[r.matchIndex], d = await ensureSongData(m.id);
            if (floorWorkCurrent(context) && r.renderRequest === request) updateGeneralRow(r, d, m.id);
        } else {
            await displayMatch(r, r.matchIndex);
        }
    } finally {
        if (btn.isConnected) { btn.disabled = false; btn.textContent = prevText; }
    }
}

function createLoadingRow() {
    const d = document.createElement('div'); 
    if (currentMode === 'versus') {
        d.className = 'track-row p-4 rounded-2xl flex flex-col items-center opacity-50 glass space-y-3';
        d.innerHTML = `
            <div class="h-6 w-3/4 bg-slate-800 loading-shimmer rounded-lg mb-2"></div>
            <div class="w-full aspect-square rounded-xl bg-slate-800 loading-shimmer"></div>
            <div class="h-8 w-full bg-slate-800 loading-shimmer rounded-md"></div>
            <div class="h-10 w-full bg-slate-800 loading-shimmer rounded-md"></div>
        `;
    } else {
        d.className = 'track-row p-5 rounded-2xl flex items-center justify-between opacity-50 glass';
        d.innerHTML = `<div class="flex items-center space-x-5 w-full"><div class="w-20 h-20 rounded-xl bg-slate-800 loading-shimmer"></div><div class="flex-grow"><div class="h-6 w-3/4 bg-slate-800 mb-3 loading-shimmer rounded-lg"></div><div class="h-4 w-1/2 bg-slate-800 loading-shimmer rounded-md"></div></div><div class="text-right"><div class="h-10 w-24 bg-slate-800 loading-shimmer rounded-xl"></div></div></div>`;
    }
    return d;
}

// 손으로 플레이를 풀거나 밴으로 바꾸면 자동으로 붙은 라운드 번호도 뗀다
function clearRoundIfNotPlayed(r) { if (!r.classList.contains('played') && r.dataset.round) { delete r.dataset.round; renderRoundBadge(r); } }
resultList.addEventListener('click', (e) => { if (currentMode !== 'versus') return; const r = e.target.closest('.track-row'); if (r && !e.target.closest('select') && !e.target.closest('button')) { r.classList.toggle('played'); r.classList.remove('banned'); clearRoundIfNotPlayed(r); } });
// 일망호 표에서는 우클릭이 밴 대신 그 패턴의 메모(자작 태그) 편집
resultList.addEventListener('contextmenu', (e) => { if (!isSoloMode()) return; const cell = e.target.closest('.grid-cell[data-btn]'); if (cell) { e.preventDefault(); openMemoFromCell(cell); } });
resultList.addEventListener('contextmenu', (e) => { if (currentMode !== 'versus') return; const r = e.target.closest('.track-row'); if (r && !e.target.closest('select') && !e.target.closest('button')) { e.preventDefault(); r.classList.toggle('banned'); r.classList.remove('played'); clearRoundIfNotPlayed(r); } });
document.getElementById('screenshotPreview').addEventListener('click', function() { this.classList.toggle('expanded'); });
// 페이지가 매칭 화면과 합쳐져 있어 window.onload를 독점하면 안 된다
window.addEventListener('load', init);

/* 자동 방장 봇(auto-host.js)이 묻는 '지금 치고 있는 곡' — 라운드·결과 화면을 읽어 R뱃지가 찍힌 칸
   (match-screen.js의 applyMatchMarks) 가운데 라운드 번호가 가장 큰 것이다. 대결 화면에는 곡 제목이
   글자로 떠 있지만 읽지 않는다 — 층수 탭이 이미 자켓으로 가려 둔 답이 있고, 층수·태그도 거기에만 있다.
   값은 칸의 '정보 복사'(copyRowInfo)와 같은 자리에서 읽는다. 모르면 null */
VMH.Floor = {
    playingSong() {
        const entry = shotHistory.versus[shotHistory.versus.length - 1];
        if (!entry) return null;
        let best = null;
        for (const r of entry.rows) {
            const n = Number(r.dataset.round);
            if (n && (!best || n > Number(best.dataset.round))) best = r;
        }
        if (!best) return null;
        const lv = circledLevel(best.dataset.level);
        const floorName = best.dataset.floorName || best.querySelector('.floor-value')?.textContent?.trim() || '';
        const tagBox = best.querySelector('.tags-container');
        return {
            round: Number(best.dataset.round),
            title: best.querySelector('h3')?.textContent?.trim() || '',
            pattern: [best.querySelector('.btn-select')?.value, best.querySelector('.diff-select')?.value].filter(Boolean).join(' '),
            floor: (lv ? lv + ' ' : '') + floorName,
            tags: tagBox ? Array.from(tagBox.querySelectorAll('span:not(.memo-tag):not(.my-record-tag)')).map(s => s.textContent.trim()).join(' ') : ''
        };
    }
};

/* 팝업(lib/popup.js)의 '이번 판 곡' 칸 — 버망호 모드의 가장 최근 판(밴픽 5곡)을 가로로 늘어놓는다.
   자켓 · 인게임 난이도(6B SC) · 층수(⑫ 12.3)만 보인다. 밴된 곡은 흐리게.
   카드 DOM이 곧 상태라(보고 있는 스샷이 달라 화면에서 떼어져 있어도) 거기서 그대로 읽는다.
   자켓 주소와 층수 칸 색도 카드에 있는 것을 그대로 쓴다(자켓은 로페봇으로 물러난 뒤의 주소).
   일망호 모드에서는 가장 최근에 읽은 곡의 층수 표만 혼자 띄운다(solo — 매칭 순서는 빠진다). */
// 단축키 '/' 등록 — lib/tabs.js가 층수 탭 내부를 직접 알지 않도록 여기서 등록한다
VMH.Tabs?.registerShortcut?.('/', () => {
    VMH.Tabs.show('floor');
    setMode('general');
    const input = document.getElementById('songSearchInput');
    if (input) { input.focus(); input.select(); }
});

/* 일망호 팝업 표의 태그 칸 줄 수를 재서 1줄(정가운데) / 2줄(좌·우 상하 중앙) / 3줄 이상(드롭캡) 클래스를 붙인다 */
function layoutFloorPopupCells(w) {
    if (!w || w.closed || !w.document?.querySelectorAll) return;
    const cells = w.document.querySelectorAll('.grid .cell.has-tags');
    if (!cells.length) return;
    cells.forEach(c => { c.classList.remove('tags-1', 'tags-3'); c.classList.add('tags-2'); });
    const modes = [];
    cells.forEach(c => {
        if (!c.clientWidth) { modes.push('tags-2'); return; }
        const tagsBox = c.querySelector('.tags');
        const items = tagsBox ? tagsBox.querySelectorAll('.t') : null;
        if (!items || !items.length) { modes.push('tags-1'); return; }
        let lines = 0, lastTop = -Infinity;
        for (const el of items) {
            const top = el.getBoundingClientRect().top;
            if (lines === 0 || Math.abs(top - lastTop) > 4) { lines++; lastTop = top; }
        }
        if (lines === 1 && tagsBox.scrollWidth > tagsBox.clientWidth + 1) modes.push('tags-3');
        else if (lines <= 1) modes.push('tags-1');
        else if (lines === 2) modes.push('tags-2');
        else modes.push('tags-3');
    });
    cells.forEach((c, i) => {
        const m = modes[i];
        if (m !== 'tags-2') { c.classList.remove('tags-2'); c.classList.add(m); }
    });
}

const FLOOR_POPUP_CSS = `
    .songs { flex: 1 1 0; }
    .song-row { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: .5em; }
    .song { min-width: 0; text-align: center; }
    .song.banned { opacity: .3; }
    .song .jacket { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 6px; border: 1px solid #334155; background: #1e293b; }
    .song .jacket.none { display: flex; align-items: center; justify-content: center; color: #64748b; font-size: 1.6rem; font-weight: 900; }
    .song .pat { margin-top: .28em; font-size: .95rem; font-weight: 700; color: #cbd5e1; white-space: nowrap; }
    .song .floor { display: inline-block; margin-top: .2em; font-size: 1.12rem; font-weight: 900; padding: .12em .48em; border-radius: 6px; white-space: nowrap; color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,.35); }
    .song .myrec { margin-top: .2em; font-family: 'Orbitron', system-ui, sans-serif; font-size: .78rem; font-weight: 700; color: #cbd5e1; white-space: nowrap; }
    .song .myrec.is-mc, .grid .cell .myrec.is-mc { color: #7dd3fc; }
    .song .myrec.is-pp, .grid .cell .myrec.is-pp { color: #fde047; }
    .song .song-tags { display: flex; flex-wrap: wrap; justify-content: center; gap: .2em; margin-top: .24em; font-size: .74rem; line-height: 1.3; }
    .t { display: inline-flex; align-items: center; justify-content: center; height: 1.48em; padding: 0 .38em; line-height: 1;
         font-family: 'Wanted Sans Variable', 'Wanted Sans', 'Pretendard Variable', sans-serif; letter-spacing: -0.01em; font-variant-numeric: tabular-nums;
         border-radius: 4px; background: rgba(0,0,0,.35); font-weight: 700; white-space: nowrap; }
    .t.myrec { background: rgba(15,23,42,.88); color: #f8fafc; box-shadow: inset 0 0 0 1px rgba(203,213,225,.55); }
    .t.myrec.is-mc { color: #7dd3fc; box-shadow: inset 0 0 0 1px rgba(186,230,253,.85); }
    .t.myrec.is-pp { color: #fde047; box-shadow: inset 0 0 0 1px rgba(254,240,138,.85); }
    .t.va { background: rgba(140,108,16,.9); color: #fefce8; box-shadow: inset 0 0 0 1px rgba(254,240,138,.45); }
    .t.lope { background: rgba(158,62,54,.9); color: #fff5f4; box-shadow: inset 0 0 0 1px rgba(255,150,138,.45); }
    .t.memo { background: rgba(14,116,144,.92); color: #ffffff; box-shadow: inset 0 0 0 1px rgba(103,232,249,.5); }
    .chart { flex: 1 1 0; align-self: stretch; min-height: 0; display: flex; flex-direction: column; }
    .chart h2 { flex: 0 0 auto; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .grid { flex: 1; min-height: 0; display: grid; grid-template-columns: 2.6em repeat(4, minmax(0, 1fr)); grid-template-rows: auto repeat(4, minmax(0, 1fr)); gap: .25em; }
    .grid > div { display: flex; align-items: center; justify-content: center; border-radius: 5px; overflow: hidden; min-height: 0; }
    .grid .hd { font-size: .85rem; font-weight: 900; min-height: 1.6em; color: #fff; white-space: nowrap; }
    .grid .cell { position: relative; flex-direction: column; align-items: center; justify-content: center; padding: .24rem .38rem; font-weight: 900; color: #fff; }
    .grid .cell-main { display: flex; flex-direction: column; align-items: center; justify-content: center; flex: 0 0 auto; }
    .grid .cell .val { font-size: 1.32rem; line-height: 1.05; white-space: nowrap; text-shadow: 1px 1px 3px rgba(0,0,0,.45); }
    .grid .cell .myrec { margin-top: .14rem; font-family: 'Orbitron', system-ui, sans-serif; font-size: .66rem; font-weight: 700; line-height: 1.15; padding: 1px 5px; border-radius: 4px; background: rgba(0,0,0,.52); color: #f1f5f9; white-space: nowrap; }
    .grid .cell .lv { font-weight: 400; opacity: .85; margin-right: .14em; }
    .grid .cell.has-tags { padding: .28rem .46rem; font-size: .74rem; line-height: 1.32; }
    .grid .cell.has-tags.tags-1 { display: flex; flex-direction: row; align-items: center; justify-content: center; gap: .42rem; }
    .grid .cell.has-tags.tags-1 .cell-main { float: none; margin: 0; align-items: center; }
    .grid .cell.has-tags.tags-1 .tags { display: flex; flex-wrap: nowrap; align-items: center; gap: .22rem; flex: 0 1 auto; min-width: 0; }
    .grid .cell.has-tags.tags-1 .t { margin: 0; }
    .grid .cell.has-tags.tags-2 { display: flex; flex-direction: row; align-items: center; justify-content: flex-start; gap: .42rem; }
    .grid .cell.has-tags.tags-2 .cell-main { float: none; margin: 0; align-items: flex-start; }
    .grid .cell.has-tags.tags-2 .tags { display: flex; flex-wrap: wrap; align-items: center; align-content: center; gap: .2rem .22rem; flex: 1 1 auto; min-width: 0; }
    .grid .cell.has-tags.tags-2 .t { margin: 0; }
    .grid .cell.has-tags.tags-3 { display: block; text-align: left; padding: .22rem .4rem .18rem; line-height: 1.24; }
    .grid .cell.has-tags.tags-3 .cell-main { float: left; margin: 0 .4rem .1rem 0; align-items: flex-start; }
    .grid .cell.has-tags.tags-3 .tags { display: inline; }
    .grid .cell.has-tags.tags-3 .t { display: inline-flex; margin: 0 .2rem .14rem 0; vertical-align: top; }
    .chart h2 .bpm { margin-left: .6em; color: #22d3ee; letter-spacing: 0; }
    .grid .cell.none { background: #131822; color: #4b5563; font-size: .8rem; }
    .grid .cell.nofloor { background: #262e3c; color: #9ca3af; }
    .grid .cell.nofloor .val { font-size: .85rem; text-shadow: none; }
    :root[data-theme="light"] .song .jacket { border-color: #cbd5e1; background: #e2e8f0; }
    :root[data-theme="light"] .song .jacket.none { color: #64748b; }
    :root[data-theme="light"] .song .pat { color: #334155; }
    :root[data-theme="light"] .song .t.myrec { background: #e2e8f0; color: #0f172a; box-shadow: inset 0 0 0 1px #94a3b8; }
    :root[data-theme="light"] .song .t.myrec.is-mc { background: #e0f2fe; color: #0369a1; box-shadow: inset 0 0 0 1px #38bdf8; }
    :root[data-theme="light"] .song .t.myrec.is-pp { background: #fef9c3; color: #854d0e; box-shadow: inset 0 0 0 1px #eab308; }
    :root[data-theme="light"] .song .t.va { background: #fef3c7; color: #854d0e; box-shadow: inset 0 0 0 1px #f59e0b; }
    :root[data-theme="light"] .song .t.lope { background: #fee2e2; color: #991b1b; box-shadow: inset 0 0 0 1px #f87171; }
    :root[data-theme="light"] .song .t.memo { background: #0e7490; color: #ffffff; box-shadow: inset 0 0 0 1px #06b6d4; }
    :root[data-theme="light"] .chart h2 .bpm { color: #1d4ed8; }
    :root[data-theme="light"] .grid .cell .val { text-shadow: 0 1px 2px rgba(0,0,0,.25); }
    :root[data-theme="light"] .grid .cell.none { background: #e2e8f0; color: #94a3b8; }
    :root[data-theme="light"] .grid .cell.nofloor { background: #dde6f3; color: #475b75; }
    :root[data-theme="light"] .grid .cell.nofloor .val { text-shadow: none; }
    :root[data-theme="light"] .grid .cell.nofloor .myrec { background: rgba(15,23,42,.08); color: #334155; }
    :root[data-theme="light"] .grid .cell.nofloor .myrec.is-mc { color: #0369a1; }
    :root[data-theme="light"] .grid .cell.nofloor .myrec.is-pp { color: #a16207; }
`;

VMH.Popup.addSection('songs', () => {
    if (isSoloMode()) return popupGeneralChart();
    const entry = shotHistory.versus[shotHistory.versus.length - 1];
    const rows = entry ? entry.rows.filter(r => r.getAttribute('data-title-id')) : [];
    if (!rows.length) return '';
    return `<div class="sec songs"><h2>이번 판 곡</h2><div class="song-row">${rows.map(r => {
        const tId = r.getAttribute('data-title-id');
        const btn = r.querySelector('.btn-select')?.value || '', diff = r.querySelector('.diff-select')?.value || '';
        const bg = r.querySelector('.floor-area')?.style.backgroundColor || 'rgba(71, 85, 105, 0.85)';
        const src = r.querySelector('.aspect-square img')?.src;
        const jacket = src ? `<img class="jacket" src="${escapeHtml(src)}" alt="">` : '<div class="jacket none">?</div>';
        const tagHtml = renderPatternTags(tId, btn, diff, { preset: 'popup', includeMemo: false, includeLope: false, wrapClass: 'song-tags' });
        return `<div class="song${r.classList.contains('banned') ? ' banned' : ''}">${jacket}`
             + `<div class="pat">${escapeHtml(`${btn} ${diff}`)}</div>`
             + `<span class="floor" style="background:${bg}">${circledLevel(r.dataset.level)} ${escapeHtml(r.dataset.floorName || '')}</span>`
             + tagHtml + `</div>`;
    }).join('')}</div></div>`;
}, { solo: () => isSoloMode(), css: FLOOR_POPUP_CSS, onRender: layoutFloorPopupCells });

/* 일망호·프리스타일 표(4B~8B × NM~SC) — 칸마다 왼쪽 위에 레벨+층수, 옆→아래로 태그 목록. 색은 본 화면의 표와 같다. 자켓은 뺀다.
   태그는 공용 렌더러(renderPatternTags)로 내 기록 → 내 메모 → V-ARCHIVE → 로페봇 순으로 그린다 */
function popupGeneralChart() {
    const list = shotHistory[currentMode] || shotHistory.general;
    const entry = list[list.length - 1];
    const tId = entry?.rows.find(r => r.getAttribute('data-title-id'))?.getAttribute('data-title-id');
    const data = tId ? getSongDataSync(tId) : null;
    if (!data?.success) return `<div class="sec chart"><h2>층수 표</h2><p class="empty">${tId ? '이 곡은 층수 정보가 없습니다' : '방장이 곡을 고르면 여기에 층수 표가 뜹니다'}</p></div>`;
    const btns = ['4B', '5B', '6B', '8B'], diffs = ['NM', 'HD', 'MX', 'SC'];
    let grid = '<div></div>' + diffs.map(d => `<div class="hd" style="background:${DIFF_HEX[d]}">${d}</div>`).join('');
    btns.forEach(btn => {
        grid += `<div class="hd" style="background:${BTN_HEX[btn]}">${btn}</div>`;
        diffs.forEach(diff => {
            const p = data.patterns?.[btn]?.[diff];
            if (!p) { grid += '<div class="cell none">—</div>'; return; }
            const fV = p.floor ?? '-';
            const tags = renderPatternTags(tId, btn, diff, { preset: 'popup', wrapClass: 'tags' });
            const cls = tags ? ' has-tags' : '';
            if (fV === '-' || fV === null) {
                grid += `<div class="cell nofloor${cls}"><div class="cell-main"><div class="val"><span class="lv">${circledLevel(p.level)}</span>NO FLOOR</div></div>${tags}</div>`;
                return;
            }
            grid += `<div class="cell${cls}" style="background:${getDifficultyBgColor(p.level, diff, fV)}"><div class="cell-main"><div class="val"><span class="lv">${circledLevel(p.level)}</span>${escapeHtml(patternFloorName(p))}</div></div>${tags}</div>`;
        });
    });
    const bpm = songTagsDatabase[String(tId)]?.bpm?.text;
    return `<div class="sec chart"><h2>${escapeHtml(data.name)}${bpm ? `<span class="bpm">BPM ${escapeHtml(bpm)}</span>` : ''}</h2><div class="grid">${grid}</div></div>`;
}
