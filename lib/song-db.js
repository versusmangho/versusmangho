/* 공용 곡 DB · 패턴 태그 · 자켓 해시 저장소 (VMH.SongDB).
   층수 측정기(floor/), 성과 스캔(scan/), 놀이터(playground/)가 모두 이 단일 저장소를 공유한다.
   ready Promise와 onChange 이벤트를 제공해 폴링(setInterval) 없이 준비 완료를 구독할 수 있다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const IH = global.VMH.ImgHash;

    const LOPE_SONGS_URL = 'https://xn--2o2bk9ff9x.com/data/songs.json';
    const LOPE_TAGS_URL = 'https://data.xn--2o2bk9ff9x.com/tags/new_tags.json';
    const VA_SONGS_URL = 'https://v-archive.net/db/v2/songs.json';
    const LOPE_IMG_BASE = 'https://img.xn--2o2bk9ff9x.com/';
    const VA_IMG_BASE = 'https://v-archive.net/s3/images/jackets/';

    const BTN_COLORS = { '4B': 'bg-emerald-600', '5B': 'bg-sky-600', '6B': 'bg-amber-600', '8B': 'bg-indigo-600' };
    const DIFF_COLORS = { 'SC': 'bg-purple-600', 'MX': 'bg-rose-600', 'HD': 'bg-orange-600', 'NM': 'bg-yellow-500' };
    const BTN_HEX = { '4B': '#059669', '5B': '#0284c7', '6B': '#d97706', '8B': '#4f46e5' };
    const DIFF_HEX = { NM: '#eab308', HD: '#ea580c', MX: '#e11d48', SC: '#9333ea' };

    const VA_TAG_ORDER = [
        'random:half', 'random:random', 'random:max',
        'svam:accelFast', 'svam:accel', 'svam:variable', 'svam:decel', 'svam:decelFast',
        'assist:max', 'assist:half',
        'based:six',
        'individual:individual'
    ];
    const VA_TAG_LABELS = {
        'random:half': '하랜 추천',
        'random:random': '랜덤 추천',
        'random:max': '맥랜 추천',
        'svam:accelFast': '급가속',
        'svam:accel': '가속',
        'svam:variable': '변속',
        'svam:decel': '감속',
        'svam:decelFast': '급감속',
        'assist:max': '보조키 자주',
        'assist:half': '보조키 약간',
        'based:six': '6B위주',
        'individual:individual': '개인차'
    };

    const W_AHASH = 1.0, W_DHASH = 1.0;

    const songs = {};
    const tags = {};
    const thumbRefs = [];
    const buttonRefs = {};
    const diffRefs = {};
    let sigTable = [];
    let sigById = new Map();
    let lopeSongsPromise = null;
    let loadPromise = null;

    const listeners = [];
    function emit(kind) {
        for (const fn of listeners) {
            try { fn(kind); } catch (e) { console.error('[SongDB]', e); }
        }
    }
    function onChange(cb) {
        if (typeof cb === 'function') listeners.push(cb);
    }

    let resolveReady;
    const ready = new Promise(r => { resolveReady = r; });

    async function fetchJson(url, proxy = true) {
        const urls = proxy ? [url, 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url)] : [url];
        let error;
        for (const target of urls) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            try {
                const res = await fetch(target, { mode: 'cors', signal: controller.signal });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return await res.json();
            } catch (e) { error = e; }
            finally { clearTimeout(timer); }
        }
        throw error;
    }

    function loadSigTable(thumbs) {
        const expectedLen = (IH ? IH.SIG_W * IH.SIG_H : 12 * 8) * 3;
        const next = thumbs.filter(t => t.sig).map(t => {
            const sig = Uint8Array.from(atob(t.sig), c => c.charCodeAt(0));
            if (sig.length !== expectedLen) throw new Error('잘못된 자켓 시그니처');
            const st = IH && IH.sigStats ? IH.sigStats(sig) : (() => {
                let sum = 0; for (let i = 0; i < sig.length; i++) sum += sig[i];
                const mean = sum / sig.length;
                let sq = 0; for (let i = 0; i < sig.length; i++) { const d = sig[i] - mean; sq += d * d; }
                return { mean, norm: Math.sqrt(sq) };
            })();
            return { id: t.id, sig, mean: st.mean, norm: st.norm };
        });
        sigTable = next;
        sigById = new Map(sigTable.map(it => [it.id, it]));
        return sigTable;
    }

    /* 자동 다운로드와 파일 선택 모두 같은 형식을 검사하고, 전부 유효할 때만 원자적으로 교체한다. */
    function applyHashData(data) {
        const uint = n => Number.isInteger(n) && n >= 0 && n <= 0xFFFFFFFF;
        const bits = v => Array.isArray(v) && v.length === 8 && v.every(uint);
        const color = v => Array.isArray(v) && v.length === 48 && v.every(n => Number.isFinite(n) && n >= 0 && n <= 255);
        const refs = (map, keys) => map && keys.every(key => {
            const ref = map[key];
            return ref && uint(ref.ph?.hi) && uint(ref.ph?.lo) && (!ref.color || color(ref.color));
        });
        if (!refs(data?.trackinfo?.buttons, ['4B', '5B', '6B', '8B']) ||
            !refs(data?.trackinfo?.diffs, ['NM', 'HD', 'MX', 'SC']) ||
            !Array.isArray(data?.thumbnails) || !data.thumbnails.length ||
            !data.thumbnails.every(t => t && /^\d+$/.test(String(t.id)) && bits(t.ah) && bits(t.dh) && color(t.color))) {
            throw new Error('잘못된 자켓 해시 데이터');
        }
        loadSigTable(data.thumbnails);
        for (const key of Object.keys(buttonRefs)) delete buttonRefs[key];
        for (const key of Object.keys(diffRefs)) delete diffRefs[key];
        for (const key of ['4B', '5B', '6B', '8B']) buttonRefs[key] = data.trackinfo.buttons[key];
        for (const key of ['NM', 'HD', 'MX', 'SC']) diffRefs[key] = data.trackinfo.diffs[key];
        thumbRefs.length = 0;
        for (const t of data.thumbnails) thumbRefs.push(t);
        emit('hashes');
    }

    function loadAll({ onStatus, onHashToggle } = {}) {
        if (loadPromise) return loadPromise;
        loadPromise = (async () => {
            if (onStatus) onStatus('곡 정보와 자켓 해시를 가져오는 중..');
            // 선택 정보인 태그 서버와 내 V-ARCHIVE 기록이 멈춰도 인식 준비를 막지 않는다.
            fetchJson(LOPE_TAGS_URL).then(d => {
                if (!Array.isArray(d.items)) throw new Error('잘못된 태그 데이터');
                d.items.forEach(i => {
                    if (i.song_title !== undefined && i.song_title !== null) tags[String(i.song_title)] = i;
                });
                emit('tags');
            }).catch(e => console.warn('[Tags] 태그 없이 계속합니다:', e));

            global.VMH.VArchive?.loadMyRecords(false);

            const [songsRes, hashesRes] = await Promise.allSettled([
                fetchJson(VA_SONGS_URL).then(list => {
                    if (!Array.isArray(list)) throw new Error('잘못된 곡 데이터');
                    list.forEach(s => { songs[s.title] = s; });
                    emit('songs');
                }),
                fetchJson('hashes.json', false).then(data => {
                    applyHashData(data);
                })
            ]);

            if (songsRes.status === 'rejected' && onStatus) {
                onStatus("<span class='text-yellow-500 font-bold'>곡 정보를 받지 못했습니다. 곡 확인 시 보충 출처로 다시 조회합니다.</span>");
            }
            const hashesOk = hashesRes.status === 'fulfilled';
            if (onHashToggle) onHashToggle(hashesOk);
            if (!hashesOk && onStatus) {
                onStatus("<span class='text-yellow-500 font-bold' id='hashStatusLabel'>자켓 해시를 받지 못했습니다. hashes.json 파일을 선택하거나 새로고침해 주세요.</span>");
            }
            resolveReady({ songsOk: songsRes.status === 'fulfilled', hashesOk });
            return hashesOk;
        })();
        return loadPromise;
    }

    function getSongSync(tId) {
        const s = songs[parseInt(tId, 10)];
        return s ? {
            success: true, id: s.title, name: s.name,
            composer: s.composer || '', dlcCode: s.dlcCode || '',
            patterns: s.patterns, fromLope: !!s.fromLope
        } : { success: false };
    }

    function ensureLopeSongs() {
        if (lopeSongsPromise) return lopeSongsPromise;
        lopeSongsPromise = (async () => {
            try {
                const list = await fetchJson(LOPE_SONGS_URL);
                if (!Array.isArray(list)) throw new Error('잘못된 곡 데이터');
                let added = 0;
                list.forEach(s => {
                    if (s && s.title !== undefined && songs[s.title] === undefined) {
                        songs[s.title] = Object.assign({}, s, { fromLope: true });
                        added++;
                    }
                });
                if (added) emit('lope');
                console.log(`[Lope] Supplemented ${added} songs missing from v-archive.`);
            } catch (e) {
                lopeSongsPromise = null;
                console.error('[Lope] Error loading songs:', e);
            }
        })();
        return lopeSongsPromise;
    }

    async function ensureSong(tId) {
        const d = getSongSync(tId);
        if (d.success) return d;
        await ensureLopeSongs();
        return getSongSync(tId);
    }

    function getVarchiveTags(titleId, button, difficulty) {
        if (!button || !difficulty) return [];
        const p = songs[parseInt(titleId, 10)]?.patterns?.[button]?.[difficulty];
        if (!p) return [];
        const raw = Array.isArray(p.tags) ? p.tags : [];
        const keys = [];
        raw.forEach(t => {
            if (!t || !t.tagGroup || !t.tagCode) return;
            const k = `${t.tagGroup}:${t.tagCode}`;
            if (VA_TAG_LABELS[k] && !keys.includes(k)) keys.push(k);
        });
        keys.sort((a, b) => VA_TAG_ORDER.indexOf(a) - VA_TAG_ORDER.indexOf(b));
        const out = keys.map(k => VA_TAG_LABELS[k]);
        if (p.standard) out.push('기준곡');
        return out;
    }

    function getLopeTags(titleId, button, difficulty, vaTags = null) {
        if (!button || !difficulty) return [];
        const pTags = tags[String(titleId)]?.pattern_tags?.[button];
        if (!Array.isArray(pTags)) return [];
        const seen = new Set(vaTags || getVarchiveTags(titleId, button, difficulty));
        const out = [];
        pTags.forEach(pt => {
            if (!pt || !pt.name) return;
            if (pt.diff !== difficulty && pt.diff) return;
            if (seen.has(pt.name)) return;
            seen.add(pt.name);
            out.push(pt.name);
        });
        return out;
    }

    function getSortedMatches(hashA, hashD, colorGrid, sig = null) {
        const W_COLOR = 2.0;
        const W_SIG = 2.5;
        const useSig = !!(sig && sigById.size > 0 && IH && IH.sigDist);
        const useNcc = useSig && IH.sigStats && IH.sigNcc;
        const aSt = useNcc ? IH.sigStats(sig) : null;
        const nccValid = !!(aSt && aSt.norm / Math.sqrt(sig.length) >= 12);
        return thumbRefs.map(ref => {
            const hDist = IH.hamDist(hashA, ref.ah) * W_AHASH + IH.hamDist(hashD, ref.dh) * W_DHASH;
            const cDist = IH.colorDist(colorGrid, ref.color);
            let score = hDist + (cDist * W_COLOR);
            if (useSig) {
                const refSig = sigById.get(ref.id);
                if (refSig) {
                    let sDist = IH.sigDist(sig, refSig.sig);
                    if (nccValid) {
                        const c = IH.sigNcc(sig, aSt.mean, aSt.norm, refSig.sig, refSig.mean, refSig.norm);
                        if (c > 0) sDist = Math.min(sDist, (1 - c) * 120);
                    }
                    score += sDist * W_SIG;
                }
            }
            return { id: ref.id, score };
        }).sort((a, b) => a.score - b.score);
    }

    function bestMatch(targetPh, targetColor, refMap) {
        let best = { key: null, score: Infinity };
        const W_PHASH = 1.0, W_COLOR = 2.0;
        for (const key of Object.keys(refMap)) {
            const ref = refMap[key];
            if (!ref.ph) continue;
            const pDist = IH.hamDist(targetPh, ref.ph);
            const cDist = (ref.color && targetColor) ? IH.colorDist(targetColor, ref.color) : 0;
            const score = pDist * W_PHASH + cDist * W_COLOR;
            if (score < best.score) best = { key, score };
        }
        return best;
    }

    function jacketUrl(id, fromLope = false) {
        const enc = encodeURIComponent(String(id));
        return fromLope ? `${LOPE_IMG_BASE}${enc}.webp` : `${VA_IMG_BASE}${enc}.jpg`;
    }

    function corsJacketUrl(id) {
        return `${LOPE_IMG_BASE}${encodeURIComponent(String(id))}.webp`;
    }

    function isHashesReady() { return thumbRefs.length > 0; }
    function isSongsReady() { return Object.keys(songs).length > 0; }
    function isTagsReady() { return Object.keys(tags).length > 0; }
    function isReady() { return isHashesReady() && isSongsReady(); }

    const SongDB = {
        LOPE_SONGS_URL, LOPE_TAGS_URL, VA_SONGS_URL, LOPE_IMG_BASE, VA_IMG_BASE,
        BTN_COLORS, DIFF_COLORS, BTN_HEX, DIFF_HEX,
        VA_TAG_ORDER, VA_TAG_LABELS,
        songs, tags, thumbRefs, buttonRefs, diffRefs,
        get sigTable() { return sigTable; },
        get sigById() { return sigById; },
        ready,
        isHashesReady, isSongsReady, isTagsReady, isReady,
        onChange,
        fetchJson,
        loadSigTable,
        applyHashData,
        loadAll,
        getSongSync,
        ensureLopeSongs,
        ensureSong,
        getVarchiveTags,
        getLopeTags,
        getSortedMatches,
        bestMatch,
        jacketUrl,
        corsJacketUrl
    };

    global.VMH.SongDB = SongDB;

    // scan/app.js 등 하위 호환 별칭 (Phase 5에서 VMH.SongDB 직접 참조로 전환 예정)
    global.songDatabase = songs;
    global.songTagsDatabase = tags;
    global.thumbRefs = thumbRefs;
    global.VA_IMG_BASE = VA_IMG_BASE;
    global.LOPE_IMG_BASE = LOPE_IMG_BASE;
    Object.defineProperty(global, 'sigTable', { configurable: true, get() { return sigTable; } });
    Object.defineProperty(global, 'sigById', { configurable: true, get() { return sigById; } });
})(typeof window !== 'undefined' ? window : globalThis);
