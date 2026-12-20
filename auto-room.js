/* 게임 화면 자동 인식 조정자 — CaptureHub 프레임을 받아 VMH.RoomTracker로 해석하고
   VMH.Match.Store(또는 테스트 전역)에 입·퇴장·대진 기록 및 상태 UI·알림·의심 장면을 연결한다. */
(function () {
    'use strict';

    const Hub = window.VMH.CaptureHub;
    const Room = window.VMH.Room;
    const TrackerMod = window.VMH.RoomTracker;
    const escapeHtml = window.VMH.escapeHtml || (s => String(s));

    const { MATCH_CLEAR_TICKS } = TrackerMod.constants;
    const LOBBY_TAB_TICKS = 2;
    const NOTIFY_AWAY_TICKS = 20;
    const ACTIVITY_MAX = 12;

    const $ = id => document.getElementById(id);

    function getStore() {
        return window.VMH.Match && window.VMH.Match.Store;
    }

    // 실 앱에서는 VMH.Match.Store를 쓰고, 단독 단위 테스트에서는 전역 목을 폴백한다.
    function makeRoomDeps() {
        return {
            Room,
            getRoom() {
                const s = getStore();
                return s ? s.room : window.room;
            },
            pushUndo() {
                const s = getStore();
                if (s) s.pushUndo();
                else if (typeof window.pushUndo === 'function') window.pushUndo();
            },
            popUndo() {
                const s = getStore();
                if (s) return s.popUndo();
                if (Array.isArray(window.undoStack) && window.undoStack.length) {
                    window.room = window.undoStack.pop();
                    return true;
                }
                return false;
            },
            addPlayer(id, opts) {
                const s = getStore();
                if (s) return s.addPlayer(id, opts).ok;
                return typeof window.addPlayer === 'function' ? window.addPlayer(id, opts) : false;
            },
            removePlayer(nick, opts) {
                const s = getStore();
                if (s) return s.removePlayer(nick, opts);
                const r = window.room;
                r.players = r.players.filter(x => x.nickname !== nick);
                if (Array.isArray(window.selected)) window.selected = window.selected.filter(x => x !== nick);
                r.eventLog.push({ type: 'leave', round: r.round, nickname: nick });
                return true;
            },
            mergePlayerIds(keep, drop, live) {
                const s = getStore();
                if (s) { s.mergePlayerIds(keep, drop, live); return; }
                const r = window.room;
                const p = r.players.find(x => x.nickname === live);
                const other = live === keep ? drop : keep;
                const hist = r.playerHistory[other] || { matchCount: 0, chooserCount: 0, waitSum: 0 };
                if (p) {
                    const sinceJoin = p.matchCount || 0;
                    p.matchCount = (p.matchCount || 0) + (hist.matchCount || 0);
                    p.chooserCount = (p.chooserCount || 0) + (hist.chooserCount || 0);
                    p.waitSum = (p.waitSum || 0) + (hist.waitSum || 0);
                    if (live === drop && !sinceJoin) p.rejoined = true;
                    const iKeep = r.seen.indexOf(keep), iDrop = r.seen.indexOf(drop);
                    if (iKeep >= 0 || iDrop >= 0) p.joinOrder = Math.min(...[iKeep, iDrop].filter(i => i >= 0));
                    p.nickname = keep;
                    r.playerHistory[keep] = { matchCount: p.matchCount, chooserCount: p.chooserCount, waitSum: p.waitSum };
                }
                delete r.playerHistory[drop];
                r.seen = r.seen.filter(x => x !== drop);
                if (!r.seen.includes(keep)) r.seen.push(keep);
                const ren = x => x === drop ? keep : x;
                for (const ev of r.eventLog) {
                    if (ev.nickname !== undefined) ev.nickname = ren(ev.nickname);
                    if (ev.chooser !== undefined) ev.chooser = ren(ev.chooser);
                    if (ev.opponent !== undefined) ev.opponent = ren(ev.opponent);
                }
                if (Array.isArray(window.selected)) window.selected = [...new Set(window.selected.map(ren))];
                if (r.botId === drop) r.botId = keep;
            },
            recordMatch(c, o) {
                const s = getStore();
                if (s) return s.recordMatch(c, o);
                return typeof window.recordMatch === 'function' ? window.recordMatch(c, o) : false;
            },
            calculateScore(p) {
                const s = getStore();
                if (s) return s.calculateScore(p);
                return typeof window.calculateScore === 'function' ? window.calculateScore(p) : { score: 0 };
            },
            updateAverageWaitersStat() {
                if (!getStore() && typeof window.updateAverageWaitersStat === 'function') {
                    window.updateAverageWaitersStat();
                }
            },
            refreshUI() {
                if (window.VMH.Match?.UI) window.VMH.Match.UI.refresh();
                else if (typeof window.refreshUI === 'function') window.refreshUI();
            },
            log
        };
    }

    const tracker = TrackerMod.create(makeRoomDeps());
    const state = tracker.state;

    const areaNote = () => Hub.areaNote();

    function setStatus(text, tone) {
        const el = $('auto-status');
        if (!el) return;
        el.textContent = text;
        el.className = 'auto-status ' + (tone || 'idle');
    }

    function log(text, tone) {
        state.activity.unshift({ text, tone, at: new Date() });
        if (state.activity.length > ACTIVITY_MAX) state.activity.length = ACTIVITY_MAX;
        const el = $('auto-activity');
        if (!el) return;
        el.innerHTML = state.activity.map(a =>
            `<div class="auto-act ${a.tone || ''}"><span class="auto-act-time">${a.at.toLocaleTimeString('ko-KR')}</span>${escapeHtml(a.text)}</div>`
        ).join('');
        const count = $('auto-log-count');
        if (count) count.textContent = state.activity.length ? ' (' + state.activity.length + ')' : '';
    }

    function saveSuspects(list, frame, W, H) {
        const I = window.VMH.Incidents;
        if (!I) return;
        const b = tracker.book();
        for (const s of list) {
            log('의심 장면 저장 — ' + s.note, 'warn');
            I.record(
                s.kind, s.note, frame, W, H,
                (s.ids || []).filter(id => b[id]).map(id => ({ id, dataUrl: b[id].thumb })),
                s.kind === 'bounce' ? s.ids : [],
                s.diagnostic
            );
        }
    }

    /* ── 프레임 한 장 ───────────────── */
    function onFrame(frame, W, H, info) {
        if (window.VMH.AutoHost && window.VMH.AutoHost.busy()) return;
        if (info && info.stale) {
            state.rosterKey = null; state.rosterCount = 0;
            tracker.leavePairScreen();
            tracker.resetDelays();
            if (window.VMH.Incidents) window.VMH.Incidents.forget();
            setStatus('● 화면이 멈춰 있습니다 (' + Math.round(info.age / 1000) + '초) — 게임 창을 앞으로 가져오면 다시 읽습니다', 'warn');
            return;
        }
        const curRoom = getStore() ? getStore().room : window.room;
        if (Room.isLobbyScreen(frame, W, H)) {
            tracker.leavePairScreen();
            if (++state.lobbyStreak >= LOBBY_TAB_TICKS) {
                window.VMH.Tabs.follow('match');
                if (state.awayStreak >= NOTIFY_AWAY_TICKS) {
                    if (window.VMH.Notify.lobbyBack()) log('로비로 돌아옴 — 알림', 'hit');
                    state.backPending = true;
                }
                state.awayStreak = 0;
            }
            if (state.matchLocked && ++state.lobbyCount >= MATCH_CLEAR_TICKS) state.matchLocked = false;

            if (window.VMH.Incidents) window.VMH.Incidents.remember(frame, W, H);
            const r = tracker.syncRoster(Room.readLobby(frame, W, H));
            if (r.pending) return;
            if (r.changed && r.left.length && window.VMH.Incidents && window.VMH.Incidents.noteLeave) {
                window.VMH.Incidents.noteLeave(r.left, frame, W, H);
            }
            if (r.suspects && r.suspects.length) saveSuspects(r.suspects, frame, W, H);
            if (r.changed) {
                const bits = [];
                if (r.joined.length) bits.push('입장 ' + r.joined.length + '명');
                if (r.left.length) bits.push('퇴장 ' + r.left.length + '명');
                log(bits.join(' · '), 'hit');
            }
            const note = (r.unreadable ? ` (기본 명패 ${r.unreadable}칸은 구분 불가)` : '')
                       + (r.waiting ? ` · 입·퇴장 확인 중 ${r.waiting}명` : '');
            setStatus('● 로비 인식 중 — ' + curRoom.players.filter(p => p.auto).length + '명' + note + areaNote(), 'live');
            const back = state.backPending;
            state.backPending = false;
            if (window.VMH.AutoHost) window.VMH.AutoHost.onLobby(frame, W, H, back, r.waiting || 0);
            return;
        }
        state.rosterKey = null; state.rosterCount = 0;
        state.lobbyCount = 0; state.lobbyStreak = 0; state.awayStreak++;
        if (window.VMH.Incidents) window.VMH.Incidents.forget();
        tracker.resetDelays();

        const kind = Room.isResultScreen(frame, W, H) ? 'result' : Room.isRoundScreen(frame, W, H) ? 'round' : null;
        if (!kind) {
            tracker.leavePairScreen();
            setStatus('● 자동 인식 중 — ' + (state.matchLocked ? '대결 진행 중' : '로비/라운드/결과 화면 대기') + areaNote(), 'live');
            if (window.VMH.AutoHost) window.VMH.AutoHost.onScreen(frame, W, H, null);
            return;
        }

        const label = kind === 'round' ? '라운드 화면' : '결과 화면';
        const r = tracker.syncPair(kind === 'round' ? Room.readRound(frame, W, H) : Room.readResult(frame, W, H));
        if (r.recorded) {
            log('매치 기록 — 라운드 ' + curRoom.round + ' (' + label + ')', 'hit');
            setStatus('● 매치 기록됨 (라운드 ' + curRoom.round + ')', 'hit');
        } else if (r.already) {
            setStatus('● ' + label + ' — 이번 판은 기록됨 (라운드 ' + curRoom.round + ')' + areaNote(), 'live');
        } else if (r.failed && !state.pairFailed) {
            state.pairFailed = true;
            log(label + '을 읽었지만 누구인지 못 가렸습니다', 'warn');
            setStatus('● ' + label + ' — 대상을 못 가림', 'warn');
        }
        if (window.VMH.AutoHost) window.VMH.AutoHost.onScreen(frame, W, H, kind);
    }

    function applyLock(on) {
        document.body.classList.toggle('sharing', on);
        ['nickname-input', 'add-btn'].forEach(id => { const el = $(id); if (el) el.disabled = on; });
    }

    let wasReceiving = false;
    function onHubChange() {
        const running = Hub.isRunning(), on = Hub.receiving('room');
        applyLock(on);
        if (!running) window.VMH.Tabs.forgetScene();
        if (!on) {
            state.rosterKey = null; state.rosterCount = 0;
            state.lobbyCount = 0; state.lobbyStreak = 0; state.awayStreak = 0; state.backPending = false;
            tracker.leavePairScreen();
            tracker.resetDelays();
            if (window.VMH.Incidents) window.VMH.Incidents.forget();
            setStatus(running ? '화면 공유를 층수 측정기에만 주는 중 — 옵션 탭에서 바꿀 수 있습니다'
                              : '게임 화면을 연결하면 입·퇴장과 대진이 자동으로 기록됩니다', 'idle');
        } else if (!wasReceiving) {
            log('게임 화면 연결됨', 'hit');
            setStatus('● 자동 인식 중 — 로비/라운드/결과 화면 대기' + areaNote(), 'live');
        }
        wasReceiving = on;
    }

    let inited = false;
    function init() {
        if (inited) return;
        inited = true;

        window.VMH?.UI?.bindCollapsible($('auto-log-toggle'), $('auto-activity'), $('auto-log-icon'), { openDisplay: 'flex' });
        Hub.subscribe('room', onFrame);
        Hub.onChange(onHubChange);
        Hub.onStatus((text, tone) => { if (tone === 'warn' && Hub.isTarget('room')) setStatus(text, 'warn'); });

        const store = getStore();
        if (store) {
            store.onChange(ev => {
                if (ev.type === 'reset' || ev.type === 'undo' || ev.type === 'redo') tracker.reset();
            });
        }
        window.addEventListener?.('pagehide', () => {
            const s = getStore();
            if (s) s.saveState();
            else if (typeof window.saveState === 'function') window.saveState();
        });

        if (!Hub.available()) {
            setStatus('이 주소에서는 화면 공유를 쓸 수 없습니다 — localhost나 https로 열어주세요', 'warn');
            return;
        }
        onHubChange();
    }

    document.addEventListener('DOMContentLoaded', init);
    if (document.readyState !== 'loading') init();

    window.VMH.AutoRoom = {
        state,
        lookupId: tracker.lookupId,
        resolveId: tracker.resolveId,
        identifyRows: tracker.identifyRows,
        book: tracker.book,
        feed: onFrame,
        log,
        reset: tracker.reset,
        _internal: tracker._internal
    };
})();
