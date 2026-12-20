/* 매칭 우선순위 가중치·점수·정렬 순수 계산 모듈 (DOM 비의존).
   가중치 편집기·표·팝업·자동 방장 봇이 모두 이 모듈의 단일 공식을 공유한다. */
(function () {
    'use strict';

    window.VMH = window.VMH || {};
    window.VMH.Match = window.VMH.Match || {};

    const Storage = window.VMH.Storage || {
        getItem() { return null; },
        setItem() { return false; }
    };

    const SCORE_WEIGHTS_KEY = 'scoreWeightsV1';
    const SCORE_WEIGHT_DEFS = [
        {
            key: 'cur', name: '현재 대기', unit: '×', min: 0, max: 3, step: 0.1, def: 1,
            tip: '마지막으로 플레이한 뒤 지금까지 몇 판을 쉬었는지(현재 대기 판수)에 곱하는 가중치입니다.\n• 높을수록 최근에 오래 쉰 사람이 빨리 올라옵니다.'
        },
        {
            key: 'avg', name: '평균 대기', unit: '×', min: 0, max: 3, step: 0.1, def: 1,
            tip: '방에 들어온 뒤 한 판 칠 때까지 평균적으로 몇 판을 기다렸는지에 곱하는 가중치입니다.\n• 높을수록 전체적으로 덜 친 사람이 보정됩니다.'
        },
        {
            key: 'sel', name: '원디골 비율', unit: '×', min: 0, max: 2, step: 0.05, def: 0.5,
            tip: '전체 플레이 중 원디골(선곡·지목자)로 뛴 비율만큼 점수를 깎는 페널티 가중치입니다.\n• 높을수록 지목을 자주 한 사람의 우선순위가 내려갑니다.'
        },
        {
            key: 'newcomer', name: '신입 가산점', unit: '+', min: 0, max: 5, step: 0.5, def: 1,
            tip: '신입 우선권이 켜져 있을 때 첫 판(0판) 신입에게 "경험자 최고점 + 이 값"만큼 추가로 더해 주는 여유 점수입니다.'
        },
        {
            key: 'safeguard', name: '세이프가드 기준', unit: '판', min: 2, max: 10, step: 1, def: 4,
            tip: '세이프가드가 켜져 있을 때 현재 대기 판수가 이 값 이상이면 일반 점수와 무관하게 최우선(긴급)으로 끌어올립니다.'
        }
    ];

    const weights = {};

    function round2(num) {
        return Math.round((num + Number.EPSILON) * 100) / 100;
    }

    function clampWeight(def, v) {
        v = Number(v);
        if (!Number.isFinite(v)) return def.def;
        v = Math.min(def.max, Math.max(def.min, v));
        return +(Math.round(v / def.step) * def.step).toFixed(2);
    }

    function setWeights(obj) {
        for (const d of SCORE_WEIGHT_DEFS) {
            weights[d.key] = clampWeight(d, obj && d.key in obj ? obj[d.key] : d.def);
        }
        return weights;
    }

    function saveWeights() {
        return Storage.setItem(SCORE_WEIGHTS_KEY, JSON.stringify(weights));
    }

    function loadWeights() {
        let saved = null;
        try { saved = JSON.parse(Storage.getItem(SCORE_WEIGHTS_KEY) || 'null'); } catch { /* 깨진 값은 기본값으로 */ }
        return setWeights(saved);
    }

    loadWeights();

    function safeguardThreshold(w = weights) {
        return w.safeguard;
    }

    /* 원디골 페널티(최대 -sel) 때문에 방금 친 원디골 전담이 음수가 되지 않도록
       최저점을 0으로 올리는 기준선. 모든 경로에 동일하게 더해 순위는 변하지 않는다. */
    function scoreBase(w = weights) {
        return w.sel;
    }

    // 경험자(matchCount > 0) 점수 계산식
    function experiencedScore(p, round, w = weights) {
        const realWCurr = Math.max(0, round - (p.lastPlay || 0));
        const wAvg = round2(((p.waitSum || 0) + realWCurr) / ((p.matchCount || 0) + 1));
        const rSel = round2((p.chooserCount || 0) / p.matchCount);
        return w.cur * realWCurr + w.avg * wAvg - w.sel * rSel + scoreBase(w);
    }

    // 경험자(1판 이상 & 비보류) 중 최고 가중치. 신입을 상위 우선으로 올리기 위한 기준선.
    function computeMaxExperiencedScore(players, round, w = weights) {
        if (!Array.isArray(players)) return null;
        const experienced = players.filter(p => p.matchCount > 0 && !p.onHold);
        if (!experienced.length) return null;
        return Math.max(...experienced.map(p => experiencedScore(p, round, w)));
    }

    function calculateScore(p, ctx) {
        const round = ctx.round || 0;
        const w = ctx.weights || weights;
        const newbieBoostOn = ctx.newcomerOn !== false;
        const maxScore = ctx.maxScore !== undefined ? ctx.maxScore : null;
        const effRound = (p.onHold && p.holdStart != null) ? p.holdStart : round;
        const realWCurr = Math.max(0, effRound - (p.lastPlay || 0));
        const rSel = (p.matchCount > 0) ? round2((p.chooserCount || 0) / p.matchCount) : 0;
        let wAvg = 0;
        let score;

        if (p.matchCount > 0) {
            wAvg = round2(((p.waitSum || 0) + realWCurr) / ((p.matchCount || 0) + 1));
            score = w.cur * realWCurr + w.avg * wAvg - w.sel * rSel + scoreBase(w);
        } else {
            wAvg = realWCurr;
            if (newbieBoostOn && maxScore !== null) {
                score = round2(maxScore + w.newcomer + realWCurr);
            } else {
                score = w.cur * realWCurr + scoreBase(w);
            }
        }
        return { score, W_avg: wAvg, R_sel: rSel, T_in: p.joinOrder || 0, W_curr: realWCurr };
    }

    // 렌더링/정렬당 1회 모든 플레이어의 점수 스냅샷을 미리 계산한다.
    function computeScoreMap(players, ctx) {
        const w = ctx.weights || weights;
        const round = ctx.round || 0;
        const maxScore = ctx.maxScore !== undefined
            ? ctx.maxScore
            : computeMaxExperiencedScore(players, round, w);
        const fullCtx = {
            round,
            weights: w,
            newcomerOn: ctx.newcomerOn !== false,
            maxScore
        };
        const map = new Map();
        for (const p of (players || [])) map.set(p.nickname, calculateScore(p, fullCtx));
        return { map, maxScore };
    }

    function sortValueOf(p, stats, key) {
        switch (key) {
            case 'nickname': return p.nickname;
            case 'chooserCount': return p.chooserCount || 0;
            case 'w_curr': return stats.W_curr;
            case 'w_avg': return stats.W_avg;
            case 'priority': return stats.score;
            default: return 0;
        }
    }

    function getSortedPlayers(players, sortConfig, ctx) {
        const w = ctx.weights || weights;
        const safeguardOn = ctx.safeguardOn !== false;
        const sgTh = safeguardThreshold(w);
        const scoreMap = ctx.scoreMap || computeScoreMap(players, ctx).map;

        return [...(players || [])].sort((a, b) => {
            if (a.onHold !== b.onHold) return a.onHold ? 1 : -1;

            const stA = scoreMap.get(a.nickname) || calculateScore(a, ctx);
            const stB = scoreMap.get(b.nickname) || calculateScore(b, ctx);

            if (safeguardOn) {
                const waitA = stA.W_curr;
                const waitB = stB.W_curr;
                const isUrgentA = waitA >= sgTh;
                const isUrgentB = waitB >= sgTh;
                if (isUrgentA !== isUrgentB) return isUrgentA ? -1 : 1;
                if (isUrgentA && isUrgentB) {
                    if (waitA !== waitB) return waitB - waitA;
                    if (stA.R_sel !== stB.R_sel) return stA.R_sel - stB.R_sel;
                    return (a.joinOrder || 0) - (b.joinOrder || 0);
                }
            }

            const valA = sortValueOf(a, stA, sortConfig.key);
            const valB = sortValueOf(b, stB, sortConfig.key);

            let comparison = (typeof valA === 'string') ? valA.localeCompare(valB) : (valA - valB);
            if (sortConfig.order === 'desc') comparison *= -1;

            if (comparison === 0) {
                if (stB.score !== stA.score) return stB.score - stA.score;
                return (a.joinOrder || 0) - (b.joinOrder || 0);
            }
            return comparison;
        });
    }

    window.VMH.Match.Scoring = {
        SCORE_WEIGHTS_KEY,
        SCORE_WEIGHT_DEFS,
        weights,
        round2,
        clampWeight,
        setWeights,
        saveWeights,
        loadWeights,
        safeguardThreshold,
        scoreBase,
        experiencedScore,
        computeMaxExperiencedScore,
        calculateScore,
        computeScoreMap,
        getSortedPlayers
    };
})();
