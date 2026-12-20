/* 성과 스캔 비교표·요약·진행바·이미지 내보내기 뷰 (VMH.ScanDiffView).
   업로드 도중에는 patchDiffRow로 해당 행의 결과 칸·체크박스·진행 요약만 부분 갱신해
   매 전송마다 표 전체를 다시 그리는 O(N²) 병목을 없앤다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    const Reader = global.VMH.ScanReader;
    const ScanStats = global.VMH.ScanStats;
    const Store = global.VMH.ScanStore;
    const esc = global.VMH.escapeHtml;
    const $ = (id) => document.getElementById(id);
    const { state, opts } = Store;

    const TIER_CLASS_RULES = [
        ['GRAND MASTER', 'tier-grand-master'],
        ['MASTER', 'tier-master'],
        ['DIAMOND', 'tier-diamond'],
        ['PLATINUM', 'tier-platinum'],
        ['GOLD', 'tier-gold'],
        ['SILVER', 'tier-silver'],
        ['BRONZE', 'tier-bronze'],
        ['IRON', 'tier-iron'],
        ['AMATEUR', 'tier-iron'],
        ['BEGINNER', 'tier-iron']
    ];
    const DJ_CLASS_RULES = [
        ['THE LORD OF DJMAX', 'dj-lord'],
        ['LORD OF DJMAX', 'dj-lord'],
        ['BEAT MAESTRO', 'dj-beat-maestro'],
        ['SHOWSTOPPER', 'dj-showstopper'],
        ['HEADLINER', 'dj-headliner'],
        ['TREND SETTER', 'dj-trend-setter'],
        ['PROFESSIONAL', 'dj-professional'],
        ['HIGH CLASS', 'dj-high-class'],
        ['PRO DJ', 'dj-pro-dj'],
        ['MIDDLEMAN', 'dj-middleman'],
        ['STREET DJ', 'dj-street-dj'],
        ['ROOKIE', 'dj-rookie'],
        ['AMATEUR', 'dj-amateur'],
        ['TRAINEE', 'dj-trainee'],
        ['BEGINNER', 'dj-beginner']
    ];

    const fmtRec = (rate, max) => rate.toFixed(2) + '%' + (max ? ' <span class="scan-max">MAX</span>' : '');
    function fmtTopBadge(row) {
        const rank = Store.rowTopRank(row);
        return rank ? ' <span class="scan-top-badge">TOP ' + rank + '</span>' : '';
    }
    function fmtPoint(val, delta) {
        if (val === null) return '<span class="scan-dim">-</span>';
        let out = '<span class="scan-pt-val">' + val.toFixed(2) + '</span>';
        if (delta !== null && Math.abs(delta) >= 0.005) {
            const cls = delta > 0 ? 'up' : 'down';
            const sign = delta > 0 ? '+' : '';
            out += ' <span class="scan-pt-delta ' + cls + '">' + sign + delta.toFixed(2) + '</span>';
        }
        return out;
    }
    function fmtSumDelta(beforeVal, afterVal) {
        if (beforeVal === null && afterVal === null) return '<span class="scan-dim">-</span>';
        const bText = beforeVal !== null ? beforeVal.toFixed(2) : '-';
        if (afterVal === null) return '<span class="scan-sum-num">' + bText + '</span>';
        const aText = afterVal.toFixed(2);
        const d = beforeVal !== null ? afterVal - beforeVal : afterVal;
        const dHtml = Math.abs(d) >= 0.005
            ? ' <span class="scan-pt-delta ' + (d > 0 ? 'up' : 'down') + '">' + (d > 0 ? '+' : '') + d.toFixed(2) + '</span>'
            : ' <span class="scan-dim">(변화 없음)</span>';
        return '<span class="scan-sum-num">' + bText + '</span> <span class="scan-sum-arrow">→</span> <span class="scan-sum-num strong">' + aText + '</span>' + dHtml;
    }
    function gradeToneClass(name, rules) {
        const up = String(name || '').trim().toUpperCase();
        if (!up) return '';
        for (const [prefix, cls] of rules) if (up.startsWith(prefix)) return ' ' + cls;
        return '';
    }
    function fmtGradeBadge(beforeName, afterName, rules) {
        const b = beforeName ? String(beforeName) : '';
        const a = afterName ? String(afterName) : '';
        if (b && a && b !== a) {
            return '<span class="scan-sum-grade-change">' +
                '<span class="scan-sum-grade' + gradeToneClass(b, rules) + '">' + esc(b) + '</span>' +
                '<span class="scan-sum-arrow">→</span>' +
                '<span class="scan-sum-grade is-up' + gradeToneClass(a, rules) + '">' + esc(a) + '</span>' +
            '</span>';
        }
        const cur = a || b;
        return cur ? '<span class="scan-sum-grade' + gradeToneClass(cur, rules) + '">' + esc(cur) + '</span>' : '';
    }
    function fmtButton(b) {
        return '<span class="scan-btn-badge btn-' + b + '">' + b + 'B</span>';
    }
    function fmtPattern(row) {
        const { level } = Store.patternMeta(row);
        return '<span class="scan-pat scan-pat-' + row.cell.pattern + '">' + row.cell.pattern + '</span>'
            + (level !== null ? ' <span class="scan-lv">' + level + '</span>' : '');
    }
    function fmtDelta(row) {
        if (!row.old) return '<span class="scan-delta new">NEW</span>';
        if (row.rate > row.old.rate + 1e-6) return '<span class="scan-delta up">+' + (row.rate - row.old.rate).toFixed(2) + '%</span>';
        if (row.max && !row.old.max) return '<span class="scan-delta max">MAX</span>';
        if (row.rate < row.old.rate - 1e-6) return '<span class="scan-delta down">' + (row.rate - row.old.rate).toFixed(2) + '%</span>';
        return '<span class="scan-dim">-</span>';
    }

    function summaryCompareHtml(rows, forExport = false) {
        if (!state.before) return '';
        const showRating = Store.showCol('rating'), showDj = Store.showCol('djpower');
        if (!showRating && !showDj) return '';
        const btns = Store.summaryButtonsFor(rows);
        if (!btns.length) return '';
        const hasAnyAfter = !!(state.after && btns.some(b => state.after.summary[b]));
        const cards = btns.map(b => {
            const bef = state.before.summary[b] || {};
            const aft = (state.after && state.after.summary[b]) || null;
            const bTier = bef.tier, aTier = aft && aft.tier;
            const bDj = bef.djClass, aDj = aft && aft.djClass;
            const tierBadge = fmtGradeBadge(bTier && bTier.tierName, aTier && aTier.tierName, TIER_CLASS_RULES);
            const djBadge = fmtGradeBadge(bDj && bDj.djClass, aDj && aDj.djClass, DJ_CLASS_RULES);
            return '<div class="scan-sum-item btn-' + b + '">' +
                '<div class="scan-sum-btn btn-' + b + '">' + b + 'B</div>' +
                '<div class="scan-sum-metrics">' +
                    (showRating ? '<div class="scan-sum-row">' +
                        '<div class="scan-sum-row-head"><span class="scan-sum-label">티어포인트 합</span>' + tierBadge + '</div>' +
                        '<div class="scan-sum-val">' + fmtSumDelta(bTier ? bTier.top50sum : null, aTier ? aTier.top50sum : null) + '</div>' +
                    '</div>' : '') +
                    (showDj ? '<div class="scan-sum-row">' +
                        '<div class="scan-sum-row-head"><span class="scan-sum-label">DJ파워 합</span>' + djBadge + '</div>' +
                        '<div class="scan-sum-val">' + fmtSumDelta(bDj ? bDj.djPowerSum : null, aDj ? aDj.djPowerSum : null) + '</div>' +
                    '</div>' : '') +
                '</div>' +
            '</div>';
        }).join('');
        const gridCls = 'scan-sum-grid' + (btns.length === 1 ? ' single' : '');
        if (forExport) {
            const metricTitle = showRating && showDj ? '현재 티어포인트 · DJ파워 합'
                : showRating ? '현재 티어포인트 합' : '현재 DJ파워 합';
            return '<div class="scan-exp-summary">' +
                '<div class="scan-exp-sum-title">' + (hasAnyAfter ? '업로드 전 · 후 비교' : metricTitle) + '</div>' +
                '<div class="' + gridCls + '">' + cards + '</div></div>';
        }
        const statusText = state.afterLoading ? '업로드 후 수치 불러오는 중…'
            : hasAnyAfter ? '업로드 전 · 후 비교'
            : '업로드 전 기준 (업로드 완료 시 자동 비교)';
        const refreshBtn = !state.uploading && !state.afterLoading
            ? '<button type="button" class="secondary scan-sum-refresh" data-act="refresh-after">' + (hasAnyAfter ? '수치 다시 불러오기' : '현재 서버 수치와 비교') + '</button>'
            : '';
        return '<div class="scan-sum-box">' +
            '<div class="scan-sum-head"><span class="scan-sum-title">' + statusText + '</span>' + refreshBtn + '</div>' +
            '<div class="' + gridCls + '">' + cards + '</div></div>';
    }

    function diffColsBarHtml() {
        const chips = Store.DIFF_COL_OPTIONS.map(c => {
            const on = Store.showCol(c.key);
            return '<button type="button" class="scan-chip scan-chip-col' + (on ? ' active' : '') +
                '" data-act="toggle-col" data-val="' + c.key + '" aria-pressed="' + on + '">' +
                '<span class="scan-chip-check">' + (on ? '✓' : '') + '</span>' + c.label + '</button>';
        }).join('');
        return '<div class="scan-cols-bar" role="group" aria-label="표시 항목">' +
            '<span class="scan-filter-label">표시</span>' + chips + '</div>';
    }

    function diffFilterBarHtml(allRows, filteredCount) {
        const f = state.diffFilter;
        const btnCounts = {}, patCounts = {}, flagCounts = { top: 0, max: 0, new: 0 };
        allRows.forEach(r => {
            btnCounts[r.cell.button] = (btnCounts[r.cell.button] || 0) + 1;
            patCounts[r.cell.pattern] = (patCounts[r.cell.pattern] || 0) + 1;
            if (Store.rowTopRank(r) !== null) flagCounts.top++;
            if (r.max) flagCounts.max++;
            if (!r.old) flagCounts.new++;
        });
        const btnChips = Reader.BUTTONS.map(b => {
            const active = f.buttons.has(b), cnt = btnCounts[b] || 0;
            return '<button type="button" class="scan-chip scan-chip-btn-' + b + (active ? ' active' : '') + (!cnt && !active ? ' is-empty' : '') +
                '" data-act="filter-btn" data-val="' + b + '" aria-pressed="' + active + '">' + b + 'B' +
                (cnt ? '<span class="scan-chip-cnt">' + cnt + '</span>' : '') + '</button>';
        }).join('');
        const patChips = Reader.PATTERNS.map(p => {
            const active = f.patterns.has(p), cnt = patCounts[p] || 0;
            return '<button type="button" class="scan-chip scan-chip-' + p + (active ? ' active' : '') + (!cnt && !active ? ' is-empty' : '') +
                '" data-act="filter-pat" data-val="' + p + '" aria-pressed="' + active + '">' + p +
                (cnt ? '<span class="scan-chip-cnt">' + cnt + '</span>' : '') + '</button>';
        }).join('');
        const flagChips = Store.DIFF_FLAG_OPTIONS.map(o => {
            const active = f.flags.has(o.key), cnt = flagCounts[o.key] || 0;
            return '<button type="button" class="scan-chip scan-chip-flag' + (active ? ' active' : '') + (!cnt && !active ? ' is-empty' : '') +
                '" data-act="filter-flag" data-val="' + o.key + '" aria-pressed="' + active + '">' + o.label +
                (cnt ? '<span class="scan-chip-cnt">' + cnt + '</span>' : '') + '</button>';
        }).join('');
        const active = Store.hasDiffFilter();
        return '<div class="scan-filter-bar" role="group" aria-label="결과 필터">' +
            '<div class="scan-filter-group"><span class="scan-filter-label">버튼</span>' + btnChips + '</div>' +
            '<div class="scan-filter-group"><span class="scan-filter-label">난이도</span>' + patChips + '</div>' +
            '<div class="scan-filter-group"><span class="scan-filter-label">조건</span>' + flagChips + '</div>' +
            (active ? '<div class="scan-filter-meta"><span class="scan-filter-count">' + filteredCount + ' / ' + allRows.length + '건</span>' +
                '<button type="button" class="secondary scan-filter-reset" data-act="filter-reset">초기화</button></div>' : '') +
            '</div>' + diffColsBarHtml();
    }

    function setExportMsg(text, tone = '') {
        state.exportMsg = text;
        state.exportTone = tone;
        const el = $('scan-export-msg');
        if (!el) return;
        el.textContent = text;
        el.className = 'scan-export-msg' + (tone ? ' ' + tone : '');
        el.hidden = !text;
    }

    function renderProgress(up = Store.diffRows().up) {
        const checkN = state.items.filter(Store.needsCheck).length;
        const compared = !!state.server && state.serverDj === opts.dj;
        const selected = up.filter(r => !state.skip.has(r.key));
        const success = selected.filter(r => (Store.resultOf(r) || {}).ok).length;
        const failed = selected.filter(r => Store.resultOf(r) && !Store.resultOf(r).ok).length;
        const remaining = selected.length - success - failed;
        const current = state.running || state.readingImages ? 'scan' : state.uploading ? 'upload'
            : state.comparing ? 'compare' : !state.items.length ? 'scan' : checkN ? 'review' : !compared ? 'compare' : 'upload';
        const steps = ['scan', 'review', 'compare', 'upload'];
        const flow = $('scan-flow');
        if (flow) flow.querySelectorAll('[data-scan-step]').forEach(el => {
            const step = el.dataset.scanStep;
            el.dataset.state = step === current ? 'active' : steps.indexOf(step) < steps.indexOf(current) ? 'done' : 'pending';
            if (step === current) el.setAttribute('aria-current', 'step'); else el.removeAttribute('aria-current');
        });
        const summary = $('scan-summary');
        if (summary) summary.textContent = !state.items.length ? '스캔하거나 스크린샷을 불러오세요.'
            : '읽은 곡 ' + state.items.length + ' · 확인 필요 ' + checkN
                + (compared ? ' · 업로드 대상 ' + up.length + '개' : ' · 서버 비교 전');
        const context = $('scan-context');
        if (context) context.textContent = '비교할 DJ: ' + (opts.dj || '설정 필요') + ' · 업로드 계정: '
            + (state.account ? state.account.userNo : '설정 필요') + ' · 선택 ' + selected.length + '개'
            + (opts.autoUpload ? ' · 스캔 후 자동 업로드 켜짐' : '');
        const result = $('scan-upload-summary');
        if (result) {
            result.hidden = !success && !failed && !state.uploading;
            result.textContent = '선택한 기록: 성공 ' + success + ' · 실패 ' + failed + ' · 아직 보내지 않음 ' + remaining;
        }
        const retry = $('scan-retry-btn');
        if (retry) {
            retry.hidden = !failed;
            retry.textContent = '선택한 실패 기록 재시도 (' + failed + ')';
            retry.disabled = Store.isBusy() || !state.account;
        }
    }

    function updateUploadBtn(up) {
        const n = Store.pickedRows(up).length, btn = $('scan-upload-btn');
        if (btn) {
            if (state.uploading) {
                btn.textContent = state.uploadStopAsked ? '중지하는 중…' : '■ 업로드 중지';
                btn.disabled = state.uploadStopAsked;
            } else {
                btn.textContent = '선택한 기록 올리기' + (n ? ' (' + n + ')' : '');
                btn.disabled = Store.isBusy() || !n || !state.account;
            }
        }
        renderProgress(up);
    }

    /* 업로드 중 한 행의 결과만 DOM에 증분 반영한다 (O(1) 패치) */
    function patchDiffRow(rowKey, res, cachedUp) {
        const box = $('scan-diff');
        if (box && typeof box.querySelector === 'function') {
            const tbody = box.querySelector('.scan-diff-table tbody');
            if (tbody && typeof tbody.querySelectorAll === 'function') {
                const trs = tbody.querySelectorAll('tr[data-key]');
                for (let i = 0; i < trs.length; i++) {
                    const tr = trs[i];
                    if (tr.dataset && tr.dataset.key === rowKey) {
                        const resTd = tr.querySelector('td.scan-res');
                        if (resTd) {
                            resTd.className = 'scan-res' + (res ? (res.ok ? ' ok' : ' fail') : '');
                            resTd.textContent = res ? res.text : '';
                        }
                        const cb = tr.querySelector('input[data-act="pick"]');
                        if (cb && res && res.ok) cb.disabled = true;
                        break;
                    }
                }
            }
        }
        updateUploadBtn(cachedUp || Store.diffRows().up);
    }

    function statsContext() {
        return {
            dj: state.serverDj || opts.dj || 'DJ',
            filterText: Store.diffFilterSummaryText(),
            songOf: Store.songOf,
            patternMeta: Store.patternMeta,
            rowTopRank: Store.rowTopRank,
            rowMetric: Store.rowMetric,
            summaryCompareHtml,
            showCol: Store.showCol
        };
    }

    function renderDiff() {
        const box = $('scan-diff');
        if (!box) { updateUploadBtn([]); return; }
        if (!state.server) { box.innerHTML = ''; updateUploadBtn([]); return; }
        const { up, lower, conflicts } = Store.diffRows();
        const sortedUp = Store.sortDiffRows(up);
        const filteredUp = Store.filterDiffRows(sortedUp);
        const sortedLower = Store.sortDiffRows(lower);
        const note = $('scan-compare-note');
        if (note) {
            note.textContent = state.serverDj + ' · 갱신 가능 ' + up.length + '개'
                + (lower.length ? ' · 낮게 읽힌 기록 ' + lower.length + '개 제외' : '')
                + (conflicts.size ? ' · 같은 곡의 기록이 다릅니다. 검토 목록에서 하나만 선택하세요 (' + conflicts.size + '개)' : '');
        }
        const colOld = Store.showCol('old'), colDelta = Store.showCol('delta'), colTop = Store.showCol('top');
        const colRating = Store.showCol('rating'), colDj = Store.showCol('djpower'), colRes = Store.showCol('result');
        const rowHtml = (r, selectable) => {
            const s = Store.songOf(r.item.id), res = Store.resultOf(r);
            const dup = Store.isDupName(s.name);
            const topBadge = colTop ? fmtTopBadge(r) : '';
            const songCell = dup
                ? '<span class="scan-diff-song">' +
                    (r.item.thumb ? '<img class="scan-diff-thumb" src="' + r.item.thumb + '" alt="" title="찍힌 자켓">' : '') +
                    '<span>' + esc(s.name) + (s.composer ? ' <span class="scan-dim">(' + esc(s.composer) + ')</span>' : '') + topBadge + '</span></span>'
                : esc(s.name) + topBadge;
            const rt = colRating ? Store.rowMetric(r, 'rating') : null;
            const dj = colDj ? Store.rowMetric(r, 'djpower') : null;
            return '<tr data-key="' + esc(r.key) + '">' +
                (selectable ? '<td><input type="checkbox" data-act="pick"' + (state.skip.has(r.key) ? '' : ' checked') + (state.uploading || (res && res.ok) ? ' disabled' : '') + '></td>' : '<td></td>') +
                '<td class="scan-song-cell">' + songCell + '</td><td>' + fmtButton(r.cell.button) + '</td><td>' + fmtPattern(r) + '</td>' +
                (colOld ? '<td>' + (r.old ? fmtRec(r.old.rate, r.old.max) : '<span class="scan-dim">없음</span>') + '</td>' : '') +
                '<td>' + fmtRec(r.rate, r.max) + '</td>' +
                (colDelta ? '<td>' + fmtDelta(r) + '</td>' : '') +
                (colRating ? '<td class="scan-pt-cell">' + fmtPoint(rt.val, rt.delta) + '</td>' : '') +
                (colDj ? '<td class="scan-pt-cell">' + fmtPoint(dj.val, dj.delta) + '</td>' : '') +
                (colRes ? '<td class="scan-res' + (res ? (res.ok ? ' ok' : ' fail') : '') + '">' + (res ? esc(res.text) : '') + '</td>' : '') + '</tr>';
        };
        const thSort = (key, label) => {
            const active = state.diffSort.key === key;
            const cls = 'sortable' + (active ? (state.diffSort.dir === 'asc' ? ' sorted-asc' : ' sorted-desc') : '');
            return '<th class="' + cls + '" data-sort="' + key + '">' + label + '</th>';
        };
        const selectableUp = filteredUp.filter(r => !(Store.resultOf(r) || {}).ok);
        const allChecked = selectableUp.length > 0 && selectableUp.every(r => !state.skip.has(r.key));
        const head = (selectable) => '<thead><tr><th>' + (selectable ? '<input type="checkbox" data-act="pick-all" title="모두 선택/해제"' + (allChecked ? ' checked' : '') + (state.uploading ? ' disabled' : '') + '>' : '') +
            '</th>' + thSort('name', '곡') + thSort('button', '버튼') + thSort('pattern', '난이도') +
            (colOld ? thSort('old', '서버') : '') + thSort('rate', '읽은 기록') + (colDelta ? thSort('delta', '갱신폭') : '') +
            (colRating ? thSort('rating', '티어포인트') : '') + (colDj ? thSort('djpower', 'DJ파워') : '') + (colRes ? thSort('result', '결과') : '') + '</tr></thead>';
        const summaryRows = state.diffFilter.buttons.size ? up.filter(r => state.diffFilter.buttons.has(r.cell.button)) : up;
        let html = summaryCompareHtml(summaryRows, false);
        if (sortedUp.length) {
            const sortOptsHtml = Store.DIFF_SORT_OPTIONS.map(o =>
                '<option value="' + o.key + '"' + (state.diffSort.key === o.key ? ' selected' : '') + '>' + o.label + '</option>'
            ).join('');
            const dirText = state.diffSort.dir === 'asc' ? '▲ 오름차순' : '▼ 내림차순';
            const selectedFilteredUp = filteredUp.filter(r => !state.skip.has(r.key));
            html += '<div class="scan-diff-toolbar">' +
                '<div class="scan-sort-ctl">' +
                '<label for="scan-diff-sort">정렬</label>' +
                '<select id="scan-diff-sort" data-act="sort-key">' + sortOptsHtml + '</select>' +
                '<button type="button" class="secondary scan-sort-dir" data-act="sort-dir" title="정렬 방향 바꾸기">' + dirText + '</button>' +
                '</div>' +
                '<div class="scan-export-ctl">' +
                (ScanStats ? '<button type="button" class="secondary' + (state.showStats ? ' is-active' : '') + '" data-act="toggle-stats">' + (state.showStats ? '📊 통계 닫기' : '📊 통계 보기') + '</button>' : '') +
                '<button type="button" class="secondary" data-act="export-png"' + (state.exporting || !filteredUp.length ? ' disabled' : '') + '>🖼 이미지 저장</button>' +
                '<button type="button" class="secondary" data-act="export-copy"' + (state.exporting || !filteredUp.length ? ' disabled' : '') + '>📋 이미지 복사</button>' +
                '</div></div>' +
                diffFilterBarHtml(sortedUp, filteredUp.length) +
                '<div id="scan-export-msg" class="scan-export-msg' + (state.exportTone ? ' ' + state.exportTone : '') + '" role="status"' + (state.exportMsg ? '' : ' hidden') + '>' + esc(state.exportMsg) + '</div>' +
                (state.showStats && ScanStats ? ScanStats.renderPanelHtml(selectedFilteredUp, opts.statSections, statsContext(), state.exporting) : '') +
                (filteredUp.length
                    ? '<table class="scan-diff-table">' + head(true) + '<tbody>' + filteredUp.map(r => rowHtml(r, true)).join('') + '</tbody></table>'
                    : '<p class="scan-empty">선택한 필터에 맞는 기록이 없습니다.</p>');
        } else {
            html += '<p class="scan-empty">서버보다 좋아진 칸이 없습니다.</p>';
        }
        if (sortedLower.length) {
            html += '<details class="scan-lower"><summary>서버보다 낮은 기록 ' + sortedLower.length + '개 · 업로드에서 제외</summary>' +
                '<table class="scan-diff-table">' + head(false) + '<tbody>' + sortedLower.map(r => rowHtml(r, false)).join('') + '</tbody></table></details>';
        }
        box.innerHTML = html;
        updateUploadBtn(up);
    }

    function setDiffSort(key, toggleIfSame = false) {
        const opt = Store.DIFF_SORT_OPTIONS.find(o => o.key === key) || Store.DIFF_SORT_OPTIONS[0];
        if (toggleIfSame && state.diffSort.key === opt.key) {
            state.diffSort.dir = state.diffSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
            state.diffSort = { key: opt.key, dir: opt.dir };
        }
        renderDiff();
    }

    function buildExportSheet(rows, isLight) {
        const SheetExport = global.VMH.SheetExport || global.VMH.ScanExport;
        const dateText = SheetExport ? SheetExport.dateText() : (() => {
            const now = new Date();
            const p = n => String(n).padStart(2, '0');
            return now.getFullYear() + '.' + p(now.getMonth() + 1) + '.' + p(now.getDate());
        })();
        const maxCount = rows.filter(r => r.max).length;
        const newCount = rows.filter(r => !r.old).length;
        const topCount = rows.filter(r => Store.rowTopRank(r) !== null).length;
        const colOld = Store.showCol('old'), colDelta = Store.showCol('delta'), colTop = Store.showCol('top');
        const colRating = Store.showCol('rating'), colDj = Store.showCol('djpower');

        const sheet = document.createElement('div');
        sheet.className = 'scan-export-sheet' + (isLight ? ' light' : '');
        const rowsHtml = rows.map((r, i) => {
            const s = Store.songOf(r.item.id);
            const composer = s && s.composer ? '<div class="scan-exp-sub">' + esc(s.composer) + '</div>' : '';
            const oldHtml = r.old ? fmtRec(r.old.rate, r.old.max) : '<span class="scan-dim">없음</span>';
            const rt = colRating ? Store.rowMetric(r, 'rating') : null;
            const dj = colDj ? Store.rowMetric(r, 'djpower') : null;
            return '<tr>' +
                '<td class="scan-exp-idx">' + (i + 1) + '</td>' +
                '<td class="scan-exp-song"><div class="scan-exp-song-wrap">' +
                (r.item.thumb ? '<img class="scan-exp-thumb" src="' + r.item.thumb + '" alt="">' : '') +
                '<div class="scan-exp-song-text"><div class="scan-exp-title">' + esc(s ? s.name : r.item.id) + (colTop ? fmtTopBadge(r) : '') + '</div>' + composer + '</div>' +
                '</div></td>' +
                '<td class="scan-exp-btn">' + fmtButton(r.cell.button) + '</td>' +
                '<td class="scan-exp-pat">' + fmtPattern(r) + '</td>' +
                (colOld ? '<td class="scan-exp-score">' + oldHtml + '</td>' : '') +
                '<td class="scan-exp-score strong">' + fmtRec(r.rate, r.max) + '</td>' +
                (colDelta ? '<td class="scan-exp-delta">' + fmtDelta(r) + '</td>' : '') +
                (colRating ? '<td class="scan-exp-pt">' + fmtPoint(rt.val, rt.delta) + '</td>' : '') +
                (colDj ? '<td class="scan-exp-pt">' + fmtPoint(dj.val, dj.delta) + '</td>' : '') +
                '</tr>';
        }).join('');

        const kpiItems = [
            { label: '총 갱신', value: rows.length + '건', cls: 'kpi-total' },
            colTop && topCount ? { label: 'TOP50', value: topCount + '건', cls: 'kpi-top' } : null,
            maxCount ? { label: 'MAX COMBO', value: maxCount + '건', cls: 'kpi-max' } : null,
            newCount ? { label: 'NEW', value: newCount + '건', cls: 'kpi-new' } : null
        ].filter(Boolean);
        const kpiHtml = '<div class="scan-exp-kpis">' +
            kpiItems.map(k =>
                '<div class="scan-exp-kpi ' + k.cls + '">' +
                    '<div class="scan-exp-kpi-label">' + k.label + '</div>' +
                    '<div class="scan-exp-kpi-val">' + k.value + '</div>' +
                '</div>'
            ).join('') +
        '</div>';

        sheet.innerHTML =
            '<div class="scan-exp-head">' +
                '<div><div class="scan-exp-dj">' + esc(state.serverDj || opts.dj || 'DJ') + '</div></div>' +
                '<div class="scan-exp-meta"><div class="scan-exp-date">' + dateText + '</div></div>' +
            '</div>' +
            kpiHtml +
            summaryCompareHtml(rows, true) +
            '<table class="scan-exp-table">' +
                '<thead><tr><th>#</th><th>곡</th><th>버튼</th><th>난이도</th>' +
                    (colOld ? '<th>이전</th>' : '') + '<th>기록</th>' + (colDelta ? '<th>갱신폭</th>' : '') +
                    (colRating ? '<th>티어포인트</th>' : '') + (colDj ? '<th>DJ파워</th>' : '') + '</tr></thead>' +
                '<tbody>' + rowsHtml + '</tbody>' +
            '</table>';
        return sheet;
    }

    async function exportStatsImage(mode) {
        if (state.exporting || !ScanStats) return;
        const rows = Store.filterDiffRows(Store.sortDiffRows(Store.diffRows().up)).filter(r => !state.skip.has(r.key));
        state.exporting = true;
        document.querySelectorAll('#scan-diff [data-act^="export-"]').forEach(b => { b.disabled = true; });
        try {
            await ScanStats.exportStatsImage(rows, opts.statSections, statsContext(), mode, setExportMsg);
        } finally {
            state.exporting = false;
            renderDiff();
        }
    }

    async function exportDiffImage(mode) {
        if (state.exporting) return;
        const rows = Store.filterDiffRows(Store.sortDiffRows(Store.diffRows().up)).filter(r => !state.skip.has(r.key));
        if (!rows.length) {
            setExportMsg(Store.hasDiffFilter() ? '현재 필터에서 이미지화할 기록이 없습니다.' : '이미지화할 기록을 하나 이상 선택하세요.', 'warn');
            return;
        }
        state.exporting = true;
        document.querySelectorAll('#scan-diff [data-act="export-png"], #scan-diff [data-act="export-copy"]').forEach(b => { b.disabled = true; });
        setExportMsg('이미지 만드는 중…', '');

        const isLight = global.VMH.Theme ? global.VMH.Theme.current() === 'light' : document.documentElement.dataset.theme === 'light';
        const sheet = buildExportSheet(rows, isLight);
        const SheetExport = global.VMH.SheetExport || global.VMH.ScanExport;
        try {
            const msg = await SheetExport.renderSheetToImage(sheet, {
                mode,
                isLight,
                filenamePrefix: '성과',
                dj: state.serverDj || opts.dj || 'record',
                copyLabel: '이미지를 클립보드에 복사했습니다 (' + rows.length + '건)',
                saveLabel: '이미지를 저장했습니다 (' + rows.length + '건)',
                copyUnsupportedMsg: '이 브라우저에서는 이미지 복사를 지원하지 않습니다 — 이미지 저장을 이용하세요',
                maxTallFor2x: 7000
            });
            setExportMsg(msg, 'ok');
        } catch (e) {
            console.error('[Scan] export', e);
            setExportMsg('이미지화 실패: ' + (e && e.message ? e.message : e), 'warn');
        } finally {
            state.exporting = false;
            renderDiff();
        }
    }

    function onDiffChange(e) {
        const act = e.target.dataset.act;
        if (act === 'sort-key') { setDiffSort(e.target.value, false); return; }
        if (state.uploading) return;
        if (act === 'pick') {
            const key = e.target.closest('tr').dataset.key;
            if (e.target.checked) state.skip.delete(key); else state.skip.add(key);
            const { up } = Store.diffRows();
            if (state.showStats) { renderDiff(); return; }
            const pickAll = $('scan-diff').querySelector('input[data-act="pick-all"]');
            if (pickAll) {
                const selectable = Store.filterDiffRows(up).filter(r => !(Store.resultOf(r) || {}).ok);
                pickAll.checked = selectable.length > 0 && selectable.every(r => !state.skip.has(r.key));
            }
            updateUploadBtn(up);
        } else if (act === 'pick-all') {
            const { up } = Store.diffRows();
            Store.filterDiffRows(up).forEach(r => {
                if ((Store.resultOf(r) || {}).ok) return;
                if (e.target.checked) state.skip.delete(r.key); else state.skip.add(r.key);
            });
            renderDiff();
        }
    }

    function onDiffClick(e, hooks = {}) {
        const th = e.target.closest('th[data-sort]');
        if (th) { setDiffSort(th.dataset.sort, true); return; }
        const btn = e.target.closest('button[data-act]');
        if (!btn || btn.disabled) return;
        const act = btn.dataset.act;
        if (act === 'sort-dir') {
            state.diffSort.dir = state.diffSort.dir === 'asc' ? 'desc' : 'asc';
            renderDiff();
        } else if (act === 'filter-btn') {
            const v = Number(btn.dataset.val);
            if (state.diffFilter.buttons.has(v)) state.diffFilter.buttons.delete(v); else state.diffFilter.buttons.add(v);
            renderDiff();
        } else if (act === 'filter-pat') {
            const v = btn.dataset.val;
            if (state.diffFilter.patterns.has(v)) state.diffFilter.patterns.delete(v); else state.diffFilter.patterns.add(v);
            renderDiff();
        } else if (act === 'filter-flag') {
            const v = btn.dataset.val;
            if (state.diffFilter.flags.has(v)) state.diffFilter.flags.delete(v); else state.diffFilter.flags.add(v);
            renderDiff();
        } else if (act === 'filter-reset') {
            Store.resetDiffFilter();
            renderDiff();
        } else if (act === 'toggle-col') {
            const k = btn.dataset.val;
            if (opts.cols && k in opts.cols) {
                opts.cols[k] = !opts.cols[k];
                Store.saveOpts();
                renderDiff();
            }
        } else if (act === 'toggle-stats') {
            state.showStats = !state.showStats;
            renderDiff();
        } else if (act === 'toggle-stat-sec') {
            const k = btn.dataset.val;
            if (opts.statSections && k in opts.statSections) {
                opts.statSections[k] = !opts.statSections[k];
                Store.saveOpts();
                renderDiff();
            }
        } else if (act === 'export-stats-png') {
            exportStatsImage('download');
        } else if (act === 'export-stats-copy') {
            exportStatsImage('copy');
        } else if (act === 'refresh-after') {
            if (hooks.onRefreshAfter) hooks.onRefreshAfter(Store.summaryButtonsFor(Store.diffRows().up));
        } else if (act === 'export-png') {
            exportDiffImage('download');
        } else if (act === 'export-copy') {
            exportDiffImage('copy');
        }
    }

    global.VMH.ScanDiffView = {
        fmtRec, fmtTopBadge, fmtPoint, fmtSumDelta, fmtGradeBadge, fmtButton, fmtPattern, fmtDelta,
        summaryCompareHtml, diffFilterBarHtml, diffColsBarHtml,
        setExportMsg, renderProgress, updateUploadBtn, renderDiff, patchDiffRow,
        statsContext, buildExportSheet, exportDiffImage, exportStatsImage,
        setDiffSort, onDiffChange, onDiffClick
    };
})(typeof window !== 'undefined' ? window : globalThis);
