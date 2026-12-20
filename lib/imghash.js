/* 지각 해시(perceptual hash) · 자켓 12×8 시그니처 · 트랙바 이진화 모음.
   층수 측정기·버망호 도우미·성과 스캔·generate-hashes.js가 함께 쓴다.
   주의: aHash/dHash/pHash/컬러그리드(4x4)/자켓 시그니처의 계산 방식은 generate-hashes.js와 반드시 같아야 한다. */
(function (global) {
    'use strict';

    let canvasFactory = (w, h) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        return c;
    };

    function setCanvasFactory(fn) {
        if (typeof fn === 'function') canvasFactory = fn;
    }

    function createCanvas(w, h) {
        return canvasFactory(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
    }

    /* 기준 해상도(기본 2560×1440) 좌표를 현재 프레임(W×H) 정수 사각형으로 환산한다 */
    function scaleRect(r, W, H, baseW = 2560, baseH = 1440) {
        const x = Math.round(r.x * W / baseW);
        const y = Math.round(r.y * H / baseH);
        const w = Math.max(1, Math.round((r.x + r.w) * W / baseW) - x);
        const h = Math.max(1, Math.round((r.y + r.h) * H / baseH) - y);
        return { x, y, w, h };
    }

    /* 원본의 (x, y, w, h)만 잘라낸 캔버스. 이후 해시는 모두 이 캔버스를 받는다 */
    function cropToCanvas(sourceImg, x, y, w, h) {
        const cw = Math.max(1, Math.round(w));
        const ch = Math.max(1, Math.round(h));
        const c = canvasFactory(cw, ch);
        c.getContext('2d', { willReadFrequently: true }).drawImage(sourceImg, x, y, w, h, 0, 0, cw, ch);
        return c;
    }

    /* 원본의 (x, y, w, h)를 (tw, th)로 그려 RGBA 픽셀 배열을 돌려준다 */
    function readPixels(sourceImg, x, y, w, h, tw, th) {
        const cw = Math.max(1, Math.round(tw || w));
        const ch = Math.max(1, Math.round(th || h));
        const c = canvasFactory(cw, ch);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(sourceImg, x, y, w, h, 0, 0, cw, ch);
        return { data: ctx.getImageData(0, 0, cw, ch).data, width: cw, height: ch, canvas: c };
    }

    function getGrayscaleFromCanvas(canvas, w, h) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const data = ctx.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
        for (let i = 0, p = 0; i < data.length; i += 4, p++) gray[p] = (data[i] + data[i + 1] + data[i + 2]) / 3.0;
        return gray;
    }

    /* 영역 평균(Box Filter) 기반 축소 그레이스케일 — drawImage 1회 축소의 에일리어싱을 줄여
       720p/1080p/1440p 간 aHash/dHash 편차를 낮춘다. 원본이 목표보다 작으면 기존 drawImage 경로를 쓴다. */
    function getBoxGrayscaleFromCanvas(canvas, tw, th) {
        const sw = canvas.width, sh = canvas.height;
        if (sw < tw || sh < th) {
            const c = canvasFactory(tw, th);
            c.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, tw, th);
            return getGrayscaleFromCanvas(c, tw, th);
        }
        const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
        const gray = new Float32Array(tw * th);
        for (let ty = 0; ty < th; ty++) {
            const y0 = Math.floor(ty * sh / th), y1 = Math.max(y0 + 1, Math.floor((ty + 1) * sh / th));
            for (let tx = 0; tx < tw; tx++) {
                const x0 = Math.floor(tx * sw / tw), x1 = Math.max(x0 + 1, Math.floor((tx + 1) * sw / tw));
                let sum = 0, n = 0;
                for (let y = y0; y < y1; y++) {
                    let rowOff = (y * sw + x0) * 4;
                    for (let x = x0; x < x1; x++, rowOff += 4) {
                        sum += (data[rowOff] + data[rowOff + 1] + data[rowOff + 2]) / 3.0;
                        n++;
                    }
                }
                gray[ty * tw + tx] = sum / n;
            }
        }
        return gray;
    }

    /* 칸별 평균 색. segments=4가 hashes.json과 맞는 기본값이고,
       명패 식별처럼 더 잘게 봐야 하는 곳은 호출부에서 segments를 올려 쓴다 */
    function getColorGridFromCanvas(canvas, segments = 4) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const w = canvas.width, h = canvas.height;
        const sw = w / segments, sh = h / segments;
        const colors = [];
        // 칸이 1픽셀보다 작아지면 getImageData가 폭 0으로 잘라 예외를 던진다
        // (아주 작은 그림을 붙여넣은 경우). 정상 크기에서는 sw/sh가 1 이상이라 값이 달라지지 않는다.
        const gw = Math.max(1, sw), gh = Math.max(1, sh);
        for (let sy = 0; sy < segments; sy++) {
            for (let sx = 0; sx < segments; sx++) {
                const data = ctx.getImageData(Math.min(sx * sw, w - gw), Math.min(sy * sh, h - gh), gw, gh).data;
                let r = 0, g = 0, b = 0, count = 0;
                for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; count++; }
                colors.push(Math.round(r / count), Math.round(g / count), Math.round(b / count));
            }
        }
        return colors;
    }

    function aHashFromCanvas(canvas) {
        const size = 16;
        const gray = getBoxGrayscaleFromCanvas(canvas, size, size);
        let avg = 0; for (let i = 0; i < gray.length; i++) avg += gray[i]; avg /= gray.length;

        const bits = [];
        for (let i = 0; i < 8; i++) {
            let val = 0;
            for (let j = 0; j < 32; j++) val = (val << 1) | (gray[i * 32 + j] >= avg ? 1 : 0);
            bits.push(val >>> 0);
        }
        return bits;
    }

    function dHashFromCanvas(canvas) {
        const size = 16;
        const gray = getBoxGrayscaleFromCanvas(canvas, size + 1, size);

        const bits = [];
        let bitCount = 0, currentVal = 0;
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const left = gray[y * (size + 1) + x], right = gray[y * (size + 1) + x + 1];
                currentVal = (currentVal << 1) | (left < right ? 1 : 0);
                bitCount++;
                if (bitCount % 32 === 0) { bits.push(currentVal >>> 0); currentVal = 0; }
            }
        }
        return bits;
    }

    function popcnt32(v) {
        v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
        return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
    }

    /* 배열(a/dHash)과 {hi,lo}(pHash) 두 형태를 모두 받는다 */
    function hamDist(a, b) {
        if (!a || !b) return Infinity;
        if (Array.isArray(a)) {
            if (!Array.isArray(b) || a.length !== b.length) return Infinity;
            let dist = 0;
            for (let i = 0; i < a.length; i++) dist += popcnt32((a[i] ^ b[i]) >>> 0);
            return dist;
        }
        if (Array.isArray(b)) return Infinity;
        return popcnt32((a.hi ^ b.hi) >>> 0) + popcnt32((a.lo ^ b.lo) >>> 0);
    }

    /* 칸별 평균 색 차이(0~255). 같은 길이의 컬러그리드·시그니처끼리 비교한다 */
    function colorDist(c1, c2) {
        if (!c1 || !c2 || c1.length !== c2.length) return Infinity;
        let dist = 0;
        for (let i = 0; i < c1.length; i++) dist += Math.abs(c1[i] - c2[i]);
        return dist / c1.length;
    }

    // 코사인 값은 N마다 같으므로 한 번만 계산해 둔다 (결과는 매번 계산할 때와 동일)
    const DCT_COS = {};
    function dctCosTable(N) {
        if (!DCT_COS[N]) {
            const t = new Float64Array(N * N), factor = Math.PI / N;
            for (let u = 0; u < N; u++) for (let x = 0; x < N; x++) t[u * N + x] = Math.cos((x + 0.5) * u * factor);
            DCT_COS[N] = t;
        }
        return DCT_COS[N];
    }

    function dct1D(vec, N) {
        const out = new Float32Array(N), cos = dctCosTable(N);
        for (let u = 0; u < N; u++) {
            let sum = 0; for (let x = 0; x < N; x++) sum += vec[x] * cos[u * N + x];
            out[u] = ((u === 0) ? Math.sqrt(1 / N) : Math.sqrt(2 / N)) * sum;
        }
        return out;
    }

    function pHashFromCanvas(canvas) {
        const N = 32, c = canvasFactory(N, N);
        c.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, N, N);
        const gray = getGrayscaleFromCanvas(c, N, N), tmp = new Array(N);
        for (let y = 0; y < N; y++) {
            const row = new Float32Array(N); for (let x = 0; x < N; x++) row[x] = gray[y * N + x];
            tmp[y] = dct1D(row, N);
        }
        const dct = new Array(N);
        for (let x = 0; x < N; x++) {
            const col = new Float32Array(N); for (let y = 0; y < N; y++) col[y] = tmp[y][x];
            const colD = dct1D(col, N);
            for (let y = 0; y < N; y++) { if (!dct[y]) dct[y] = new Float32Array(N); dct[y][x] = colD[y]; }
        }
        const vals = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (!(x === 0 && y === 0)) vals.push(dct[y][x]);
        const sorted = vals.slice().sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)];
        let hi = 0, lo = 0, i = 0;
        for (let y = 0; y < 8; y++) {
            for (let x = 0; x < 8; x++) {
                if (x === 0 && y === 0) continue;
                const bit = dct[y][x] > med ? 1 : 0;
                if (i < 32) hi = (hi << 1) | bit; else lo = (lo << 1) | bit;
                i++;
            }
        }
        if (i < 64) {
            const pad = 64 - i;
            if (pad <= 32) lo = (lo << pad) >>> 0; else { hi = (hi << (pad - 32)) >>> 0; lo = 0; }
        }
        return { hi: hi >>> 0, lo: lo >>> 0 };
    }

    /* ── 트랙바 이진화 (층수 측정기 · generate-hashes.js 공용) ───────────────── */
    function binarizeButton(canvas) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;
        for (let i = 0; i < data.length; i += 4) {
            const v = (data[i] >= 240 && data[i + 1] >= 240 && data[i + 2] >= 240) ? 255 : 0;
            data[i] = data[i + 1] = data[i + 2] = v;
            data[i + 3] = 255;
        }
        const out = canvasFactory(canvas.width, canvas.height);
        out.getContext('2d', { willReadFrequently: true }).putImageData(imageData, 0, 0);
        return out;
    }

    function binarizeDifficulty(canvas) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const data = imageData.data;
        for (let i = 0; i < data.length; i += 4) {
            const v = (data[i] <= 64 && data[i + 1] <= 64 && data[i + 2] <= 64) ? 255 : 0;
            data[i] = data[i + 1] = data[i + 2] = v;
            data[i + 3] = 255;
        }
        const out = canvasFactory(canvas.width, canvas.height);
        out.getContext('2d', { willReadFrequently: true }).putImageData(imageData, 0, 0);
        return out;
    }

    /* ── 12×8 자켓 시그니처 (층수 · 스캔 · generate-hashes.js 공용) ─────────────────
       BPM 글자(위)와 버튼/난이도 바(아래)가 덮지 않는 가운데 영역만 12×8 평균 색으로 뽑는다. */
    const SIG_W = 12, SIG_H = 8, SIG_X0 = 0.06, SIG_X1 = 0.94, SIG_Y0 = 0.2, SIG_Y1 = 0.78;

    function jacketSig(src, x, y, w, h) {
        const c = cropToCanvas(src, x + w * SIG_X0, y + h * SIG_Y0, w * (SIG_X1 - SIG_X0), h * (SIG_Y1 - SIG_Y0));
        const cw = c.width, ch = c.height;
        const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, ch).data;
        const out = new Uint8Array(SIG_W * SIG_H * 3);
        for (let cy = 0; cy < SIG_H; cy++) {
            for (let cx = 0; cx < SIG_W; cx++) {
                const xa = Math.floor(cx * cw / SIG_W), xb = Math.max(xa + 1, Math.floor((cx + 1) * cw / SIG_W));
                const ya = Math.floor(cy * ch / SIG_H), yb = Math.max(ya + 1, Math.floor((cy + 1) * ch / SIG_H));
                let r = 0, g = 0, b = 0, n = 0;
                for (let yy = ya; yy < yb; yy++) {
                    for (let xx = xa; xx < xb; xx++) {
                        const i = (yy * cw + xx) * 4;
                        r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
                    }
                }
                const o = (cy * SIG_W + cx) * 3;
                out[o] = Math.round(r / n);
                out[o + 1] = Math.round(g / n);
                out[o + 2] = Math.round(b / n);
            }
        }
        return out;
    }

    function jacketSigFromCanvas(canvas) {
        return jacketSig(canvas, 0, 0, canvas.width, canvas.height);
    }

    function sigDist(a, b) {
        let d = 0;
        for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
        return d / a.length;
    }

    function sigStats(sig) {
        let sum = 0;
        for (let i = 0; i < sig.length; i++) sum += sig[i];
        const mean = sum / sig.length;
        let sq = 0;
        for (let i = 0; i < sig.length; i++) { const d = sig[i] - mean; sq += d * d; }
        return { mean, norm: Math.sqrt(sq) };
    }

    function sigNcc(a, aMean, aNorm, b, bMean, bNorm) {
        if (aNorm <= 0 || bNorm <= 0) return -1;
        let dot = 0;
        for (let i = 0; i < a.length; i++) dot += (a[i] - aMean) * (b[i] - bMean);
        return dot / (aNorm * bNorm);
    }

    const ImgHash = {
        createCanvas, scaleRect, cropToCanvas, readPixels,
        getGrayscaleFromCanvas, getColorGridFromCanvas,
        aHashFromCanvas, dHashFromCanvas, pHashFromCanvas,
        popcnt32, hamDist, colorDist, setCanvasFactory,
        binarizeButton, binarizeDifficulty,
        SIG_W, SIG_H, SIG_X0, SIG_X1, SIG_Y0, SIG_Y1,
        jacketSig, jacketSigFromCanvas, sigDist, sigStats, sigNcc
    };
    if (global) {
        global.VMH = global.VMH || {};
        global.VMH.ImgHash = ImgHash;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = ImgHash;
})(typeof window !== 'undefined' ? window : globalThis);
