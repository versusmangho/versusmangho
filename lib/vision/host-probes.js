/* 자동 방장 봇이 보는 화면 색 표식 판별 — YOU/HOST 뱃지, F9 방장 메뉴,
   로비·대결 채팅 열림, 해체 알림, 방 목록, CREATE ROOM 창.
   실측: images/auto_versus/ · images/auto_restart/ · images/lobby_00*.png (2560x1440 기준) */
(function (global) {
    'use strict';

    const IH = global.VMH.ImgHash;
    const PID = global.VMH.Vision.PlateId;
    const { rectOf, colorDist, colorNear, LOBBY_PLATE, LOBBY_ROWS, RESULT_BAND_TOL } = PID;

    const YOU_TAG = { x: 1748, y: 270, w: 38, h: 18 };
    const HOST_BADGE = { x: 2318, y: 298, w: 62, h: 20 };
    const MENU_TAB = { y: 327, h: 5, room: { x: 840, w: 420 }, player: { x: 1300, w: 420 } };
    const MENU_ROW0_Y = 440;
    const MENU_ROWS = 8;
    const MENU_DOT = { x: 774, w: 22, h: 16 };
    const MENU_BTN_X = [1257, 1396, 1534, 1673];
    const MENU_BTN = { w: 126, h: 50 };
    const CHAT_BOX = { x: 120, y: 1201, w: 660, h: 6 };
    const BTN_PROFILE = 0, BTN_HOST = 1, BTN_PLAYER2 = 2, BTN_KICK = 3;

    const YOU_MIN = 0.5;
    const HOST_MIN = 0.4;
    const TAB_ON_MIN = 0.9;
    const TAB_OFF_MAX = 0.4;
    const DOT_MIN = 0.4;
    const BTN_MIN = 0.45;
    const CHAT_MIN = 0.5;

    const VS_BAND = [{ x: 1000, y: 56, w: 120, h: 10 }, { x: 1440, y: 56, w: 120, h: 10 }];
    const VS_BAND_RGB = [224, 38, 61];
    const VS_CHAT_BOX = { x: 960, y: 1338, w: 600, h: 4 };

    const QUIT_BTN = { x: 1050, y: 902, w: 436, h: 90 };
    const LIST_CHIPS = [{ x: 1548, y: 1363, w: 28, h: 20 }, { x: 1764, y: 1363, w: 28, h: 20 }];
    const CHIP_RGB = [155, 155, 155];
    const CHIP_TOL = 60;
    const CR_FIELD = { x: 1125, w: 600, h: 46, name: 652, pw: 724, cap: 796 };
    const CR_FIELD_RGB = [99, 81, 68];
    const CR_MARGIN = { x: 1748, y: 650, w: 60, h: 196 };
    const CR_MARGIN_RGB = [12, 12, 12];
    const CR_EDGE_H = 6;
    const CR_EDGES = {
        name: { x: 1200, y: 643, w: 450 },
        pw: { x: 1200, y: 715, w: 450 },
        cap: { x: 1200, y: 787, w: 450 },
        cancel: { x: 900, y: 867, w: 280 },
        create: { x: 1350, y: 867, w: 330 }
    };
    const CR_EDGE_MIN = 0.5;
    const CR_VERSUS = { x: 1450, y: 525, w: 250, h: 76 };
    const CR_VERSUS_RGB = [147, 108, 195];
    const CR_VERSUS_TOL = 60;
    const CR_TEXT = { x: 1150, w: 580, h: 40, name: 655, pw: 727 };
    const CR_TEXT_MIN = 0.004;

    const isYellow = (r, g, b) => r > 170 && g > 130 && b < 110 && r - b > 80 && g - b > 60;
    const isPink = (r, g, b) => r > 150 && r - g > 60 && r - b > 20 && b - g > -20;
    const isBright = (r, g, b) => Math.min(r, g, b) > 140;
    const shiftY = (r, dy) => ({ x: r.x, y: r.y + dy, w: r.w, h: r.h });

    function colorRatio(src, r, test) {
        const c = IH.cropToCanvas(src, r.x, r.y, r.w, r.h);
        const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (test(d[i], d[i + 1], d[i + 2])) n++;
        return d.length ? n / (d.length / 4) : 0;
    }

    function lobbyMarks(frame, W, H) {
        let youRow = -1;
        for (let i = 0; i < LOBBY_ROWS; i++) {
            if (colorRatio(frame, rectOf(shiftY(YOU_TAG, LOBBY_PLATE.step * i), W, H), isPink) >= YOU_MIN) { youRow = i; break; }
        }
        const hostBadge = colorRatio(frame, rectOf(HOST_BADGE, W, H), isYellow) >= HOST_MIN;
        return { youRow, hostBadge };
    }

    function hostMenu(frame, W, H) {
        const under = (t) => colorRatio(frame, rectOf({ x: t.x, y: MENU_TAB.y, w: t.w, h: MENU_TAB.h }, W, H), isYellow);
        const player = under(MENU_TAB.player), room = under(MENU_TAB.room);
        const tab = (player >= TAB_ON_MIN && room <= TAB_OFF_MAX) ? 'player'
                  : (room >= TAB_ON_MIN && player <= TAB_OFF_MAX) ? 'room' : null;
        if (!tab) return null;
        for (let i = 0; i < MENU_ROWS; i++) {
            const cy = MENU_ROW0_Y + LOBBY_PLATE.step * i;
            if (colorRatio(frame, rectOf({ x: MENU_DOT.x, y: cy - MENU_DOT.h / 2, w: MENU_DOT.w, h: MENU_DOT.h }, W, H), isYellow) < DOT_MIN) continue;
            const fills = MENU_BTN_X.map(x => colorRatio(frame, rectOf({ x, y: cy - MENU_BTN.h / 2, w: MENU_BTN.w, h: MENU_BTN.h }, W, H), isYellow));
            const top = fills.indexOf(Math.max.apply(null, fills));
            const only = fills[top] >= BTN_MIN && fills.every((v, j) => j === top || v < BTN_MIN / 3);
            return { tab, row: i, button: only ? top : -1, fills };
        }
        return { tab, row: -1, button: -1, fills: null };
    }

    const isChatOpen = (frame, W, H) => colorRatio(frame, rectOf(CHAT_BOX, W, H), isYellow) >= CHAT_MIN;
    const isVersusScreen = (frame, W, H) => VS_BAND.every(r => colorNear(frame, r, VS_BAND_RGB, W, H));
    const isVersusChatOpen = (frame, W, H) => colorRatio(frame, rectOf(VS_CHAT_BOX, W, H), isYellow) >= CHAT_MIN;
    const isDisbandBox = (frame, W, H) => colorRatio(frame, rectOf(QUIT_BTN, W, H), isYellow) >= 0.5;
    const isRoomList = (frame, W, H) => LIST_CHIPS.every(r => colorDist(frame, r, CHIP_RGB, W, H) <= CHIP_TOL);

    function createRoom(frame, W, H) {
        const field = (y) => colorDist(frame, { x: CR_FIELD.x, y, w: CR_FIELD.w, h: CR_FIELD.h }, CR_FIELD_RGB, W, H);
        if (field(CR_FIELD.name) > RESULT_BAND_TOL || field(CR_FIELD.pw) > RESULT_BAND_TOL
            || field(CR_FIELD.cap) > RESULT_BAND_TOL) return null;
        if (colorDist(frame, CR_MARGIN, CR_MARGIN_RGB, W, H) > RESULT_BAND_TOL) return null;
        let focus = 'mode';
        for (const [k, e] of Object.entries(CR_EDGES)) {
            if (colorRatio(frame, rectOf({ x: e.x, y: e.y, w: e.w, h: CR_EDGE_H }, W, H), isYellow) >= CR_EDGE_MIN) { focus = k; break; }
        }
        const text = (y) => colorRatio(frame, rectOf({ x: CR_TEXT.x, y, w: CR_TEXT.w, h: CR_TEXT.h }, W, H), isBright);
        return {
            versus: colorDist(frame, CR_VERSUS, CR_VERSUS_RGB, W, H) <= CR_VERSUS_TOL,
            focus,
            name: text(CR_TEXT.name) >= CR_TEXT_MIN,
            pw: text(CR_TEXT.pw) >= CR_TEXT_MIN
        };
    }

    global.VMH = global.VMH || {};
    global.VMH.Vision = global.VMH.Vision || {};
    global.VMH.Vision.HostProbes = {
        BTN_PROFILE, BTN_HOST, BTN_PLAYER2, BTN_KICK,
        lobbyMarks, hostMenu, isChatOpen, isVersusScreen, isVersusChatOpen,
        isDisbandBox, isRoomList, createRoom
    };
})(typeof window !== 'undefined' ? window : globalThis);
