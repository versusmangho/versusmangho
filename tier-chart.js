/* 티어별 난이도 표 및 복사 기능 (VMH.Tier).
   패드(NM·HD·MX)와 스시(SC)는 난이도 체계가 달라서 같은 자로 재야 비교가 된다.
   버망호 환산 기준: 패드 12 = 스시 2, 13 = 4, 14 = 6, 15 = 8. */
(function () {
    'use strict';

    window.VMH = window.VMH || {};
    const escapeHtml = window.VMH.escapeHtml || (s => String(s));

    const DIFFICULTY = [
        { tier: 'GRAND MASTER', div: '',    pad: null,      sc: [10, 15], hard: true },
        { tier: 'MASTER',       div: '',    pad: null,      sc: [8, 15],  hard: true },

        { tier: 'DIAMOND',      div: 'I',   pad: null,      sc: [8, 15],  hard: true },
        { tier: 'DIAMOND',      div: 'II',  pad: [15, 15],  sc: [8, 15] },
        { tier: 'DIAMOND',      div: 'III', pad: [15, 15],  sc: [8, 15] },
        { tier: 'DIAMOND',      div: 'IV',  pad: [15, 15],  sc: [6, 11] },

        { tier: 'PLATINUM',     div: 'I',   pad: [14, 15],  sc: [6, 9] },
        { tier: 'PLATINUM',     div: 'II',  pad: [13, 15],  sc: [4, 9] },
        { tier: 'PLATINUM',     div: 'III', pad: [13, 15],  sc: [4, 7] },
        { tier: 'PLATINUM',     div: 'IV',  pad: [12, 15],  sc: [2, 7] },

        { tier: 'GOLD',         div: 'I',   pad: [12, 14],  sc: [2, 7] },
        { tier: 'GOLD',         div: 'II',  pad: [11, 13],  sc: [1, 5] },
        { tier: 'GOLD',         div: 'III', pad: [11, 13],  sc: [1, 5] },
        { tier: 'GOLD',         div: 'IV',  pad: [10, 12],  sc: [1, 3] },

        { tier: 'SILVER',       div: 'I',   pad: [9, 12],   sc: [1, 3] },
        { tier: 'SILVER',       div: 'II',  pad: [8, 11],   sc: [1, 1] },
        { tier: 'SILVER',       div: 'III', pad: [7, 11],   sc: [1, 1] },
        { tier: 'SILVER',       div: 'IV',  pad: [7, 11],   sc: [1, 1] },

        { tier: 'BRONZE',       div: 'I',   pad: [7, 11],   sc: [1, 1] },
        { tier: 'BRONZE',       div: 'II',  pad: [7, 10],   sc: null },
        { tier: 'BRONZE',       div: 'III', pad: [7, 10],   sc: null },
        { tier: 'BRONZE',       div: 'IV',  pad: [6, 10],   sc: null },

        { tier: 'IRON',         div: 'I',   pad: [5, 9],    sc: null },
        { tier: 'IRON',         div: 'II',  pad: [4, 8],    sc: null },
        { tier: 'IRON',         div: 'III', pad: [3, 7],    sc: null },
        { tier: 'IRON',         div: 'IV',  pad: [1, 6],    sc: null }
    ];

    function formatCopyText(x) {
        const head = x.div ? `${x.tier}(${x.div})` : x.tier;
        const fmtRange = (label, range) => {
            if (!Array.isArray(range) || range.length < 2) return `${label} -`;
            const a = range[0], b = range[1];
            if (a == null || b == null) return `${label} -`;
            return (a === b) ? `${label} ${a}레벨` : `${label} ${a}~${b}레벨`;
        };
        return `${head}: ${fmtRange('패드', x.pad)}, ${fmtRange('스시', x.sc)}`;
    }

    const LEVEL_MAX = 15;
    const SC_ORIGIN = 11;
    const padX = lv => (lv <= SC_ORIGIN ? lv : SC_ORIGIN + (lv - SC_ORIGIN) * 2);
    const scX = lv => SC_ORIGIN + lv;
    const X_MAX = scX(LEVEL_MAX);
    const pct = x => (x / X_MAX) * 100;
    const axisX = (kind, lv) => (kind === 'pad' ? padX(lv) : scX(lv));

    function oobHtml(kind) {
        return kind === 'pad'
            ? `<div class="tier-oob" style="left:${pct(padX(LEVEL_MAX))}%;right:0"></div>`
            : `<div class="tier-oob" style="left:0;width:${pct(SC_ORIGIN)}%"></div>`;
    }

    function barHtml(kind, label, range) {
        const head = `<span class="tier-bar-kind">${label}</span>`;
        const oob = oobHtml(kind);
        if (!Array.isArray(range) || range.length < 2 || range[0] == null) {
            return `<div class="tier-bar">${head}<div class="tier-track">${oob}<span class="tier-none">해당 없음</span></div></div>`;
        }
        const a = range[0], b = range[1];
        const left = pct(axisX(kind, a - 1));
        const width = pct(axisX(kind, b)) - left;
        const text = (a === b) ? `${a}` : `${a}~${b}`;
        return `<div class="tier-bar">${head}<div class="tier-track">${oob}`
            + `<div class="tier-fill ${kind}" style="left:${left}%;width:${width}%"><span>${text}</span></div>`
            + `</div></div>`;
    }

    function rowHtml(x, idx) {
        const name = x.div ? `${x.tier} ${x.div}` : x.tier;
        const hardCls = x.hard ? ' is-hard' : '';
        const hardBadge = x.hard ? '<span class="tier-hard-badge">HARD JUDGEMENT</span>' : '';
        return `<div class="tier-row tier-entry${hardCls}" data-tier="${escapeHtml(x.tier)}" data-tier-idx="${idx}" role="button" tabindex="0" title="클릭하면 복사됩니다">`
            + `<div class="tier-name"><span>${escapeHtml(name)}</span>${hardBadge}</div>`
            + `<div class="tier-bars">${barHtml('pad', '패드', x.pad)}${barHtml('sc', '스시', x.sc)}</div>`
            + `</div>`;
    }

    function ticksHtml(kind) {
        let out = '';
        for (let n = 1; n <= LEVEL_MAX; n++) {
            const center = (axisX(kind, n - 1) + axisX(kind, n)) / 2;
            const parity = (n % 2 === 1) ? ' t-odd' : ' t-even';
            out += `<span class="tier-tick${parity}" style="left:${pct(center)}%">${n}</span>`;
        }
        return out;
    }

    function render() {
        const host = document.getElementById('tier-chart');
        if (!host) return;
        const axisBar = (kind, label) =>
            `<div class="tier-bar"><span class="tier-bar-kind">${label}</span><div class="tier-ticks ${kind}">${ticksHtml(kind)}</div></div>`;
        const scale = `<div class="tier-row tier-scale"><div class="tier-name tier-scale-label">레벨</div>`
            + `<div class="tier-bars">${axisBar('pad', '패드')}${axisBar('sc', '스시')}</div></div>`;
        host.innerHTML = scale + DIFFICULTY.map(rowHtml).join('');
    }

    let inited = false;
    function init() {
        if (inited) return;
        const host = document.getElementById('tier-chart');
        const msg = document.getElementById('tier-copy-msg');
        if (!host) return;
        inited = true;
        render();

        const activate = async row => {
            const x = DIFFICULTY[parseInt(row.dataset.tierIdx, 10)];
            if (!x) return;
            const text = formatCopyText(x);
            const ok = window.VMH.Clipboard ? await window.VMH.Clipboard.copyText(text) : false;
            if (ok) {
                window.VMH.UI?.showInlineMsg(msg, '복사됨 — ' + text, 1500);
                row.classList.remove('copied');
                void row.offsetWidth;
                row.classList.add('copied');
            } else {
                window.VMH.UI?.showInlineMsg(msg, '복사에 실패했습니다', 1500);
            }
        };

        host.addEventListener('click', e => {
            const row = e.target.closest('.tier-row[data-tier-idx]');
            if (row) activate(row);
        });
        host.addEventListener('keydown', e => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const row = e.target.closest('.tier-row[data-tier-idx]');
            if (!row) return;
            e.preventDefault();
            activate(row);
        });
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
        else init();
    }

    window.VMH.Tier = { DIFFICULTY, formatCopyText, render, init };

    // 하위 호환 전역 별칭 (auto-host.js가 Phase 6에서 직접 VMH.Tier를 쓰기 전까지 유지)
    window.TIER_DIFFICULTY = DIFFICULTY;
    window.formatTierCopyText = formatCopyText;
})();
