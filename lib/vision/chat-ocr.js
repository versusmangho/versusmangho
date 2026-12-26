/* 로비 티어 & 로비·대결 채팅 명령어 OCR.
   1-bit 다운샘플 템플릿 + NCC 대조(command-measure.js 산출물). */
(function (global) {
    'use strict';

    const OCR = global.VMH.TemplateOcr;
    const { rectOf } = global.VMH.Vision.PlateId;

    const TIER_RECT = { x: 144, y: 328, w: 376, h: 44 };
    const TIER_DW = 94, TIER_DH = 11, TIER_DIST_MAX = 0.35;
    const TIER_LIST = [
        ['IRON', 'IV'], ['IRON', 'III'], ['IRON', 'II'], ['IRON', 'I'],
        ['BRONZE', 'IV'], ['BRONZE', 'III'], ['BRONZE', 'II'], ['BRONZE', 'I'],
        ['SILVER', 'IV'], ['SILVER', 'III'], ['SILVER', 'II'], ['SILVER', 'I'],
        ['GOLD', 'IV'], ['GOLD', 'III'], ['GOLD', 'II'], ['GOLD', 'I'],
        ['PLATINUM', 'IV'], ['PLATINUM', 'III'], ['PLATINUM', 'II'], ['PLATINUM', 'I'],
        ['DIAMOND', 'IV'], ['DIAMOND', 'III'], ['DIAMOND', 'II'], ['DIAMOND', 'I'],
        ['MASTER', ''], ['GRAND MASTER', '']
    ];
    const TIER_TPL_B64 =
        'AAAAAAAAAAAAAAAA8eAhAAkAAAAAAABAZMwIQoIAAAAAAAAQkWGGkCEAAAAAAABEJJAiRAwAAAAAAADxCaQJMQEAAAAAAEA8AslCaAAAAAAAABCJQOIQCgAA' +
        'AAAAAERGiDAEAwAAAAAAABHjIQzBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxIOHAEQEAAAAAAAAkTEjCBEBAAAAAABARIYZQkQAAAAAAAAQkUCK' +
        'EBEAAAAAAADEJ5AmRAQAAAAAAABxCCQLEQEAAAAAAEAkAolDRAAAAAAAABAZIcIQEQAAAAAAAESMhzBEBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
        'EA8eghABAAAAAAAARMaMIUQAAAAAAAAAERlmCBEAAAAAAABARAIpQgQAAAAAAAAQn0CaEAEAAAAAAADEIZAsRAAAAAAAAACRCCQOEQAAAAAAAEBkhAhDBAAA' +
        'AAAAABAxHsIQAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQDx4CEIAAAAAAAAAEBkzhhAAAAAAAAAARGSYIQQAAAAAAAAAEQmkCAEAAAAAAABAfAJp' +
        'QgAAAAAAAAAQj0CyEAAAAAAAAABEIpA4BAAAAAAAAACRESIMAQAAAAAAAEDEeAhDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8PHgJ+PigQAAAA' +
        'YGbHzjCYARsGAAAAGBkZdgwmwIQAAAAARkYCPcMIMCMAAACAn49A2xA+jAwAAABg5CHQPIYAYwEAAAAYmwg2ziDAeAAAAADGZsaMEwgwDAAAAICfMR/D/n4M' +
        'AwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADw8eAj4+SARAAAAgJkdO8NgBswEAAAAYGRk2DGYADMBAAAAGBkJ9AwjwEwAAAAAfj4CbUP4MBMAAACAkYdA' +
        '8xgCzAQAAABgbCLYOIMAMwEAAAAYmxkzTiDATAAAAAB+xnwM+/sxEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPDw4CHg54MEAAAAAGZ27AyDGTADAAAA' +
        'gJGRYcdgAswAAAAAYGQk0DOMADMAAAAA+PkItA3hwwwAAAAARh4CzWMIMAMAAACAsYlg4wwCzAAAAABgbGbMOIEAMwAAAAD4GfMx7O/HDAAAAAAAAAAAAAAA' +
        'AAAAAAAAAAAAAAAAAAAAAMDDg4eAnw8CAAAAAJjZsTMMZsAAAAAAAEZGhh2DCTAAAAAAgJGRQM8wAgwAAAAA4Ocj0DaEDwMAAAAAGHkINI8hwAAAAAAAxiaC' +
        'jTMIMAAAAACAsZkx4wQCDAAAAADgZ8zHsL8fAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABOhEAfBxAIAAAAAEASYdhghw0DAAAAABhEEDIYYUIAAAAA' +
        'AAYRzAxGmBkAAAAAAE8EEp8PRgIAAAAAABaBxOCBkQAAAAAAgEXgMdhgPAAAAAAAIhEwDGYYBgAAAAAAT3wMvxGGAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
        'AAAAAAA4EQJ9HIAIAAAAAABJhGGDHSYCAAAAAGAQQchghIkAAAAAABhEMDMYYSIAAAAAADwRSHw+mAgAAAAAAFgEEoMHJgIAAAAAABaBx2CDiQAAAAAAiETA' +
        'MJhhIgAAAAAAPPEx/EaYCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADgRAj0cQACAAAAAAAkEYYNdpgAAAAAAIBBBCGDESYAAAAAAGAQwcxghAkAAAAA' +
        'APBEIPH5YAIAAAAAAGARSAwemAAAAAAAAFgEHoMNJgAAAAAAIBIBw2CGCQAAAAAA8MTH8BthAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAEyHQxwEA' +
        'AAAAAACQRBg22GEAAAAAAAAGEYQMRhgAAAAAAIBBBDODEQYAAAAAAMATgcTngwEAAAAAAIBFIDF4YAAAAAAAAGAReAw2GAAAAAAAgEgEDIMZBgAAAAAAwBMf' +
        'w2+EAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPDgEHxAgAAAAAADAnRvBHCQIAAAAAAAQMEgwBAkDAAAAAAAGDBYMQ0YAAAAAAIABgQXDEBkAAAAA' +
        'AGBcYMEwxAIAAAAAABg0SDAMoQAAAAAAAIwZE4xBOAAAAAAAAD58fD8QBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8OAQfEAkAAAAAAAAd24Ec5AZ' +
        'AAAAAABAwCDBEGQGAAAAAAAYMFgwDJkBAAAAAAAGBBYMQ2YAAAAAAIBxgQXDkBkAAAAAAGDQIMEwZAYAAAAAADBmTDAGmQEAAAAAAPjw8f1AZgAAAAAAAAAA' +
        'AAAAAAAAAAAAAAAAAAAAAAAAAAAAwIND8AERAAAAAAAA3LkRzEEGAAAAAAAAAYMEQ5ABAAAAAABgwGDBMGQAAAAAAAAYEFgwDBkAAAAAAADGBRYMQwYAAAAA' +
        'AIBBgwTDkAEAAAAAAMCYMcEYZAAAAAAAAODDx/cDGQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8OwQcEAAAAAAAAcOdGMAcBAAAAAAAABAwSDEEA' +
        'AAAAAACAAYMFwxAAAAAAAABgQGDBMAQAAAAAAAAYF1gwDAEAAAAAAAAGDRIMQwAAAAAAAABjxgRjEAAAAAAAAIAPH98PBAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
        'AAAAAAAAAAAAAI8A4SdBggQEBAIAQCZgcMyQIINhwwAAEAs4GHMkyHCYEAAAxAILxhQJUhQmBgAAmUCGMUmClIWZAADAI5hhTJYgKWEkAAAQCH4YEydIRhgP' +
        'AAAEgjDGhBkREYYBAACBP4gxQXwEhGEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADwChJ8ECRIQIAIAAJmAgTFDggyGiQAAQCzgYMyRIMNhIgAAEAssGFMk' +
        'SFGYCAAAZAIZxiQJUhYmAgAAj2CGMVmCpISJAABAIPhhTJwgGWEiAAAQCMIYE2ZERJgIAAAE/iDGBPERECYCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAI' +
        'EH4SJEhAgAAAAGQChtcMCTIYJgAAALGAgzFHggyHCQAAQCywYEyRIEVhAgAAkAlkGJMkSFmYAAAAPIIZxmQJkhImAAAAgeCHMXHCZIQJAABAIAhjTJgREWEC' +
        'AAAQ+IMYE8RHQJgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAjQPhJkCABAQAAAJAJGH4zJMhgGAAAAMQCDsYcCTIcBgAAALHAgjFFghSFAQAAQCaQYUyS' +
        'IGVhAAAA8AhmGJMlSEoYAAAABIIfxsQJkxMGAAAAgSCMMWFGRIQBAABA4A9iTBAfAWEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPgiAQHIJ8QIEAAGCO' +
        'cBzMnSEz2DAAABgmFIcT5EgQJgQAAAaJxeMGKxKMGQEAgEEis7TAkgRjZAAAYJCI7G2wLMEYCwAAGCZ/MxskThDGAwAAxkjQyIwJE4ZhAACAHxo0MD6C/GAY' +
        'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8CIJAcAjyAYkAAIA5wnEwd4bMYCYAAGCYUBxOkCNBmAkAABgkFo8brEgwZgIAAAaJzNICSxKMmQAAgEEisrfB' +
        'sgRjJgAAYJj8zWyQOEGYCQAAGCNBIzMmTBhmAgAAfmjQwPgI8oOZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADwIAgCwSHIBwQAAADmCIfA3BgygxkAAIBh' +
        'QmE4QY4EYQYAAGCQWDhusCLBmAEAABgkMkoLLEkwZgAAAAaJiNYCyxKMGQAAgGHyJ7NB4gRhBgAAYIwEicyYMGGYAQAA8CFBAuMjyA9mAAAAAAAAAAAAAAAA' +
        'AAAAAAAAAAAAAAAAAADAgyAIBIcgHwAAAACQIxwCc2PIDAYAAACECYXhBDkShAEAAABBQuG4wYoEYwAAAECQyCgtsCTBGAAAABAkIloLLEswBgAAAITJn8wG' +
        'iROEAQAAADESJDJjwoRhAAAAwIcECYyPID8YAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgSBwfh8HAAAAAABgYBgWxmADAAAAAAA4HMWAEAgBAAAAAAAc' +
        'RyMgBGIAAAAAAAClmXgInw8AAAAAAEBrIjBC4AEAAAAAAJCZH4gQyAAAAAAAAEQWFCMEYgAAAAAAAIEFewifEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
        'AAAAcHggAPCAgBA4v48DdzIMw+ZgMAwbYzBDgAjFsWEYjkNAGIwYIGLxbBCOojEQBiMG+MhsG4SyTDiEz4dxHiLTBiElMxhh8GCQxM+4YcjID0QYTDAmEjZu' +
        'DCIakhEGM/iIBw37gYCCPYTfGAAAAAAAAAAAAAAAAA==';

    const CHAT_AREA = { x: 128, y: 676, w: 600, h: 510 };
    const CHAT_LINES_MAX = 19, CHAT_LINE_STEP = 80 / 3, CHAT_LINE_H = 22;
    const VS_CHAT_AREA = { x: 955, y: 1100, w: 600, h: 222 };
    const VS_CHAT_LINES_MAX = 8;
    const CHAT_MARK_W = 17, CHAT_MARK_DW = 9, CHAT_MARK_DH = 11, CHAT_MARK_MAX = 0.36;
    const CHAT_WORD_W = 68, CHAT_WORD_DW = 34, CHAT_WORD_DH = 11, CHAT_CMD_MAX = 0.42;
    const CHAT_DIG_W = 14, CHAT_DIG_DW = 7, CHAT_DIG_DH = 11, CHAT_DIG_MAX = 0.42;
    const CHAT_CMDS = [
        { cmd: 'order', wordW: 40 },
        { cmd: 'info',  wordW: 40, hasArg: true },
        { cmd: 'song',  wordW: 22 },
        { cmd: 'song',  wordW: 40 },
        { cmd: 'tier',  wordW: 40 },
        { cmd: 'help',  wordW: 60 },
        { cmd: 'help',  wordW: 60 },
        { cmd: 'help',  wordW: 40 },
        { cmd: 'ready', wordW: 40 },
        { cmd: 'pick',  wordW: 40 }
    ];
    const CHAT_MARK_B64 = 'AAwQIkSJEAEClAgIAA==';
    const CHAT_CMD_B64 =
        'AAACAMCACAAAByIAAHPoAAAAMAIA+McJAACCLQAACaIAAAQAAgDwAwgAAAAAAABAAAAAPBkCACDmDwCAmSEAAE2GAAAC8QMA4AMBAMAYDAAAYv4AAHAAAAAA' +
        'AAAAAAAAAAA/AAAAgAAAAEACAAAAAwAAgH8AAAD8AAAA8AMAAAAIAAAAIAAAAAAAAACAAAAAwA8EAAAMOAAA3DgDAAAAAADgn38AAAwwAADMQAAAEAIBAIAH' +
        'AAAAAAAAAAAAAADwxAgAYJAkAIBBkgAAHs0DABgkCQBgkCQAAE+MAAAAAQIAAAQIAAAAAAAAAIAAAr554giIB80mYJo3kYB/wsQDAHkSCeCDhyLAGCOGAGOE' +
        'AAL44AEIAAAAAAAADkAAP8Z8AQQYEg0QwMcWwI8/TgAe/vABIPADBMBgiB/gnyEGAAB88AEAAAAAAAAAAMAPPwAAAYYAAATwAQAQAAAAwI9/AAAIMAAAMPgD' +
        'APhnCAAAAD8AAAAAAABAAQIAOOUJAICVIAAAXoIAAG4JAgAIJQgA4JUvAIBXngAAQAECAAAECAAAAAAAAAiIAAD8eAIAwMAIAAAHMwAAc5wAAADIAgD4BwgA' +
        'AAIBAAAIDAAAAOADAAAAAAAA';
    const CHAT_DIG_B64 = 'AAQDgUAgEBwAAICgiEAQBMEHAAAwNhAEAxJxAAAAAIYikXwgAAAAAHAADggI5gEAABAEg2MTiTgAAMAHgkAQCAIBAAAgLCILRyTyAAA=';

    const TIER_TPLS = OCR.decodeBitTemplates(TIER_TPL_B64, TIER_LIST.length, TIER_DW * TIER_DH);
    const CHAT_MARK_TPL = OCR.decodeBitTemplates(CHAT_MARK_B64, 1, CHAT_MARK_DW * CHAT_MARK_DH)[0];
    const CHAT_CMD_TPLS = OCR.decodeBitTemplates(CHAT_CMD_B64, CHAT_CMDS.length, CHAT_WORD_DW * CHAT_WORD_DH);
    const CHAT_DIG_TPLS = OCR.decodeBitTemplates(CHAT_DIG_B64, 8, CHAT_DIG_DW * CHAT_DIG_DH);

    function readLobbyTier(frame, W, H) {
        const ink = OCR.whiteInkRect(frame, rectOf(TIER_RECT, W, H), TIER_RECT.w, TIER_RECT.h);
        const ds = OCR.downsampleInk(ink, TIER_DW, TIER_DH);
        let best = -1, bestD = Infinity;
        for (let i = 0; i < TIER_TPLS.length; i++) {
            const d = 1 - OCR.ncc(ds, TIER_TPLS[i]);
            if (d < bestD) { bestD = d; best = i; }
        }
        if (best < 0 || bestD > TIER_DIST_MAX) return null;
        const [tier, div] = TIER_LIST[best];
        return { tier, div, label: div ? tier + ' ' + div : tier, dist: bestD };
    }

    function chatLineSig(ink, y0) {
        const yy = Math.max(0, Math.min(ink.h - CHAT_LINE_H, y0));
        const w = Math.min(240, ink.w);
        const ds = OCR.downsampleInk(ink, 32, 4, 0, yy, w, CHAT_LINE_H);
        let hex = '';
        for (let i = 0; i < 128; i += 4) {
            let nib = 0;
            for (let b = 0; b < 4; b++) if (ds[i + b] >= 0.15) nib |= (1 << b);
            hex += nib.toString(16);
        }
        return hex;
    }

    function chatSigDist(a, b) {
        if (!a || !b || a.length !== b.length) return 128;
        let d = 0;
        for (let i = 0; i < a.length; i++) {
            let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
            while (x) { d += x & 1; x >>= 1; }
        }
        return d;
    }

    /* ]:! 표식 탐색 (parseChatLine 분해 1/3) */
    function findChatMark(ink, y0) {
        let bestDist = Infinity, bestX = -1, bestY = y0;
        for (let x = 10; x < 420; x += 2) {
            const d = 1 - OCR.ncc(OCR.downsampleInk(ink, CHAT_MARK_DW, CHAT_MARK_DH, x, y0, CHAT_MARK_W, CHAT_LINE_H), CHAT_MARK_TPL);
            if (d < bestDist) { bestDist = d; bestX = x; }
        }
        for (let dy = -2; dy <= 2; dy++) {
            const yy = y0 + dy;
            if (yy < 0 || yy + CHAT_LINE_H > ink.h) continue;
            for (let dx = -2; dx <= 2; dx++) {
                const x = bestX + dx;
                if (x < 0 || x + CHAT_MARK_W > ink.w) continue;
                const d = 1 - OCR.ncc(OCR.downsampleInk(ink, CHAT_MARK_DW, CHAT_MARK_DH, x, yy, CHAT_MARK_W, CHAT_LINE_H), CHAT_MARK_TPL);
                if (d < bestDist) { bestDist = d; bestX = x; bestY = yy; }
            }
        }
        return bestDist <= CHAT_MARK_MAX ? { x: bestX, y: bestY } : null;
    }

    /* 명령어 단어 매칭 (parseChatLine 분해 2/3) */
    function matchChatCommand(ink, wx0, bestY) {
        let bestIdx = -1, bestCd = Infinity, bestWx = wx0;
        for (let dx = -2; dx <= 2; dx++) {
            const wx = wx0 + dx;
            const fullDs = OCR.downsampleInk(ink, CHAT_WORD_DW, CHAT_WORD_DH, wx, bestY, CHAT_WORD_W, CHAT_LINE_H);
            let argDs = null;
            for (let i = 0; i < CHAT_CMDS.length; i++) {
                const def = CHAT_CMDS[i];
                let ds = fullDs;
                if (def.hasArg) {
                    if (!argDs) argDs = OCR.downsampleInk(ink, CHAT_WORD_DW, CHAT_WORD_DH, wx, bestY, CHAT_WORD_W, CHAT_LINE_H, def.wordW);
                    ds = argDs;
                }
                const d = 1 - OCR.ncc(ds, CHAT_CMD_TPLS[i]);
                if (d < bestCd) { bestCd = d; bestIdx = i; bestWx = wx; }
            }
        }
        if (bestIdx < 0 || bestCd > CHAT_CMD_MAX) return null;
        return { def: CHAT_CMDS[bestIdx], wx: bestWx };
    }

    /* !정보 인자 숫자(1~8) 읽기 (parseChatLine 분해 3/3) */
    function readChatArgDigit(ink, bestWx, wordW, bestY, lastInk) {
        const colHas = (cx) => {
            let c = 0;
            for (let y = 0; y < CHAT_LINE_H; y++) if (ink.v[(bestY + y) * ink.w + cx] > 0.2) c++;
            return c >= 2;
        };
        let dx0 = -1, x = bestWx + wordW - 1;
        const xEnd = Math.min(ink.w, bestWx + wordW + 24);
        while (x < xEnd && x < bestWx + wordW + 5 && colHas(x)) x++;
        for (; x < xEnd; x++) { if (colHas(x)) { dx0 = x; break; } }
        if (dx0 < 0 || lastInk > dx0 + 18) return null;
        let bd = 0, bdd = Infinity;
        for (let sy = -1; sy <= 1; sy++) {
            const yy = bestY + sy;
            if (yy < 0 || yy + CHAT_LINE_H > ink.h) continue;
            for (let sx = -2; sx <= 2; sx++) {
                const ds = OCR.downsampleInk(ink, CHAT_DIG_DW, CHAT_DIG_DH, dx0 - 2 + sx, yy, CHAT_DIG_W, CHAT_LINE_H);
                for (let i = 0; i < CHAT_DIG_TPLS.length; i++) {
                    const d = 1 - OCR.ncc(ds, CHAT_DIG_TPLS[i]);
                    if (d < bdd) { bdd = d; bd = i + 1; }
                }
            }
        }
        return bdd <= CHAT_DIG_MAX ? bd : null;
    }

    function parseChatLine(ink, y0) {
        const mark = findChatMark(ink, y0);
        if (!mark) return null;
        const wx0 = mark.x + CHAT_MARK_W;
        let lastInk = wx0, gap = 0;
        for (let x = wx0; x < ink.w; x++) {
            let col = 0;
            for (let y = 0; y < CHAT_LINE_H; y++) if (ink.v[(mark.y + y) * ink.w + x] > 0.2) col++;
            if (col >= 2) { lastInk = x; gap = 0; }
            else if (lastInk > wx0 && ++gap >= 24) break;
        }
        const tailLen = lastInk - wx0 + 1;
        if (tailLen < 12 || tailLen > 80) return null;

        const hit = matchChatCommand(ink, wx0, mark.y);
        if (!hit) return null;
        if (!hit.def.hasArg) {
            if (lastInk > hit.wx + hit.def.wordW + 6) return null;
            return { cmd: hit.def.cmd, arg: null };
        }
        const arg = readChatArgDigit(ink, hit.wx, hit.def.wordW, mark.y, lastInk);
        return arg !== null ? { cmd: hit.def.cmd, arg } : null;
    }

    function readChatArea(frame, W, H, area, maxLines, yBase, opts) {
        const ink = OCR.whiteInkRect(frame, rectOf(area, W, H), area.w, area.h);
        const nonEmpty = [];
        for (let i = 0; i < maxLines; i++) {
            const y0 = Math.max(0, Math.min(ink.h - CHAT_LINE_H, Math.round(yBase + CHAT_LINE_STEP * i)));
            let px = 0;
            for (let y = 0; y < CHAT_LINE_H; y++) {
                const base = (y0 + y) * ink.w;
                for (let x = 0; x < 160; x++) if (ink.v[base + x] > 0.35) px++;
            }
            if (px >= 12) nonEmpty.push({ row: i, y0 });
        }
        const scanAll = !!(opts && opts.scanAll);
        const tail = (opts && opts.tail) || 4;
        const startIdx = scanAll ? 0 : Math.max(0, nonEmpty.length - tail);
        const lines = [];
        for (let k = startIdx; k < nonEmpty.length; k++) {
            const { row, y0 } = nonEmpty[k];
            const parsed = parseChatLine(ink, y0);
            const sig = chatLineSig(ink, y0);
            // 18줄 스크롤 시 Math.round(80/3*i) 반올림 위상(±1px) 변화를 흡수하기 위해 ±1px 시그니처를 함께 보관한다
            const sigs = [chatLineSig(ink, y0 - 1), sig, chatLineSig(ink, y0 + 1)];
            lines.push({ row, sig, sigs, cmd: parsed ? parsed.cmd : null, arg: parsed ? parsed.arg : null });
        }
        return { lines, totalLines: nonEmpty.length };
    }

    const readLobbyChat = (frame, W, H, opts) => readChatArea(frame, W, H, CHAT_AREA, CHAT_LINES_MAX, 0, opts);
    const readVersusChat = (frame, W, H, opts) => readChatArea(frame, W, H, VS_CHAT_AREA, VS_CHAT_LINES_MAX, 3, opts);

    global.VMH = global.VMH || {};
    global.VMH.Vision = global.VMH.Vision || {};
    global.VMH.Vision.ChatOcr = { readLobbyTier, readLobbyChat, readVersusChat, chatSigDist };
})(typeof window !== 'undefined' ? window : globalThis);
