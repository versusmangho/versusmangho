/* 옵션 탭의 가중치 편집기 UI — VMH.Match.Scoring과 DOM을 연결한다. */
(function () {
    'use strict';

    window.VMH = window.VMH || {};
    window.VMH.Match = window.VMH.Match || {};

    const Scoring = window.VMH.Match.Scoring;
    const escapeHtml = window.VMH.escapeHtml || (s => String(s));

    function syncSafeguardText() {
        const th = Scoring.safeguardThreshold();
        document.querySelectorAll('.safeguard-threshold').forEach(el => {
            el.textContent = th;
        });
    }

    function init() {
        syncSafeguardText();
        const host = document.getElementById('weight-editor');
        const formula = document.getElementById('weight-formula');
        const resetBtn = document.getElementById('weight-reset-btn');
        const msg = document.getElementById('weight-msg');
        if (!host) return;

        const defs = Scoring.SCORE_WEIGHT_DEFS;
        const fmt = v => String(+v.toFixed(2));

        host.innerHTML = defs.map(d => {
            const pre = `<span class="weight-unit weight-unit-pre">${d.unit === '판' ? '' : d.unit}</span>`;
            const post = `<span class="weight-unit weight-unit-post">${d.unit === '판' ? '판' : ''}</span>`;
            const tip = d.tip ? `<button type="button" class="help-tip" data-tip="${escapeHtml(d.tip)}" aria-label="${d.name} 도움말">?</button>` : '';
            return `<div class="weight-row" data-key="${d.key}">
              <label class="weight-name" for="w-num-${d.key}">${d.name}${tip}</label>
              <input type="range" class="weight-range" min="${d.min}" max="${d.max}" step="${d.step}" aria-label="${d.name}">
              <span class="weight-num-wrap">${pre}<input type="number" id="w-num-${d.key}" class="weight-num" min="${d.min}" max="${d.max}" step="${d.step}">${post}</span>
              <span class="weight-def">기본 ${fmt(d.def)}</span>
            </div>`;
        }).join('');

        function render() {
            const w = Scoring.weights;
            defs.forEach(d => {
                const row = host.querySelector(`[data-key="${d.key}"]`);
                if (!row) return;
                row.querySelector('.weight-range').value = w[d.key];
                const num = row.querySelector('.weight-num');
                if (document.activeElement !== num) num.value = fmt(w[d.key]);
                row.classList.toggle('changed', w[d.key] !== d.def);
            });
            if (formula) {
                formula.innerHTML =
                    `가중치 = <b>${fmt(w.cur)}</b> × 현재 대기 + <b>${fmt(w.avg)}</b> × 평균 대기 − <b>${fmt(w.sel)}</b> × 원디골 비율 + ${fmt(Scoring.scoreBase())}`;
            }
            if (resetBtn) resetBtn.disabled = defs.every(d => w[d.key] === d.def);
        }

        function changed() {
            Scoring.saveWeights();
            syncSafeguardText();
            render();
            window.VMH.Match.UI?.refresh({ save: false });
        }

        function apply(key, raw) {
            const d = defs.find(x => x.key === key);
            if (!d) return;
            const v = Scoring.clampWeight(d, raw);
            if (v === Scoring.weights[key]) { render(); return; }
            Scoring.weights[key] = v;
            changed();
        }

        host.addEventListener('input', e => {
            const row = e.target.closest('.weight-row');
            if (!row) return;
            if (e.target.classList.contains('weight-range')) apply(row.dataset.key, e.target.value);
            else if (e.target.value !== '') apply(row.dataset.key, e.target.value);
        });
        host.addEventListener('change', e => {
            const row = e.target.closest('.weight-row');
            if (!row || !e.target.classList.contains('weight-num')) return;
            apply(row.dataset.key, e.target.value);
            e.target.value = fmt(Scoring.weights[row.dataset.key]);
        });

        if (resetBtn) {
            resetBtn.onclick = () => {
                Scoring.setWeights(null);
                changed();
                window.VMH.UI?.showInlineMsg(msg, '기본값(원래 공식)으로 돌렸습니다', 1500);
            };
        }

        render();
    }

    window.VMH.Match.WeightsUI = { syncSafeguardText, init };
})();
