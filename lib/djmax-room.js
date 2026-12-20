/* DJMAX VERSUS MATCH 비전 Facade — lib/vision/* 4개 모듈을 VMH.Room으로 조합한다.
   모듈 순서: lib/imghash.js → lib/template-ocr.js →
              lib/vision/plate-level.js → plate-id.js → host-probes.js → chat-ocr.js → lib/djmax-room.js */
(function (global) {
    'use strict';

    const V = global.VMH && global.VMH.Vision;
    if (!V || !V.PlateId || !V.PlateLevel || !V.HostProbes || !V.ChatOcr) {
        throw new Error('lib/djmax-room.js requires lib/vision/{plate-level,plate-id,host-probes,chat-ocr}.js');
    }
    const { PlateId: P, PlateLevel: L, HostProbes: H, ChatOcr: C } = V;

    global.VMH.Room = {
        LOBBY_ROWS: P.LOBBY_ROWS, BASE_W: P.BASE_W, BASE_H: P.BASE_H,
        lobbyRowRect: P.lobbyRowRect, resultPlateRect: P.resultPlateRect, roundPlateRect: P.roundPlateRect,
        makeFingerprint: P.makeFingerprint, fpColorDist: P.fpColorDist, fpHamDist: P.fpHamDist,
        fpAvatarSame: P.fpAvatarSame, fpArtDist: P.fpArtDist, fpArtAvgDist: P.fpArtAvgDist,
        fpArtDiffers: P.fpArtDiffers, fpArtSame: P.fpArtSame,
        artVerdict: P.artVerdict, artWinStats: P.artWinStats, artCellDist: P.artCellDist,
        mergeArt: P.mergeArt, bookFp: P.bookFp, fpCurrent: P.fpCurrent, fpSame: P.fpSame,
        findMatch: P.findMatch, isDefaultPlate: P.isDefaultPlate, plateThumb: P.plateThumb,
        nameMaskOf: P.nameMaskOf, nameDist: P.nameDist, nameCompare: P.nameCompare,
        nameMayBeSame: P.nameMayBeSame, nameClose: P.nameClose, nameEvidence: P.nameEvidence,
        fpNameDiffers: P.fpNameDiffers, sameReading: P.sameReading,
        mergeName: P.mergeName, mergeNameSamples: P.mergeNameSamples,
        readLevel: L.readLevel, fpLevelDiffers: L.fpLevelDiffers, fpLevelSame: L.fpLevelSame,
        isLobbyScreen: P.isLobbyScreen, isResultScreen: P.isResultScreen, isRoundScreen: P.isRoundScreen,
        readPlate: P.readPlate, readLobby: P.readLobby, readResult: P.readResult, readRound: P.readRound,
        // 자동 방장 봇(auto-host.js) 표식 & 티어·채팅 OCR
        lobbyMarks: H.lobbyMarks, hostMenu: H.hostMenu, isChatOpen: H.isChatOpen,
        isVersusScreen: H.isVersusScreen, isVersusChatOpen: H.isVersusChatOpen,
        isDisbandBox: H.isDisbandBox, isRoomList: H.isRoomList, createRoom: H.createRoom,
        readLobbyTier: C.readLobbyTier, readLobbyChat: C.readLobbyChat,
        readVersusChat: C.readVersusChat, chatSigDist: C.chatSigDist,
        BTN_PROFILE: H.BTN_PROFILE, BTN_HOST: H.BTN_HOST, BTN_PLAYER2: H.BTN_PLAYER2, BTN_KICK: H.BTN_KICK,
        SAME_MAX_COLOR: P.SAME_MAX_COLOR, SAME_MAX_HAM: P.SAME_MAX_HAM,
        ART_DIFF_MIN: P.ART_DIFF_MIN, ART_AVG_MIN_N: P.ART_AVG_MIN_N, ART_AVG_CAP: P.ART_AVG_CAP,
        // 명패·레벨 테스트가 판정 여유를 재는 내부 함수
        _internal: Object.assign({}, P._internal, {
            levelInk: L.levelInk, levelBox: L.levelBox, makeLevelTemplates: L.makeLevelTemplates,
            LV_BOX_W: L.LV_BOX_W, LV_BOX_H: L.LV_BOX_H, LV_INK_MAX: L.LV_INK_MAX
        })
    };
})(typeof window !== 'undefined' ? window : globalThis);
