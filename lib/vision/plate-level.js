/* 명패 레벨 숫자 OCR 및 레벨 대조 규칙.
   닉네임 아래 'LV. 639'를 15×21 반 크기 NCC 템플릿으로 읽는다(level-measure.js 산출물). */
(function (global) {
    'use strict';

    const IH = global.VMH.ImgHash;
    const OCR = global.VMH.TemplateOcr;

    const NAME_NORM_H = 80;
    const LV_X0 = 95, LV_X1 = 245, LV_Y0 = 24, LV_Y1 = 80;
    const LV_PITCH = 30.5, LV_BX0 = 14, LV_BY0 = 4, LV_FULL_W = 30, LV_FULL_H = 42;
    const LV_BOX_W = LV_FULL_W / 2, LV_BOX_H = LV_FULL_H / 2;
    const LV_DIGITS_MAX = 3;
    const LV_INK_MIN = 0.06;
    const LV_SURE_INK_MIN = 0.08;
    const LV_MIN_H = 54;
    const LV_INK_MAX = 0.5;
    const LV_DIST_MAX = 0.30;
    const LV_SURE_RATIO = 0.6;
    const LV_DASH_X = 17, LV_DASH_P = 17, LV_DASH_TOL = 5, LV_DASH_Y = [18, 36], LV_SCAN_X1 = 110;
    const LV_RISE_MAX = 10;
    const LV_RISE_WINDOW_MS = 12 * 3600e3;

    // 숫자 틀 (0~9, 15x21 · 0~255) — level-measure.js templates가 생성
    const LV_TEMPLATES_B64 =
        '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';

    function makeLevelTemplates(bin) {
        const n = LV_BOX_W * LV_BOX_H, out = [];
        if (!bin || bin.length < n * 10) return out;
        for (let d = 0; d < 10; d++) {
            const t = new Float32Array(n);
            let mean = 0;
            for (let i = 0; i < n; i++) { t[i] = bin.charCodeAt(d * n + i) / 255; mean += t[i]; }
            mean /= n;
            let norm = 0;
            for (let i = 0; i < n; i++) { t[i] -= mean; norm += t[i] * t[i]; }
            out.push({ digit: d, t, norm: Math.sqrt(norm) });
        }
        return out;
    }

    const LV_TEMPLATES = (OCR && OCR.decodeUint8Templates)
        ? OCR.decodeUint8Templates(LV_TEMPLATES_B64, 10, LV_BOX_W * LV_BOX_H).map(x => ({ digit: x.index, t: x.t, norm: x.norm }))
        : makeLevelTemplates(LV_TEMPLATES_B64 && atob(LV_TEMPLATES_B64));

    function levelInk(plateCanvas, ready) {
        const k = NAME_NORM_H / plateCanvas.height;
        const w = LV_X1 - LV_X0, h = LV_Y1 - LV_Y0;
        if (plateCanvas.width * k < LV_X1) return null;
        const c = IH.createCanvas(w, h);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(plateCanvas, LV_X0 / k, LV_Y0 / k, w / k, h / k, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data;
        const v = new Float32Array(w * h);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
            const r = d[i], g = d[i + 1], b = d[i + 2];
            let x;
            if (ready === 'playing') x = (135 - r) / 80;
            else if (ready) x = (190 - r) / 110;
            else {
                const mn = Math.min(r, g, b), tint = Math.max(r, g, b) - mn;
                x = (mn - 120) / 100 * Math.min(1, Math.max(0, (90 - tint) / 30));
            }
            v[p] = x < 0 ? 0 : x > 1 ? 1 : x;
        }
        return { w, h, v };
    }

    function levelHalf(g) {
        const w = g.w >> 1, h = g.h >> 1, v = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = 2 * y * g.w + 2 * x;
            v[y * w + x] = (g.v[i] + g.v[i + 1] + g.v[i + g.w] + g.v[i + g.w + 1]) / 4;
        }
        return { w, h, v };
    }

    function levelBox(g, k, dx = 0, dy = 0) {
        const hg = g._half || (g._half = levelHalf(g));
        const x0 = Math.round((LV_BX0 + LV_PITCH * k) / 2) + dx, y0 = (LV_BY0 >> 1) + dy;
        if (x0 + LV_BOX_W > hg.w + 2) return null;
        const v = new Float32Array(LV_BOX_W * LV_BOX_H);
        let ink = 0;
        for (let y = 0; y < LV_BOX_H; y++) for (let x = 0; x < LV_BOX_W; x++) {
            const sx = x0 + x, sy = y0 + y;
            const val = (sx >= 0 && sx < hg.w && sy >= 0 && sy < hg.h) ? hg.v[sy * hg.w + sx] : 0;
            v[y * LV_BOX_W + x] = val; ink += val;
        }
        return { v, ink: ink / v.length };
    }

    function readLevelDigit(g, k, tpls, dxHint) {
        const best = new Array(10).fill(Infinity), at = new Array(10).fill(0);
        const range = dxHint === undefined ? [-2, 2] : [dxHint - 1, dxHint + 1];
        let ink = 0;
        for (let dx = range[0]; dx <= range[1]; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const box = levelBox(g, k, dx, dy);
                if (!box) continue;
                if (dx === (dxHint || 0) && dy === 0) ink = box.ink;
                for (const t of tpls) {
                    const dist = 1 - OCR.ncc(box.v, t);
                    if (dist < best[t.digit]) { best[t.digit] = dist; at[t.digit] = dx; }
                }
            }
        }
        const order = best.map((dist, d) => ({ d, dist })).sort((a, b) => a.dist - b.dist);
        const [a, b] = order;
        return { d: a.d, dist: a.dist, ratio: b.dist > 0 ? a.dist / b.dist : 1, dx: at[a.d], ink };
    }

    function levelHidden(g) {
        const cols = new Uint8Array(g.w);
        let top = g.h, bot = -1;
        for (let y = LV_BY0 + 3; y < Math.min(g.h, LV_BY0 + LV_FULL_H); y++) {
            for (let x = LV_BX0; x < Math.min(g.w, LV_SCAN_X1); x++) {
                if (g.v[y * g.w + x] > 0.5) { cols[x] = 1; top = Math.min(top, y); bot = Math.max(bot, y); }
            }
        }
        if (bot < 0 || bot - top > 4 || top < LV_DASH_Y[0] || bot > LV_DASH_Y[1]) return false;
        const runs = [];
        let st = -1;
        for (let x = LV_BX0; x <= LV_SCAN_X1; x++) {
            const on = x < LV_SCAN_X1 && cols[x];
            if (on && st < 0) st = x;
            if (!on && st >= 0) { runs.push([st, x - 1]); st = -1; }
        }
        return runs.length === 3 && runs.every(([x0, x1], k) =>
            x1 - x0 >= 7 && x1 - x0 <= 15 && Math.abs(x0 - (LV_DASH_X + LV_DASH_P * k)) <= LV_DASH_TOL);
    }

    function readLevel(plateCanvas, ready, tpls = LV_TEMPLATES) {
        if (!tpls.length) return null;
        const g = levelInk(plateCanvas, ready);
        if (!g) return null;
        if (levelHidden(g)) return { hidden: true, sure: true };
        let text = '', worst = 0, dx, maxInk = 0, sure = true;
        for (let k = 0; k < LV_DIGITS_MAX; k++) {
            const r = readLevelDigit(g, k, tpls, dx);
            if (r.ink < LV_INK_MIN) break;
            if (r.dist > LV_DIST_MAX) { if (!text) return null; sure = false; }
            text += r.d;
            dx = r.dx;
            worst = Math.max(worst, r.ratio);
            maxInk = Math.max(maxInk, r.ink);
        }
        if (!text) return null;
        if (worst > LV_SURE_RATIO || maxInk > LV_INK_MAX || maxInk < LV_SURE_INK_MIN || plateCanvas.height < LV_MIN_H) sure = false;
        return { lv: +text, sure, ratio: worst, ink: maxInk };
    }

    function fpLevelDiffers(p, e) {
        if (p.lv == null || e.lv == null) return false;
        if (p.lv === 'h' || e.lv === 'h') return false;
        if (p.lv < e.lv) return true;
        return !!e.lvAt && Date.now() - e.lvAt < LV_RISE_WINDOW_MS && p.lv - e.lv > LV_RISE_MAX;
    }

    function fpLevelSame(p, e) {
        return typeof p.lv === 'number' && p.lv === e.lv;
    }

    global.VMH = global.VMH || {};
    global.VMH.Vision = global.VMH.Vision || {};
    global.VMH.Vision.PlateLevel = {
        readLevel, fpLevelDiffers, fpLevelSame,
        levelInk, levelBox, makeLevelTemplates,
        LV_BOX_W, LV_BOX_H, LV_INK_MAX
    };
})(typeof window !== 'undefined' ? window : globalThis);
