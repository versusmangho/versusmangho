/* 층수 측정기 순수 화면 인식 모듈 (VMH.Floor.Vision — DOM·autoCap 상태 비의존).
   밴픽 5슬롯, 라운드·결과 화면의 자켓·밴 칸, 일망호/프리스타일 선곡 자켓, 난이도/버튼 바를 판독한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const IH = global.VMH.ImgHash;
    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;

    const ROUND_BIG = { x: 1160, y: 227, size: 240, step: 400 };
    const ROUND_SMALL = { x: 1196, y: 263, size: 168, step: 400 };
    const RESULT_BOX = { x: 1200, y: 360, size: 160, step: 373 };
    const BAN_BOXES = [{ x: 2087, y: 1267, size: 93 }, { x: 2220, y: 1267, size: 93 }];

    const SIG_MAX_DIST = 8;
    const SIG_MAX_RATIO = 0.5;
    const SIG_NCC_MIN = 0.94;
    const SIG_NCC_MAX_RATIO = 0.5;
    const SIG_NCC_MAX_L1 = 55;
    const SIG_NCC_MIN_STD = 12;

    const SIG_SHIFT_OFFSETS = [
        [-1, 0], [1, 0], [0, -1], [0, 1],
        [-1, -1], [1, -1], [-1, 1], [1, 1]
    ];
    const SIG_SHIFT_GATE_L1 = 26;
    const SIG_SHIFT_GATE_NCC = 0.72;
    const SIG_BLEND_MAX_DIFF = 16;

    const DIFF_DARK = 70;
    const DIFF_INK_MIN = 90;
    const DIFF_INK_SAT = 40;

    const prevFrameSigs = new Map();
    function clearSigHistory() { prevFrameSigs.clear(); }

    function versusSlotRect(i, W, H) {
        return {
            x: (State.RATIO_X_START + (State.RATIO_THUMB_W + State.RATIO_GAP) * i) * W,
            y: State.RATIO_Y_START * H,
            w: State.RATIO_THUMB_W * W,
            h: State.RATIO_THUMB_H * H
        };
    }

    function blendFrameSig(key, sig) {
        if (!key) return null;
        const prev = prevFrameSigs.get(key);
        prevFrameSigs.set(key, sig);
        if (!prev || prev.length !== sig.length || IH.sigDist(prev, sig) > SIG_BLEND_MAX_DIFF) return null;
        const avg = new Uint8Array(sig.length);
        for (let i = 0; i < sig.length; i++) avg[i] = (prev[i] + sig[i] + 1) >> 1;
        return avg;
    }

    function nearestSigScan(sig, list) {
        let best = null, bestD = Infinity, secondD = Infinity;
        for (const it of list) {
            const d = IH.sigDist(sig, it.sig);
            if (d < bestD) { secondD = bestD; bestD = d; best = it; } else if (d < secondD) secondD = d;
        }
        if (best && bestD <= SIG_MAX_DIST && bestD <= secondD * SIG_MAX_RATIO) {
            return { hit: { item: best, d: bestD }, bestD, bestNcc: 1 };
        }
        const aSt = IH.sigStats(sig);
        if (aSt.norm / Math.sqrt(sig.length) < SIG_NCC_MIN_STD) return { hit: null, bestD, bestNcc: -1 };
        let nBest = null, nBestC = -Infinity, nSecondC = -Infinity;
        for (const it of list) {
            const bSt = it.norm !== undefined ? it : IH.sigStats(it.sig);
            const c = IH.sigNcc(sig, aSt.mean, aSt.norm, it.sig, bSt.mean, bSt.norm);
            if (c > nBestC) { nSecondC = nBestC; nBestC = c; nBest = it; } else if (c > nSecondC) nSecondC = c;
        }
        if (nBest && nBestC >= SIG_NCC_MIN && (1 - nBestC) <= (1 - nSecondC) * SIG_NCC_MAX_RATIO) {
            const nBestL1 = IH.sigDist(sig, nBest.sig);
            if (nBestL1 <= SIG_NCC_MAX_L1) {
                return { hit: { item: nBest, d: +((1 - nBestC) * 100).toFixed(2), ncc: nBestC }, bestD, bestNcc: nBestC };
            }
        }
        return { hit: null, bestD, bestNcc: nBestC };
    }

    function nearestSig(sig, list) {
        return nearestSigScan(sig, list).hit;
    }

    function nearestSigWithShift(src, r, list, frameKey = null) {
        const sig0 = IH.jacketSig(src, r.x, r.y, r.w, r.h);
        const blended = blendFrameSig(frameKey, sig0);
        const scan0 = nearestSigScan(sig0, list);
        if (scan0.hit) return { hit: scan0.hit, sig: sig0, rect: r };
        if (blended) {
            const bHit = nearestSig(blended, list);
            if (bHit) return { hit: bHit, sig: blended, rect: r };
        }
        if (!list.length || r.w < 20 || r.h < 20) return null;
        if (scan0.bestD > SIG_SHIFT_GATE_L1 && scan0.bestNcc < SIG_SHIFT_GATE_NCC) return null;
        const step = Math.max(1, Math.round(r.w * 0.018));
        let best = null;
        for (const [ox, oy] of SIG_SHIFT_OFFSETS) {
            const rx = r.x + ox * step, ry = r.y + oy * step;
            if (rx < 0 || ry < 0) continue;
            const sig = IH.jacketSig(src, rx, ry, r.w, r.h);
            const hit = nearestSig(sig, list);
            if (!hit) continue;
            if (!best || hit.d < best.hit.d) best = { hit, sig, rect: { x: rx, y: ry, w: r.w, h: r.h } };
            if (!hit.ncc && hit.d <= SIG_MAX_DIST * 0.6) break;
        }
        return best;
    }

    /* 난이도 칸 읽기: 어두운 칸 안쪽의 (글자 폭 / 칸 폭)과 글자 색상각으로 SC/HD/MX/NM 판별. */
    function readDiffBox(src, x, y, w, h) {
        const u = w / 240;
        const c = IH.cropToCanvas(src, x + w * 0.42, y - 6 * u, w * 0.58, h + 12 * u);
        const W = c.width, H = c.height;
        const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        const bright = (px, py) => { const i = (py * W + px) * 4; return Math.max(d[i], d[i + 1], d[i + 2]); };
        const longestRun = (arr, ok) => {
            let best = [0, 0], s = -1;
            for (let i = 0; i <= arr.length; i++) {
                if (i < arr.length && ok(arr[i])) { if (s < 0) s = i; }
                else if (s >= 0) { if (i - s > best[1] - best[0]) best = [s, i]; s = -1; }
            }
            return best;
        };
        const rowF = [];
        for (let py = 0; py < H; py++) {
            let n = 0;
            for (let px = 0; px < W; px++) if (bright(px, py) < DIFF_DARK) n++;
            rowF.push(n / W);
        }
        const [y0, y1] = longestRun(rowF, f => f >= 0.02);
        if (y1 - y0 < 6) return null;
        const q = Math.max(1, Math.round((y1 - y0) * 0.2)), edge = [];
        for (let py = y0; py < y0 + q; py++) edge.push(py);
        for (let py = y1 - q; py < y1; py++) edge.push(py);
        const colF = [];
        for (let px = 0; px < W; px++) {
            let n = 0;
            for (const py of edge) if (bright(px, py) < DIFF_DARK) n++;
            colF.push(n / edge.length);
        }
        const [x0, x1] = longestRun(colF, f => f >= 0.5);
        if (x1 - x0 < 8) return null;
        const m = Math.max(1, Math.round((y1 - y0) * 0.08));
        let sx = 0, sy = 0, n = 0, lx = Infinity, hx = -1;
        for (let py = y0 + m; py < y1 - m; py++) for (let px = x0 + m; px < x1 - m; px++) {
            const i = (py * W + px) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
            const M = Math.max(r, g, b), dd = M - Math.min(r, g, b);
            if (M < DIFF_INK_MIN || dd < DIFF_INK_SAT) continue;
            let hue = M === r ? ((g - b) / dd + 6) % 6 : M === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
            hue *= Math.PI / 3;
            sx += Math.cos(hue); sy += Math.sin(hue); n++;
            if (px < lx) lx = px; if (px > hx) hx = px;
        }
        if (n < 8) return null;
        const hue = (Math.atan2(sy, sx) * 180 / Math.PI + 360) % 360;
        const wr = (hx - lx + 1) / (x1 - x0);
        const red = hue >= 290 || hue < 12, warm = hue >= 25 && hue < 75;
        if (wr < 0.37) return hue >= 280 && hue < 345 ? 'SC' : null;
        if (wr < 0.68) return hue >= 5 && hue < 36 ? 'HD' : hue >= 36 && hue < 75 ? 'NM' : null;
        return red ? 'MX' : warm ? 'NM' : null;
    }

    function barFeatures(src, x, y, w, h) {
        const bar = IH.cropToCanvas(src, x, y, w, h);
        const split = State.BAR_SPLIT;
        const left = IH.cropToCanvas(bar, 0, 0, bar.width * split, bar.height);
        const right = IH.cropToCanvas(bar, left.width, 0, bar.width * (1 - split), bar.height);
        return {
            btnPh: IH.pHashFromCanvas(IH.binarizeButton(left)),
            btnColor: IH.getColorGridFromCanvas(left),
            diffPh: IH.pHashFromCanvas(IH.binarizeDifficulty(right)),
            diffBox: readDiffBox(src, x, y, w, h)
        };
    }

    function overlayBarFeatures(src, r) {
        const u = r.w / 240;
        const base = barFeatures(src, r.x, r.y + r.h - 43 * u, r.w, 43 * u);
        if (base.diffBox) return base;
        let bestPh = base.diffPh, bestScore = Infinity;
        for (let dy = -4; dy <= 4; dy++) for (const hh of [39, 41, 43, 45]) {
            const bar = IH.cropToCanvas(src, r.x, r.y + r.h - 43 * u + dy * u, r.w, hh * u);
            const right = IH.cropToCanvas(bar, bar.width * State.BAR_SPLIT, 0, bar.width * (1 - State.BAR_SPLIT), bar.height);
            const ph = IH.pHashFromCanvas(IH.binarizeDifficulty(right));
            const s = SongDB.bestMatch(ph, null, SongDB.diffRefs).score;
            if (s < bestScore) { bestScore = s; bestPh = ph; }
        }
        return Object.assign({}, base, { diffPh: bestPh });
    }

    function identifyJacket(src, r, rows, frameKey = null) {
        const cards = (rows || []).map(row => {
            const m = State.getRowModel(row);
            const sig = m?.jacketSig || row.jacketSig;
            return sig ? { sig, row } : null;
        }).filter(Boolean);
        if (cards.length) {
            const res = nearestSigWithShift(src, r, cards, frameKey ? frameKey + ':c' : null);
            if (res) {
                const row = res.hit.item.row;
                const id = State.getRowModel(row)?.titleId || row.getAttribute?.('data-title-id');
                return { row, id: String(id), d: res.hit.d, sig: res.sig, rect: res.rect };
            }
        }
        const res = nearestSigWithShift(src, r, SongDB.sigTable, frameKey);
        if (!res) return null;
        const hitId = String(res.hit.item.id);
        const same = (rows || []).find(row => String(State.getRowModel(row)?.titleId || row.getAttribute?.('data-title-id')) === hitId) || null;
        return { row: same, id: hitId, d: res.hit.d, sig: res.sig, rect: res.rect };
    }

    function readMatchScreen(src, W, H, rows) {
        const sx = W / State.BASE_W, sy = H / State.BASE_H;
        const rect = (b, k = 0) => ({ x: b.x * sx, y: (b.y + (b.step || 0) * k) * sy, w: b.size * sx, h: b.size * sy });
        const readRounds = (boxes, prefix) => {
            const found = [];
            for (let k = 0; k < 3; k++) {
                const hits = boxes.map((b, bi) => identifyJacket(src, rect(b, k), rows, `${prefix}:${k}:${bi}`)).filter(Boolean).sort((a, b) => a.d - b.d);
                if (!hits.length) break;
                found.push(hits[0]);
            }
            return found;
        };
        const roundScreen = readRounds([ROUND_SMALL, ROUND_BIG], 'rd');
        const resultScreen = readRounds([RESULT_BOX], 'rs');
        if (!roundScreen.length && !resultScreen.length) return null;
        if (resultScreen.length > roundScreen.length) return { rounds: resultScreen, bans: [] };
        const bans = BAN_BOXES.map((b, bi) => identifyJacket(src, rect(b), rows, `ban:${bi}`)).filter(Boolean);
        return { rounds: roundScreen, bans };
    }

    function readVersusBanPick(frame, W, H) {
        const slots = [];
        const table = SongDB.sigTable;
        for (let i = 0; i < 5; i++) {
            const r = versusSlotRect(i, W, H);
            if (table.length) {
                const res = nearestSigWithShift(frame, r, table, `bp:${i}`);
                slots.push({ id: res ? res.hit.item.id : null, ok: !!res });
            } else {
                const thumb = IH.cropToCanvas(frame, r.x, r.y, r.w, r.h);
                const m = SongDB.getSortedMatches(IH.aHashFromCanvas(thumb), IH.dHashFromCanvas(thumb), IH.getColorGridFromCanvas(thumb));
                slots.push({
                    id: m[0]?.id ?? null,
                    ok: m.length > 1 && m[0].score <= State.AUTO_MAX_SCORE && (m[1].score - m[0].score) >= State.AUTO_MIN_GAP
                });
            }
        }
        return { slots, okCount: slots.filter(s => s.ok).length };
    }

    function readGeneralJacket(src, W, H, frameKey = null) {
        const isFs = State.getMode() === 'freestyle'
            || !!(global.VMH.GeneralLobby?.isFreestyle && global.VMH.GeneralLobby.isFreestyle(src, W, H));
        const rx = isFs ? State.RATIO_FREESTYLE_X : State.RATIO_GENERAL_X;
        const x = rx * W, y = State.RATIO_GENERAL_Y * H, w = State.RATIO_GENERAL_W * W, h = State.RATIO_GENERAL_H * H;
        const table = SongDB.sigTable;
        const sigRes = table.length ? nearestSigWithShift(src, { x, y, w, h }, table, frameKey) : null;
        const sigHit = sigRes ? sigRes.hit : null;
        const r = sigRes ? sigRes.rect : { x, y, w, h };
        const sig = sigRes ? sigRes.sig : IH.jacketSig(src, r.x, r.y, r.w, r.h);
        const thumb = IH.cropToCanvas(src, r.x, r.y, r.w, r.h);
        const matches = SongDB.getSortedMatches(IH.aHashFromCanvas(thumb), IH.dHashFromCanvas(thumb), IH.getColorGridFromCanvas(thumb), sig);
        if (sigHit) {
            const i = matches.findIndex(m => String(m.id) === String(sigHit.item.id));
            if (i > 0) matches.unshift(...matches.splice(i, 1));
        }
        const confident = !!sigHit || (matches.length > 1 && matches[0].score <= State.AUTO_MAX_SCORE && (matches[1].score - matches[0].score) >= State.AUTO_MIN_GAP);
        return { matches, confident };
    }

    function isGeneralRoomScreen(frame, W, H) {
        const reading = global.VMH.GeneralLobby.read(frame, W, H);
        global.VMH.GeneralLobbyReading = reading;
        return reading.match;
    }

    global.VMH.Floor.Vision = {
        ROUND_BIG, ROUND_SMALL, RESULT_BOX, BAN_BOXES,
        versusSlotRect,
        clearSigHistory,
        nearestSigScan,
        nearestSig,
        nearestSigWithShift,
        readDiffBox,
        barFeatures,
        overlayBarFeatures,
        identifyJacket,
        readMatchScreen,
        readVersusBanPick,
        readGeneralJacket,
        isGeneralRoomScreen
    };
})(typeof window !== 'undefined' ? window : globalThis);
