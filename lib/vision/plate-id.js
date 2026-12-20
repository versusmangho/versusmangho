/* DJMAX VERSUS MATCH 명패 식별 · 아바타/명패 그림/닉네임 지문 · 화면 판별(로비/라운드/결과).
   좌표는 모두 2560x1440 기준 비율이며, 임계값은 images/plates 실측 마진에 고정돼 있다. */
(function (global) {
    'use strict';

    const IH = global.VMH.ImgHash;
    const PL = global.VMH.Vision.PlateLevel;
    const BASE_W = 2560, BASE_H = 1440;

    /* ── 화면 속 자리 (2560x1440 기준) ───────────────── */
    const LOBBY_PLATE = { x: 1966, y: 239.75, w: 414, h: 80, step: 320 / 3 };
    const LOBBY_ROWS = 8;
    const RESULT_PLATE = { y: 1160, w: 416, h: 80, xLeft: 272, xRight: 1872 };
    const ROUND_PLATE_Y = 1053;
    const ICON_INSET = 3 / 80, ICON_SIZE = 74 / 80;
    const ART_X0 = 84 / 80;
    const ART_COLS = 8, ART_ROWS = 4;
    const ART_SKIP = (cx, cy) => cx >= 6 && cy >= 2;

    const PROBE = {
        p1Badge: { x: 1805, y: 250, w: 86, h: 60 },
        p1Tag: { x: 960, y: 999, w: 110, h: 10 },
        p2Tag: { x: 960, y: 1146, w: 110, h: 10 },
        r1Band: { x: 1075, y: 272, w: 400, h: 24 },
        roundBar: { x: 1180, y: 2, w: 200, h: 10 }
    };
    const RESULT_BAND_RGB = [252, 95, 84];
    const RESULT_BAND_TOL = 40;
    const ROUND_BAR_RGB = [254, 27, 59];

    const DEFAULT_ICON_GRID = [196,165,237,192,155,232,166,105,186,163,98,180,184,141,219,198,165,237,201,157,237,177,102,187,151,48,136,152,48,136,167,81,167,201,157,237,212,157,237,181,71,157,172,48,135,172,48,136,182,76,161,212,157,237,221,148,228,202,73,160,196,49,136,197,51,138,210,100,185,225,157,238,236,157,237,231,129,210,218,49,137,224,87,171,237,156,236,236,157,238,244,157,234,240,65,153,238,48,136,238,51,140,244,136,218,245,158,236];

    /* ── 판정 임계값 (실측 기반) ───────────────── */
    const GRID_SEGMENTS = 6;
    const SAME_MAX_COLOR = 14;
    const SAME_MAX_HAM = 140;
    const ART_DIFF_MIN = 10;
    const ART_AVG_MIN_N = 4;
    const ART_AVG_SAME = 20;
    const ART_AVG_DIFF = 25;
    const ART_SPREAD_SCALE = 10;
    const ART_AVG_SAME_W = 17;
    const ART_AVG_DIFF_W = 22;
    const ART_AVG_CAP = 8;
    const AMBIGUOUS_RATIO = 1.6;
    const EMPTY_MAX_SD = 20;
    const FP_VERSION = 2;

    /* ── 닉네임 글자 지문 기준 ───────────────── */
    const NAME_NORM_H = 80;
    const NAME_X0 = 86;
    const NAME_X1 = 0.73;
    const NAME_Y0 = 3;
    const NAME_ROWS = 27;
    const BORDER_ROW_SHARE = 0.8;
    const BADGE_W = 12;
    const BLOB_MAX = 2;
    const NAME_GAP = 24;
    const NAME_CHUNK = 16;
    const NAME_START_SHIFT = 3;
    const NAME_DRIFT = 2;
    const TEXT_MIN = 130;
    const TEXT_TINT_MAX = 60;
    const FAINT_PER_COL = 2.5;
    const DARK_TEXT_MAX = 155;
    const PLAYING_TEXT_MAX = 100;
    const READY_PROBE_W = 40;
    const READY_ORANGE_SHARE = 0.4;
    const NAME_SAME_RATIO = 0.03;
    const NAME_SAME_RATIO_XRES = 0.08;
    const NAME_SCALE_TOL = 0.05;
    const NAME_AMBIGUOUS_GAP = 6;
    const COVER_EXCESS_MAX = 0.5;
    const NOISY_EXCESS_MAX = 1.0;
    const BADGE_LEN_TOL = 14;
    const COVER_MISS_MAX = 0.05;
    const NAME_SPAN_TAIL = 6;
    const NAME_PREFIX_W = 64;
    const NAME_RELINK_RATIO = 0.15;
    const NAME_SAMPLES_MAX = 4;
    const STROKE_RADIUS = 3, STROKE_CONTRAST = 10;
    const STROKE_MIN_HEIGHT = 75, STROKE_MIN_INK = 90;
    const STROKE_INK_BALANCE_MIN = 0.65;
    const STROKE_DIFFER_PRODUCT = 0.03;

    const px = (v, size, base) => v * size / base;
    const rectOf = (r, W, H) => ({ x: px(r.x, W, BASE_W), y: px(r.y, H, BASE_H), w: px(r.w, W, BASE_W), h: px(r.h, H, BASE_H) });
    const lobbyRowRect = (i, W, H) => rectOf({ x: LOBBY_PLATE.x, y: LOBBY_PLATE.y + LOBBY_PLATE.step * i, w: LOBBY_PLATE.w, h: LOBBY_PLATE.h }, W, H);
    const resultPlateRect = (side, W, H, y = RESULT_PLATE.y) => rectOf({ x: side === 'left' ? RESULT_PLATE.xLeft : RESULT_PLATE.xRight, y, w: RESULT_PLATE.w, h: RESULT_PLATE.h }, W, H);
    const roundPlateRect = (side, W, H) => resultPlateRect(side, W, H, ROUND_PLATE_Y);

    function iconOf(plateCanvas) {
        const h = plateCanvas.height, inset = h * ICON_INSET, size = h * ICON_SIZE;
        return IH.cropToCanvas(plateCanvas, inset, inset, size, size);
    }

    function artOf(plateCanvas) {
        const h = plateCanvas.height, x0 = Math.round(h * ART_X0), w = plateCanvas.width - x0;
        if (w < ART_COLS || h < ART_ROWS) return null;
        const d = plateCanvas.getContext('2d', { willReadFrequently: true }).getImageData(x0, 0, w, h).data;
        const out = [];
        for (let cy = 0; cy < ART_ROWS; cy++) {
            for (let cx = 0; cx < ART_COLS; cx++) {
                if (ART_SKIP(cx, cy)) continue;
                const xa = Math.round(cx * w / ART_COLS), xb = Math.round((cx + 1) * w / ART_COLS);
                const ya = Math.round(cy * h / ART_ROWS), yb = Math.round((cy + 1) * h / ART_ROWS);
                let r = 0, g = 0, b = 0, n = 0;
                for (let y = ya; y < yb; y++) {
                    for (let x = xa; x < xb; x++) { const i = (y * w + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
                }
                out.push(Math.round(r / n), Math.round(g / n), Math.round(b / n));
            }
        }
        return out;
    }

    function avgColor(src, r) {
        const c = IH.cropToCanvas(src, r.x, r.y, r.w, r.h);
        const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
        let sum = [0, 0, 0];
        for (let i = 0; i < d.length; i += 4) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; }
        const n = d.length / 4;
        return [sum[0] / n, sum[1] / n, sum[2] / n];
    }

    function lumSd(canvas) {
        const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0, sq = 0, n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) {
            const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
            sum += l; sq += l * l;
        }
        const mean = sum / n;
        return Math.sqrt(Math.max(0, sq / n - mean * mean));
    }

    /* ── 닉네임 마스크 추출 헬퍼 (nameMaskOf 분해) ───────────────── */
    const isMagenta = (r, g, b) => r >= 170 && b >= 150 && g <= 100;
    const isYellowStar = (r, g, b) => r >= 200 && g >= 170 && b <= 100;

    function detectOverlayState(d, rw, rh) {
        let orange = 0, playingPx = 0;
        const probeW = Math.min(rw, READY_PROBE_W);
        for (let y = NAME_Y0; y < rh; y++) {
            for (let x = 0; x < probeW; x++) {
                const i = (y * rw + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
                if (r >= 220 && g >= 90 && g <= 200 && b <= 110) orange++;
                else if (r >= 130 && r <= 220 && g <= 65 && b >= 75 && b <= 155 && r - g >= 90 && b - g >= 40) playingPx++;
            }
        }
        const playing = playingPx >= probeW * NAME_ROWS * READY_ORANGE_SHARE;
        const ready = orange >= probeW * NAME_ROWS * READY_ORANGE_SHARE || playing;
        return { ready, playing };
    }

    function binarizeNameBand(d, on, rw, rh, ready, darkMax, tinted) {
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
            const r = d[i], g = d[i + 1], b = d[i + 2], lo = Math.min(r, g, b);
            on[p] = ready ? (r <= darkMax ? 1 : 0)
                : (lo >= TEXT_MIN && (tinted || Math.max(r, g, b) - lo <= TEXT_TINT_MAX) ? 1 : 0);
        }
        for (let y = 0; y < rh; y++) {
            let n = 0;
            for (let x = 0; x < rw; x++) n += on[y * rw + x];
            if (n > rw * BORDER_ROW_SHARE) on.fill(0, y * rw, (y + 1) * rw);
        }
    }

    function scanNameMask(d, on, rw, rh) {
        const colorIn = (x, test) => {
            let n = 0;
            for (let y = NAME_Y0; y < rh; y++) {
                const i = (y * rw + x) * 4;
                if (test(d[i], d[i + 1], d[i + 2])) n++;
            }
            return n;
        };
        const badgeAt = (x) => {
            let pink = 0, star = 0;
            for (let j = x; j < Math.min(rw, x + BADGE_W); j++) {
                const y = colorIn(j, isYellowStar);
                if (colorIn(j, isMagenta) + y >= 4) pink++;
                star += y;
            }
            return pink >= BADGE_W / 2 && star >= 3;
        };
        const mask = [];
        let last = -1, badge = false;
        for (let x = 0; x < rw; x++) {
            if (last >= 0 && colorIn(x, isMagenta) >= 4 && badgeAt(x)) { badge = true; break; }
            let bits = 0;
            for (let y = NAME_Y0; y < rh; y++) if (on[y * rw + x]) bits |= 1 << (y - NAME_Y0);
            if (!bits && last >= 0 && x - last > NAME_GAP) break;
            mask.push(bits);
            if (bits) last = x;
        }
        mask.length = last + 1;
        return { mask, badge };
    }

    function countSolidBlobs(mask) {
        let blobs = 0;
        for (let i = 2; i < mask.length - 2; i++) {
            const v = mask[i - 2] & mask[i - 1] & mask[i] & mask[i + 1] & mask[i + 2];
            blobs += IH.popcnt32(v & (v >> 1) & (v >> 2) & (v >> 3) & (v >> 4));
        }
        return blobs;
    }

    function strokeMaskOf(d, w, h, ready) {
        const gray = new Float32Array(w * h), m = new Array(w).fill(0);
        for (let p = 0; p < gray.length; p++) {
            const i = p * 4;
            gray[p] = ready ? -d[i] : Math.min(d[i], d[i + 1], d[i + 2]);
        }
        const at = (x, y) => gray[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
        for (let y = NAME_Y0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const v = gray[y * w + x];
                const ridge = Math.max(Math.min(v - at(x - STROKE_RADIUS, y), v - at(x + STROKE_RADIUS, y)),
                    Math.min(v - at(x, y - STROKE_RADIUS), v - at(x, y + STROKE_RADIUS)));
                if (ridge >= STROKE_CONTRAST) m[x] |= 1 << (y - NAME_Y0);
            }
        }
        return { m };
    }

    function nameMaskOf(plateCanvas) {
        const k = NAME_NORM_H / plateCanvas.height;
        const sx0 = NAME_X0 / k, sw = plateCanvas.width * NAME_X1 - sx0;
        const rw = Math.round(sw * k), rh = NAME_Y0 + NAME_ROWS;
        if (rw < NAME_GAP) return null;
        const c = IH.createCanvas(rw, rh);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(plateCanvas, sx0, 0, sw, rh / k, 0, 0, rw, rh);
        const d = ctx.getImageData(0, 0, rw, rh).data;
        const on = new Uint8Array(rw * rh);

        const { ready, playing } = detectOverlayState(d, rw, rh);
        const darkMax = playing ? PLAYING_TEXT_MAX : DARK_TEXT_MAX;
        binarizeNameBand(d, on, rw, rh, ready, darkMax, false);
        let { mask, badge } = scanNameMask(d, on, rw, rh);

        // 물든 흰 글자 보정 — 밝은 노랑 그림 위의 흰 글자 가장자리가 물들어 성길 때 색차 기준 제외 후 재이진화
        if (!ready && mask.length) {
            let text = 0, tinted = 0;
            for (let y = NAME_Y0; y < rh; y++) {
                for (let x = 0; x < mask.length; x++) {
                    const i = (y * rw + x) * 4, lo = Math.min(d[i], d[i + 1], d[i + 2]);
                    if (lo < TEXT_MIN) continue;
                    if (on[y * rw + x]) text++; else tinted++;
                }
            }
            if (tinted > text && text < FAINT_PER_COL * mask.length) {
                binarizeNameBand(d, on, rw, rh, ready, darkMax, true);
                ({ mask, badge } = scanNameMask(d, on, rw, rh));
            }
        }
        if (!mask.length) return null;

        const blobs = countSolidBlobs(mask);
        const stroke = strokeMaskOf(d, rw, rh, ready);
        if (ready) stroke.m = stroke.m.slice(0, mask.length + NAME_SPAN_TAIL);
        return { m: mask, ready, playing, noisy: blobs > BLOB_MAX, badge, stroke };
    }

    /* ── 닉네임 비교 · 갤러리 병합 ───────────────── */
    function dilate(m) {
        const full = (1 << NAME_ROWS) - 1, out = new Array(m.length);
        for (let i = 0; i < m.length; i++) {
            const v = (m[i - 1] || 0) | m[i] | (m[i + 1] || 0);
            out[i] = (v | (v << 1) | (v >> 1)) & full;
        }
        return out;
    }
    const dilated = (m) => m._dil || (m._dil = dilate(m));

    function unmatched(a, db) {
        const full = (1 << NAME_ROWS) - 1;
        const sh = (v, dy) => (dy >= 0 ? v << dy : v >> -dy) & full;
        let total = 0, prevDx = 0;
        for (let s = 0; s < a.length; s += NAME_CHUNK) {
            const e = Math.min(a.length, s + NAME_CHUNK);
            const range = s ? NAME_DRIFT : NAME_START_SHIFT;
            let best = Infinity, bestDx = prevDx;
            for (let dx = prevDx - range; dx <= prevDx + range; dx++) {
                for (let dy = -2; dy <= 2; dy++) {
                    let miss = 0;
                    for (let i = s; i < e && miss < best; i++) miss += IH.popcnt32(a[i] & ~sh(db[i - dx] || 0, dy));
                    if (miss < best || (miss === best && Math.abs(dx - prevDx) < Math.abs(bestDx - prevDx))) { best = miss; bestDx = dx; }
                }
            }
            total += best;
            prevDx = bestDx;
        }
        return total;
    }

    function nameDist(a, b) {
        if (!a || !b || !a.length || !b.length) return Infinity;
        return unmatched(a, dilated(b)) + unmatched(b, dilated(a));
    }

    function textPixels(m) {
        if (m._px === undefined) m._px = m.reduce((n, v) => n + IH.popcnt32(v), 0);
        return m._px;
    }

    const otherState = (st) => st === 'ready' ? 'normal' : 'ready';
    function nameSamples(fp, st) {
        const first = fp.names && fp.names[st];
        return first ? [first, ...((fp.nameSamples && fp.nameSamples[st]) || [])].slice(0, NAME_SAMPLES_MAX) : [];
    }
    function copyNameSample(sample) {
        const out = { m: sample.m.slice(), h: sample.h, noisy: !!sample.noisy, badge: !!sample.badge };
        if (sample.stroke) out.stroke = Object.assign({}, sample.stroke, { m: sample.stroke.m.slice() });
        return out;
    }
    const nameQuality = s => (s.noisy ? 0 : 4) + (s.badge ? 2 : 0) + Math.min(s.h || 0, NAME_NORM_H) / NAME_NORM_H + (s.stroke ? 0.01 : 0);

    function sameScale(a, b) { return Math.abs(a.h - b.h) <= NAME_SCALE_TOL * Math.max(a.h, b.h); }
    const ratioOf = (a, b) => sameScale(a, b) ? NAME_SAME_RATIO : NAME_SAME_RATIO_XRES;

    function nameSpan(e) {
        const r = e.names && e.names.ready;
        return r && r.m.length ? r.m.length + NAME_SPAN_TAIL : 0;
    }
    function cutTo(m, w) {
        if (!w || m.length <= w) return m;
        if (m._cutW !== w) { m._cut = m.slice(0, w); m._cutW = w; }
        return m._cut;
    }
    function prefixRatio(pm, em, span) {
        const w = span || Math.min(pm.m.length, em.m.length, NAME_PREFIX_W) + NAME_SPAN_TAIL;
        const a = cutTo(pm.m, w), b = cutTo(em.m, w);
        const n = Math.min(textPixels(a), textPixels(b));
        return n ? nameDist(a, b) / n : Infinity;
    }

    function selectNameSamples(list) {
        const clean = list.filter(s => s && Array.isArray(s.m) && s.m.length && !s.noisy);
        const useful = clean.length ? clean : list.filter(s => s && Array.isArray(s.m) && s.m.length);
        const unique = [];
        for (const s of useful.slice().sort((a, b) => nameQuality(b) - nameQuality(a))) {
            if (unique.some(u => sameScale(u, s) && prefixRatio(u, s, 0) <= NAME_SAME_RATIO / 2)) continue;
            unique.push(s);
        }
        if (unique.length <= NAME_SAMPLES_MAX) return unique.map(copyNameSample);
        const chosen = [unique.shift()];
        while (chosen.length < NAME_SAMPLES_MAX && unique.length) {
            let best = 0, diversity = -1;
            unique.forEach((s, i) => {
                const d = Math.min(...chosen.map(u => (sameScale(s, u) ? 0 : 1) + prefixRatio(s, u, 0)));
                if (d > diversity) { diversity = d; best = i; }
            });
            chosen.push(unique.splice(best, 1)[0]);
        }
        return chosen.map(copyNameSample);
    }

    function mergeNameSamples(e, p) {
        const names = Object.assign({}, e.names), extra = Object.assign({}, e.nameSamples);
        for (const st of ['normal', 'ready']) {
            const selected = selectNameSamples([...nameSamples(e, st), ...nameSamples(p, st)]);
            if (!selected.length) continue;
            names[st] = selected[0];
            if (selected.length > 1) extra[st] = selected.slice(1); else delete extra[st];
        }
        e.names = names;
        if (Object.keys(extra).length) e.nameSamples = extra; else delete e.nameSamples;
    }

    function makeFingerprint(plateCanvas, icon) {
        icon = icon || iconOf(plateCanvas);
        const nm = nameMaskOf(plateCanvas);
        const nameState = nm ? (nm.ready ? 'ready' : 'normal') : null;
        const names = {};
        if (nm) names[nameState] = { m: nm.m, h: plateCanvas.height, noisy: nm.noisy, badge: nm.badge, stroke: nm.stroke };
        const art = nameState === 'normal' ? artOf(plateCanvas) : null;
        const lvr = nameState ? PL.readLevel(plateCanvas, nm.playing ? 'playing' : nameState === 'ready') : null;
        return {
            v: FP_VERSION,
            lv: lvr && lvr.sure ? (lvr.hidden ? 'h' : lvr.lv) : null,
            grid: IH.getColorGridFromCanvas(icon, GRID_SEGMENTS),
            aHash: IH.aHashFromCanvas(icon),
            dHash: IH.dHashFromCanvas(icon),
            art,
            artAvg: art ? art.slice() : null,
            artN: art ? 1 : 0,
            names, nameState
        };
    }

    function strokeEvidence(pm, em, st) {
        if (!pm.stroke || !em.stroke || !sameScale(pm, em)
            || pm.h < STROKE_MIN_HEIGHT || em.h < STROKE_MIN_HEIGHT) return null;
        const [r, n] = st === 'ready' ? [pm, em] : [em, pm];
        if (!n.noisy) return null;
        const w = Math.min(r.m.length, 210) + NAME_SPAN_TAIL;
        const a = cutTo(r.stroke.m, w), b = cutTo(n.stroke.m, w);
        const ap = textPixels(a), bp = textPixels(b);
        if (ap < STROKE_MIN_INK || bp < STROKE_MIN_INK) return null;
        if (Math.min(ap, bp) / Math.max(ap, bp) < STROKE_INK_BALANCE_MIN) return null;
        const miss = unmatched(a, dilated(b)) / ap, excess = unmatched(b, dilated(a)) / bp;
        return { miss, excess, score: miss * excess, different: miss * excess > STROKE_DIFFER_PRODUCT };
    }

    function nameEvidence(p, e) {
        const st = p.nameState, pm = st && p.names && p.names[st];
        if (!pm || !pm.m || !pm.m.length) return 'unknown';
        const samples = nameSamples(e, st);
        const clean = samples.filter(s => !s.noisy && s.h >= STROKE_MIN_HEIGHT && sameScale(pm, s) && textPixels(s.m) >= STROKE_MIN_INK);
        if (!pm.noisy && pm.h >= STROKE_MIN_HEIGHT && textPixels(pm.m) >= STROKE_MIN_INK && clean.length) {
            const ratios = clean.map(s => prefixRatio(pm, s, st === 'normal' ? nameSpan(e) : 0));
            if (ratios.some(r => r <= NAME_SAME_RATIO)) return 'same';
            if (ratios.every(r => r > NAME_RELINK_RATIO)
                && !samples.some(s => prefixRatio(pm, s, st === 'normal' ? nameSpan(e) : 0) <= NAME_RELINK_RATIO)) return 'different';
        }
        if (!samples.length && !p.animated && !e.animated) {
            const opposite = nameSamples(e, otherState(st));
            const comparisons = opposite.map(em => strokeEvidence(pm, em, st)).filter(Boolean);
            if (comparisons.length && comparisons.every(c => c.different)) return 'different';
        }
        return 'unknown';
    }
    const fpNameDiffers = (p, e) => nameEvidence(p, e) === 'different';

    function nameCompare(p, e) {
        if (fpNameDiffers(p, e)) return { d: Infinity, limit: 0, different: true };
        const st = p.nameState, en = e.names;
        if (!st || !en) return null;
        const pm = p.names[st];
        const same = nameSamples(e, st), samples = same.length ? same : nameSamples(e, otherState(st));
        if (!samples.length) return null;
        let best = null;
        for (const em of samples) {
            if (!same.length && (pm.noisy || em.noisy)) continue;
            const w = st === 'normal' && same.length && !pm.badge && !em.badge ? nameSpan(e) : 0;
            const a = cutTo(pm.m, w), b = cutTo(em.m, w);
            const c = { d: nameDist(a, b), limit: ratioOf(pm, em) * Math.min(textPixels(a), textPixels(b)) };
            if (!best || c.d / (c.limit || 1) < best.d / (best.limit || 1)) best = c;
        }
        return best || { uncomparable: true };
    }
    const nameOk = (c) => c && !c.uncomparable && c.d <= c.limit;

    function nameMasksMayBeSame(pm, em, st) {
        const [r, n] = st === 'ready' ? [pm, em] : [em, pm];
        const rp = textPixels(r.m);
        if (!rp || unmatched(r.m, dilated(n.m)) > Math.max(COVER_MISS_MAX, ratioOf(r, n)) * rp) return false;
        if (r.badge && n.badge && Math.abs(r.m.length - n.m.length) > BADGE_LEN_TOL) return false;
        const excess = unmatched(cutTo(n.m, r.m.length + NAME_SPAN_TAIL), dilated(r.m));
        if (excess <= (n.noisy ? NOISY_EXCESS_MAX : COVER_EXCESS_MAX) * rp) return true;
        if (!n.noisy) return false;
        const se = strokeEvidence(pm, em, st);
        return !!(se && !se.different);
    }

    function nameMayBeSame(p, e) {
        if (fpNameDiffers(p, e)) return false;
        const st = p.nameState;
        const samples = st ? nameSamples(e, otherState(st)) : [];
        if (!samples.length) return true;
        return samples.some(em => nameMasksMayBeSame(p.names[st], em, st));
    }

    function nameClose(p, e) {
        const st = p.nameState;
        if (!st || !e.names) return true;
        if (fpNameDiffers(p, e)) return false;
        const samples = nameSamples(e, st);
        if (!samples.length) return nameMayBeSame(p, e);
        return samples.some(em => prefixRatio(p.names[st], em, st === 'normal' ? nameSpan(e) : 0) <= NAME_RELINK_RATIO);
    }

    function sameReading(p, q) {
        if (!fpAvatarSame(p, q) || fpArtDiffers(p, q) || p.nameState !== q.nameState) return false;
        const st = p.nameState;
        return !st || prefixRatio(p.names[st], q.names[st], 0) <= NAME_SAME_RATIO;
    }

    /* ── 아바타 · 움직이는 명패 · 장부 병합 · 전체 대조 ───────────────── */
    function artAvgStale(p, e) {
        if (p.animated && !e.animated) return true;
        if (!e.animated || !p.artAvg || (p.artN || 0) < ART_AVG_MIN_N) return false;
        if (p.artSpread && !e.artSpread) return true;
        return !e.artAvg || (e.artN || 0) < ART_AVG_CAP;
    }

    function needsNameRefresh(p, e) {
        if (artAvgStale(p, e)) return true;
        if (p.lvStable && p.lv != null && p.lv !== e.lv) return true;
        const st = p.nameState;
        if (!st) return false;
        const sample = p.names[st], samples = nameSamples(e, st);
        const covered = samples.some(s => (!sample.stroke || s.stroke) && nameQuality(s) >= nameQuality(sample) && sameScale(sample, s)
            && prefixRatio(sample, s, 0) <= NAME_SAME_RATIO / 2);
        return ((!sample.noisy || !samples.some(s => !s.noisy)) && !covered) || (!!p.art && !e.art);
    }

    function mergeName(e, p) {
        mergeArt(e, p);
        if (p.lvStable && p.lv != null) { e.lv = p.lv; e.lvAt = Date.now(); }
        mergeNameSamples(e, p);
        if (p.art) e.art = p.art;
        delete e.name; delete e.nameH;
    }

    const fpColorDist = (a, b) => IH.colorDist(a.grid, b.grid);
    const fpHamDist = (a, b) => IH.hamDist(a.aHash, b.aHash) + IH.hamDist(a.dHash, b.dHash);
    const fpAvatarSame = (a, b) => fpColorDist(a, b) <= SAME_MAX_COLOR && fpHamDist(a, b) <= SAME_MAX_HAM;
    const fpNameSame = (a, b) => { const c = nameCompare(a, b); return !c || c.uncomparable || c.d <= c.limit; };
    const fpSame = (a, b) => fpAvatarSame(a, b) && !fpArtDiffers(a, b) && fpNameSame(a, b);
    const fpArtDist = (a, b) => (a.art && b.art ? IH.colorDist(a.art, b.art) : null);

    function artCellDist(a, b, ci) {
        const k = ci * 3;
        return (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2])) / 3;
    }

    function artWinStats(win) {
        const n = win.length, len = win[0].length;
        const avg = new Array(len).fill(0);
        for (const g of win) for (let k = 0; k < len; k++) avg[k] += g[k] / n;
        const artAvg = avg.map(Math.round);
        let artSpread = null;
        if (len >= 3 && len % 3 === 0) {
            const C = len / 3;
            artSpread = new Array(C);
            for (let c = 0; c < C; c++) {
                let sumSq = 0;
                for (const g of win) { const d = artCellDist(g, avg, c); sumSq += d * d; }
                artSpread[c] = Math.round(Math.sqrt(sumSq / n));
            }
        }
        return { artAvg, artSpread, artN: n };
    }

    function fpArtAvgDist(a, b) {
        if (!a.artAvg || !b.artAvg || a.artAvg.length !== b.artAvg.length) return null;
        if ((a.artN || 0) < ART_AVG_MIN_N || (b.artN || 0) < ART_AVG_MIN_N) return null;
        if (a.artSpread && b.artSpread && a.artSpread.length === b.artSpread.length && a.artAvg.length === a.artSpread.length * 3) {
            let wSum = 0, dSum = 0;
            for (let c = 0; c < a.artSpread.length; c++) {
                const sp = (a.artSpread[c] + b.artSpread[c]) / ART_SPREAD_SCALE;
                const w = 1 / (1 + sp * sp);
                dSum += w * artCellDist(a.artAvg, b.artAvg, c);
                wSum += w;
            }
            return wSum ? dSum / wSum : null;
        }
        return IH.colorDist(a.artAvg, b.artAvg);
    }

    function artVerdict(a, b) {
        if (!(a.animated || b.animated)) {
            const d = fpArtDist(a, b);
            return d === null ? null : (d <= ART_DIFF_MIN ? 'same' : 'differ');
        }
        const d = fpArtAvgDist(a, b);
        if (d === null) return 'unknown';
        const weighted = !!(a.artSpread && b.artSpread && a.artSpread.length === b.artSpread.length && a.artAvg && a.artAvg.length === a.artSpread.length * 3);
        const sameMax = weighted ? ART_AVG_SAME_W : ART_AVG_SAME;
        const diffMin = weighted ? ART_AVG_DIFF_W : ART_AVG_DIFF;
        return d <= sameMax ? 'same' : d > diffMin ? 'differ' : 'unknown';
    }
    const fpArtDiffers = (a, b) => artVerdict(a, b) === 'differ';
    const fpArtSame = (a, b) => artVerdict(a, b) === 'same';

    function bookFp(fp) {
        const out = Object.assign({}, fp);
        delete out.nameSamples;
        out.names = {};
        mergeNameSamples(out, fp);
        if (!fp.animated) { delete out.artAvg; delete out.artN; delete out.artSpread; }
        else {
            if (fp.artAvg) out.artAvg = fp.artAvg.slice();
            if (fp.artSpread) out.artSpread = fp.artSpread.slice();
        }
        if (out.lvStable && out.lv != null) out.lvAt = Date.now(); else delete out.lv;
        delete out.lvStable;
        return out;
    }

    function mergeArt(e, p) {
        if (p.animated) e.animated = true;
        if (!e.animated) { delete e.artAvg; delete e.artN; delete e.artSpread; return; }
        if (!p.artAvg || (p.artN || 0) < ART_AVG_MIN_N) return;
        const n = Math.min(p.artN, ART_AVG_CAP);
        if (!e.artAvg || !e.artN) {
            e.artAvg = p.artAvg.slice();
            if (p.artSpread) e.artSpread = p.artSpread.slice();
            e.artN = n;
            return;
        }
        const w = Math.min(e.artN, ART_AVG_CAP), t = w + n;
        for (let i = 0; i < e.artAvg.length; i++) e.artAvg[i] = Math.round((e.artAvg[i] * w + p.artAvg[i] * n) / t);
        if (p.artSpread) {
            if (!e.artSpread || e.artSpread.length !== p.artSpread.length) e.artSpread = p.artSpread.slice();
            else for (let c = 0; c < e.artSpread.length; c++) e.artSpread[c] = Math.round((e.artSpread[c] * w + p.artSpread[c] * n) / t);
        }
        e.artN = Math.min(t, ART_AVG_CAP);
    }

    const fpCurrent = (fp) => !!fp && fp.v === FP_VERSION;
    const isDefaultPlate = (fp) => IH.colorDist(fp.grid, DEFAULT_ICON_GRID) <= SAME_MAX_COLOR;

    function findMatch(fp, candidates, getFp, opts = {}) {
        const all = [];
        for (const cand of candidates) {
            const cfp = getFp ? getFp(cand) : cand;
            if (fpCurrent(cfp) && !fpArtDiffers(fp, cfp) && !PL.fpLevelDiffers(fp, cfp)
                && (!fpAvatarSame(fp, cfp) || !fpNameDiffers(fp, cfp))) all.push({ cand, fp: cfp, d: fpColorDist(fp, cfp) });
        }
        let pool = all;

        if (fp.nameState) {
            const near = all.filter(n => fpAvatarSame(fp, n.fp));
            for (const n of near) n.nc = nameCompare(fp, n.fp);
            const named = near.filter(n => nameOk(n.nc)).sort((x, y) => x.nc.d - y.nc.d);
            if (named.length) {
                if (named.length > 1 && named[1].nc.d - named[0].nc.d < NAME_AMBIGUOUS_GAP) {
                    return { ambiguous: true, candidates: named.map(n => n.cand) };
                }
                return { match: named[0].cand, dist: named[0].d, refreshName: needsNameRefresh(fp, named[0].fp) };
            }
            const art = near.filter(n => fpArtSame(fp, n.fp) && nameClose(fp, n.fp));
            if (art.length > 1) return { ambiguous: true, candidates: art.map(n => n.cand) };
            if (art.length) return { match: art[0].cand, dist: art[0].d, refreshName: true };
            const lvl = near.filter(n => PL.fpLevelSame(fp, n.fp) && ((n.nc && n.nc.uncomparable) || nameClose(fp, n.fp)));
            if (lvl.length > 1) return { ambiguous: true, candidates: lvl.map(n => n.cand) };
            if (lvl.length) return { match: lvl[0].cand, dist: lvl[0].d, refreshName: true };
            pool = all.filter(n => {
                const c = n.nc !== undefined ? n.nc : nameCompare(fp, n.fp);
                return !c || (opts.loose && nameClose(fp, n.fp));
            });
        }

        const near = pool.filter(n => fpAvatarSame(fp, n.fp)).sort((x, y) => x.d - y.d);
        if (!near.length) return null;
        let secondD = Infinity;
        for (const n of pool) if (n !== near[0] && n.d < secondD) secondD = n.d;
        if (secondD < Infinity && near[0].d * AMBIGUOUS_RATIO > secondD) {
            return { ambiguous: true, candidates: near.map(n => n.cand) };
        }
        return { match: near[0].cand, dist: near[0].d, refreshName: needsNameRefresh(fp, near[0].fp) };
    }

    function plateThumb(plateCanvas) {
        const w = 360, h = Math.round(w * plateCanvas.height / plateCanvas.width);
        const c = IH.createCanvas(w, h);
        c.getContext('2d').drawImage(plateCanvas, 0, 0, w, h);
        return c.toDataURL('image/jpeg', 0.72);
    }

    /* ── 화면 판별 & 명패 일괄 읽기 ───────────────── */
    function isLobbyScreen(frame, W, H) {
        const p1 = avgColor(frame, rectOf(PROBE.p1Badge, W, H));
        const t1 = avgColor(frame, rectOf(PROBE.p1Tag, W, H));
        const t2 = avgColor(frame, rectOf(PROBE.p2Tag, W, H));
        return (p1[0] - p1[1] > 50 && p1[1] - p1[2] > 30)
            && (t1[0] - t1[1] > 80 && t1[1] - t1[2] > 40)
            && (t2[1] - t2[0] > 100 && t2[2] - t2[0] > 100);
    }

    function colorDist(frame, probe, rgb, W, H) {
        const c = avgColor(frame, rectOf(probe, W, H));
        return Math.abs(c[0] - rgb[0]) + Math.abs(c[1] - rgb[1]) + Math.abs(c[2] - rgb[2]);
    }
    const colorNear = (frame, probe, rgb, W, H) => colorDist(frame, probe, rgb, W, H) <= RESULT_BAND_TOL;
    const isResultScreen = (frame, W, H) => colorNear(frame, PROBE.r1Band, RESULT_BAND_RGB, W, H);
    const isRoundScreen = (frame, W, H) => colorNear(frame, PROBE.roundBar, ROUND_BAR_RGB, W, H);

    function readPlate(frame, rect) {
        const x = Math.round(rect.x), y = Math.round(rect.y);
        const canvas = IH.cropToCanvas(frame, x, y, Math.round(rect.x + rect.w) - x, Math.round(rect.y + rect.h) - y);
        const icon = iconOf(canvas);
        if (lumSd(icon) < EMPTY_MAX_SD) return { empty: true };
        const fp = makeFingerprint(canvas, icon);
        return { empty: false, unknown: isDefaultPlate(fp), fp, canvas, thumb: () => plateThumb(canvas) };
    }

    function readLobby(frame, W, H) {
        const rows = [];
        for (let i = 0; i < LOBBY_ROWS; i++) rows.push(Object.assign({ index: i }, readPlate(frame, lobbyRowRect(i, W, H))));
        return { rows, pair: [rows[0], rows[1]] };
    }

    const readResult = (frame, W, H) => ({
        left: readPlate(frame, resultPlateRect('left', W, H)),
        right: readPlate(frame, resultPlateRect('right', W, H))
    });

    const readRound = (frame, W, H) => ({
        left: readPlate(frame, roundPlateRect('left', W, H)),
        right: readPlate(frame, roundPlateRect('right', W, H))
    });

    global.VMH = global.VMH || {};
    global.VMH.Vision = global.VMH.Vision || {};
    global.VMH.Vision.PlateId = {
        BASE_W, BASE_H, LOBBY_PLATE, LOBBY_ROWS, RESULT_BAND_TOL,
        rectOf, lobbyRowRect, resultPlateRect, roundPlateRect,
        avgColor, colorDist, colorNear,
        makeFingerprint, fpColorDist, fpHamDist, fpAvatarSame, fpArtDist, fpArtAvgDist, fpArtDiffers, fpArtSame,
        artVerdict, artWinStats, artCellDist, mergeArt, bookFp, fpCurrent, fpSame,
        findMatch, isDefaultPlate, plateThumb,
        nameMaskOf, nameDist, nameCompare, nameMayBeSame, nameClose, nameEvidence, fpNameDiffers,
        sameReading, mergeName, mergeNameSamples,
        isLobbyScreen, isResultScreen, isRoundScreen, readPlate, readLobby, readResult, readRound,
        SAME_MAX_COLOR, SAME_MAX_HAM, ART_DIFF_MIN, ART_AVG_MIN_N, ART_AVG_CAP,
        _internal: {
            unmatched, dilated, textPixels, prefixRatio, nameSpan, cutTo, ratioOf, NAME_SPAN_TAIL,
            nameSamples, selectNameSamples, NAME_SAMPLES_MAX, strokeEvidence, strokeMaskOf
        }
    };
})(typeof window !== 'undefined' ? window : globalThis);
