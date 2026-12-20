/* 자동 방장 봇 — 방 해체 시 같은 방 다시 만들기 (VMH.BotRecreate).
   '방이 해체되었습니다' 알림 → Enter → 방 목록 → F3 → CREATE ROOM 창 → VERSUS·이름·비밀번호 → 생성. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Room = global.VMH.Room;
    const D = global.VMH.BotDriver;
    const { opts, state } = D;

    const CR_NAME = { mode: '모드', name: '방 이름', pw: '비밀번호', cap: '최대 인원', cancel: '취소', create: '생성' };

    async function createBox(want) {
        const g = await D.frame();
        if (!g) D.stop('화면을 못 받았습니다 (공유가 멈춰 있을 수 있습니다)');
        const b = Room.createRoom(g.frame, g.W, g.H);
        if (!b) D.stop('CREATE ROOM 창이 보이지 않습니다');
        if (want && b.focus !== want) D.stop(CR_NAME[want] + ' 칸이 아니라 ' + CR_NAME[b.focus] + ' 칸에 있습니다');
        return b;
    }

    async function downTo(want) {
        await D.key('down');
        const b = await D.waitFor((f, W, H) => { const x = Room.createRoom(f, W, H); return x && x.focus === want ? x : null; });
        if (!b) D.stop(CR_NAME[want] + ' 칸으로 내려가지 않았습니다');
        return b;
    }

    function roomText(tpl) {
        const d = new Date(), p2 = (n) => (n < 10 ? '0' : '') + n;
        const mm = p2(d.getMonth() + 1), dd = p2(d.getDate());
        return tpl.replace(/\{날짜\}/g, mm + dd).replace(/\{월\}/g, mm).replace(/\{일\}/g, dd).trim();
    }

    async function fillField(which, text) {
        await D.clip(text);
        for (let i = 0; i < D.CLEAR_ROUNDS; i++) {
            if (!(await createBox(which))[which]) break;
            for (let k = 0; k < D.CLEAR_KEYS; k++) await D.key('backspace');
            await D.sleep(D.STEP_MS);
        }
        if ((await createBox(which))[which]) D.stop(CR_NAME[which] + ' 칸을 비우지 못했습니다');
        await D.key('paste');
        if (!await D.waitFor((f, W, H) => { const x = Room.createRoom(f, W, H); return x && x[which] ? x : null; })) {
            D.stop(CR_NAME[which] + ' 칸에 붙여넣지 못했습니다');
        }
    }

    const seenList = (f, W, H) => Room.isRoomList(f, W, H) || Room.createRoom(f, W, H) || null;

    async function observeCreatedRoom() {
        const ok = await D.waitFor((f, W, H) => Room.isLobbyScreen(f, W, H) || null, D.LIST_TRIES);
        if (!ok) D.stop('방 생성 결과를 확인하지 못했습니다 — 생성 키를 다시 누르지 않고 로비를 기다립니다');
        return state.restartLabel || '방을 다시 만듦 — 로비 확인';
    }

    async function recreate() {
        // 생성 Enter는 이미 전송했다. 결과가 늦거나 불명확해도 방을 중복 생성하지 않는다.
        if (state.restartSubmitted) return await observeCreatedRoom();
        // 1. 알림 닫기
        if (!await D.pressUntil('enter', Room.isDisbandBox, seenList)) {
            D.stop('방 목록으로 돌아오지 않았습니다');
        }
        // 2. F3 = 생성
        if (!await D.pressUntil('f3', Room.isRoomList, Room.createRoom)) {
            D.stop('CREATE ROOM 창이 열리지 않았습니다');
        }
        // 이어서 하는 중이면 포커스가 아래 칸에 남아 있을 수 있다 — ↑로 모드 줄까지 올린다
        for (let i = 0; i < 5 && (await createBox()).focus !== 'mode'; i++) {
            await D.key('up');
            await D.sleep(D.STEP_MS);
        }
        // 3. VERSUS MATCH 선택
        for (let i = 0; i < 3; i++) {
            if ((await createBox('mode')).versus) break;
            await D.key('right');
            await D.sleep(D.STEP_MS);
        }
        if (!(await createBox('mode')).versus) D.stop('VERSUS MATCH가 안 골라졌습니다');

        // 4. 방 이름 · 비밀번호
        const roomName = roomText(opts.roomName), roomPw = roomText(opts.roomPw);
        await downTo('name');
        if (roomName) await fillField('name', roomName);
        await downTo('pw');
        if (roomPw) await fillField('pw', roomPw);
        await downTo('cap');

        // 5. 생성
        await D.key('down');
        const btn = await D.waitFor((f, W, H) => {
            const x = Room.createRoom(f, W, H);
            return x && (x.focus === 'create' || x.focus === 'cancel') ? x : null;
        });
        if (!btn) D.stop('취소·생성 줄로 내려가지 않았습니다');
        if (btn.focus === 'cancel') {
            await D.key('right');
            if (!await D.waitFor((f, W, H) => { const x = Room.createRoom(f, W, H); return x && x.focus === 'create' ? x : null; })) {
                D.stop('생성 칸이 안 잡혔습니다');
            }
        }
        state.restartLabel = '방을 다시 만듦' + (roomName ? ' — ' + roomName : '') + (roomPw ? ' (비밀번호 ' + roomPw + ')' : '');
        try { await D.key('enter', () => { state.restartSubmitted = true; }); }
        catch (e) {
            if (e.focus) state.restartSubmitted = false;
            throw e;
        }
        return await observeCreatedRoom();
    }

    function startRecreate() {
        state.restartDone = true;
        state.restartPending = true;
        D.run(async () => { const note = await recreate(); state.restartPending = false; return note; },
            '방을 다시 만드는 중…',
            () => { state.restartDone = false; },
            () => {
                state.restartDone = false;
                if (++state.restartTries >= D.RESTART_TRIES) {
                    state.restartPending = false;
                    state.restartDone = true;
                    return false;
                }
                state.restartRetryAt = Date.now() + D.RESTART_RETRY_MS;
            });
    }

    global.VMH.BotRecreate = {
        CR_NAME, createBox, downTo, roomText, fillField, seenList,
        recreate, observeCreatedRoom, startRecreate
    };
})(typeof window !== 'undefined' ? window : globalThis);
