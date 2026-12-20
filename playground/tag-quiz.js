/* 놀이터 서브 2: SC 태그 채보 맞추기 (VMH.Playground.TagQuiz).
   V-ARCHIVE + 로페봇 합산 태그 3개 이상인 SC 채보 5지선다 퀴즈 및 결과 이미지 내보내기. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const ALL_BUTTONS = ['4B', '5B', '6B', '8B'];
    const MIN_QUIZ_TAGS = 3;
    const QUIZ_CHOICE_COUNT = 5;
    const FALLBACK_VA_LABELS = {
        'random:half': '하랜 추천', 'random:random': '랜덤 추천', 'random:max': '맥랜 추천',
        'svam:accelFast': '급가속', 'svam:accel': '가속', 'svam:variable': '변속', 'svam:decel': '감속', 'svam:decelFast': '급감속',
        'assist:max': '보조키 자주', 'assist:half': '보조키 약간', 'based:six': '6B위주', 'individual:individual': '개인차'
    };

    const esc = s => (global.VMH.escapeHtml ? global.VMH.escapeHtml(s) : String(s ?? ''));

    function shuffleArray(arr, rng = Math.random) {
        const out = arr.slice();
        for (let i = out.length - 1; i > 0; i--) {
            const j = Math.floor(rng() * (i + 1));
            const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
        }
        return out;
    }

    function extractCombinedScTags(song, btn, tagEntry) {
        const p = song?.patterns?.[btn]?.SC;
        if (!p) return [];
        const SongDB = global.VMH.SongDB;
        const id = song.title;
        let vaTags;
        if (SongDB && SongDB.songs[parseInt(id, 10)] === song) {
            vaTags = SongDB.getVarchiveTags(id, btn, 'SC');
        } else {
            const labels = SongDB?.VA_TAG_LABELS || FALLBACK_VA_LABELS;
            vaTags = [];
            (Array.isArray(p.tags) ? p.tags : []).forEach(t => {
                if (!t || !t.tagGroup || !t.tagCode) return;
                const label = labels[`${t.tagGroup}:${t.tagCode}`];
                if (label && !vaTags.includes(label)) vaTags.push(label);
            });
            if (p.standard && !vaTags.includes('기준곡')) vaTags.push('기준곡');
        }

        let lopeTags;
        if (SongDB && SongDB.tags[String(id)] === tagEntry) {
            lopeTags = SongDB.getLopeTags(id, btn, 'SC', vaTags);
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

    function buildTagQuizPool(buttons, songDb = global.VMH.SongDB?.songs, tagDb = global.VMH.SongDB?.tags, minTags = MIN_QUIZ_TAGS) {
        const btnSet = new Set((buttons || ALL_BUTTONS).filter(b => ALL_BUTTONS.includes(b)));
        const eligible = [], allSc = [];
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
                    fromLope: !!song.fromLope,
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

    function buildQuizQuestion(answer, allScPool, rng = Math.random) {
        const ansTags = new Set((answer.tags || []).map(t => t.text));
        const noMultiAnswer = c => {
            if (c.id === answer.id) return false;
            let overlap = 0;
            for (const t of (c.tags || [])) if (ansTags.has(t.text) && ++overlap >= 2) return false;
            return true;
        };
        const safePool = allScPool.filter(noMultiAnswer);
        const sameBtn = safePool.filter(c => c.button === answer.button);
        const nearLevel = shuffleArray(sameBtn.filter(c => Math.abs(c.level - answer.level) <= 3), rng);
        const otherLevel = shuffleArray(sameBtn.filter(c => Math.abs(c.level - answer.level) > 3), rng);
        const otherBtn = shuffleArray(safePool.filter(c => c.button !== answer.button), rng);

        const picked = [answer];
        const usedSongIds = new Set([answer.id]);
        for (const cand of [...nearLevel, ...otherLevel, ...otherBtn]) {
            if (picked.length >= QUIZ_CHOICE_COUNT) break;
            if (usedSongIds.has(cand.id)) continue;
            usedSongIds.add(cand.id);
            picked.push(cand);
        }
        return { answer, choices: shuffleArray(picked, rng) };
    }

    async function exportResultImage(mode, quizState, shared) {
        const { history, correctCount, maxStreak } = quizState;
        if (!history || !history.length) return '';
        const theme = shared.exportTheme();
        const pct = ((correctCount / history.length) * 100).toFixed(1);
        const btnColors = global.VMH.SongDB.BTN_HEX;
        const shown = history.slice(-20);

        const sheet = shared.createExportSheet(theme);
        sheet.innerHTML = `
            <div style="background:${theme.cardBg};border:1px solid ${theme.border};border-radius:16px;padding:18px 20px;display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                <div>
                    <div style="font-size:12px;color:${theme.textSub};font-weight:700;">최종 성적</div>
                    <div style="font-family:'Orbitron',monospace;font-size:34px;font-weight:900;color:${theme.accent};line-height:1.15;">${correctCount} / ${history.length}</div>
                </div>
                <div style="display:flex;gap:18px;text-align:right;">
                    <div>
                        <div style="font-size:11px;color:${theme.textSub};">정답률</div>
                        <div style="font-family:'Orbitron',monospace;font-size:22px;font-weight:800;">${pct}%</div>
                    </div>
                    <div>
                        <div style="font-size:11px;color:${theme.textSub};">최대 연승</div>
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
                    return `<div style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:10px;background:${theme.cardBg};border:1px solid ${theme.border};font-size:12px;">
                        <span style="width:18px;text-align:center;font-weight:900;color:${markColor};">${mark}</span>
                        <span style="padding:2px 7px;border-radius:6px;background:${bCol};color:#fff;font-size:10px;font-weight:800;">${esc(h.answer.button)} SC${h.answer.level ? ' ' + h.answer.level : ''}</span>
                        <div style="flex:1;min-width:0;">
                            <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${idx + 1}. ${esc(h.answer.name)}${!h.correct && h.picked ? ` <span style="color:#f87171;font-weight:500;">(선택: ${esc(h.picked.name)})</span>` : ''}</div>
                            <div style="font-size:11px;color:${theme.textSub};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(tagStr)}</div>
                        </div>
                    </div>`;
                }).join('')}
            </div>
        `;
        return shared.exportSheet(sheet, {
            mode,
            isLight: theme.light,
            filenamePrefix: '놀이터_태그퀴즈',
            dj: `${correctCount}of${history.length}`,
            maxTallFor2x: 1800
        });
    }

    function init(shared) {
        const btnGroup = document.getElementById('pg-quiz-buttons');
        const poolInfoEl = document.getElementById('pg-quiz-pool-info');
        const startBtn = document.getElementById('pg-quiz-start');
        const statusEl = document.getElementById('pg-quiz-status');
        const stageEl = document.getElementById('pg-quiz-stage');
        if (!btnGroup || !stageEl) return { refreshPool() {} };

        const SongDB = global.VMH.SongDB;
        const state = {
            buttons: new Set(ALL_BUTTONS),
            totalCount: 10,
            queue: [], allSc: [], index: 0,
            current: null, answered: false, hintShown: false,
            lastPickedKey: null, lastCorrect: false,
            correctCount: 0, streak: 0, maxStreak: 0,
            history: [], finished: false
        };

        shared.bindJacketFallback(stageEl);

        const setQStatus = msg => { if (statusEl) statusEl.textContent = msg || ''; };
        const selectedButtons = () => ALL_BUTTONS.filter(b => state.buttons.has(b));

        function refreshPool() {
            if (!SongDB?.isSongsReady() || !SongDB?.isTagsReady()) {
                if (poolInfoEl) poolInfoEl.textContent = '곡·태그 DB 불러오는 중…';
                return null;
            }
            const pool = buildTagQuizPool(selectedButtons());
            if (poolInfoEl) poolInfoEl.textContent = '';
            return pool;
        }

        SongDB?.onChange(kind => {
            if (kind === 'songs' || kind === 'tags') refreshPool();
        });

        async function handleExport(mode) {
            try {
                setQStatus('결과 이미지를 생성하는 중…');
                setQStatus(await exportResultImage(mode, {
                    history: state.history,
                    correctCount: state.correctCount,
                    maxStreak: state.maxStreak
                }, shared));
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
            state.finished = true;
            const total = state.history.length;
            const pct = total ? ((state.correctCount / total) * 100).toFixed(1) : '0.0';
            const bCols = SongDB.BTN_HEX;
            stageEl.innerHTML = `
                <div class="pg-quiz-card">
                    <div class="pg-quiz-summary-head">
                        <div>
                            <span class="pg-rank-badge">${esc(selectedButtons().join(' · '))} SC 결과</span>
                            <div class="pg-quiz-score-big pg-mono" style="margin-top:8px;">${state.correctCount} / ${total}</div>
                            <p class="pg-song-meta" style="margin-top:4px;">정답률 <b class="pg-mono">${pct}%</b> · 최대 연승 <b class="pg-mono">${state.maxStreak}</b></p>
                        </div>
                        <div class="pg-hero-actions">
                            <button type="button" class="primary pg-q-restart">다시 풀기</button>
                            <button type="button" class="secondary pg-q-export-copy">📋 이미지 복사</button>
                            <button type="button" class="secondary pg-q-export-save">📷 이미지 저장</button>
                        </div>
                    </div>
                    <div class="pg-quiz-history">
                        ${state.history.map((h, i) => {
                            const bCol = bCols[h.answer.button] || '#3b82f6';
                            const tagsText = h.answer.tags.map(t => '#' + t.text).join(' ');
                            return `<div class="pg-quiz-hist-row">
                                <span class="pg-quiz-hist-mark ${h.correct ? 'ok' : 'no'}">${h.correct ? 'O' : 'X'}</span>
                                <span class="pg-badge-btn" style="background:${bCol};font-size:10px;padding:2px 7px;">${esc(h.answer.button)} SC${h.answer.level ? ' ' + h.answer.level : ''}</span>
                                <div class="pg-quiz-hist-main">
                                    <div class="pg-quiz-hist-title">${i + 1}. ${esc(h.answer.name)}${!h.correct && h.picked ? ` <span style="color:#f87171;font-weight:500;">(선택: ${esc(h.picked.name)})</span>` : ''}</div>
                                    <div class="pg-quiz-hist-tags">${esc(tagsText)}</div>
                                </div>
                            </div>`;
                        }).join('')}
                    </div>
                </div>
            `;
            stageEl.querySelector('.pg-q-restart')?.addEventListener('click', startQuiz);
            stageEl.querySelector('.pg-q-export-copy')?.addEventListener('click', () => handleExport('copy'));
            stageEl.querySelector('.pg-q-export-save')?.addEventListener('click', () => handleExport('download'));
        }

        function renderQuestion() {
            const q = state.current;
            if (!q) { renderSummary(); return; }
            const ans = q.answer;
            const bCol = SongDB.BTN_HEX[ans.button] || '#3b82f6';
            const totalLabel = state.totalCount > 0 ? `${state.index + 1} / ${state.totalCount}` : `Q ${state.index + 1} (무한)`;
            const isLast = state.totalCount > 0 && (state.index + 1) >= state.totalCount;

            stageEl.innerHTML = `
                <div class="pg-quiz-card">
                    <div class="pg-quiz-meta">
                        <span class="pg-quiz-progress pg-mono">${esc(totalLabel)}</span>
                        <div class="pg-quiz-stats">
                            <span>정답 <b class="pg-mono">${state.correctCount}</b></span>
                            <span>연승 <b class="pg-mono">${state.streak}</b></span>
                            ${state.totalCount === 0 && state.history.length > 0 ? '<button type="button" class="secondary pg-q-finish-now" style="padding:3px 9px;font-size:11px;">결과 보기</button>' : ''}
                        </div>
                    </div>
                    <div class="pg-quiz-prompt">
                        <div class="pg-quiz-badges">
                            <span class="pg-badge-btn" style="background:${bCol};">${esc(ans.button)}</span>
                            <span class="pg-badge-sc">SC</span>
                            ${state.hintShown
                                ? `<span class="pg-badge-hint">SC ${ans.level || '?'}${ans.floorName ? ' · ' + esc(ans.floorName) + '층' : ''}</span>`
                                : '<button type="button" class="secondary pg-q-hint" style="padding:3px 9px;font-size:11px;">레벨 힌트</button>'}
                        </div>
                        <div class="pg-quiz-tags">
                            ${ans.tags.map(t => `<span class="pg-qtag ${t.source === 'va' ? 'va' : 'lope'}">#${esc(t.text)}</span>`).join('')}
                        </div>
                    </div>
                    <div class="pg-choices">
                        ${q.choices.map((c, idx) => {
                            let cls = 'pg-choice';
                            if (state.answered) {
                                if (c.key === ans.key) cls += ' is-correct';
                                else if (state.lastPickedKey === c.key) cls += ' is-wrong';
                                else cls += ' is-dim';
                            }
                            const sub = state.answered
                                ? `${c.button} SC ${c.level || '?'}${c.floorName ? ' · ' + c.floorName + '층' : ''}${c.dlc ? ' · ' + c.dlc : ''}`
                                : `${c.button} SC${c.dlc ? ' · ' + c.dlc : ''}`;
                            return `<button type="button" class="${cls}" data-choice-idx="${idx}" ${state.answered ? 'disabled' : ''}>
                                <span class="pg-choice-num pg-mono">${idx + 1}</span>
                                <img class="pg-choice-img" src="${esc(SongDB.jacketUrl(c.id, c.fromLope))}" data-pg-song-id="${esc(c.id)}" alt="" />
                                <div class="pg-choice-body">
                                    <div class="pg-choice-name">${esc(c.name)}</div>
                                    <div class="pg-choice-sub">${esc(sub)}</div>
                                </div>
                            </button>`;
                        }).join('')}
                    </div>
                    <div class="pg-quiz-foot">
                        <span class="pg-quiz-feedback ${state.answered ? (state.lastCorrect ? 'ok' : 'no') : ''}">
                            ${state.answered
                                ? (state.lastCorrect ? '정답입니다!' : `오답! 정답은 「${esc(ans.name)}」 (${esc(ans.button)} SC ${ans.level || '?'})`)
                                : ''}
                        </span>
                        <div class="pg-hero-actions" style="margin-top:0;">
                            ${state.answered ? `<button type="button" class="primary pg-q-next">${isLast ? '결과 보기' : '다음 문제 →'}</button>` : ''}
                        </div>
                    </div>
                </div>
            `;

            stageEl.querySelector('.pg-q-hint')?.addEventListener('click', () => { state.hintShown = true; renderQuestion(); });
            stageEl.querySelector('.pg-q-finish-now')?.addEventListener('click', renderSummary);
            stageEl.querySelectorAll('.pg-choice').forEach(btn => {
                btn.addEventListener('click', () => answerChoice(parseInt(btn.dataset.choiceIdx, 10)));
            });
            stageEl.querySelector('.pg-q-next')?.addEventListener('click', nextQuestion);
        }

        function answerChoice(idx) {
            if (state.answered || !state.current) return;
            const picked = state.current.choices[idx];
            if (!picked) return;
            const correct = picked.key === state.current.answer.key;
            state.answered = true; state.hintShown = true;
            state.lastPickedKey = picked.key; state.lastCorrect = correct;
            if (correct) {
                state.correctCount++; state.streak++;
                if (state.streak > state.maxStreak) state.maxStreak = state.streak;
            } else {
                state.streak = 0;
            }
            state.history.push({ answer: state.current.answer, picked, correct });
            renderQuestion();
        }

        function nextQuestion() {
            if (state.totalCount > 0 && (state.index + 1) >= state.totalCount) { renderSummary(); return; }
            state.index++;
            if (state.index >= state.queue.length) {
                if (state.totalCount === 0) { state.queue = shuffleArray(state.queue); state.index = 0; }
                else { renderSummary(); return; }
            }
            state.answered = false; state.hintShown = false; state.lastPickedKey = null;
            state.current = buildQuizQuestion(state.queue[state.index], state.allSc);
            renderQuestion();
        }

        function startQuiz() {
            setQStatus('');
            const pool = refreshPool();
            if (!pool) { setQStatus('곡·태그 DB를 아직 불러오는 중입니다. 잠시 후 다시 눌러주세요.'); return; }
            if (pool.eligible.length < 1 || pool.allSc.length < QUIZ_CHOICE_COUNT) {
                setQStatus('선택한 버튼에서 출제할 수 있는 SC 채보(태그 3개 이상)가 부족합니다.');
                return;
            }
            const checkedRadio = document.querySelector('input[name="pg-qcount"]:checked');
            const selectedCount = checkedRadio ? (parseInt(checkedRadio.value, 10) || 0) : state.totalCount;
            const shuffled = shuffleArray(pool.eligible);
            Object.assign(state, {
                queue: shuffled, allSc: pool.allSc, index: 0,
                answered: false, hintShown: false, lastPickedKey: null,
                correctCount: 0, streak: 0, maxStreak: 0, history: [], finished: false,
                totalCount: selectedCount > 0 ? Math.min(selectedCount, shuffled.length) : 0,
                current: buildQuizQuestion(shuffled[0], pool.allSc)
            });
            renderQuestion();
        }

        btnGroup.querySelectorAll('[data-qbtn]').forEach(btn => {
            btn.addEventListener('click', () => {
                const code = btn.dataset.qbtn;
                if (state.buttons.has(code)) {
                    if (state.buttons.size <= 1) return;
                    state.buttons.delete(code);
                    btn.classList.remove('active');
                    btn.setAttribute('aria-pressed', 'false');
                } else {
                    state.buttons.add(code);
                    btn.classList.add('active');
                    btn.setAttribute('aria-pressed', 'true');
                }
                refreshPool();
            });
        });

        document.querySelectorAll('input[name="pg-qcount"]').forEach(radio => {
            radio.addEventListener('change', () => { if (radio.checked) state.totalCount = parseInt(radio.value, 10) || 0; });
        });
        startBtn.addEventListener('click', startQuiz);

        document.addEventListener('keydown', e => {
            if (global.VMH.Tabs?.active !== 'playground' || shared.getActiveMode() !== 'tagquiz') return;
            if (state.finished || !state.current) return;
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if (!state.answered && e.key >= '1' && e.key <= '5') {
                e.preventDefault(); answerChoice(parseInt(e.key, 10) - 1);
            } else if (state.answered && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault(); nextQuestion();
            }
        });

        renderEmptyStage();
        refreshPool();
        return { refreshPool };
    }

    global.VMH.Playground.TagQuiz = { buildTagQuizPool, buildQuizQuestion, init };
})(typeof window !== 'undefined' ? window : globalThis);
