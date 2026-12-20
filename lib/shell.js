/* 앱 셸 공용 UI — 헤더 높이 동기화, 도움말 이동, 플로팅 툴팁,
   화면 공유 헤더 표시/대상 선택, 의심 장면 막대.
   이전에는 script.js와 auto-room.js에 흩어져 있던 페이지 공용 크롬을 한곳에 모은다. */
(function (global) {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const esc = (s) => (global.VMH?.escapeHtml ? global.VMH.escapeHtml(s) : String(s));

    function syncHeaderOffset() {
        const header = document.querySelector?.('body > header');
        if (!header) return;
        const update = () => document.documentElement.style.setProperty('--header-height', `${header.offsetHeight}px`);
        update();
        if (typeof global.ResizeObserver === 'function') new global.ResizeObserver(update).observe(header);
    }

    function initHelpNavigation() {
        document.addEventListener?.('click', (e) => {
            const inHelp = e.target?.closest?.('[data-help-go]');
            if (inHelp) { global.VMH?.UI?.scrollToHelpSection(inHelp.dataset.helpGo); return; }
            const toHelp = e.target?.closest?.('[data-goto-help]');
            if (toHelp) global.VMH?.UI?.jumpToHelp(toHelp.dataset.gotoHelp);
        });
    }

    function initHelpTooltips() {
        if (!document.body || typeof document.createElement !== 'function') return;
        const pop = document.createElement('div');
        pop.id = 'vmh-tooltip';
        pop.className = 'vmh-tooltip';
        pop.setAttribute('role', 'tooltip');
        document.body.appendChild(pop);

        let activeBtn = null;
        let pinnedByClick = false;

        function position(btn) {
            const text = btn.getAttribute('data-tip');
            if (!text) return hide();
            pop.textContent = text;
            pop.classList.remove('is-below');
            pop.style.left = '0px';
            pop.style.top = '0px';
            pop.classList.add('is-open');

            const rect = btn.getBoundingClientRect();
            const header = document.querySelector('header');
            const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
            const tipRect = pop.getBoundingClientRect();
            const gap = 8, margin = 12;

            const spaceAbove = rect.top - headerBottom - gap;
            const placeBelow = spaceAbove < tipRect.height + 6;
            const top = placeBelow ? (rect.bottom + gap) : (rect.top - tipRect.height - gap);
            const rawLeft = rect.left + rect.width / 2 - tipRect.width / 2;
            const left = Math.max(margin, Math.min(global.innerWidth - tipRect.width - margin, rawLeft));
            const arrowLeft = Math.max(12, Math.min(tipRect.width - 12, rect.left + rect.width / 2 - left));

            pop.classList.toggle('is-below', placeBelow);
            pop.style.left = `${Math.round(left)}px`;
            pop.style.top = `${Math.round(Math.max(margin, top))}px`;
            pop.style.setProperty('--tip-arrow-x', `${Math.round(arrowLeft)}px`);
        }

        function show(btn, fromClick = false) {
            activeBtn = btn;
            if (fromClick) pinnedByClick = true;
            position(btn);
        }

        function hide() {
            activeBtn = null;
            pinnedByClick = false;
            pop.classList.remove('is-open', 'is-below');
        }

        document.addEventListener('mouseover', (e) => {
            const btn = e.target?.closest?.('.help-tip');
            if (btn) show(btn, false);
        });
        document.addEventListener('mouseout', (e) => {
            const btn = e.target?.closest?.('.help-tip');
            if (btn && btn === activeBtn && !pinnedByClick) {
                if (!e.relatedTarget || !btn.contains(e.relatedTarget)) hide();
            }
        });
        document.addEventListener('focusin', (e) => {
            const btn = e.target?.closest?.('.help-tip');
            if (btn) show(btn, false);
        });
        document.addEventListener('focusout', (e) => {
            const btn = e.target?.closest?.('.help-tip');
            if (btn && btn === activeBtn && !pinnedByClick) hide();
        });
        document.addEventListener('click', (e) => {
            const btn = e.target?.closest?.('.help-tip');
            if (btn) {
                e.preventDefault();
                e.stopPropagation();
                if (activeBtn === btn && pinnedByClick) hide();
                else show(btn, true);
                return;
            }
            if (activeBtn) hide();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && activeBtn) hide();
        });
        global.addEventListener?.('scroll', () => { if (activeBtn) hide(); }, { passive: true, capture: true });
        global.addEventListener?.('resize', () => { if (activeBtn) position(activeBtn); }, { passive: true });
    }

    /* 연결 상태 표시 — 어느 탭에서도 공유 신선도를 보여준다 */
    function renderCaptureStatus() {
        const Hub = global.VMH && global.VMH.CaptureHub;
        const el = $('capture-indicator');
        if (!el || !Hub) return;
        const running = Hub.isRunning(), stale = running && Hub.isStale();
        const target = { both: '매칭+층수', room: '매칭', floor: '층수' }[Hub.target];
        const text = !Hub.available() ? '화면 공유 지원 안 됨' : !running ? '연결 안 됨'
            : stale ? '화면 멈춤' : `연결됨 · ${target}`;
        if (el.textContent !== text) el.textContent = text;
        el.dataset.state = stale ? 'stale' : running ? 'live' : 'idle';
        el.title = stale ? '게임 창을 앞으로 가져오면 다시 읽습니다.' : running ? `화면 공유 대상: ${target}` : '게임 화면 연결 버튼으로 시작하세요.';
    }

    /* 의심 장면 막대 & 헤더 배지 */
    function initIncidents() {
        const I = global.VMH && global.VMH.Incidents, bar = $('incident-bar');
        if (!I || !bar) return;
        const badge = $('incident-badge');
        const render = () => {
            const count = I.count();
            bar.hidden = !count;
            if (badge) badge.hidden = !count;
            ['incident-count', 'incident-badge-count'].forEach(id => { const n = $(id); if (n) n.textContent = count; });
            const list = $('incident-list');
            if (list) list.innerHTML = I.list().slice().reverse().map(i => `<li><time>${i.at.toLocaleTimeString('ko-KR')}</time> ${esc(i.note)}</li>`).join('');
        };
        I.onChange(render);
        const dl = $('incident-dl'), clr = $('incident-clear');
        if (dl) dl.addEventListener('click', () => I.download());
        if (clr) clr.addEventListener('click', () => I.clear());
        if (badge) badge.addEventListener('click', () => {
            global.VMH?.Tabs?.show('match');
            const details = $('incident-details');
            if (details) details.open = true;
            bar.scrollIntoView({ block: 'center', behavior: 'smooth' });
            bar.focus({ preventScroll: true });
        });
        render();
    }

    let statusTimer = null;
    function syncCaptureTimer() {
        const Hub = global.VMH && global.VMH.CaptureHub;
        const need = !!(Hub && Hub.isRunning() && $('capture-indicator'));
        if (need && !statusTimer) {
            statusTimer = setInterval(renderCaptureStatus, 1000);
        } else if (!need && statusTimer) {
            clearInterval(statusTimer);
            statusTimer = null;
        }
    }

    function initCaptureControls() {
        const Hub = global.VMH && global.VMH.CaptureHub;
        if (!Hub) return;
        const syncBtn = () => {
            renderCaptureStatus();
            syncCaptureTimer();
            const running = Hub.isRunning();
            const btn = $('auto-capture-btn');
            if (btn) {
                btn.textContent = running ? '연결 해제' : '🎮 게임 화면 연결';
                btn.classList.toggle('danger', running);
                btn.classList.toggle('primary', !running);
                btn.classList.remove('secondary');
            }
            if (!running) global.VMH?.Tabs?.forgetScene?.();
        };
        Hub.onChange(syncBtn);

        document.querySelectorAll?.('input[name="capture-target"]').forEach(r => {
            r.checked = r.value === Hub.target;
            r.addEventListener('change', () => { if (r.checked) Hub.setTarget(r.value); });
        });

        const btn = $('auto-capture-btn');
        if (btn) {
            btn.onclick = () => Hub.toggle();
            if (!Hub.available()) {
                renderCaptureStatus();
                btn.disabled = true;
                return;
            }
        }
        syncBtn();
    }

    let inited = false;
    function init() {
        if (inited) return;
        inited = true;
        syncHeaderOffset();
        initHelpNavigation();
        initHelpTooltips();
        global.VMH?.Tabs?.init?.();
        initIncidents();
        initCaptureControls();
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
        else init();
    }

    global.VMH = global.VMH || {};
    global.VMH.Shell = {
        init,
        renderCaptureStatus,
        initIncidents,
        initCaptureControls
    };
})(typeof window !== 'undefined' ? window : globalThis);
