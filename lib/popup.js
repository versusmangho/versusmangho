/* 팝업 — 게임 위에 떠 있는 작은 창 (Document Picture-in-Picture).
   내용·전용 스타일·렌더 후 레이아웃 훅은 각 탭이 addSection으로 등록한다.
   (매칭 순서 = script.js → 왼쪽, 이번 판 곡 = floor/app.js → 오른쪽)
   solo()가 참인 칸이 있으면 그 칸만 그린다 (일망호·프리스타일 모드 → 층수 표만).
   갱신은 팝업 자신의 타이머로 돌고, 그린 내용이 같으면 DOM을 덮어쓰지 않아 깜빡이지 않는다. */
(function (global) {
    'use strict';

    const TICK_MS = 500;
    const sections = [];   // { name, render, solo, css, onRender }
    const changeListeners = [];
    let win = null, lastHtml = null;
    let opening = null, generation = 0;

    /* 팝업 셸 공용 기본 스타일 — 도메인별 스타일은 각 섹션이 opts.css로 등록한다 */
    const BASE_CSS = `
        * { box-sizing: border-box; }
        html { font-size: clamp(10px, min(2.2vw, 4.8vh), 24px); }
        body { margin: 0; height: 100vh; padding: .5em .6em; background: #0b0e14; color: #f3f5f8;
               font-family: 'Pretendard Variable', 'Pretendard', 'Noto Sans KR', system-ui, sans-serif;
               letter-spacing: -0.02em; overflow: hidden; user-select: none;
               display: flex; align-items: flex-start; gap: .8em; }
        .sec { min-width: 0; }
        .sec + .sec { padding-left: .8em; border-left: 1px solid rgba(255,255,255,.1); align-self: stretch; }
        .sec h2 { margin: 0 0 .35em; font-size: .82rem; font-weight: 700; letter-spacing: .04em; color: #9ca3af; }
        .num { font-family: 'Orbitron', system-ui, sans-serif; font-weight: 700; }
        .empty { color: #6b7280; font-size: .8rem; margin: .2em 0; }
        :root { color-scheme: dark; }
        :root[data-theme="light"] { color-scheme: light; }
        :root[data-theme="light"] body { background: #eef3fa; color: #182942; }
        :root[data-theme="light"] .sec h2 { color: #475b75; }
        :root[data-theme="light"] .sec + .sec { border-color: #cbd5e1; }
        :root[data-theme="light"] .empty { color: #475b75; }
    `;

    const supported = () => !!global.isSecureContext && 'documentPictureInPicture' in global;

    function activeSections() {
        const solo = sections.filter(s => { try { return !!(s.solo && s.solo()); } catch { return false; } });
        return solo.length ? solo : sections;
    }

    function render() {
        return activeSections().map(s => {
            try { return s.render() || ''; }
            catch (e) { console.error('[Popup:' + s.name + ']', e); return ''; }
        }).join('') || '<p class="empty">표시할 내용이 없습니다</p>';
    }

    function runPostRender(w) {
        if (!w || w.closed) return;
        for (const s of activeSections()) {
            if (typeof s.onRender === 'function') {
                try { s.onRender(w); } catch (e) { console.error('[Popup:' + s.name + ':onRender]', e); }
            }
        }
    }

    function combinedCss() {
        return BASE_CSS + '\n' + sections.map(s => s.css || '').filter(Boolean).join('\n');
    }

    function syncStyle(w) {
        if (!w || w.closed) return;
        const styleEl = w.document.getElementById?.('vmh-popup-style');
        if (styleEl) styleEl.textContent = combinedCss();
    }

    function update() {
        if (!win || win.closed) return;
        const html = render();
        if (html === lastHtml) return;
        lastHtml = html;
        win.document.body.innerHTML = html;
        runPostRender(win);
    }

    function syncTheme() {
        if (!win || win.closed) return;
        const root = win.document.documentElement;
        root.dataset.theme = global.VMH?.Theme?.current || 'dark';
        root.dataset.artStyle = global.VMH?.Theme?.artStyle || 'vibe';
        runPostRender(win);
    }

    function installArtStyles(w) {
        const source = document.getElementById('art-stylesheet');
        if (!source) return;
        // PiP can open before its external sheets load. Reuse the ready main sheet.
        try {
            if (source.sheet) {
                const style = w.document.createElement('style');
                style.textContent = Array.from(source.sheet.cssRules, rule => rule.cssText).join('\n');
                w.document.head.appendChild(style);
                return;
            }
        } catch { /* Opaque stylesheets can still be linked. */ }
        const link = w.document.createElement('link');
        link.rel = 'stylesheet';
        link.href = source.href;
        link.onload = () => { if (win === w) runPostRender(w); };
        w.document.head.appendChild(link);
    }

    function notifyChange() { changeListeners.forEach(cb => { try { cb(); } catch (e) { console.error('[Popup]', e); } }); }

    function open() {
        if (win) return Promise.resolve(true);
        if (opening) return opening;
        if (!supported()) return Promise.resolve(false);
        const gen = ++generation;
        const pending = openWindow(gen).finally(() => { if (opening === pending) opening = null; });
        opening = pending;
        return pending;
    }

    async function openWindow(gen) {
        let w;
        try { w = await global.documentPictureInPicture.requestWindow({ width: 760, height: 300 }); }
        catch (e) { console.error('[Popup]', e); return false; }
        if (gen !== generation) { w.close(); return false; }
        if (w.closed) return false;
        w.document.title = '버망호 도우미';
        w.document.head.innerHTML = `
            <meta charset="utf-8">
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/wanteddev/wanted-sans@v1.0.3/packages/wanted-sans/fonts/webfonts/variable/split/WantedSansVariable.min.css">
            <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Orbitron:wght@700;900&family=Noto+Sans+KR:wght@400;600;700;900&display=swap">
            <style id="vmh-popup-style">${combinedCss()}</style>`;
        w.document.documentElement.classList.add('vmh-overlay');
        installArtStyles(w);
        const timer = w.setInterval(update, TICK_MS);
        let resizeRaf = 0;
        const onResize = () => {
            if (resizeRaf) return;
            resizeRaf = w.requestAnimationFrame(() => { resizeRaf = 0; runPostRender(w); });
        };
        w.addEventListener('resize', onResize);
        if (w.document.fonts?.ready) {
            w.document.fonts.ready.then(() => { if (win === w) runPostRender(w); });
        }
        // 테마를 바꿔 글꼴이 늦게 도착해도 칸 배치를 다시 맞춘다.
        w.document.fonts?.addEventListener?.('loadingdone', () => { if (win === w) runPostRender(w); });
        w.addEventListener('pagehide', () => {
            w.clearInterval(timer);
            if (resizeRaf) w.cancelAnimationFrame(resizeRaf);
            w.removeEventListener('resize', onResize);
            if (win === w) { win = null; lastHtml = null; notifyChange(); }
        });
        win = w; lastHtml = null;
        syncTheme();
        update();
        notifyChange();
        return true;
    }

    function close() { generation++; opening = null; if (win) win.close(); }

    let inited = false;
    function initButton() {
        if (inited) return;
        const btn = document.getElementById('popup-btn');
        if (!btn) return;
        inited = true;
        const sync = () => {
            btn.textContent = win ? '팝업 닫기' : '🪟 팝업';
            btn.classList.toggle('danger', !!win);
            btn.classList.toggle('secondary', !win);
        };
        changeListeners.push(sync);
        sync();
        if (!supported()) {
            btn.disabled = true;
            btn.title = global.isSecureContext ? 'Chrome·Edge(116 이상)에서만 쓸 수 있습니다' : 'localhost나 https로 열어야 쓸 수 있습니다';
            return;
        }
        btn.title = '매칭 순서와 이번 판 곡을 게임 위에 떠 있는 팝업으로 띄웁니다';
        btn.onclick = async () => {
            if (win) { close(); return; }
            if (await open()) return;
            btn.textContent = '이 브라우저에서는 띄울 수 없습니다';
            setTimeout(sync, 3000);
        };
    }

    const Popup = {
        /* render() → 이 칸의 HTML(<div class="sec ...">).
           opts.solo() → 참이면 다른 칸은 빼고 이 칸만 그린다
           opts.css → 이 섹션 전용 CSS (다크/라이트 포함)
           opts.onRender(win) → 본문 갱신·리사이즈·폰트 로드 뒤 호출되는 레이아웃 훅 */
        addSection(name, renderFn, opts = {}) {
            const sec = {
                name,
                render: renderFn,
                solo: opts.solo || null,
                css: opts.css || '',
                onRender: opts.onRender || null
            };
            const i = sections.findIndex(s => s.name === name);
            if (i >= 0) sections[i] = sec;
            else sections.push(sec);
            syncStyle(win);
        },
        update,
        open, close,
        isOpen: () => !!win,
        supported
    };

    global.VMH = global.VMH || {};
    global.VMH.Popup = Popup;
    global.VMH.Theme?.onChange?.(syncTheme);

    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', initButton);
        if (document.readyState !== 'loading') initButton();
    }
})(typeof window !== 'undefined' ? window : globalThis);
