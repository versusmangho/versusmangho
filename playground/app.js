/* 놀이터 탭 진입점·서브탭 라우터·공용 내보내기 크롬 (VMH.Playground). */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const JacketMatch = global.VMH.Playground.JacketMatch;
    const TagQuiz = global.VMH.Playground.TagQuiz;
    const FakeNews = global.VMH.Playground.FakeNews;
    const PerceivedTier = global.VMH.Playground.PerceivedTier;
    const PerceivedTierCalc = global.VMH.Playground.PerceivedTierCalc;

    const PG_MODES = ['jacket', 'tagquiz', 'fakenews'];
    let activeMode = 'jacket';

    function isLightTheme() {
        return global.VMH.Theme ? global.VMH.Theme.current === 'light'
            : (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'light');
    }

    function exportTheme() {
        const light = isLightTheme();
        return {
            light,
            bg: light ? '#f8fafc' : '#0f172a',
            cardBg: light ? '#ffffff' : '#1e293b',
            border: light ? '#cbd5e1' : '#334155',
            textMain: light ? '#0f172a' : '#f8fafc',
            textSub: light ? '#475569' : '#94a3b8',
            accent: light ? '#2563eb' : '#38bdf8'
        };
    }

    function createExportSheet(theme) {
        const sheet = document.createElement('div');
        sheet.style.cssText = `position:fixed;left:-99999px;top:0;width:680px;padding:24px;box-sizing:border-box;background:${theme.bg};color:${theme.textMain};font-family:'Pretendard','Noto Sans KR',sans-serif;`;
        return sheet;
    }

    async function exportSheet(sheet, opts) {
        const Exp = global.VMH.SheetExport || global.VMH.ScanExport;
        if (Exp && typeof Exp.renderSheetToImage === 'function') {
            return Exp.renderSheetToImage(sheet, opts);
        }
        throw new Error('이미지 내보내기 모듈(SheetExport)을 찾을 수 없습니다.');
    }

    async function fetchCorsJacketDataUrl(id) {
        try {
            const url = global.VMH.SongDB.corsJacketUrl(id);
            const res = await fetch(url, { mode: 'cors' });
            if (!res.ok) return null;
            const blob = await res.blob();
            return await new Promise(resolve => {
                const fr = new FileReader();
                fr.onload = () => resolve(fr.result);
                fr.onerror = () => resolve(null);
                fr.readAsDataURL(blob);
            });
        } catch {
            return null;
        }
    }

    function getSongInfo(id) {
        const s = global.VMH.SongDB?.songs?.[id] || global.VMH.SongDB?.songs?.[String(id)] || null;
        return {
            name: s?.name || `곡 #${id}`,
            composer: s?.composer || '',
            dlc: s?.dlc || s?.dlcCode || '',
            fromLope: !!s?.fromLope
        };
    }

    function openInFloor(id) {
        global.VMH.Tabs?.show('floor');
        global.VMH.Floor?.setMode('general');
        global.VMH.Floor?.selectSong(String(id));
    }

    // V-ARCHIVE 자켓이 없는 곡은 로페봇 webp로 폴백한다.
    function bindJacketFallback(container) {
        if (!container) return;
        container.addEventListener('error', e => {
            const img = e.target;
            if (!img || img.tagName !== 'IMG' || !img.dataset.pgSongId || img.dataset.triedLope) return;
            img.dataset.triedLope = '1';
            img.src = global.VMH.SongDB.corsJacketUrl(img.dataset.pgSongId);
        }, true);
    }

    const shared = {
        getActiveMode: () => activeMode,
        exportTheme,
        createExportSheet,
        exportSheet,
        fetchCorsJacketDataUrl,
        getSongInfo,
        openInFloor,
        bindJacketFallback
    };

    function initUI() {
        const subtabs = document.querySelectorAll('[data-pg-mode]');

        JacketMatch?.init(shared);
        const quizCtrl = TagQuiz?.init(shared);
        FakeNews?.init(shared);
        const perceivedCtrl = PerceivedTier?.init(shared);

        function setPgMode(mode) {
            activeMode = PG_MODES.includes(mode) ? mode : 'jacket';
            subtabs.forEach(btn => {
                const on = btn.dataset.pgMode === activeMode;
                btn.classList.toggle('active', on);
                btn.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            PG_MODES.forEach(m => {
                const panel = document.getElementById(`pg-panel-${m}`);
                if (panel) panel.hidden = m !== activeMode;
            });
            if (activeMode === 'tagquiz') quizCtrl?.refreshPool();
        }
        subtabs.forEach(btn => btn.addEventListener('click', () => setPgMode(btn.dataset.pgMode)));

        if (global.VMH.Tabs?.onChange) {
            global.VMH.Tabs.onChange(tab => {
                if (tab === 'perceived') perceivedCtrl?.onShow();
            });
        }
        if (global.VMH.Tabs?.active === 'perceived') perceivedCtrl?.onShow();
    }

    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUI);
        else initUI();
    }

    Object.assign(global.VMH.Playground, {
        computeSquareCropRect: JacketMatch.computeSquareCropRect,
        hammingToPercent: JacketMatch.hammingToPercent,
        rankMatches: JacketMatch.rankMatches,
        buildTagQuizPool: TagQuiz.buildTagQuizPool,
        buildQuizQuestion: TagQuiz.buildQuizQuestion
    });
})(typeof window !== 'undefined' ? window : globalThis);
