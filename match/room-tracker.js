/* 로비 8칸·라운드·결과 명패 추적기 (DOM 비의존 순수 상태 머신).
   자리(칸) 잇기, 움직이는 명패 평균 추적, 입·퇴장 딜레이, 둘로 갈린 명패 자동 합치기,
   라운드·결과 화면의 대결 쌍 판별을 담당한다.
   실제 방 상태 반영과 CaptureHub 연결은 auto-room.js가 주입한 콜백으로 처리한다. */
(function () {
    'use strict';

    window.VMH = window.VMH || {};

    const CONSTANTS = {
        ROSTER_STABLE_TICKS: 3,   // 로비 명단이 이만큼 연속으로 같아야 반영
        JOIN_DELAY_TICKS: 6,      // 3초 — 방에 없던 명패가 이만큼 연속으로 보여야 입장
        LEAVE_DELAY_TICKS: 10,    // 5초 — 방에 있던 사람이 이만큼 연속으로 안 보여야 퇴장
        ROW_STABLE_TICKS: 3,      // 칸 하나의 명패가 이만큼 연속으로 같은 모양이어야 믿는다
        ROW_ANIM_TICKS: 4,        // 움직이는 명패는 아바타·상태가 이만큼 이어지면 안정된 것으로 본다
        ANIM_MIN_FRAMES: 3,
        ANIM_DRIFT_MIN: 6,
        ANIM_CELL_MIN: 10,
        ANIM_CELL_COUNT: 2,
        PAIR_STABLE_TICKS: 2,     // 라운드·결과 화면 두 프레임 확인
        MATCH_CLEAR_TICKS: 4,     // 로비가 이만큼 보여야 판 종료로 보고 다음 판 허용
        CARRY_MERGE_TICKS: 3,     // 자리로 이은 모양을 장부에 넣기 전 확인 프레임 수
        LV_STABLE_TICKS: 3,       // 레벨 숫자가 이만큼 연속이어야 판정·장부에 사용
        MERGE_TICKS: 6,           // 둘로 갈린 사람 자동 합치기 확인 프레임 수
        NEW_COST: 10,
        LEVEL_BONUS: 0.5,
        BOUNCE_MS: 60000          // 퇴장 후 이 안에 재입장하면 의심 장면으로 기록
    };

    function create(deps) {
        const Room = deps.Room || window.VMH.Room;
        const {
            ROSTER_STABLE_TICKS, JOIN_DELAY_TICKS, LEAVE_DELAY_TICKS,
            ROW_STABLE_TICKS, ROW_ANIM_TICKS,
            ANIM_MIN_FRAMES, ANIM_DRIFT_MIN, ANIM_CELL_MIN, ANIM_CELL_COUNT,
            PAIR_STABLE_TICKS, CARRY_MERGE_TICKS, LV_STABLE_TICKS,
            MERGE_TICKS, NEW_COST, LEVEL_BONUS, BOUNCE_MS
        } = CONSTANTS;

        const state = {
            rosterKey: null, rosterCount: 0,
            absent: {}, present: {}, newStreak: 0,
            rows: [],
            rowArt: [],
            slots: [],
            carryStreak: {},
            pairPrev: null, pairCount: 0,
            pairArt: {},
            matchLocked: false, lobbyCount: 0,
            lobbyStreak: 0,
            awayStreak: 0,
            backPending: false,
            pairFailed: false,
            lastPair: null,
            leftAt: {},
            mergeStreak: {},
            merges: [],
            takeover: {},
            activity: []
        };

        const getRoom = () => deps.getRoom();
        const log = (text, tone) => { if (deps.log) deps.log(text, tone); };

        /* ── 명패 장부 ───────────────── */
        function book() {
            const r = getRoom();
            if (!r.plateBook) r.plateBook = {};
            if (typeof r.autoSeq !== 'number') r.autoSeq = 0;
            return r.plateBook;
        }

        function bookEntries() {
            const b = book();
            return Object.keys(b).map(id => ({ id, fp: b[id].fp, thumb: b[id].thumb }));
        }

        function lookupRaw(plate, ids, opts) {
            if (!plate || plate.empty || plate.unknown) return null;
            const entries = ids ? bookEntries().filter(e => ids.includes(e.id)) : bookEntries();
            return Room.findMatch(plate.fp, entries, e => e.fp, opts);
        }

        function lookupHit(plate) {
            const hit = lookupRaw(plate);
            return (hit && hit.match) ? hit : null;
        }

        function lookupId(plate) {
            const hit = lookupHit(plate);
            return hit ? hit.match.id : null;
        }

        function refreshName(plate, hit) {
            if (hit.refreshName) Room.mergeName(book()[hit.match.id].fp, plate.fp);
        }

        function resolveId(plate) {
            if (!plate || plate.empty || plate.unknown) return null;
            const r = getRoom();
            const b = book();
            const hit = lookupRaw(plate);
            if (hit && hit.match) {
                refreshName(plate, hit);
                return hit.match.id;
            }
            if (hit && hit.ambiguous) return null;
            const id = '명패' + (++r.autoSeq);
            b[id] = { fp: Room.bookFp(plate.fp), thumb: plate.thumb() };
            return id;
        }

        /* ── 칸 안정화 & 움직이는 명패 그림 추적 ───────────────── */
        const usableRow = row => !!row && !row.empty && !row.unknown && !!row.fp;

        function sameReading(p, q) {
            if (p.empty || q.empty) return p.empty === q.empty;
            if (p.unknown || q.unknown) return p.unknown === q.unknown;
            return Room.sameReading(p.fp, q.fp);
        }

        function sameAvatarReading(p, q) {
            if (!usableRow(p) || !usableRow(q)) return false;
            return Room.fpAvatarSame(p.fp, q.fp) && p.fp.nameState === q.fp.nameState;
        }

        function isMovingWindow(win) {
            if (win.length < ANIM_MIN_FRAMES) return false;
            for (let i = 0; i < win.length; i++) {
                for (let j = i + 1; j < win.length; j++) {
                    const d = Room.fpArtDist({ art: win[i] }, { art: win[j] });
                    if (d !== null && d > ANIM_DRIFT_MIN) return true;
                }
            }
            const len = win[0].length;
            if (len >= 6 && len % 3 === 0 && Room.artCellDist) {
                const C = len / 3;
                let moved = 0;
                for (let c = 0; c < C; c++) {
                    let cMax = 0;
                    for (let i = 0; i < win.length; i++) {
                        for (let j = i + 1; j < win.length; j++) {
                            const d = Room.artCellDist(win[i], win[j], c);
                            if (d > cMax) cMax = d;
                        }
                    }
                    if (cMax > ANIM_CELL_MIN && ++moved >= ANIM_CELL_COUNT) return true;
                }
            }
            return false;
        }

        function trackArt(kept, fp) {
            const a = (kept && Room.fpAvatarSame(fp, kept.av)) ? kept : { win: [], animated: false };
            a.av = fp;
            if (fp.art) {
                a.win.push(fp.art);
                if (a.win.length > Room.ART_AVG_CAP) a.win.shift();
                if (!a.animated && isMovingWindow(a.win)) a.animated = true;
            }
            if (a.win.length) {
                if (Room.artWinStats) {
                    const st = Room.artWinStats(a.win);
                    fp.artAvg = st.artAvg;
                    fp.artN = st.artN;
                    if (st.artSpread) fp.artSpread = st.artSpread;
                } else {
                    const avg = new Array(a.win[0].length).fill(0);
                    for (const g of a.win) for (let k = 0; k < avg.length; k++) avg[k] += g[k] / a.win.length;
                    fp.artAvg = avg.map(Math.round);
                    fp.artN = a.win.length;
                }
            }
            if (a.animated) fp.animated = true;
            return a;
        }

        function trackRowArt(i, row) {
            if (!usableRow(row)) { state.rowArt[i] = null; return; }
            state.rowArt[i] = trackArt(state.rowArt[i], row.fp);
        }

        function steadyRows(rows) {
            return rows.map((row, i) => {
                const s = state.rows[i];
                trackRowArt(i, row);
                const streak = s && sameReading(s.last, row) ? s.streak + 1 : 1;
                const avStreak = s && sameAvatarReading(s.last, row) ? s.avStreak + 1 : 1;
                const lv = usableRow(row) ? row.fp.lv : null;
                const lvStreak = lv != null && s && usableRow(s.last) && s.last.fp.lv === lv ? s.lvStreak + 1 : lv != null ? 1 : 0;
                const steady = streak >= ROW_STABLE_TICKS
                    || (usableRow(row) && row.fp.animated && avStreak >= ROW_ANIM_TICKS);
                const held = steady ? row : s ? s.held : null;
                state.rows[i] = { last: row, streak, avStreak, lvStreak, held };
                const out = held && Object.assign({}, held, { id: undefined });
                if (usableRow(out)) {
                    const stable = held === row && lvStreak >= LV_STABLE_TICKS;
                    out.fp = Object.assign({}, out.fp, { lv: stable ? lv : null, lvStable: stable });
                }
                return out;
            });
        }

        /* ── 자리(칸)로 사람 잇기 & 전역 최소 비용 짝짓기 ───────────────── */
        function slotSame(cur, prev, ignoreArt) {
            if (!cur || !prev || !Room.fpCurrent(prev) || !Room.fpAvatarSame(cur, prev)) return false;
            if (Room.fpNameDiffers(cur, prev)) return false;
            if (!ignoreArt && Room.fpArtDiffers(cur, prev)) return false;
            const st = cur.nameState;
            if (st && prev.names && prev.names[st]) return Room.nameClose(cur, prev);
            return true;
        }

        function linkCost(o, id, ctx) {
            const fp = o.row.fp, idx = o.row.index;
            if (o.cands && !o.cands.includes(id)) return Infinity;
            const entry = book()[id];
            const e = entry && Room.fpCurrent(entry.fp) ? entry.fp : null;
            const j = ctx.prevAt[id];
            const pfp = j !== undefined ? ctx.prev[j].fp : null;
            if ((pfp && Room.fpNameDiffers(fp, pfp)) || (e && Room.fpNameDiffers(fp, e))) return Infinity;
            if ((pfp && Room.fpLevelDiffers(fp, pfp)) || (e && Room.fpLevelDiffers(fp, e))) return Infinity;
            let c = Infinity;
            if (o.cands) c = 1.5;
            if (pfp) {
                if (j === idx && slotSame(fp, pfp)) c = Math.min(c, 1);
                else if (j !== idx && slotSame(fp, pfp)) c = Math.min(c, 2);
                if (ctx.quiet && j === idx && slotSame(fp, pfp, true)) c = Math.min(c, 4);
            }
            if (e && fp.nameState && ctx.inRoom.has(id) && Room.fpAvatarSame(fp, e) && !Room.fpArtDiffers(fp, e)
                && (Room.nameClose(fp, e) || (Room.fpLevelSame(fp, e) && !(e.names && e.names[fp.nameState])))) c = Math.min(c, 3);
            if (c < Infinity && ((pfp && Room.fpLevelSame(fp, pfp)) || (e && Room.fpLevelSame(fp, e)))) c -= LEVEL_BONUS;
            return c;
        }

        function cheapest(cost, forbid) {
            const R = cost.length, pick = new Array(R).fill(-1), used = new Set();
            let best = { total: Infinity, pick: pick.slice() };
            (function go(r, total) {
                if (total >= best.total) return;
                if (r === R) { best = { total, pick: pick.slice() }; return; }
                for (let c = 0; c < cost[r].length; c++) {
                    if (used.has(c) || cost[r][c] === Infinity || (forbid && forbid[0] === r && forbid[1] === c)) continue;
                    used.add(c); pick[r] = c;
                    go(r + 1, total + cost[r][c]);
                    used.delete(c); pick[r] = -1;
                }
                go(r + 1, total + NEW_COST);
            })(0, 0);
            return best;
        }

        function placeRows(rows, { slots = state.slots || [], sameSlots = true } = {}) {
            const placed = new Map(), known = new Set(), open = [];
            for (const row of rows) {
                if (!usableRow(row)) continue;
                const hit = lookupRaw(row);
                if (hit && hit.match && !known.has(hit.match.id)) {
                    placed.set(row, { id: hit.match.id, hit, how: 'plate' });
                    known.add(hit.match.id);
                } else {
                    open.push({ row, cands: hit && hit.ambiguous ? hit.candidates.map(c => c.id) : null });
                }
            }
            if (!open.length) return { placed, open };

            const prev = sameSlots ? slots : [];
            const prevAt = {};
            prev.forEach((p, j) => { if (p) prevAt[p.id] = j; });
            let quiet = true;
            for (const [row, pl] of placed) if (prevAt[pl.id] !== undefined && prevAt[pl.id] !== row.index) quiet = false;
            const freeIdx = [];
            prev.forEach((p, j) => { if (p && !known.has(p.id)) freeIdx.push(j); });
            const openIdx = open.map(o => o.row.index).sort((x, y) => x - y);
            quiet = quiet && freeIdx.length > 0 && freeIdx.length === openIdx.length && freeIdx.every((j, k) => j === openIdx[k]);

            const r = getRoom();
            const inRoom = new Set(r.players.filter(p => p.auto).map(p => p.nickname));
            const people = new Set();
            for (const p of prev) if (p && !known.has(p.id)) people.add(p.id);
            for (const id of inRoom) if (!known.has(id) && book()[id]) people.add(id);
            for (const o of open) if (o.cands) for (const id of o.cands) if (!known.has(id)) people.add(id);
            const ids = [...people];
            if (!ids.length) return { placed, open };

            const ctx = { prev, prevAt, quiet, inRoom };
            const cost = open.map(o => ids.map(id => linkCost(o, id, ctx)));
            const best = cheapest(cost);
            const still = [];
            open.forEach((o, rIdx) => {
                const c = best.pick[rIdx];
                if (c < 0 || cheapest(cost, [rIdx, c]).total <= best.total + 1e-9) { still.push(o); return; }
                placed.set(o.row, { id: ids[c], how: 'link' });
            });
            return { placed, open: still };
        }

        function identifyRows(rows, { sameSlots = true } = {}) {
            const out = [];
            for (const [row, pl] of placeRows(rows, { sameSlots }).placed) out.push({ row: row.index, id: pl.id });
            return out.sort((a, b) => a.row - b.row);
        }

        function rememberSlots(steady) {
            state.slots = steady.map(row =>
                row && !row.empty && !row.unknown && row.id ? { id: row.id, fp: row.fp } : null);
        }

        function mergeCarried(carried) {
            const b = book(), streak = {};
            for (const [row, id] of carried) {
                const n = (state.carryStreak[id] || 0) + 1;
                streak[id] = n;
                if (n === CARRY_MERGE_TICKS && b[id] && Room.fpCurrent(b[id].fp)) Room.mergeName(b[id].fp, row.fp);
            }
            state.carryStreak = streak;
        }

        /* ── 둘로 갈린 사람 자동 합치기 ───────────────── */
        const seqOf = id => { const m = /(\d+)$/.exec(id); return m ? +m[1] : Infinity; };

        function idsApart(a, b) {
            const entries = book();
            return !!((entries[a]?.apart || []).includes(b) || (entries[b]?.apart || []).includes(a));
        }

        function markApart(ids) {
            const b = book();
            for (let i = 0; i < ids.length; i++) {
                for (let j = i + 1; j < ids.length; j++) {
                    const x = b[ids[i]], y = b[ids[j]];
                    if (!x || !y || !Room.fpCurrent(x.fp) || !Room.fpCurrent(y.fp) || !Room.fpAvatarSame(x.fp, y.fp)) continue;
                    x.apart = x.apart || []; y.apart = y.apart || [];
                    if (!x.apart.includes(ids[j])) x.apart.push(ids[j]);
                    if (!y.apart.includes(ids[i])) y.apart.push(ids[i]);
                }
            }
        }

        function mergeIdsImpl(keep, drop, live) {
            const b = book();
            const K = b[keep], D = b[drop], L = live === keep ? K : D, O = live === keep ? D : K;
            const fp = Object.assign({}, O.fp, L.fp);
            fp.names = {}; delete fp.nameSamples;
            Room.mergeNameSamples(fp, O.fp);
            Room.mergeNameSamples(fp, L.fp);
            if (!L.fp.art && O.fp.art) fp.art = O.fp.art;
            if (O.fp.animated || L.fp.animated) fp.animated = true;
            if (fp.artAvg) fp.artAvg = fp.artAvg.slice();
            if (fp.artSpread) fp.artSpread = fp.artSpread.slice();
            if (O.fp.artAvg) {
                if (!fp.artAvg) {
                    fp.artAvg = O.fp.artAvg.slice();
                    if (O.fp.artSpread) fp.artSpread = O.fp.artSpread.slice();
                    fp.artN = O.fp.artN;
                } else {
                    Room.mergeArt(fp, O.fp);
                }
            }
            const lvs = [K.fp, D.fp].filter(f => f.lv != null).sort((x, y) => (y.lvAt || 0) - (x.lvAt || 0));
            if (lvs.length) { fp.lv = lvs[0].lv; fp.lvAt = lvs[0].lvAt; } else { delete fp.lv; delete fp.lvAt; }
            const apart = [...new Set([...(K.apart || []), ...(D.apart || [])])].filter(id => id !== keep && id !== drop);
            b[keep] = { fp, thumb: L.thumb || O.thumb };
            if (apart.length) b[keep].apart = apart;
            delete b[drop];
            for (const id of Object.keys(b)) {
                const a = b[id].apart;
                if (a && a.includes(drop)) b[id].apart = [...new Set(a.map(x => x === drop ? keep : x))].filter(x => x !== id);
            }

            deps.mergePlayerIds(keep, drop, live);

            const ren = x => x === drop ? keep : x;
            state.slots = (state.slots || []).map(s => s ? Object.assign({}, s, { id: ren(s.id) }) : s);
            for (const k of ['present', 'absent', 'carryStreak', 'leftAt']) {
                if (state[k] && state[k][drop] !== undefined) {
                    if (state[k][keep] === undefined) state[k][keep] = state[k][drop];
                    delete state[k][drop];
                }
            }
            if (state.lastPair) state.lastPair = state.lastPair.map(ren);
            state.mergeStreak = {}; state.takeover = {};
            state.merges.push([keep, drop]);
            log('같은 사람으로 합침 — ' + drop + ' → ' + keep + ' (전적·기록을 이어 붙였습니다)', 'hit');
        }

        let mergeIdsFn = (keep, drop, live) => {
            deps.pushUndo();
            mergeIdsImpl(keep, drop, live);
            deps.refreshUI();
        };

        function checkMerges(placed, prevSlots) {
            const b = book();
            const r = getRoom();
            const seated = [...placed.values()].map(p => p.id);
            markApart(seated);
            const inRoom = new Set(r.players.map(p => p.nickname));
            const streak = {}, due = [];
            for (const [row, pl] of placed) {
                const B = pl.id;
                if (!usableRow(row) || !inRoom.has(B) || !b[B]) continue;
                const ids = Object.keys(b).filter(id => id !== B && !inRoom.has(id) && !seated.includes(id) && !idsApart(B, id));
                if (!ids.length) continue;
                const hit = lookupRaw(row, ids);
                if (!hit || !hit.match) continue;
                const key = B + '>' + hit.match.id;
                streak[key] = (state.mergeStreak[key] || 0) + 1;
                if (streak[key] >= MERGE_TICKS) due.push([B, hit.match.id]);
            }
            state.mergeStreak = streak;
            // ② 칸을 이어받은 경우
            const takeover = {};
            for (const [row, pl] of placed) {
                const A = pl.id, i = row.index;
                if (!usableRow(row) || inRoom.has(A) || !b[A]) continue;
                const was = state.takeover[i];
                const prevId = prevSlots[i] && prevSlots[i].id;
                let from = was && was.to === A ? was.from : (prevId && prevId !== A ? prevId : null);
                if (!from || !inRoom.has(from) || seated.includes(from) || !b[from]) continue;
                const f = b[from];
                if (idsApart(from, A) || !Room.fpCurrent(f.fp) || !Room.fpAvatarSame(row.fp, f.fp)
                    || Room.fpLevelDiffers(row.fp, f.fp) || Room.fpNameDiffers(row.fp, f.fp)) continue;
                const n = (was && was.to === A && was.from === from ? was.n : 0) + 1;
                takeover[i] = { from, to: A, n };
                if (n >= MERGE_TICKS) due.push([from, A]);
            }
            state.takeover = takeover;
            const done = [];
            for (const [B, A] of due) {
                if (!b[A] || !b[B] || idsApart(A, B)) continue;
                const keep = seqOf(A) <= seqOf(B) ? A : B, drop = keep === A ? B : A;
                mergeIdsFn(keep, drop, B);
                done.push([keep, drop]);
            }
            return done;
        }

        function lookalikes(row, self, seated) {
            const b = book(), out = [];
            for (const id of Object.keys(b)) {
                if (id === self || seated.includes(id)) continue;
                const e = b[id].fp;
                if (Room.fpCurrent(e) && Room.fpAvatarSame(row.fp, e) && !Room.fpArtDiffers(row.fp, e) && !Room.fpLevelDiffers(row.fp, e)) out.push(id);
            }
            return out;
        }

        function identityDiagnostic(row, previousSlots) {
            const r = getRoom();
            const fp = row.fp, entries = book();
            const candidates = [];
            for (const [id, entry] of Object.entries(entries)) {
                if (id === row.id || !entry.fp) continue;
                const e = entry.fp;
                if (!Room.fpAvatarSame(fp, e)) continue;
                const name = Room.nameEvidence ? Room.nameEvidence(fp, e) : 'unknown';
                const levelDiffers = Room.fpLevelDiffers(fp, e);
                const artDiffers = Room.fpArtDiffers(fp, e);
                const previous = (previousSlots || []).findIndex(slot => slot && slot.id === id);
                candidates.push({
                    id, fp: e, current: Room.fpCurrent(e),
                    inRoom: r.players.some(p => p.nickname === id), previousSlot: previous,
                    nameEvidence: name, nameCompare: Room.nameCompare ? Room.nameCompare(fp, e) : null,
                    nameClose: Room.nameClose(fp, e), levelSame: Room.fpLevelSame(fp, e),
                    levelDiffers, artDiffers, avatarDistance: Room.fpColorDist ? Room.fpColorDist(fp, e) : null,
                    lookup: Room.findMatch(fp, [{ id, fp: e }], item => item.fp),
                    vetoes: [!Room.fpCurrent(e) && 'oldFingerprint', name === 'different' && 'name',
                             levelDiffers && 'level', artDiffers && 'art'].filter(Boolean)
                });
            }
            return JSON.parse(JSON.stringify({
                schema: 1, at: new Date().toISOString(),
                row: row.index, newId: row.id, fp, candidates,
                slots: previousSlots, roomIds: r.players.map(p => p.nickname),
                absent: state.absent, present: state.present, newStreak: state.newStreak,
                rosterCount: state.rosterCount
            }, (key, value) => typeof value === 'number' && !Number.isFinite(value) ? String(value) : value));
        }

        function waitingCount(absent, present, unknown) {
            return Object.keys(absent).length + Object.keys(present).length + unknown;
        }

        function resetDelays() {
            state.absent = {}; state.present = {}; state.newStreak = 0; state.rows = []; state.rowArt = [];
            state.slots = []; state.carryStreak = {}; state.takeover = {}; state.mergeStreak = {};
        }

        function leavePairScreen() {
            state.pairPrev = null; state.pairCount = 0; state.pairFailed = false; state.pairArt = {};
        }

        // 전체 초기화·실행 취소 등으로 방 상태가 크게 바뀌었을 때 추적 상태를 정리한다.
        function reset() {
            state.rosterKey = null; state.rosterCount = 0;
            state.matchLocked = false; state.lobbyCount = 0;
            state.lobbyStreak = 0; state.awayStreak = 0; state.backPending = false;
            state.lastPair = null; state.leftAt = {};
            resetDelays();
            leavePairScreen();
        }

        function syncRoster(lobby) {
            const r = getRoom();
            const steady = steadyRows(lobby.rows);
            lobby = { rows: steady.filter(Boolean), pair: [steady[0], steady[1]] };
            const occupied = lobby.rows.filter(row => !row.empty && !row.unknown);
            const unreadable = lobby.rows.filter(row => !row.empty && row.unknown).length;

            const { placed, open } = placeRows(occupied);
            const knownIds = [], knownHits = [], carried = [];
            for (const [row, pl] of placed) {
                row.id = pl.id; knownIds.push(pl.id);
                if (pl.hit) knownHits.push([row, pl.hit]); else carried.push([row, pl.id]);
            }
            const ambiguousRows = open.filter(o => o.cands).map(o => [o.row, o.cands]);
            const unknownPlates = open.filter(o => !o.cands).map(o => o.row);
            mergeCarried(carried);
            const prevSlots = state.slots || [];
            rememberSlots(steady);
            if (checkMerges(placed, prevSlots).length) { state.rosterKey = null; state.rosterCount = 0; return { pending: true }; }

            const stillAmbiguous = ambiguousRows.length;

            const seenNow = new Set(knownIds);
            for (const [, ids] of ambiguousRows) ids.forEach(id => seenNow.add(id));
            const absent = {}, present = {};
            for (const p of r.players) {
                if (p.auto && !seenNow.has(p.nickname)) absent[p.nickname] = (state.absent[p.nickname] || 0) + 1;
            }
            for (const id of knownIds) {
                if (!r.players.some(p => p.nickname === id)) present[id] = (state.present[id] || 0) + 1;
            }
            state.absent = absent; state.present = present;
            state.newStreak = unknownPlates.length ? state.newStreak + 1 : 0;

            const key = knownIds.slice().sort().join('|') + '/new:' + unknownPlates.length + '/x:' + unreadable + '/a:' + stillAmbiguous;
            if (key !== state.rosterKey) { state.rosterKey = key; state.rosterCount = 1; return { pending: true }; }
            state.rosterCount++;
            if (state.rosterCount < ROSTER_STABLE_TICKS) return { pending: true };

            for (const [row, hit] of knownHits) refreshName(row, hit);

            const first = state.rosterCount === ROSTER_STABLE_TICKS;
            const newDue = unknownPlates.length > 0 && state.newStreak >= JOIN_DELAY_TICKS;
            const due = newDue
                || Object.values(absent).some(n => n >= LEAVE_DELAY_TICKS)
                || Object.values(present).some(n => n >= JOIN_DELAY_TICKS);
            if (!first && !due) return { changed: false, unreadable, waiting: waitingCount(absent, present, unknownPlates.length) };

            const suspects = [];
            if (newDue) {
                const addedIds = [];
                for (const row of unknownPlates) {
                    const seq = r.autoSeq;
                    row.id = resolveId(row);
                    if (row.id && r.autoSeq !== seq) {
                        const like = lookalikes(row, row.id, knownIds.concat(addedIds));
                        if (like.length) {
                            suspects.push({
                                kind: 'split',
                                note: '새 ' + row.id + ' — 장부에 비슷한 명패 ' + like.join(', '),
                                ids: like.concat(row.id),
                                diagnostic: identityDiagnostic(row, prevSlots)
                            });
                        }
                    }
                    if (row.id) addedIds.push(row.id);
                }
                rememberSlots(steady);
            }
            const seen = knownIds.concat(unknownPlates.map(row => row.id).filter(Boolean));

            const a = lobby.pair[0] && lobby.pair[0].id, b = lobby.pair[1] && lobby.pair[1].id;
            if (a && b && a !== b) state.lastPair = [a, b];

            if (stillAmbiguous) {
                const inRoom = id => r.players.some(p => p.nickname === id);
                for (const [, ids] of ambiguousRows) {
                    ids.forEach(id => { if (inRoom(id) && !seen.includes(id)) seen.push(id); });
                }
            }

            const inView = new Set(seen);
            const autoNow = r.players.filter(p => p.auto);
            const leaving = autoNow.filter(p => !inView.has(p.nickname) && (absent[p.nickname] || 0) >= LEAVE_DELAY_TICKS);
            const fresh = new Set(unknownPlates.map(row => row.id).filter(Boolean));
            const joining = seen.filter(id => !r.players.some(p => p.nickname === id)
                                              && (fresh.has(id) || (present[id] || 0) >= JOIN_DELAY_TICKS));
            for (const p of leaving) delete state.absent[p.nickname];
            for (const id of joining) delete state.present[id];
            if (fresh.size) state.newStreak = 0;
            const waiting = waitingCount(state.absent, state.present, newDue ? 0 : unknownPlates.length);
            if (!leaving.length && !joining.length) return { changed: false, unreadable, waiting, suspects };

            deps.pushUndo();
            for (const p of leaving) {
                deps.removePlayer(p.nickname, { silent: true });
                state.leftAt[p.nickname] = Date.now();
            }
            const added = [];
            for (const id of joining) {
                if (deps.addPlayer(id, { auto: true, silent: true })) added.push(id);
                const left = state.leftAt[id];
                if (left && Date.now() - left < BOUNCE_MS) {
                    suspects.push({ kind: 'bounce', note: id + ' 퇴장 ' + Math.round((Date.now() - left) / 1000) + '초 만에 다시 입장', ids: [id] });
                }
            }
            deps.refreshUI();
            return { changed: true, left: leaving.map(p => p.nickname), joined: added, unreadable, waiting, suspects };
        }

        /* ── 라운드·결과 화면 대결 쌍 판별 ───────────────── */
        function samePlate(p, q) {
            if (p.empty || q.empty) return p.empty === q.empty;
            if (p.unknown || q.unknown) return p.unknown === q.unknown;
            if (p.fp.animated || q.fp.animated) return Room.fpAvatarSame(p.fp, q.fp) && !Room.fpArtDiffers(p.fp, q.fp);
            return Room.fpSame(p.fp, q.fp);
        }

        function pairId(plate) {
            if (!plate || plate.empty || plate.unknown) return null;
            const r = getRoom();
            const inRoom = r.players.filter(p => p.auto).map(p => p.nickname);
            const hit = lookupRaw(plate, inRoom, { loose: true });
            if (hit && hit.match) { refreshName(plate, hit); return hit.match.id; }
            if (hit && hit.ambiguous) {
                const c = hit.candidates.map(x => x.id).filter(id => (state.lastPair || []).includes(id));
                return c.length === 1 ? c[0] : null;
            }
            return lookupId(plate);
        }

        function syncPair(pair) {
            const left = pair.left, right = pair.right;
            const prev = state.pairPrev;
            for (const side of ['left', 'right']) {
                const plate = side === 'left' ? left : right;
                if (!plate || plate.empty || plate.unknown || !plate.fp) { state.pairArt[side] = null; continue; }
                state.pairArt[side] = trackArt(state.pairArt[side], plate.fp);
            }
            state.pairPrev = { left, right };
            if (!prev || !samePlate(prev.left, left) || !samePlate(prev.right, right)) { state.pairCount = 1; return { pending: true }; }
            state.pairCount++;
            if (state.pairCount < PAIR_STABLE_TICKS) return { pending: true };
            if (state.matchLocked) return { already: true };

            let a = pairId(left), b = pairId(right);
            if (a && a === b) a = b = null;

            if ((!a || !b) && state.lastPair) {
                const [p1, p2] = state.lastPair;
                const other = id => id === p1 ? p2 : id === p2 ? p1 : null;
                if (!a && b) a = other(b);
                else if (a && !b) b = other(a);
                else if (!a && !b) { a = p1; b = p2; }
            }
            if (!a || !b || a === b) return { failed: true };

            const r = getRoom();
            deps.pushUndo();
            for (const id of [a, b]) {
                if (!r.players.some(p => p.nickname === id)) deps.addPlayer(id, { auto: true, silent: true, force: true });
            }
            const pa = r.players.find(p => p.nickname === a), pb = r.players.find(p => p.nickname === b);
            if (!pa || !pb) { deps.popUndo(); return { failed: true }; }
            if (deps.updateAverageWaitersStat) deps.updateAverageWaitersStat();
            const [chooser, opponent] = deps.calculateScore(pa).score >= deps.calculateScore(pb).score ? [a, b] : [b, a];

            if (!deps.recordMatch(chooser, opponent)) { deps.popUndo(); return { failed: true }; }
            state.matchLocked = true;
            state.lobbyCount = 0;
            deps.refreshUI();
            return { recorded: true, chooser, opponent };
        }

        return {
            state,
            book,
            lookupId,
            resolveId,
            identifyRows,
            syncRoster,
            syncPair,
            resetDelays,
            leavePairScreen,
            reset,
            _internal: {
                slotSame,
                linkCost,
                cheapest,
                placeRows,
                checkMerges,
                trackArt,
                isMovingWindow,
                steadyRows,
                setMergeIds(fn) { mergeIdsFn = fn; }
            }
        };
    }

    window.VMH.RoomTracker = { create, constants: CONSTANTS };
})();
