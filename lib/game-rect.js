/* 게임 화면(16:9) 영역 검출 — 창 테두리·제목 표시줄·21:9 양옆 흐린 여백을 제외한다.
   순수 기하 판별 모듈로, 화면 공유 루프와 붙여넣기 스샷이 함께 쓴다. */
(function (global) {
    'use strict';

    const cropToCanvas = (...a) => global.VMH.ImgHash.cropToCanvas(...a);

    const GAME_RATIO = 16 / 9, GAME_RATIO_TOL = 0.02;
    const FRAME_MAX_BORDER = 12;    // 이보다 두꺼운 창 테두리는 없다고 본다
    const FRAME_MAX_TITLE = 0.1;    // 제목 표시줄은 게임 화면 높이의 10% 이하 (배율 200%의 720p 창까지 들어온다)
    const FRAME_CORNER = 16;        // Windows 11 창은 모서리가 둥글어 빈 픽셀로 잡히므로 아래 테두리는 양 끝을 빼고 본다
    const LINE_MAX_RANGE = 16;      // 한 줄 안의 밝기 차이가 이하면 한 색 줄(테두리)
    const LINE_MAX_STEP = 24;       // 옆 줄과 색이 이만큼 다르면 거기서 게임 화면이 시작된 것
    const MIN_MEASURABLE_W = 320, MIN_MEASURABLE_H = 180;
    const SEAM_MIN = 40;            // 21:9 경계 열의 평균 색 차이(R+G+B) 최소값 (실측 최소 96)
    const SEAM_NOISE_RATIO = 8;     // 주변 열 차이 중앙값 대비 배율 (실측 30배 이상)

    const isFullRect = (r, W, H) => r.x === 0 && r.y === 0 && r.w === W && r.h === H;
    const cropNote = (r) => r.wide ? '21:9 양옆 여백 제외' : '창 테두리 제외';

    function uniformLine(d, cw, ch, index, vertical) {
        const n = vertical ? ch : cw, min = [255, 255, 255], max = [0, 0, 0], sum = [0, 0, 0];
        for (let k = 0; k < n; k++) {
            const i = (vertical ? k * cw + index : index * cw + k) * 4;
            for (let c = 0; c < 3; c++) { const v = d[i + c]; if (v < min[c]) min[c] = v; if (v > max[c]) max[c] = v; sum[c] += v; }
        }
        for (let c = 0; c < 3; c++) if (max[c] - min[c] > LINE_MAX_RANGE) return null;
        return sum.map(s => s / n);
    }

    function borderDepth(src, x, y, w, h, vertical, fromEnd) {
        const c = cropToCanvas(src, x, y, w, h);
        const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
        const n = vertical ? c.width : c.height;
        let depth = 0, prev = null;
        for (; depth < n; depth++) {
            const line = uniformLine(d, c.width, c.height, fromEnd ? n - 1 - depth : depth, vertical);
            if (!line || (prev && line.some((v, k) => Math.abs(v - prev[k]) > LINE_MAX_STEP))) break;
            prev = line;
        }
        return depth;
    }

    function columnSteps(src, x0, y0, sw, sh) {
        const c = cropToCanvas(src, x0, y0, sw, sh), cw = c.width, ch = c.height;
        const px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, ch).data;
        const d = new Float32Array(cw);
        for (let y = 0; y < ch; y++) {
            for (let x = 1; x < cw; x++) {
                const i = (y * cw + x) * 4;
                d[x] += Math.abs(px[i] - px[i - 4]) + Math.abs(px[i + 1] - px[i - 3]) + Math.abs(px[i + 2] - px[i - 2]);
            }
        }
        for (let x = 1; x < cw; x++) d[x] /= ch;
        return d;
    }

    function findWideRect(src, W, H, b) {
        const y0 = Math.round(H * 0.2), sh = Math.round(H * 0.6);
        const hMax = H - b, hMin = hMax / (1 + FRAME_MAX_TITLE);
        const xMin = Math.floor((W - hMax * GAME_RATIO) / 2) - 2, xMax = Math.ceil((W - hMin * GAME_RATIO) / 2) + 2;
        if (xMin < 1 || xMax <= xMin) return null;
        const sw = xMax - xMin + 2;
        const L = columnSteps(src, xMin - 1, y0, sw, sh);
        const R = columnSteps(src, W - xMax - 1, y0, sw, sh);
        const at = (d, i) => (i >= 1 && i < d.length) ? d[i] : 0;
        const edge = (d, i) => Math.max(at(d, i - 1), at(d, i), at(d, i + 1));
        let best = null;
        for (let x = xMin; x <= xMax; x++) {
            const li = x - (xMin - 1), ri = (W - x) - (W - xMax - 1);
            const score = Math.min(edge(L, li), edge(R, ri));
            if (!best || score > best.score) best = { x, score };
        }
        const all = Array.from(L).slice(1).concat(Array.from(R).slice(1)).sort((a, b2) => a - b2);
        const noise = all[all.length >> 1] || 0;
        if (!best || best.score < SEAM_MIN || best.score < noise * SEAM_NOISE_RATIO) return null;
        const w = W - 2 * best.x, h = w / GAME_RATIO;
        return { x: best.x, w, h, y: H - b - h };
    }

    function titleEdge(src, W, b, y0) {
        const c = cropToCanvas(src, b, y0 - 2, W - 2 * b, 4), cw = c.width;
        const px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, 4).data;
        let best = y0, bestD = -1;
        for (let k = 1; k <= 3; k++) {
            let d = 0;
            for (let x = 0; x < cw; x++) {
                const i = (k * cw + x) * 4, j = i - cw * 4;
                d += Math.abs(px[i] - px[j]) + Math.abs(px[i + 1] - px[j + 1]) + Math.abs(px[i + 2] - px[j + 2]);
            }
            if (d > bestD) { bestD = d; best = y0 - 2 + k; }
        }
        return best;
    }

    function wideRect(src, W, H, b, frameOk) {
        const r = findWideRect(src, W, H, b);
        if (!r) {
            if (b) return null;
            const w = H * GAME_RATIO;
            return { x: (W - w) / 2, y: 0, w, h: H, sure: false, wide: true };
        }
        if (r.y < -2 || r.y > r.h * FRAME_MAX_TITLE) return null;
        const y = r.y <= 2 ? 0 : titleEdge(src, W, b, Math.round(r.y)), h = H - b - y, w = h * GAME_RATIO;
        return { x: (W - w) / 2, y, w, h, sure: frameOk, wide: true };
    }

    function findGameRect(src, W, H) {
        if (!W || !H) return null;
        if (Math.abs(W / H - GAME_RATIO) <= GAME_RATIO_TOL) return { x: 0, y: 0, w: W, h: H, sure: true };
        if (W < MIN_MEASURABLE_W || H < MIN_MEASURABLE_H) return null;
        const n = FRAME_MAX_BORDER + 1, y0 = Math.round(H * 0.2), sh = Math.round(H * 0.6);
        const left = borderDepth(src, 0, y0, n, sh, true, false), right = borderDepth(src, W - n, y0, n, sh, true, true);
        const b = Math.min(left, right);
        const bottomOk = () => !b || borderDepth(src, b + FRAME_CORNER, H - n, W - 2 * b - 2 * FRAME_CORNER, n, false, true) >= b;
        if (W / H > GAME_RATIO) {
            const flat = b > FRAME_MAX_BORDER;
            return wideRect(src, W, H, flat ? 0 : b, !flat && left === right && bottomOk());
        }
        if (b > FRAME_MAX_BORDER) return null;
        const w = W - 2 * b, h = w / GAME_RATIO, y = H - b - h;
        if (y < 0 || y > h * FRAME_MAX_TITLE) return null;
        return { x: b, y, w, h, sure: left === right && bottomOk() };
    }

    const GameRect = { GAME_RATIO, isFullRect, cropNote, findGameRect };
    if (global) {
        global.VMH = global.VMH || {};
        global.VMH.GameRect = GameRect;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = GameRect;
})(typeof window !== 'undefined' ? window : globalThis);
