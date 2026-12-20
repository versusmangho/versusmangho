/* 일망호·프리스타일 대기방 표식 (VMH.GeneralLobby).
   ONLINE(126×32)·FREE(96×28) 기준 표식은 원본 PNG 8장을 textMask로 사전 이진화한 1비트 마스크다
   (69.7KB PNG → ~3.1KB 1비트 마스크, 비동기 디코딩 없이 즉시 준비 완료).
   기준과 공유 프레임 모두 주변 9×9 평균 대비 이진화 마스크로 비교한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};

    const PACKED_MARKS = [
        {
            rect: [170, 31, 126, 32],
            text: [0, 0, 126, 32],
            b64: [
                'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPgPgAeAhw8APjwAPPz/AYD/D+AD8OEDwA8fgA//fwDw/w/4AXj4APDDD8DD/x8A/v8H/gAePgD88Afw8P8HwB/4gz+Ahw8APvwBPHwAAPgB/OAd4OEDgA//AA8fAAA+AH54D3j4AODDf8DDBwDADwAf3gcePgD48D/w8AEA8APAh/eDhw8APrwPPHwAAHwA8OH54OEDgA/PBw8fDAAfAPx4fHj4AODD48PD/wfABwA+Hj8ePgD88Pjw8P8B8AGAj4ePhw8APzx8PPx/AHwA8OPB5+EDgA8fPg8fAAAfAHz48Hn4APDDg8/DBwDADwAfPvgePgD48MH38AEA4APghw/8hw8APnzgP3wAAPgB+OAD/uEDgA8f8A8fAAD8gD/4AH/4AODDB/jDBwAA/v8HPsAf/n/48AH+8PsHgP//gA/gh/8fP3wAP/z/AYD/H+AD8OH/xw8fgA//fwCA/wH4AHj4//HDB8DD/x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
                'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAPgAeAhw8APjwAPPz/AQD/D+AD8OEDwA8fgA//fwDw/w/4AXz4APDDD+DD/x8A/v8H/gAfPgD88Afw8P8HwB/4gT+Ahw8APvwBPHwAAPgB/OAf4OEDgA//AA8fAAA+AH54D3j4AODDf8DDBwDADwAf3gcePgD48D/w8AEA8APAh+eDhw8APrwPPHwAAHwA8OH54OEDgA/PBw8fDAAfAPx4fHj4AODD48PD/wfABwA+Hj4ePgD48Pjw8P8B8AGAj4ePhw8APjx8PPx/AHwA8OPB5+EDwA8PPg8fAAAfAHz48Hn4APDDh9/DBwDADwAfPvgePgD88MH38AEA4APghw/8hw8APnzgP3wAAPgB+OAD/uEDgA8f8A8fAAD8gD/4AH/4AODDB/jDBwAA/v8HPsAf/n/48AH+8PsHAP//gA/gh/8fP3wAP/z/AYD/H+AD8OH/xw8fgA//fwCA/wH4AHj4//HDB8DD/x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
                'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPgPgAeAhw8APjwAPPz/AYD/H+AD4OEDwA8fAA//fwDw/w/4AXz4APDDD+DD/x8A/v8H/gAfPgD88Afw8P8HwB/8gz+Ahw8AP/wBPHwAAPgB/OAf4OEDwA//AA8fAAA+AH74D3j4APDDf8DDBwDADwAf/gcePgD88D/w8AEA8APAh/eDhw8AP7wfPHwAAHwA8OP54OEDwA/PBw8fAgAfAPx4fHj4APDD48PD/wfABwA/Hj8ePgD88Pjx8P8B8AHAj4ePhw8APzx8PPx/AHwA8OPB5+EDwA8PPg8fDgAfAHz48Hv4APDDh9/DBwDADwAfPvgfPgD88MH/8AEA4APghw/8hw8AP3zgP3wAAPgB/OAD/uEDgA8f8A8fAAD8gT/4AH/4AODDB/jDBwAA/v8HPsAf/n/88AH+8P8HAP//gA/gh/8fP3wAP/z/AYD/H+AD8OH/xw8fgA//fwCA/wH4AHj4//HDB8DD/x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
                'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPgPgAeAhw8APjwAPPz/AYD/H+AD8OEDwA8fgA//fwDw/w/4AXj4APDDD+DD/x8A/v8H/gAfPgD88Afw8P8HwB/4gz+Ahw8AP/wBPHwAAPgB/OAf4OEDwA//AA8fAAA+AH74D3j4APDDf8DDBwDADwAf3gcePgD88D/w8AEA8APAh+eDhw8AP7wPPHwAAHwA8OP54OEDwA/PBw8fBAAfAPx4fHj4APDD48PD/wfABwA/Hj8ePgD88Pjx8P8B8AHAj4ePhw8APzx8PPx/AHwA8OPB5+EDwA8PPg8fCAAfAHz48Hv4APDDg9/DBwDADwAfPvgePgD88MH/8AEA4APghw/8hw8AP3zgP3wAAPgB/OAD/uEDgA8f8A8fAAD8gD/4AH/4AODDB/jDBwAA/v8HPsAf/n/88AH+8PsHgP//gA/gh/8fP3wAP/z/AYD/H+AD8OH/xw8fgA//fwCA/wH4AHj4//HDB8DD/x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
            ]
        },
        {
            rect: [920, 48, 96, 28],
            text: [0, 0, 96, 28],
            b64: [
                'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA+P/4H+D/4/8BAAAA+P/8f+D/4/8DAAAA+P/8/+D/4/8DAAAA+P/8/OH34/sBAAAAeAB48OEB4AEAAAAAeAB44OEB4AEAAAAAeAB44OEB4AEAAAAAeAB44OEB4AEAAAAAeAB48OH34PsAAAAA+D54+OD/4P8AAAAA+H/8f+D/4P8AAAAA+H/8P+D34HsAAAAA+AD8PuAD4AEAAAAAeAB4fOAB4AEAAAAAeAB4eOAB4AEAAAAAeAB4+OAB4AEAAAAA+AB88OED4AEAAAAA+AB88OH/4/8BAAAA+AB88OP/4/8DAAAA+AB84Of/4/8DAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
            ]
        }
    ];

    function dilate3x3(bits, width, height) {
        const out = new Uint8Array(bits.length);
        for (let y = 0; y < height; y++) {
            const y0 = Math.max(0, y - 1), y1 = Math.min(height - 1, y + 1);
            for (let x = 0; x < width; x++) {
                if (!bits[y * width + x]) continue;
                const x0 = Math.max(0, x - 1), x1 = Math.min(width - 1, x + 1);
                for (let yy = y0; yy <= y1; yy++) {
                    const row = yy * width;
                    for (let xx = x0; xx <= x1; xx++) out[row + xx] = 1;
                }
            }
        }
        return out;
    }

    function decodeMask(b64, width, height) {
        const bin = atob(b64);
        const n = width * height;
        const bits = new Uint8Array(n);
        let ink = 0;
        for (let i = 0; i < n; i++) {
            if ((i >> 3) < bin.length && (bin.charCodeAt(i >> 3) & (1 << (i & 7)))) {
                bits[i] = 1;
                ink++;
            }
        }
        return { bits, dilated: dilate3x3(bits, width, height), width, height, ink };
    }

    const marks = PACKED_MARKS.map(m => ({
        rect: m.rect,
        text: m.text,
        masks: m.b64.map(s => decodeMask(s, m.text[2], m.text[3]))
    }));

    const loaded = true;
    const error = null;
    const ready = Promise.resolve();

    let workCanvas = null;
    function textMask(source, rect, width, height) {
        if (!workCanvas) workCanvas = document.createElement('canvas');
        if (workCanvas.width !== width) workCanvas.width = width;
        if (workCanvas.height !== height) workCanvas.height = height;
        const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(source, ...rect, 0, 0, width, height);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        const gray = new Float32Array(width * height), sorted = new Float32Array(width * height);
        const stride = width + 1, sum = new Float64Array(stride * (height + 1));
        for (let y = 0; y < height; y++) {
            let row = 0;
            for (let x = 0; x < width; x++) {
                const i = y * width + x, p = i * 4;
                const v = (pixels[p] + pixels[p + 1] + pixels[p + 2]) / 3;
                gray[i] = v; sorted[i] = v; row += v;
                sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
            }
        }
        sorted.sort();
        const low = sorted[Math.floor(sorted.length * 0.2)], high = sorted[Math.floor(sorted.length * 0.9)];
        const threshold = (low + high) / 2;
        const bits = new Uint8Array(gray.length);
        let ink = 0;
        if (high - low >= 12) {
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
                const x0 = Math.max(0, x - 4), x1 = Math.min(width, x + 5);
                const y0 = Math.max(0, y - 4), y1 = Math.min(height, y + 5);
                const mean = (sum[y1 * stride + x1] - sum[y0 * stride + x1]
                    - sum[y1 * stride + x0] + sum[y0 * stride + x0]) / ((x1 - x0) * (y1 - y0));
                const i = y * width + x;
                if (gray[i] > threshold && gray[i] - mean >= 7) { bits[i] = 1; ink++; }
            }
        }
        return { bits, dilated: dilate3x3(bits, width, height), width, height, ink };
    }

    function maskDistance(a, b) {
        if (a.ink < 30 || b.ink < 30 || Math.min(a.ink, b.ink) / Math.max(a.ink, b.ink) < 0.45) return 1;
        const w = a.width, h = a.height, aBits = a.bits, bBits = b.bits, aDil = a.dilated, bDil = b.dilated;
        let best = 1;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            let missing = 0, extra = 0;
            for (let y = 0; y < h; y++) {
                const row = y * w, by = y + dy, ay = y - dy;
                const bRow = (by >= 0 && by < h) ? by * w : -1;
                const aRow = (ay >= 0 && ay < h) ? ay * w : -1;
                for (let x = 0; x < w; x++) {
                    const i = row + x;
                    if (aBits[i]) {
                        const bx = x + dx;
                        if (bRow < 0 || bx < 0 || bx >= w || !bDil[bRow + bx]) missing++;
                    }
                    if (bBits[i]) {
                        const ax = x - dx;
                        if (aRow < 0 || ax < 0 || ax >= w || !aDil[aRow + ax]) extra++;
                    }
                }
            }
            const d = Math.max(missing / a.ink, extra / b.ink);
            if (d < best) {
                best = d;
                if (best <= 0.2) return best;
            }
        }
        return best;
    }

    /* 프리스타일(솔로) 화면 표식 — 왼쪽 위 'FREESTYLE' 글자 (2560x1440 기준 [224, 31, 174, 32] → 58x11 1-bit NCC). */
    const FS_RECT = [224, 31, 174, 32];
    const FS_DW = 58, FS_DH = 11, FS_NCC_MIN = 0.60;
    const FS_TPL_B64 = 'AAAAAAAAAAAAAAAAAADg+32f94+Nj2E2DANjMwaG2TAcjMUY8Dzf5zEc48P4DAPGMIyBYTYMEIMwBobZ930Mw/sQBJZFEAjDAQAAAAAAAAA=';
    const FS_TPL = (() => {
        const bin = atob(FS_TPL_B64), n = FS_DW * FS_DH, t = new Float32Array(n);
        let mean = 0;
        for (let i = 0; i < n; i++) {
            const b = (i >> 3) < bin.length && (bin.charCodeAt(i >> 3) & (1 << (i & 7))) ? 1 : 0;
            t[i] = b; mean += b;
        }
        mean /= n;
        let norm = 0;
        for (let i = 0; i < n; i++) { t[i] -= mean; norm += t[i] * t[i]; }
        return { t, norm: Math.sqrt(norm) };
    })();

    let fsCanvas = null;
    function freestyleScore(frame, W, H) {
        if (!frame || !W || !H) return 0;
        const [rx, ry, rw, rh] = FS_RECT;
        if (!fsCanvas) fsCanvas = document.createElement('canvas');
        if (fsCanvas.width !== rw) fsCanvas.width = rw;
        if (fsCanvas.height !== rh) fsCanvas.height = rh;
        const ctx = fsCanvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(frame, rx * W / 2560, ry * H / 1440, rw * W / 2560, rh * H / 1440, 0, 0, rw, rh);
        const d = ctx.getImageData(0, 0, rw, rh).data;
        const lum = new Float32Array(rw * rh);
        let mean = 0;
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
            const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
            lum[p] = l; mean += l;
        }
        mean /= lum.length;
        const ds = new Float32Array(FS_DW * FS_DH);
        let dm = 0;
        for (let y = 0; y < FS_DH; y++) {
            const y0 = Math.floor(y * rh / FS_DH), y1 = Math.floor((y + 1) * rh / FS_DH);
            for (let x = 0; x < FS_DW; x++) {
                const x0 = x * 3, x1 = x0 + 3;
                let s = 0, n = 0;
                for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
                    const v = (lum[yy * rw + xx] - mean - 12) / 50;
                    s += v < 0 ? 0 : v > 1 ? 1 : v; n++;
                }
                const val = n ? s / n : 0;
                ds[y * FS_DW + x] = val; dm += val;
            }
        }
        dm /= ds.length;
        let dot = 0, norm = 0;
        for (let i = 0; i < ds.length; i++) { const a = ds[i] - dm; dot += a * FS_TPL.t[i]; norm += a * a; }
        return (norm > 0 && FS_TPL.norm > 0) ? dot / (Math.sqrt(norm) * FS_TPL.norm) : 0;
    }

    function isFreestyle(frame, W, H) {
        return freestyleScore(frame, W, H) >= FS_NCC_MIN;
    }

    function read(frame, W, H) {
        if (!frame || !W || !H) return { ready: loaded, match: false, freestyle: false, error };
        const fsScore = freestyleScore(frame, W, H);
        const freestyle = fsScore >= FS_NCC_MIN;
        if (freestyle) return { ready: true, match: true, freestyle: true, freestyleScore: fsScore, markers: [] };
        const results = marks.map(mark => {
            const [mx, my] = mark.rect, [x, y, w, h] = mark.text;
            const mask = textMask(frame, [(mx + x) * W / 2560, (my + y) * H / 1440, w * W / 2560, h * H / 1440], w, h);
            let distance = 1;
            for (const ref of mark.masks) {
                const d = maskDistance(mask, ref);
                if (d < distance) distance = d;
                if (distance <= 0.2) break;
            }
            return { distance, limit: 0.2, ink: mask.ink, match: distance <= 0.2 };
        });
        return { ready: true, match: results.every(result => result.match), freestyle: false, freestyleScore: fsScore, markers: results };
    }

    global.VMH.GeneralLobby = { read, ready, isFreestyle, freestyleScore };
})(typeof window !== 'undefined' ? window : globalThis);
