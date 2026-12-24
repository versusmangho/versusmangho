/* 스타일을 읽기 전에 저장된 테마를 적용해 첫 화면의 깜빡임을 막는다. */
(function (global) {
    'use strict';

    const STORAGE_KEY = 'themeV1';
    const ART_KEY = 'artStyleV1';
    const styles = new Set(['vibe', 'legacy', 'wild', 'rise', 'clear', 'fable', 'metal', 'note', 'nature']);
    const listeners = [];

    function read(key) {
        try { return global.localStorage.getItem(key); }
        catch { return null; }
    }
    const root = document.documentElement;
    let current = root.dataset.theme = read(STORAGE_KEY) === 'light' ? 'light' : 'dark';
    const savedArt = read(ART_KEY);
    let artStyle = root.dataset.artStyle = styles.has(savedArt) ? savedArt : 'vibe';

    function updateControls() {
        const button = document.getElementById('theme-toggle');
        if (button) {
            const action = current === 'dark' ? '라이트 모드' : '다크 모드';
            button.textContent = (current === 'dark' ? '☀ ' : '☾ ') + action;
            button.setAttribute('aria-label', action + '로 전환');
            button.title = action + '로 전환';
        }
        document.querySelectorAll('input[name="theme"]').forEach(input => {
            input.checked = input.value === current;
        });
        document.querySelectorAll('input[name="art-style"]').forEach(input => {
            input.checked = input.value === artStyle;
        });
    }

    function save(key, value) {
        try { global.localStorage.setItem(key, value); }
        catch { /* 저장 실패 여부와 무관하게 현재 화면에는 적용한다. */ }
    }
    function notify() {
        updateControls();
        listeners.forEach(cb => { try { cb(current, artStyle); } catch (e) { console.error('[Theme]', e); } });
    }
    function setTheme(theme) {
        if (theme !== 'dark' && theme !== 'light') return;
        current = root.dataset.theme = theme;
        save(STORAGE_KEY, theme);
        notify();
    }
    function setArtStyle(style) {
        if (!styles.has(style)) return;
        artStyle = root.dataset.artStyle = style;
        save(ART_KEY, style);
        notify();
    }

    // Read the latest values: queued storage events may describe an older choice.
    global.addEventListener('storage', event => {
        if (event.storageArea !== global.localStorage ||
            (event.key !== null && event.key !== STORAGE_KEY && event.key !== ART_KEY)) return;
        if (!event.key || event.key === STORAGE_KEY) current = root.dataset.theme = read(STORAGE_KEY) === 'light' ? 'light' : 'dark';
        if (!event.key || event.key === ART_KEY) {
            const style = read(ART_KEY);
            artStyle = root.dataset.artStyle = styles.has(style) ? style : 'vibe';
        }
        notify();
    });

    function bindArtPicker() {
        const choices = document.getElementById('art-choices');
        if (!choices) return;
        for (const style of styles) {
            const label = document.createElement('label');
            label.className = 'art-choice';
            label.innerHTML = `<input type="radio" name="art-style" value="${style}">
                <span class="art-sample" data-art-style="${style}" aria-hidden="true">
                    <span class="art-sample-head"><i></i>매칭 순서</span>
                    <span class="art-sample-row"><b>01</b><i></i><em>다음</em></span>
                    <span class="art-sample-row"><b>02</b><i></i></span>
                </span>
                <strong>${style.toUpperCase()}</strong>`;
            choices.appendChild(label);
        }
        choices.addEventListener('change', event => {
            if (event.target.name === 'art-style' && event.target.checked) setArtStyle(event.target.value);
        });
    }

    function bindControls() {
        bindArtPicker();
        const button = document.getElementById('theme-toggle');
        if (button) button.addEventListener('click', () => {
            setTheme(current === 'dark' ? 'light' : 'dark');
        });
        document.querySelectorAll('input[name="theme"]').forEach(input => {
            input.addEventListener('change', () => {
                if (input.checked) setTheme(input.value);
            });
        });
        updateControls();
    }

    global.VMH = global.VMH || {};
    global.VMH.Theme = {
        get current() { return current; },
        get artStyle() { return artStyle; },
        setArtStyle,
        set: setTheme,
        onChange: (cb) => { if (typeof cb === 'function') listeners.push(cb); }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindControls, { once: true });
    } else {
        bindControls();
    }
})(typeof window !== 'undefined' ? window : globalThis);
