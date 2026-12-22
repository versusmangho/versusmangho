/* 유지보수 경계 회귀 검사: node maintenance-regression-test.js
   외부 의존성·네트워크·게임 키 입력 없이 실제 함수를 가짜 환경에서 실행한다. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const base = process.argv.includes('--base');
const read = file => base ? require('node:child_process').execFileSync('git', ['show', 'HEAD:' + file],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }) : fs.readFileSync(file, 'utf8');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fn(file, name) {
    const source = read(file).replace(/\r\n/g, '\n');
    const start = source.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
    assert(start >= 0, name);
    let i = source.indexOf('{', start), depth = 0, str = null;
    for (; i < source.length; i++) {
        const ch = source[i];
        if (str) {
            if (ch === '\\') { i++; continue; }
            if (ch === str) str = null;
            continue;
        }
        if (ch === '/' && source[i + 1] === '/') { i = source.indexOf('\n', i); if (i < 0) break; continue; }
        if (ch === '/' && source[i + 1] === '*') { i = source.indexOf('*/', i + 2); if (i < 0) break; i++; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { str = ch; continue; }
        if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) return source.slice(start, i + 1) + '\n';
    }
    return source.slice(start);
}
function context(values = {}) {
    const ctx = vm.createContext({ console, ...values }); ctx.window = ctx; return ctx;
}
let count = 0, failures = 0;
async function test(name, run) {
    count++;
    try { await run(); console.log('PASS ' + name); }
    catch (e) { failures++; console.error('FAIL ' + name + ': ' + e.message); }
}
(async () => {
    await test('아트스타일은 기존 색상 모드와 별도로 복원되고 오래된 저장 이벤트도 최신 값을 따른다', () => {
        const saved = new Map([['themeV1', 'light'], ['artStyleV1', 'invalid']]);
        const dataset = {}, events = {};
        const ctx = context({
            localStorage: { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) },
            document: { documentElement: { dataset }, readyState: 'loading', addEventListener() {},
                getElementById: () => null, querySelectorAll: () => [] },
            addEventListener: (name, cb) => { events[name] = cb; }
        });
        vm.runInContext(read('lib/theme.js'), ctx);
        const theme = ctx.VMH.Theme;
        assert.deepEqual(dataset, { theme: 'light', artStyle: 'vibe' });
        theme.setArtStyle('rise'); theme.set('dark');
        assert.equal(saved.get('artStyleV1'), 'rise'); assert.equal(saved.get('themeV1'), 'dark');
        saved.set('artStyleV1', 'fable');
        events.storage({ storageArea: ctx.localStorage, key: 'artStyleV1', newValue: 'legacy' });
        assert.equal(theme.artStyle, 'fable');
        saved.clear(); events.storage({ storageArea: ctx.localStorage, key: null });
        assert.deepEqual(dataset, { theme: 'dark', artStyle: 'vibe' });
        ctx.localStorage.setItem = () => { throw Error('quota'); };
        theme.setArtStyle('clear'); assert.equal(dataset.artStyle, 'clear');
    });
    await test('탭 주소와 잘못된 탭 호출은 선택자를 깨거나 본문을 숨기지 않는다', () => {
        const panels = ['match', 'floor'].map(tabPanel => ({ dataset: { tabPanel } }));
        const ctx = context({ location: { hash: '#\\' }, localStorage: { getItem: () => null },
            document: { body: { dataset: {} }, getElementById: () => null, addEventListener() {},
                querySelectorAll: selector => selector === '[data-tab-panel]' ? panels : [] } });
        vm.runInContext(read('lib/tabs.js'), ctx);
        ctx.VMH.Tabs.init(); assert.equal(ctx.VMH.Tabs.active, 'match');
        ctx.VMH.Tabs.show('missing'); assert.equal(ctx.VMH.Tabs.active, 'match');
        ctx.VMH.Tabs.follow('floor'); assert.equal(ctx.VMH.Tabs.active, 'floor');
        assert.equal(panels[0].hidden, true); assert.equal(panels[1].hidden, false);
    });
    await test('그룹 탭 전환은 마지막 세부 탭을 기억하고 세부 탭 바를 동기화한다', () => {
        const makeEl = (dataset) => {
            const cls = new Set(), attrs = {}, listeners = {};
            return {
                dataset, hidden: false, attrs, listeners,
                classList: { toggle: (c, on) => on ? cls.add(c) : cls.delete(c), contains: c => cls.has(c) },
                setAttribute: (k, v) => { attrs[k] = String(v); },
                addEventListener: (k, fn) => { listeners[k] = fn; }
            };
        };
        const panels = ['match', 'floor', 'tier', 'scan', 'bot', 'perceived'].map(tabPanel => makeEl({ tabPanel }));
        const groups = [
            makeEl({ tabGroup: 'vmh', tabMembers: 'match,floor,tier' }),
            makeEl({ tabGroup: 'auto', tabMembers: 'scan,bot' })
        ];
        const subbars = [makeEl({ subtabGroup: 'vmh' }), makeEl({ subtabGroup: 'auto' })];
        const btns = ['match', 'floor', 'tier', 'scan', 'bot', 'perceived'].map(tabBtn => makeEl({ tabBtn }));
        const ctx = context({
            location: { hash: '#floor' }, localStorage: { getItem: () => null },
            document: {
                body: { dataset: {} }, getElementById: () => null, addEventListener() {},
                querySelectorAll: s => s === '[data-tab-panel]' ? panels
                    : s === '[data-tab-group]' ? groups
                    : s === '[data-subtab-group]' ? subbars
                    : s === '[data-tab-btn]' ? btns : []
            }
        });
        vm.runInContext(read('lib/tabs.js'), ctx);
        ctx.VMH.Tabs.init();
        assert.equal(ctx.VMH.Tabs.active, 'floor');
        assert.equal(ctx.VMH.Tabs.activeGroup, 'vmh');
        assert.equal(subbars[0].hidden, false); assert.equal(subbars[1].hidden, true);
        assert.equal(groups[0].classList.contains('active'), true);
        groups[1].listeners.click();
        assert.equal(ctx.VMH.Tabs.active, 'scan');
        assert.equal(subbars[0].hidden, true); assert.equal(subbars[1].hidden, false);
        ctx.VMH.Tabs.show('bot');
        ctx.VMH.Tabs.show('perceived');
        assert.equal(ctx.VMH.Tabs.activeGroup, null);
        assert.equal(subbars[0].hidden, true); assert.equal(subbars[1].hidden, true);
        groups[0].listeners.click();
        assert.equal(ctx.VMH.Tabs.active, 'floor'); // 마지막 세부 탭 복원
        groups[1].listeners.click();
        assert.equal(ctx.VMH.Tabs.active, 'bot');   // 마지막 세부 탭 복원
    });
    await test('기존 846곡 해시 적재와 잘못된 해시의 원자적 거절', () => {
        const ctx = context({ atob, Uint8Array });
        vm.runInContext(read('lib/imghash.js') + read('lib/song-db.js'), ctx);
        const DB = ctx.VMH.SongDB;
        const data = JSON.parse(read('hashes.json')); DB.applyHashData(data);
        assert.equal(DB.thumbRefs.length, data.thumbnails.length);
        const oldSig = DB.sigTable, oldButton = DB.buttonRefs['4B'], oldThumb = DB.thumbRefs[0];
        const broken = JSON.parse(JSON.stringify(data)); broken.thumbnails[0].sig = 'AA==';
        assert.throws(() => DB.applyHashData(broken));
        broken.thumbnails[0].ah = [0]; assert.throws(() => DB.applyHashData(broken));
        assert.equal(DB.sigTable, oldSig); assert.equal(DB.buttonRefs['4B'], oldButton);
        assert.equal(DB.thumbRefs[0], oldThumb);
    });
    await test('문자열 전적 복원·이전 로그 호환·손상된 room의 적용 방지', () => {
        let saved = { room: { round: '4', players: [{ nickname: 'A', matchCount: '2', waitSum: '3' }],
            playerHistory: { A: { matchCount: '2', waitSum: '3' } }, matchLog: [{ chooser: 'A' }] } };
        const ctx = context({
            localStorage: { getItem: k => k === 'roomStateV3' ? JSON.stringify(saved) : null, setItem() {}, removeItem() {} },
            document: { getElementById: () => null, querySelector: () => null }
        });
        vm.runInContext(read('lib/util.js') + read('match/scoring.js') + read('match/store.js'), ctx);
        const Store = ctx.VMH.Match.Store;
        Store.loadState(); assert.equal(Store.room.players[0].matchCount, 2);
        assert.equal(Store.room.playerHistory.A.waitSum, 3); assert.equal(Store.room.round, 4);
        assert.equal(Store.room.eventLog[0].type, 'match');
        const old = Store.room; saved = { room: { players: 'broken' } };
        assert.equal(Store.loadState(), null); assert.equal(Store.room, old);
    });
    await test('의심 장면을 비운 뒤 늦게 끝난 JPEG가 다시 기록되지 않는다', async () => {
        const jobs = [];
        const ctx = context({ TextEncoder, Uint8Array,
            document: { createElement: () => ({ getContext: () => ({ drawImage() {} }),
                toBlob: cb => jobs.push(cb) }) } });
        vm.runInContext(read('lib/incidents.js'), ctx);
        const pending = ctx.VMH.Incidents.record('split', 'test', {}, 2560, 1440);
        ctx.VMH.Incidents.clear();
        jobs.shift()({ arrayBuffer: async () => new ArrayBuffer(1) }); await pending;
        assert.equal(ctx.VMH.Incidents.count(), 0);
    });
    await test('팝업 중복 열기는 한 요청이고 열리는 중 닫으면 늦은 창도 닫힌다', async () => {
        const gate = deferred(); let calls = 0, closed = 0;
        const ctx = context({ isSecureContext: true, documentPictureInPicture: { requestWindow: () => { calls++; return gate.promise; } },
            document: { readyState: 'loading', addEventListener() {} } });
        vm.runInContext(read('lib/popup.js'), ctx);
        const a = ctx.VMH.Popup.open(), b = ctx.VMH.Popup.open(); assert.equal(a, b);
        ctx.VMH.Popup.close(); gate.resolve({ close: () => closed++ });
        assert.equal(await a, false); assert.equal(calls, 1); assert.equal(closed, 1);
        assert.equal(ctx.VMH.Popup.isOpen(), false);
    });
    await test('워커 생성 성공·실패 모두 스크립트 Blob URL을 해제한다', () => {
        let created = 0, revoked = 0, stopped = 0, fail = false, fallback = 0;
        const ctx = context({ Blob, URL: { createObjectURL: () => 'blob:' + ++created, revokeObjectURL: () => revoked++ },
            Worker: class { constructor() { if (fail) throw Error('blocked'); } terminate() { stopped++; } },
            setInterval: () => ++fallback, clearInterval() {} });
        vm.runInContext(read('lib/worker-timer.js'), ctx);
        vm.runInContext(read('lib/screen-capture.js'), ctx);
        ctx.VMH.ScreenCapture.createTicker(500, () => {})(); fail = true;
        ctx.VMH.ScreenCapture.createTicker(500, () => {})();
        assert.equal(created, 2); assert.equal(revoked, 2); assert.equal(stopped, 1); assert.equal(fallback, 1);
    });
    await test('스캔 읽기 대기 중 중지하면 판독 결과를 적용하지 않는다', async () => {
        const gate = deferred();
        const ctx = context({
            localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
            document: { title: 'test' },
            VMH: {
                ScanReader: { BUTTONS: [4, 5, 6, 8], PATTERNS: ['NM', 'HD', 'MX', 'SC'] },
                CaptureHub: { grab: async () => null },
                Helper: { state: {} },
                ScreenCapture: { sleep: async () => {} }
            }
        });
        vm.runInContext(read('scan/store.js') + read('scan/capture.js'), ctx);
        const result = ctx.VMH.ScanCapture.readFrame({ readNow: () => gate.promise, sleep: async () => {} });
        ctx.VMH.ScanStore.state.stopAsked = true;
        gate.resolve({ ok: true });
        await assert.rejects(result, /stop/);
        await assert.rejects(ctx.VMH.ScanCapture.readFrame({ readNow: () => gate.promise, sleep: async () => {} }), /stop/);
    });
    await test('lib/util.js escapeHtml·Storage·UI 경계 동작', () => {
        let store = {};
        const ctx = context({
            localStorage: {
                getItem: k => (k in store ? store[k] : null),
                setItem: (k, v) => { store[k] = String(v); },
                removeItem: k => { delete store[k]; }
            },
            document: { getElementById: () => null }
        });
        vm.runInContext(read('lib/util.js'), ctx);
        assert.equal(ctx.VMH.escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
        assert.equal(ctx.VMH.Storage.available, true);
        assert.equal(ctx.VMH.Storage.setJson('k', { a: 1 }), true);
        assert.equal(JSON.stringify(ctx.VMH.Storage.getJson('k')), '{"a":1}');
        store.broken = '{bad';
        assert.equal(JSON.stringify(ctx.VMH.Storage.getJson('broken', { fb: true })), '{"fb":true}');
        const listEl = { innerHTML: '' };
        ctx.VMH.UI.renderCheckList(listEl, [{ ready: true, name: '<도우미>', html: '<b>OK</b>' }]);
        assert.match(listEl.innerHTML, /&lt;도우미&gt;/);
        assert.match(listEl.innerHTML, /class="ok"/);
    });
    await test('매칭 점수 계산·신입 우선권·세이프가드 정렬·매치 기록·Undo 격리 정합성', () => {
        const ctx = context({
            localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
            document: { getElementById: () => null, querySelector: () => null }
        });
        vm.runInContext(read('lib/util.js') + read('match/scoring.js') + read('match/store.js'), ctx);
        const Store = ctx.VMH.Match.Store;
        const events = [];
        Store.onChange(ev => events.push(ev.type));
        Store.room = {
            round: 5,
            players: [
                { nickname: 'exp1', joinOrder: 0, lastPlay: 4, matchCount: 2, chooserCount: 1, waitSum: 1, onHold: false },
                { nickname: 'exp2', joinOrder: 1, lastPlay: 1, matchCount: 2, chooserCount: 0, waitSum: 2, onHold: false },
                { nickname: 'new1', joinOrder: 2, lastPlay: 4, matchCount: 0, chooserCount: 0, waitSum: 0, onHold: false },
                { nickname: 'hold1', joinOrder: 3, lastPlay: 0, matchCount: 1, chooserCount: 0, waitSum: 0, onHold: true, holdStart: 2 }
            ],
            seen: ['exp1', 'exp2', 'new1', 'hold1'],
            eventLog: [],
            playerHistory: {},
            plateBook: { exp1: { fp: { v: 2, lv: 100 }, thumb: 'data:image/png;base64,SHARED' } },
            autoSeq: 1,
            botId: null
        };
        // exp2는 4판 대기(세이프가드 긴급) → 최상위, 그 다음 신입(new1), 그 다음 exp1, 보류(hold1)는 최하위
        const sorted = Store.getSortedPlayers({ key: 'priority', order: 'desc' });
        assert.equal(sorted.map(p => p.nickname).join(','), 'exp2,new1,exp1,hold1');
        // 신입 우선권이 꺼지면 new1은 경험자보다 아래로 내려간다
        Store.setOption('newcomer', false);
        const scoreNewOff = Store.calculateScore(Store.room.players[2]).score;
        const scoreExp1 = Store.calculateScore(Store.room.players[0]).score;
        assert(scoreNewOff < scoreExp1, 'newcomer boost off should rank below higher-wait experienced');
        Store.setOption('newcomer', true);
        // pushUndo + recordMatch + plateBook 격리/thumb 보존 확인
        Store.pushUndo();
        Store.room.plateBook.exp1.fp.lv = 999;
        assert.equal(Store.recordMatch('exp2', 'new1'), true);
        assert.equal(Store.room.round, 6);
        assert.equal(Store.room.players[1].matchCount, 3);
        assert.equal(Store.room.players[1].chooserCount, 1);
        assert.equal(Store.room.players[2].matchCount, 1);
        assert.equal(Store.room.players[2].chooserCount, 0);
        assert.equal(Store.room.eventLog.at(-1).type, 'match');
        assert.equal(Store.recordMatch('exp2', 'exp2'), false);
        assert.equal(Store.undo(), true);
        assert.equal(Store.room.round, 5);
        assert.equal(Store.room.plateBook.exp1.fp.lv, 100);
        assert.equal(Store.room.plateBook.exp1.thumb, 'data:image/png;base64,SHARED');
        Store.resetRoom();
        assert.equal(Store.room.players.length, 0);
        assert.equal(events.join(','), 'undo,reset');
    });
    await test('놀이터 크롭·해밍 퍼센트·SC 태그 퀴즈 출제 풀/복수정답 방지', () => {
        const ctx = context({ atob, Uint8Array });
        vm.runInContext(read('lib/util.js') + read('lib/imghash.js') + read('lib/song-db.js')
            + read('playground/jacket-match.js') + read('playground/tag-quiz.js') + read('playground/app.js'), ctx);
        const PG = ctx.VMH.Playground;
        const r = PG.computeSquareCropRect(1920, 1080, 2, 0.5, -0.5);
        assert.equal(r.side, 540);
        assert.equal(PG.hammingToPercent(0), 100);
        assert.equal(PG.hammingToPercent(256), 50);
        const songDb = {};
        const tagDb = {};
        for (let i = 1; i <= 6; i++) {
            songDb[i] = {
                title: i, name: 'Song ' + i,
                patterns: { '4B': { SC: { level: 10 + (i % 3), floorName: '10', tags: [{ tagGroup: 'random', tagCode: 'half' }], standard: i === 1 } } }
            };
            tagDb[String(i)] = { pattern_tags: { '4B': [{ diff: 'SC', name: 'tagA' + i }, { diff: 'SC', name: 'tagB' + i }] } };
        }
        const pool = PG.buildTagQuizPool(['4B'], songDb, tagDb, 3);
        assert.equal(pool.eligible.length, 6);
        const q = PG.buildQuizQuestion(pool.eligible[0], pool.allSc, () => 0.1);
        assert.equal(q.choices.length, 5);
        assert(q.choices.some(c => c.key === q.answer.key));
    });
    console.log((count - failures) + '/' + count + ' maintenance regression checks passed');
    if (failures) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
