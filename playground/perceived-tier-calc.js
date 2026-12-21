/* 놀이터 서브 3: 내 체감 서열표 순수 계산 모듈 (VMH.Playground.PerceivedTierCalc).
   동티어 표본 선별, 패턴별 중앙값·IQR·Z-score·백분위·체감 층수 매핑, 태그별 성향 집계를 담당한다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const PAT_SHORT = { NORMAL: 'NM', HARD: 'HD', MAXIMUM: 'MX', SC: 'SC', NM: 'NM', HD: 'HD', MX: 'MX' };
    const DEFAULT_SAMPLE_SIZE = 100;
    const DEFAULT_MIN_PEERS = 5;
    const MIN_SIGMA = 0.25;
    const MAX_FLOOR_SHIFT = 6; // ±2.0 full floors (0.1 단위 3칸 = 1층)

    const BANDS = [
        { key: 'very-hard', label: '극불렙', short: '극불', hint: '동티어 대비 크게 고전하는 채보', tone: 'very-hard' },
        { key: 'hard',      label: '불렙',   short: '불렙', hint: '동티어 평균보다 어렵게 느끼는 채보', tone: 'hard' },
        { key: 'fair',      label: '적정',   short: '적정', hint: '동티어 평균과 비슷한 체감', tone: 'fair' },
        { key: 'easy',      label: '물렙',   short: '물렙', hint: '동티어 평균보다 수월하게 치는 채보', tone: 'easy' },
        { key: 'very-easy', label: '극물렙', short: '극물', hint: '동티어 대비 크게 강세를 보이는 채보', tone: 'very-easy' }
    ];

    function normPat(p) {
        return PAT_SHORT[String(p || '').toUpperCase()] || '';
    }

    function quantile(sorted, q) {
        const n = sorted.length;
        if (!n) return null;
        if (n === 1) return sorted[0];
        const pos = (n - 1) * q;
        const lo = Math.floor(pos);
        const hi = Math.ceil(pos);
        const frac = pos - lo;
        return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
    }

    function clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    /* 내 티어 점수(targetRating) 주변의 동티어 표본 유저를 선별한다.
       가까운 후보군(2.5배수)을 먼저 추린 뒤 기록 수(count)가 많은 유저를 우선해 곡 커버리지를 높인다. */
    function selectPeerUsers(userList, targetRating, opts = {}) {
        const sampleSize = clamp(Math.round(Number(opts.sampleSize) || DEFAULT_SAMPLE_SIZE), 5, 300);
        const myRecordCount = Number.isFinite(Number(opts.myRecordCount)) ? Number(opts.myRecordCount) : null;
        const valid = (Array.isArray(userList) ? userList : [])
            .filter(u => u && u.userKey && Number.isFinite(Number(u.rating)) && Number(u.rating) > 0)
            .map(u => ({
                userKey: String(u.userKey),
                rating: Number(u.rating),
                djPowerConversion: Number(u.djPowerConversion) || 0,
                count: Number(u.count) || 0
            }));

        if (!valid.length) {
            return { peers: [], minRating: null, maxRating: null, avgRating: null, radius: 0, totalPool: 0 };
        }

        const hasTarget = Number.isFinite(Number(targetRating)) && Number(targetRating) > 0;
        const refRating = hasTarget
            ? Number(targetRating)
            : quantile(valid.map(u => u.rating).sort((a, b) => a - b), 0.5);

        let skippedSelf = false;
        const ranked = valid
            .filter(u => {
                if (!skippedSelf && hasTarget && myRecordCount !== null &&
                    Math.abs(u.rating - refRating) < 0.002 && u.count === myRecordCount) {
                    skippedSelf = true;
                    return false;
                }
                return true;
            })
            .map(u => Object.assign({}, u, { diff: Math.abs(u.rating - refRating) }))
            .sort((a, b) => (a.diff - b.diff) || (b.count - a.count));

        // 표본 수를 채울 수 있는 가장 좁은 티어 점수 반경을 먼저 찾고, 그 안에서 기록 수가 많은 유저를 우선한다.
        const RADII = [80, 150, 250, 400, 700, 1200, Infinity];
        let nearPool = ranked;
        for (const r of RADII) {
            const inside = ranked.filter(u => u.diff <= r);
            if (inside.length >= sampleSize) {
                nearPool = inside.slice(0, Math.max(sampleSize, Math.round(sampleSize * 2.5)));
                break;
            }
        }

        const maxDiff = Math.max(nearPool[nearPool.length - 1]?.diff || 1, 50);
        const picked = nearPool
            .slice()
            .sort((a, b) => {
                const scoreA = a.count * (1 - 0.35 * (a.diff / maxDiff));
                const scoreB = b.count * (1 - 0.35 * (b.diff / maxDiff));
                return (scoreB - scoreA) || (a.diff - b.diff);
            })
            .slice(0, sampleSize)
            .sort((a, b) => a.diff - b.diff);

        const ratings = picked.map(u => u.rating);
        const minRating = ratings.length ? Math.min(...ratings) : null;
        const maxRating = ratings.length ? Math.max(...ratings) : null;
        const avgRating = ratings.length ? ratings.reduce((s, x) => s + x, 0) / ratings.length : null;
        const radius = picked.length ? Math.max(...picked.map(u => u.diff)) : 0;

        return {
            peers: picked,
            targetRating: refRating,
            minRating,
            maxRating,
            avgRating,
            radius,
            totalPool: valid.length
        };
    }

    /* 여러 표본 유저의 records 배열을 패턴별 분포 통계로 집계한다. */
    function aggregatePeerStats(peerRecordLists) {
        const buckets = new Map();
        const lists = Array.isArray(peerRecordLists) ? peerRecordLists : [];

        for (const recs of lists) {
            if (!Array.isArray(recs)) continue;
            const seenInUser = new Set();
            for (const r of recs) {
                if (!r) continue;
                const pat = normPat(r.pattern);
                const score = Number(r.score);
                const title = Number(r.title);
                if (!pat || !Number.isFinite(title) || !Number.isFinite(score) || score < 0 || score > 100) continue;
                const key = `${title}|${pat}`;
                if (seenInUser.has(key)) continue;
                seenInUser.add(key);

                let b = buckets.get(key);
                if (!b) {
                    b = { scores: [], mcCount: 0, mc99Count: 0, ppCount: 0 };
                    buckets.set(key, b);
                }
                const maxCombo = r.maxCombo === true || r.maxCombo === 1 || r.maxCombo === '1';
                b.scores.push(score);
                if (maxCombo) b.mcCount++;
                if (maxCombo && score >= 99) b.mc99Count++;
                if (score >= 100 - 1e-6) b.ppCount++;
            }
        }

        const out = new Map();
        for (const [key, b] of buckets.entries()) {
            const scores = b.scores.sort((a, c) => a - c);
            const n = scores.length;
            const sum = scores.reduce((acc, x) => acc + x, 0);
            const q25 = quantile(scores, 0.25);
            const median = quantile(scores, 0.5);
            const q75 = quantile(scores, 0.75);
            out.set(key, {
                count: n,
                scores,
                min: scores[0],
                max: scores[n - 1],
                mean: sum / n,
                q25,
                median,
                q75,
                iqr: q75 - q25,
                mcRate: b.mcCount / n,
                mc99Rate: b.mc99Count / n,
                ppRate: b.ppCount / n
            });
        }
        return out;
    }

    /* z 값으로부터 5단계 체감 밴드와 층수 이동 칸수(shiftSteps)를 일관되게 산출한다.
       z > 0: 동티어보다 잘 침 → 물렙(체감 층수 하락, shiftSteps < 0)
       z < 0: 동티어보다 못 침 → 불렙(체감 층수 상승, shiftSteps > 0) */
    function classifyPerceived(z) {
        let band;
        if (z <= -1.15) band = 'very-hard';
        else if (z <= -0.45) band = 'hard';
        else if (z < 0.45) band = 'fair';
        else if (z < 1.15) band = 'easy';
        else band = 'very-easy';

        let shiftSteps = clamp(Math.round(-z * 1.4), -MAX_FLOOR_SHIFT, MAX_FLOOR_SHIFT);
        if (band === 'fair') shiftSteps = 0;
        else if (band === 'hard' && shiftSteps < 1) shiftSteps = 1;
        else if (band === 'very-hard' && shiftSteps < 2) shiftSteps = 2;
        else if (band === 'easy' && shiftSteps > -1) shiftSteps = -1;
        else if (band === 'very-easy' && shiftSteps > -2) shiftSteps = -2;

        return { band, shiftSteps };
    }

    function computePercentile(sortedScores, value, summary) {
        if (Array.isArray(sortedScores) && sortedScores.length) {
            const n = sortedScores.length;
            let less = 0, equal = 0;
            for (let i = 0; i < n; i++) {
                if (sortedScores[i] < value - 1e-6) less++;
                else if (Math.abs(sortedScores[i] - value) <= 1e-6) equal++;
            }
            return ((less + equal * 0.5) / n) * 100;
        }
        // 로컬 캐시 복원본(5분위 요약만 저장)의 구간 선형 보간 백분위
        if (!summary) return 50;
        const pts = [
            [summary.min, 0],
            [summary.q25, 25],
            [summary.median, 50],
            [summary.q75, 75],
            [summary.max, 100]
        ];
        if (value <= pts[0][0]) return 0;
        if (value >= pts[4][0]) return 100;
        for (let i = 0; i < 4; i++) {
            const [x0, y0] = pts[i];
            const [x1, y1] = pts[i + 1];
            if (value <= x1) {
                if (x1 - x0 <= 1e-6) return (y0 + y1) * 0.5;
                return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
            }
        }
        return 50;
    }

    function roundN(v, digits) {
        const p = Math.pow(10, digits);
        return Math.round(v * p) / p;
    }

    /* LocalStorage 용량 절약을 위해 패턴당 [count, min, q25, median, q75, max, mcRate] 7개 숫자로 직렬화한다. */
    function packPeerStats(peerStatsMap) {
        const out = {};
        if (!(peerStatsMap instanceof Map)) return out;
        for (const [key, s] of peerStatsMap.entries()) {
            if (!s || !s.count) continue;
            out[key] = [
                s.count,
                roundN(s.min, 2),
                roundN(s.q25, 2),
                roundN(s.median, 2),
                roundN(s.q75, 2),
                roundN(s.max, 2),
                roundN(s.mcRate || 0, 3)
            ];
        }
        return out;
    }

    function unpackPeerStats(packed) {
        const out = new Map();
        if (!packed || typeof packed !== 'object') return out;
        for (const key of Object.keys(packed)) {
            const arr = packed[key];
            if (!Array.isArray(arr) || arr.length < 7) continue;
            const [count, min, q25, median, q75, max, mcRate] = arr.map(Number);
            if (!Number.isFinite(count) || count <= 0 || !Number.isFinite(median)) continue;
            out.set(key, {
                count,
                scores: null,
                min,
                q25,
                median,
                q75,
                max,
                mean: median,
                iqr: Math.max(0, q75 - q25),
                mcRate: clamp(Number.isFinite(mcRate) ? mcRate : 0, 0, 1),
                mc99Rate: 0,
                ppRate: 0
            });
        }
        return out;
    }

    /* 내 기록과 동티어 표본 집계를 비교해 곡별 체감 서열 항목을 생성한다. */
    function analyzePerceivedTiers(myRecords, peerStatsMap, floorsList, opts = {}) {
        const minPeers = clamp(Math.round(Number(opts.minPeers) || DEFAULT_MIN_PEERS), 1, 100);
        const button = Number(opts.button) || 6;
        const onlyPattern = opts.onlyPattern ? normPat(opts.onlyPattern) : '';
        const minLevel = Number.isFinite(Number(opts.minLevel)) ? Number(opts.minLevel) : 0;
        const onlyFloored = !!opts.onlyFloored;
        const floors = Array.isArray(floorsList)
            ? floorsList.filter(f => f && Number.isFinite(Number(f.floor))).slice().sort((a, b) => a.floor - b.floor)
            : [];
        const floorIndexMap = new Map(floors.map((f, idx) => [Number(f.floor), idx]));

        const analyzed = [];
        const lowSample = [];

        for (const r of (Array.isArray(myRecords) ? myRecords : [])) {
            if (!r) continue;
            const pat = normPat(r.pattern);
            const title = Number(r.title);
            const score = Number(r.score);
            const level = Number(r.level) || 0;
            if (!pat || !Number.isFinite(title) || !Number.isFinite(score) || score < 0 || score > 100) continue;
            if (onlyPattern && pat !== onlyPattern) continue;
            if (minLevel > 0 && level < minLevel) continue;

            const floor = (r.floor !== null && r.floor !== undefined && Number.isFinite(Number(r.floor))) ? Number(r.floor) : null;
            const floorName = r.floorName ? String(r.floorName) : (floor !== null ? String(floor) : '');
            if (onlyFloored && (floor === null || !floorName)) continue;

            const key = `${title}|${pat}`;
            const peer = peerStatsMap instanceof Map ? peerStatsMap.get(key) : peerStatsMap?.[key];
            const maxCombo = r.maxCombo === true || r.maxCombo === 1 || r.maxCombo === '1';

            const baseItem = {
                key,
                title,
                name: String(r.name || `곡 #${title}`),
                dlcCode: String(r.dlcCode || ''),
                button,
                buttonLabel: `${button}B`,
                pattern: pat,
                level,
                floor,
                floorName,
                myScore: score,
                myMaxCombo: maxCombo,
                myRating: Number.isFinite(Number(r.rating)) ? Number(r.rating) : null,
                peerCount: peer ? peer.count : 0
            };

            if (!peer || peer.count < minPeers) {
                lowSample.push(Object.assign(baseItem, {
                    peerMedian: peer ? peer.median : null,
                    peerMean: peer ? peer.mean : null,
                    peerQ25: peer ? peer.q25 : null,
                    peerQ75: peer ? peer.q75 : null,
                    peerMin: peer ? peer.min : null,
                    peerMax: peer ? peer.max : null,
                    peerMcRate: peer ? peer.mcRate : null,
                    peerMc99Rate: peer ? peer.mc99Rate : null
                }));
                continue;
            }

            const delta = score - peer.median;
            const sigma = Math.max(peer.iqr * 0.7413, MIN_SIGMA);
            let mcAdj = 0;
            if (!maxCombo && peer.mcRate >= 0.75 && delta <= 0.1) mcAdj = -0.25;
            else if (maxCombo && peer.mcRate <= 0.25 && delta >= -0.1) mcAdj = 0.25;

            const z = clamp((delta / sigma) + mcAdj, -5, 5);
            const percentile = computePercentile(peer.scores, score, peer);
            const { band, shiftSteps } = classifyPerceived(z);

            let officialFloorIdx = floor !== null && floorIndexMap.has(floor) ? floorIndexMap.get(floor) : -1;
            let perceivedFloor = floor;
            let perceivedFloorName = floorName;
            if (officialFloorIdx >= 0 && floors.length) {
                const targetIdx = clamp(officialFloorIdx + shiftSteps, 0, floors.length - 1);
                perceivedFloor = floors[targetIdx].floor;
                perceivedFloorName = floors[targetIdx].floorName;
            }

            analyzed.push(Object.assign(baseItem, {
                peerMedian: peer.median,
                peerMean: peer.mean,
                peerQ25: peer.q25,
                peerQ75: peer.q75,
                peerMin: peer.min,
                peerMax: peer.max,
                peerIqr: peer.iqr,
                peerMcRate: peer.mcRate,
                peerMc99Rate: peer.mc99Rate,
                delta,
                sigma,
                z,
                percentile,
                band,
                shiftSteps,
                perceivedFloor,
                perceivedFloorName
            }));
        }

        // 기본 정렬: 가장 불렙(z 낮음) → 가장 물렙(z 높음)
        const byHardest = analyzed.slice().sort((a, b) => (a.z - b.z) || (a.delta - b.delta));
        const byEasiest = analyzed.slice().sort((a, b) => (b.z - a.z) || (b.delta - a.delta));

        const bandCounts = {};
        BANDS.forEach(b => { bandCounts[b.key] = 0; });
        analyzed.forEach(it => { bandCounts[it.band] = (bandCounts[it.band] || 0) + 1; });

        return {
            items: analyzed,
            lowSample,
            bandCounts,
            topHard: byHardest.filter(it => it.z < 0).slice(0, 5),
            topEasy: byEasiest.filter(it => it.z > 0).slice(0, 5),
            floors
        };
    }

    /* 분석된 곡들에 붙은 패턴 태그(V-ARCHIVE + 로페봇)를 집계해 강점/약점 성향을 뽑는다. */
    function aggregateTagAffinity(items, getTagsFn, opts = {}) {
        const minSongs = clamp(Math.round(Number(opts.minSongs) || 3), 1, 50);
        const map = new Map();

        for (const it of (Array.isArray(items) ? items : [])) {
            if (!it || !Number.isFinite(it.z)) continue;
            const rawTags = typeof getTagsFn === 'function' ? getTagsFn(it) : [];
            if (!Array.isArray(rawTags) || !rawTags.length) continue;
            const unique = new Set(rawTags.filter(Boolean));
            for (const tag of unique) {
                let st = map.get(tag);
                if (!st) {
                    st = { tag, count: 0, zSum: 0, deltaSum: 0, deltas: [], hardCount: 0, easyCount: 0 };
                    map.set(tag, st);
                }
                st.count++;
                st.zSum += it.z;
                st.deltaSum += it.delta;
                st.deltas.push(it.delta);
                if (it.band === 'very-hard' || it.band === 'hard') st.hardCount++;
                if (it.band === 'very-easy' || it.band === 'easy') st.easyCount++;
            }
        }

        const all = [];
        for (const st of map.values()) {
            if (st.count < minSongs) continue;
            const sortedDeltas = st.deltas.slice().sort((a, b) => a - b);
            all.push({
                tag: st.tag,
                count: st.count,
                avgZ: st.zSum / st.count,
                avgDelta: st.deltaSum / st.count,
                medianDelta: quantile(sortedDeltas, 0.5),
                hardCount: st.hardCount,
                easyCount: st.easyCount
            });
        }

        // 이상치(예: 0% 포기 기록 1건)로 인해 강점 태그에 음수 편차가 뜨지 않도록 avgZ와 medianDelta 부호가 일치할 때만 분류
        const strengths = all
            .filter(x => x.avgZ > 0.05 && x.medianDelta > 0)
            .sort((a, b) => (b.avgZ - a.avgZ) || (b.medianDelta - a.medianDelta) || (b.count - a.count))
            .slice(0, 6);
        const weaknesses = all
            .filter(x => x.avgZ < -0.05 && x.medianDelta < 0)
            .sort((a, b) => (a.avgZ - b.avgZ) || (a.medianDelta - b.medianDelta) || (b.count - a.count))
            .slice(0, 6);
        return { all, strengths, weaknesses };
    }

    /* 내 기록만으로 티어 점수를 근사 추정 (tier API가 404일 때 fallback) */
    function estimateRatingFromRecords(records) {
        const ratings = (Array.isArray(records) ? records : [])
            .map(r => Number(r && r.rating))
            .filter(v => Number.isFinite(v) && v > 0)
            .sort((a, b) => b - a);
        if (!ratings.length) return null;
        const top50 = ratings.slice(0, 50).reduce((s, x) => s + x, 0);
        return top50 > 0 ? top50 : null;
    }

    global.VMH.Playground.PerceivedTierCalc = {
        BANDS,
        DEFAULT_SAMPLE_SIZE,
        DEFAULT_MIN_PEERS,
        normPat,
        quantile,
        selectPeerUsers,
        aggregatePeerStats,
        packPeerStats,
        unpackPeerStats,
        classifyPerceived,
        computePercentile,
        analyzePerceivedTiers,
        aggregateTagAffinity,
        estimateRatingFromRecords
    };
})(typeof window !== 'undefined' ? window : globalThis);
