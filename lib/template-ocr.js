/* 공용 템플릿 OCR 프리미티브 — NCC 대조, Base64 uint8/1-bit 템플릿 디코딩,
   흰 글자 잉크 추출, 영역 평균 축소.
   lib/djmax-room.js(레벨·티어·채팅), scan/reader.js(점수), floor/lobby-marks.js(프리스타일)가 함께 쓴다. */
(function (global) {
    'use strict';

    function decodeBase64(b64) {
        if (!b64) return '';
        if (typeof global.atob === 'function') return global.atob(b64);
        if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64').toString('binary');
        return '';
    }

    /* uint8(0~255) 평탄화 템플릿 묶음 → [{ index, t: Float32Array, norm }] (평균 0, L2 노름 계산 완료) */
    function decodeUint8Templates(b64, count, len) {
        const bin = decodeBase64(b64);
        const out = [];
        if (!bin || bin.length < len * count) return out;
        for (let k = 0; k < count; k++) {
            const t = new Float32Array(len);
            let mean = 0;
            for (let i = 0; i < len; i++) { t[i] = bin.charCodeAt(k * len + i) / 255; mean += t[i]; }
            mean /= len;
            let norm = 0;
            for (let i = 0; i < len; i++) { t[i] -= mean; norm += t[i] * t[i]; }
            out.push({ index: k, t, norm: Math.sqrt(norm) });
        }
        return out;
    }

    /* 1-bit 패킹(LSB-first) 템플릿 묶음 → [{ index, t: Float32Array, norm }] */
    function decodeBitTemplates(b64, count, len) {
        const bin = decodeBase64(b64);
        const out = [];
        let bit = 0;
        for (let k = 0; k < count; k++) {
            const t = new Float32Array(len);
            let mean = 0;
            for (let i = 0; i < len; i++) {
                const b = (bit >> 3) < bin.length && (bin.charCodeAt(bit >> 3) & (1 << (bit & 7))) ? 1 : 0;
                t[i] = b; mean += b; bit++;
            }
            mean /= len;
            let norm = 0;
            for (let i = 0; i < len; i++) { t[i] -= mean; norm += t[i] * t[i]; }
            out.push({ index: k, t, norm: Math.sqrt(norm) });
        }
        return out;
    }

    /* 정규화 상관계수(NCC). tpl은 decode*Templates의 원소({ t, norm }) */
    function ncc(v, tpl) {
        let mean = 0;
        for (let i = 0; i < v.length; i++) mean += v[i];
        mean /= v.length;
        let dot = 0, norm = 0;
        for (let i = 0; i < v.length; i++) {
            const a = v[i] - mean;
            dot += a * tpl.t[i];
            norm += a * a;
        }
        return (norm > 0 && tpl.norm > 0) ? dot / (Math.sqrt(norm) * tpl.norm) : 0;
    }

    /* 프레임 영역에서 무채색 흰 글자 잉크(0~1)를 뽑는다 */
    function whiteInkRect(frame, rect, tw, th, lo = 95, span = 115, tintLimit = 70, tintSpan = 30) {
        const IH = global.VMH && global.VMH.ImgHash;
        const c = IH && IH.createCanvas ? IH.createCanvas(tw, th) : (() => {
            const el = document.createElement('canvas'); el.width = tw; el.height = th; return el;
        })();
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(frame, rect.x, rect.y, rect.w, rect.h, 0, 0, tw, th);
        const d = ctx.getImageData(0, 0, tw, th).data;
        const v = new Float32Array(tw * th);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
            const r = d[i], g = d[i + 1], b = d[i + 2];
            const mn = Math.min(r, g, b), mx = Math.max(r, g, b), tint = mx - mn;
            const x = (mn - lo) / span * Math.min(1, Math.max(0, (tintLimit - tint) / tintSpan));
            v[p] = x < 0 ? 0 : x > 1 ? 1 : x;
        }
        return { w: tw, h: th, v };
    }

    /* 2D 잉크 맵을 영역 평균으로 (tw×th) 크기로 줄인다 */
    function downsampleInk(g, tw, th, x0 = 0, y0 = 0, sw = g.w, sh = g.h, zeroAfter = 0) {
        const v = new Float32Array(tw * th);
        const sx = sw / tw, sy = sh / th;
        for (let y = 0; y < th; y++) {
            const ry0 = Math.floor(y * sy), ry1 = Math.max(ry0 + 1, Math.floor((y + 1) * sy));
            for (let x = 0; x < tw; x++) {
                const rx0 = Math.floor(x * sx), rx1 = Math.max(rx0 + 1, Math.floor((x + 1) * sx));
                let s = 0, n = 0;
                for (let yy = ry0; yy < ry1; yy++) {
                    const gy = y0 + yy;
                    for (let xx = rx0; xx < rx1; xx++) {
                        n++;
                        if (zeroAfter && xx >= zeroAfter) continue;
                        const gx = x0 + xx;
                        if (gx >= 0 && gx < g.w && gy >= 0 && gy < g.h) s += g.v[gy * g.w + gx];
                    }
                }
                v[y * tw + x] = n ? s / n : 0;
            }
        }
        return v;
    }

    const TemplateOcr = { decodeBase64, decodeUint8Templates, decodeBitTemplates, ncc, whiteInkRect, downsampleInk };
    if (global) {
        global.VMH = global.VMH || {};
        global.VMH.TemplateOcr = TemplateOcr;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = TemplateOcr;
})(typeof window !== 'undefined' ? window : globalThis);
