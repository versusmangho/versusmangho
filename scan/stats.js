/* 성과 스캔 통계 시각화 & 이미지 저장 (html2canvas).
   서버 비교 결과의 갱신 기록(필터·체크 반영)을 구역별 인포그래픽으로 집계·렌더링한다.
   사용자가 켠 구역(statSections)과 표시 항목(cols)만 미리보기와 저장 이미지에 반영한다. */
(function (global) {
    'use strict';

    const esc = global.VMH.escapeHtml;
    const BUTTONS = [4, 5, 6, 8];
    const PATTERNS = ['NM', 'HD', 'MX', 'SC'];
    const SECTION_OPTIONS = [
        { key: 'kpi', label: '핵심 요약' },
        { key: 'summary', label: '포인트 변화' },
        { key: 'split', label: '버튼·난이도' },
        { key: 'level', label: '레벨별 분포' },
        { key: 'accuracy', label: '정확도 구간' },
        { key: 'highlights', label: '하이라이트' }
    ];
    const DEFAULT_SECTIONS = {
        kpi: true,
        summary: true,
        split: true,
        level: true,
        accuracy: true,
        highlights: true
    };
    const ACC_BUCKETS = [
        { key: 'pp', label: '100% (PP)', cls: 'pp', test: (r) => r.rate >= 100 - 1e-6 },
        { key: 's995', label: '99.5%+', cls: 's995', test: (r) => r.rate >= 99.5 && r.rate < 100 - 1e-6 },
        { key: 's99', label: '99.0%+', cls: 's99', test: (r) => r.rate >= 99.0 && r.rate < 99.5 },
        { key: 's98', label: '98.0%+', cls: 's98', test: (r) => r.rate >= 98.0 && r.rate < 99.0 },
        { key: 'other', label: '98% 미만', cls: 'other', test: (r) => r.rate < 98.0 }
    ];

    function normalizeSections(raw) {
        const src = raw && typeof raw === 'object' ? raw : {};
        const out = {};
        SECTION_OPTIONS.forEach(s => { out[s.key] = src[s.key] !== undefined ? !!src[s.key] : true; });
        return out;
    }

    function computeStats(rows, ctx) {
        const total = rows.length;
        let pp = 0, max = 0, isNew = 0, top = 0;
        let rateSum = 0, deltaSum = 0, deltaCount = 0;
        const byButton = { 4: 0, 5: 0, 6: 0, 8: 0 };
        const byPattern = { NM: 0, HD: 0, MX: 0, SC: 0 };
        const padLevels = new Map();
        const scLevels = new Map();
        const accCounts = { pp: 0, s995: 0, s99: 0, s98: 0, other: 0 };

        rows.forEach(r => {
            if (r.rate >= 100 - 1e-6) pp++;
            if (r.max) max++;
            if (!r.old) isNew++;
            if (ctx.rowTopRank(r) !== null) top++;
            rateSum += r.rate;
            if (r.old && r.rate > r.old.rate + 1e-6) {
                deltaSum += (r.rate - r.old.rate);
                deltaCount++;
            }
            if (byButton[r.cell.button] !== undefined) byButton[r.cell.button]++;
            if (byPattern[r.cell.pattern] !== undefined) byPattern[r.cell.pattern]++;

            const { level } = ctx.patternMeta(r);
            if (level !== null) {
                const map = r.cell.pattern === 'SC' ? scLevels : padLevels;
                const entry = map.get(level) || { level, count: 0, max: 0, pp: 0 };
                entry.count++;
                if (r.max) entry.max++;
                if (r.rate >= 100 - 1e-6) entry.pp++;
                map.set(level, entry);
            }

            for (const b of ACC_BUCKETS) {
                if (b.test(r)) { accCounts[b.key]++; break; }
            }
        });

        const toSortedLevels = (map) => Array.from(map.values()).sort((a, b) => a.level - b.level);
        const highlights = pickHighlights(rows, ctx);

        return {
            total, pp, max, isNew, top,
            avgRate: total ? rateSum / total : 0,
            avgDelta: deltaCount ? deltaSum / deltaCount : null,
            byButton, byPattern,
            padLevels: toSortedLevels(padLevels),
            scLevels: toSortedLevels(scLevels),
            accCounts,
            highlights
        };
    }

    function pickHighlights(rows, ctx) {
        if (!rows.length) return [];
        const picked = [];
        const used = new Set();
        const takeBest = (label, tone, list, scoreFn, detailFn) => {
            let best = null, bestScore = -Infinity;
            for (const r of list) {
                if (used.has(r.key)) continue;
                const sc = scoreFn(r);
                if (sc === null || sc === undefined || !Number.isFinite(sc)) continue;
                if (sc > bestScore) { bestScore = sc; best = r; }
            }
            if (!best) return;
            used.add(best.key);
            picked.push({ label, tone, row: best, detail: detailFn(best) });
        };

        // 1. 최고 티어포인트 또는 DJ파워 갱신 (켜진 지표 우선)
        const showRating = ctx.showCol('rating');
        const showDj = ctx.showCol('djpower');
        if (showRating) {
            takeBest('최고 티어포인트', 'gold', rows,
                (r) => {
                    const m = ctx.rowMetric(r, 'rating');
                    return m.val !== null ? m.val + (m.delta > 0 ? m.delta * 0.01 : 0) : null;
                },
                (r) => {
                    const m = ctx.rowMetric(r, 'rating');
                    return 'TP ' + m.val.toFixed(2) + (m.delta && m.delta >= 0.005 ? ' (+' + m.delta.toFixed(2) + ')' : '');
                });
        } else if (showDj) {
            takeBest('최고 DJ파워', 'gold', rows,
                (r) => {
                    const m = ctx.rowMetric(r, 'djpower');
                    return m.val !== null ? m.val : null;
                },
                (r) => {
                    const m = ctx.rowMetric(r, 'djpower');
                    return 'DJP ' + m.val.toFixed(2) + (m.delta && m.delta >= 0.005 ? ' (+' + m.delta.toFixed(2) + ')' : '');
                });
        }

        // 2. 최고 난이도 PP / MAX (SC 가중치 부여)
        const hardRank = (r) => {
            const { level } = ctx.patternMeta(r);
            const lv = level !== null ? level : 0;
            const scBonus = r.cell.pattern === 'SC' ? 20 : 0;
            const ppBonus = r.rate >= 100 - 1e-6 ? 100 : (r.max ? 50 : 0);
            return ppBonus + scBonus + lv + r.rate * 0.001;
        };
        const ppOrMax = rows.filter(r => r.rate >= 100 - 1e-6 || r.max);
        if (ppOrMax.length) {
            takeBest(ppOrMax.some(r => r.rate >= 100 - 1e-6 && !used.has(r.key)) ? '최고 난이도 PP' : '최고 난이도 MAX',
                'purple', ppOrMax, hardRank,
                (r) => r.rate.toFixed(2) + '%' + (r.rate >= 100 - 1e-6 ? ' PERFECT' : ' MAX COMBO'));
        }

        // 3. 최대 정확도 갱신폭 (기존 기록 대비)
        const improved = rows.filter(r => r.old && r.rate > r.old.rate + 1e-6);
        if (improved.length) {
            takeBest('최대 갱신폭', 'green', improved,
                (r) => r.rate - r.old.rate,
                (r) => r.old.rate.toFixed(2) + '% → ' + r.rate.toFixed(2) + '% (+' + (r.rate - r.old.rate).toFixed(2) + '%)');
        }

        // 부족하면 최고 정확도 / NEW 기록으로 3개까지 보충
        if (picked.length < 3) {
            takeBest('최고 정확도', 'blue', rows,
                (r) => r.rate + (r.max ? 0.001 : 0),
                (r) => r.rate.toFixed(2) + '%' + (r.max ? ' MAX' : ''));
        }
        if (picked.length < 3) {
            const news = rows.filter(r => !r.old);
            if (news.length) {
                takeBest('주요 NEW 기록', 'blue', news, hardRank,
                    (r) => 'NEW · ' + r.rate.toFixed(2) + '%' + (r.max ? ' MAX' : ''));
            }
        }
        return picked.slice(0, 3);
    }

    function pct(n, total) {
        return total ? Math.round((n / total) * 100) : 0;
    }

    function renderKpiSection(st, ctx) {
        const showTop = ctx.showCol('top');
        const cards = [
            { label: '총 갱신', value: String(st.total), sub: '평균 ' + st.avgRate.toFixed(2) + '%', tone: 'blue' },
            { label: '100% PP', value: String(st.pp), sub: pct(st.pp, st.total) + '%', tone: 'gold' },
            { label: 'MAX COMBO', value: String(st.max), sub: pct(st.max, st.total) + '%', tone: 'cyan' },
            { label: 'NEW 기록', value: String(st.isNew), sub: st.avgDelta !== null ? '평균 +' + st.avgDelta.toFixed(2) + '%' : '신규 위주', tone: 'green' }
        ];
        if (showTop) {
            cards.push({ label: 'TOP 50', value: String(st.top), sub: pct(st.top, st.total) + '%', tone: 'purple' });
        }
        return '<div class="scan-st-sec">' +
            '<div class="scan-st-sec-title">핵심 요약</div>' +
            '<div class="scan-st-kpi-grid">' +
            cards.map(c =>
                '<div class="scan-st-kpi tone-' + c.tone + '">' +
                    '<div class="scan-st-kpi-label">' + c.label + '</div>' +
                    '<div class="scan-st-kpi-val">' + c.value + '</div>' +
                    '<div class="scan-st-kpi-sub">' + esc(c.sub) + '</div>' +
                '</div>'
            ).join('') +
            '</div></div>';
    }

    function renderSplitSection(st) {
        const maxBtn = Math.max(1, ...BUTTONS.map(b => st.byButton[b]));
        const maxPat = Math.max(1, ...PATTERNS.map(p => st.byPattern[p]));
        const btnRows = BUTTONS.map(b => {
            const n = st.byButton[b], w = Math.round((n / maxBtn) * 100);
            return '<div class="scan-st-bar-row' + (!n ? ' is-zero' : '') + '">' +
                '<span class="scan-st-bar-tag btn">' + b + 'B</span>' +
                '<div class="scan-st-bar-track"><div class="scan-st-bar-fill btn-' + b + '" style="width:' + w + '%"></div></div>' +
                '<span class="scan-st-bar-num">' + n + ' <small>(' + pct(n, st.total) + '%)</small></span>' +
            '</div>';
        }).join('');
        const patRows = PATTERNS.map(p => {
            const n = st.byPattern[p], w = Math.round((n / maxPat) * 100);
            return '<div class="scan-st-bar-row' + (!n ? ' is-zero' : '') + '">' +
                '<span class="scan-st-bar-tag pat-' + p + '">' + p + '</span>' +
                '<div class="scan-st-bar-track"><div class="scan-st-bar-fill pat-' + p + '" style="width:' + w + '%"></div></div>' +
                '<span class="scan-st-bar-num">' + n + ' <small>(' + pct(n, st.total) + '%)</small></span>' +
            '</div>';
        }).join('');
        return '<div class="scan-st-sec">' +
            '<div class="scan-st-sec-title">버튼 · 난이도 분포</div>' +
            '<div class="scan-st-split-grid">' +
                '<div class="scan-st-card-box"><div class="scan-st-box-head">버튼별</div>' + btnRows + '</div>' +
                '<div class="scan-st-card-box"><div class="scan-st-box-head">난이도별</div>' + patRows + '</div>' +
            '</div></div>';
    }

    function renderLevelHistBlock(title, entries, kind) {
        if (!entries.length) return '';
        const maxCnt = Math.max(1, ...entries.map(e => e.count));
        const cols = entries.map(e => {
            const h = Math.max(8, Math.round((e.count / maxCnt) * 100));
            const maxH = e.count ? Math.round((e.max / e.count) * 100) : 0;
            return '<div class="scan-st-hist-col">' +
                '<div class="scan-st-hist-cnt">' + e.count + '</div>' +
                '<div class="scan-st-hist-track">' +
                    '<div class="scan-st-hist-bar ' + kind + '" style="height:' + h + '%">' +
                        (e.max ? '<div class="scan-st-hist-max" style="height:' + maxH + '%"></div>' : '') +
                    '</div>' +
                '</div>' +
                '<div class="scan-st-hist-lv">' + (kind === 'sc' ? 'SC' : 'Lv') + e.level + '</div>' +
            '</div>';
        }).join('');
        return '<div class="scan-st-card-box">' +
            '<div class="scan-st-box-head"><span>' + title + '</span>' +
                '<span class="scan-st-legend-inline"><i class="sw ' + kind + '"></i>전체 <i class="sw max"></i>MAX</span></div>' +
            '<div class="scan-st-hist">' + cols + '</div>' +
        '</div>';
    }

    function renderLevelSection(st) {
        if (!st.padLevels.length && !st.scLevels.length) return '';
        const blocks = [
            renderLevelHistBlock('패드 레벨 (NM · HD · MX)', st.padLevels, 'pad'),
            renderLevelHistBlock('SC 레벨', st.scLevels, 'sc')
        ].filter(Boolean);
        return '<div class="scan-st-sec">' +
            '<div class="scan-st-sec-title">레벨별 갱신 분포</div>' +
            '<div class="scan-st-level-grid' + (blocks.length === 1 ? ' single' : '') + '">' + blocks.join('') + '</div>' +
        '</div>';
    }

    function renderAccuracySection(st) {
        const segs = ACC_BUCKETS.map(b => {
            const n = st.accCounts[b.key];
            if (!n) return '';
            const w = (n / st.total) * 100;
            return '<div class="scan-st-acc-seg ' + b.cls + '" style="width:' + w.toFixed(2) + '%">' +
                (w >= 9 ? '<span>' + pct(n, st.total) + '%</span>' : '') + '</div>';
        }).join('');
        const legend = ACC_BUCKETS.map(b => {
            const n = st.accCounts[b.key];
            return '<div class="scan-st-acc-item' + (!n ? ' is-zero' : '') + '">' +
                '<i class="sw ' + b.cls + '"></i>' +
                '<span class="scan-st-acc-label">' + b.label + '</span>' +
                '<span class="scan-st-acc-val">' + n + '건 <small>(' + pct(n, st.total) + '%)</small></span>' +
            '</div>';
        }).join('');
        return '<div class="scan-st-sec">' +
            '<div class="scan-st-sec-title">정확도 구간 분포</div>' +
            '<div class="scan-st-card-box">' +
                '<div class="scan-st-acc-bar">' + segs + '</div>' +
                '<div class="scan-st-acc-legend">' + legend + '</div>' +
            '</div></div>';
    }

    function renderHighlightsSection(st, ctx) {
        if (!st.highlights.length) return '';
        const showTop = ctx.showCol('top');
        const cards = st.highlights.map(h => {
            const r = h.row;
            const s = ctx.songOf(r.item.id);
            const { level } = ctx.patternMeta(r);
            const topRank = showTop ? ctx.rowTopRank(r) : null;
            return '<div class="scan-st-hi tone-' + h.tone + '">' +
                '<div class="scan-st-hi-badge">' + esc(h.label) + '</div>' +
                '<div class="scan-st-hi-body">' +
                    (r.item.thumb ? '<img class="scan-st-hi-thumb" src="' + r.item.thumb + '" alt="">' : '') +
                    '<div class="scan-st-hi-info">' +
                        '<div class="scan-st-hi-title">' + esc(s ? s.name : r.item.id) +
                            (topRank ? ' <span class="scan-top-badge">TOP ' + topRank + '</span>' : '') + '</div>' +
                        '<div class="scan-st-hi-meta">' + r.cell.button + 'B ' +
                            '<span class="scan-pat scan-pat-' + r.cell.pattern + '">' + r.cell.pattern + '</span>' +
                            (level !== null ? ' <span class="scan-lv">' + level + '</span>' : '') + '</div>' +
                        '<div class="scan-st-hi-detail">' + esc(h.detail) + '</div>' +
                    '</div>' +
                '</div>' +
            '</div>';
        }).join('');
        return '<div class="scan-st-sec">' +
            '<div class="scan-st-sec-title">하이라이트</div>' +
            '<div class="scan-st-hi-grid">' + cards + '</div>' +
        '</div>';
    }

    function renderSectionsHtml(rows, sections, ctx, forExport) {
        const st = computeStats(rows, ctx);
        const parts = [];
        if (sections.kpi) parts.push(renderKpiSection(st, ctx));
        if (sections.summary) {
            const sumHtml = ctx.summaryCompareHtml(rows, true);
            if (sumHtml) parts.push(sumHtml);
        }
        if (sections.split) parts.push(renderSplitSection(st));
        if (sections.level) parts.push(renderLevelSection(st));
        if (sections.accuracy) parts.push(renderAccuracySection(st));
        if (sections.highlights) parts.push(renderHighlightsSection(st, ctx));
        if (!parts.length) {
            return forExport ? '' : '<p class="scan-empty">표시할 통계 구역을 하나 이상 선택하세요.</p>';
        }
        return parts.join('');
    }

    function renderPanelHtml(rows, sections, ctx, exporting) {
        const activeCount = SECTION_OPTIONS.filter(s => sections[s.key]).length;
        const chips = SECTION_OPTIONS.map(s => {
            const on = !!sections[s.key];
            return '<button type="button" class="scan-chip scan-chip-col' + (on ? ' active' : '') +
                '" data-act="toggle-stat-sec" data-val="' + s.key + '" aria-pressed="' + on + '">' +
                '<span class="scan-chip-check">' + (on ? '✓' : '') + '</span>' + s.label + '</button>';
        }).join('');
        const canExport = !exporting && rows.length > 0 && activeCount > 0;
        const body = rows.length
            ? renderSectionsHtml(rows, sections, ctx, false)
            : '<p class="scan-empty">통계를 계산할 선택된 기록이 없습니다.</p>';
        return '<div class="scan-stats-panel">' +
            '<div class="scan-stats-head">' +
                '<div class="scan-stats-toggles"><span class="scan-filter-label">통계 구역</span>' + chips + '</div>' +
                '<div class="scan-export-ctl">' +
                    '<button type="button" class="secondary" data-act="export-stats-png"' + (canExport ? '' : ' disabled') + '>🖼 통계 저장</button>' +
                    '<button type="button" class="secondary" data-act="export-stats-copy"' + (canExport ? '' : ' disabled') + '>📋 통계 복사</button>' +
                '</div>' +
            '</div>' +
            '<div class="scan-stats-body">' + body + '</div>' +
        '</div>';
    }

    function buildExportSheet(rows, sections, ctx, isLight) {
        const now = new Date();
        const pad2 = (n) => String(n).padStart(2, '0');
        const dateText = now.getFullYear() + '.' + pad2(now.getMonth() + 1) + '.' + pad2(now.getDate());
        const filterText = ctx.filterText || '';
        const bodyHtml = renderSectionsHtml(rows, sections, ctx, true);
        if (!bodyHtml) return null;

        const sheet = document.createElement('div');
        sheet.className = 'scan-export-sheet scan-stats-sheet' + (isLight ? ' light' : '');
        sheet.innerHTML =
            '<div class="scan-exp-head">' +
                '<div>' +
                    '<div class="scan-exp-kicker">DJMAX RESPECT V · 성과 통계</div>' +
                    '<div class="scan-exp-dj">' + esc(ctx.dj || 'DJ') + '</div>' +
                '</div>' +
                '<div class="scan-exp-meta">' +
                    '<div class="scan-exp-date">' + dateText + '</div>' +
                    '<div class="scan-exp-stats">갱신 기록 ' + rows.length + '건 기준' +
                        (filterText ? ' · ' + esc(filterText) : '') +
                    '</div>' +
                '</div>' +
            '</div>' +
            '<div class="scan-stats-body">' + bodyHtml + '</div>' +
            '<div class="scan-exp-foot">' +
                '<span>' + (filterText ? '필터: ' + esc(filterText) : '전체 갱신 기록') + '</span>' +
                '<span>버망호 도우미</span>' +
            '</div>';
        return sheet;
    }

    async function exportStatsImage(rows, sections, ctx, mode, onMsg) {
        if (typeof global.html2canvas !== 'function') {
            onMsg('html2canvas를 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 새로고침하세요.', 'warn');
            return;
        }
        if (!rows.length) {
            onMsg('통계 이미지로 만들 기록을 하나 이상 선택하세요.', 'warn');
            return;
        }
        const isLight = document.documentElement.dataset.theme === 'light';
        const sheet = buildExportSheet(rows, sections, ctx, isLight);
        if (!sheet) {
            onMsg('표시할 통계 구역을 하나 이상 켜 주세요.', 'warn');
            return;
        }
        onMsg('통계 이미지 만드는 중…', '');
        document.body.appendChild(sheet);
        try {
            const imgs = Array.from(sheet.querySelectorAll('img'));
            await Promise.all(imgs.map(img => img.decode ? img.decode().catch(() => {}) : Promise.resolve()));
            const canvas = await global.html2canvas(sheet, {
                backgroundColor: isLight ? '#f8fafc' : '#0f172a',
                scale: 2,
                useCORS: true,
                logging: false
            });
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('이미지 생성에 실패했습니다');

            if (mode === 'copy') {
                if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem === 'undefined') {
                    throw new Error('이 브라우저에서는 이미지 복사를 지원하지 않습니다 — 통계 저장을 이용하세요');
                }
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                onMsg('통계 이미지를 클립보드에 복사했습니다 (' + rows.length + '건 기준)', 'ok');
            } else {
                const now = new Date();
                const pad2 = (n) => String(n).padStart(2, '0');
                const ymd = now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate());
                const safeDj = (ctx.dj || 'record').replace(/[\\/:*?"<>|\s]+/g, '_');
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = '성과통계_' + safeDj + '_' + ymd + '.png';
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 5000);
                onMsg('통계 이미지를 저장했습니다 (' + rows.length + '건 기준)', 'ok');
            }
        } catch (e) {
            console.error('[ScanStats] export', e);
            onMsg('통계 이미지화 실패: ' + (e && e.message ? e.message : e), 'warn');
        } finally {
            sheet.remove();
        }
    }

    global.VMH = global.VMH || {};
    global.VMH.ScanStats = {
        SECTION_OPTIONS,
        DEFAULT_SECTIONS,
        normalizeSections,
        computeStats,
        renderPanelHtml,
        exportStatsImage
    };
})(window);
