/* 공용 패턴 태그 수집·렌더러 (VMH.Floor.Tags).
   버망호 카드 · 일망호 표 · 메모 편집 참고 태그 · 팝업(버망호/일망호) 모두 이 한 곳을 거친다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Floor = global.VMH.Floor || {};

    const SongDB = global.VMH.SongDB;
    const State = global.VMH.Floor.State;
    const Memo = global.VMH.Floor.Memo;
    const esc = global.VMH.escapeHtml || (s => String(s));

    const TAG_KIND_META = {
        myrec: { cls: 'my-record-tag', popupCls: 'myrec', title: '' },
        memo:  { cls: 'tag-memo memo-tag', popupCls: 'memo', title: '내 메모 태그' },
        bpm:   { cls: 'floor-bpm-badge', popupCls: 'bpm', title: '' },
        va:    { cls: 'tag-va', popupCls: 'va', title: 'V-ARCHIVE 태그' },
        lope:  { cls: 'tag-lope', popupCls: 'lope', title: '로페봇 태그' },
        etc:   { cls: 'tag-etc', popupCls: 'etc', title: '' }
    };

    function getSongTagList(titleId, btn = null, diff = null) {
        const tagData = SongDB.tags[String(titleId)];
        const out = [];
        if (tagData?.bpm?.text) out.push({ text: `BPM:${tagData.bpm.text}`, type: 'bpm' });
        const vaTags = (btn && diff) ? SongDB.getVarchiveTags(titleId, btn, diff) : [];
        vaTags.forEach(t => out.push({ text: t, type: 'varchive' }));
        if (btn && diff) {
            SongDB.getLopeTags(titleId, btn, diff, vaTags).forEach(name => out.push({ text: name, type: 'pattern' }));
            if (Memo) Memo.get(titleId, btn, diff).forEach(t => out.push({ text: t, type: 'custom' }));
        }
        return out;
    }

    function getMyRecordTagItem(titleId, btn, diff) {
        const VA = global.VMH.VArchive;
        const rec = VA ? VA.getMyRecord(titleId, btn, diff) : null;
        if (!rec) return null;
        const isPP = rec.score >= 100;
        const text = isPP ? 'PP' : `${rec.score.toFixed(2)}%${rec.maxCombo ? ' ★' : ''}`;
        const mod = isPP ? 'is-pp' : (rec.maxCombo ? 'is-mc' : '');
        const title = `내 V-ARCHIVE 최고 기록: ${rec.score.toFixed(2)}%${rec.maxCombo ? ' (MAX COMBO)' : ''}`;
        return { kind: 'myrec', text, mod, title };
    }

    function collectPatternTags(titleId, btn = null, diff = null, opts = {}) {
        const { includeMyRecord = true, includeMemo = true, includeBpm = false, includeLope = true } = opts;
        const items = [];
        if (includeMyRecord) {
            const recItem = getMyRecordTagItem(titleId, btn, diff);
            if (recItem) items.push(recItem);
        }
        if (includeBpm) {
            for (const t of getSongTagList(titleId, btn, diff)) {
                if (t.type === 'custom' && !includeMemo) continue;
                if (t.type === 'pattern' && !includeLope) continue;
                const kind = t.type === 'bpm' ? 'bpm'
                    : t.type === 'varchive' ? 'va'
                    : t.type === 'pattern' ? 'lope'
                    : t.type === 'custom' ? 'memo' : 'etc';
                items.push({ kind, text: t.text, mod: '', title: TAG_KIND_META[kind].title });
            }
            return items;
        }
        if (includeMemo && Memo) {
            Memo.get(titleId, btn, diff).forEach(t => items.push({ kind: 'memo', text: t, mod: '', title: TAG_KIND_META.memo.title }));
        }
        const vaTags = SongDB.getVarchiveTags(titleId, btn, diff);
        vaTags.forEach(t => items.push({ kind: 'va', text: t, mod: '', title: TAG_KIND_META.va.title }));
        if (includeLope) {
            SongDB.getLopeTags(titleId, btn, diff, vaTags).forEach(name =>
                items.push({ kind: 'lope', text: name, mod: '', title: TAG_KIND_META.lope.title }));
        }
        return items;
    }

    function renderTagChip(item, preset = 'card', brackets = false) {
        const meta = TAG_KIND_META[item.kind] || TAG_KIND_META.etc;
        const label = (brackets && item.kind !== 'myrec') ? `[${esc(item.text)}]` : esc(item.text);
        const titleAttr = item.title ? ` title="${esc(item.title)}"` : '';
        if (preset === 'popup') {
            return `<span class="t ${meta.popupCls}${item.mod ? ' ' + item.mod : ''}">${label}</span>`;
        }
        return `<span class="vmh-tag vmh-tag--${preset} ${meta.cls}${item.mod ? ' ' + item.mod : ''}"${titleAttr}>${label}</span>`;
    }

    function renderPatternTags(titleId, btn = null, diff = null, opts = {}) {
        const { preset = 'card', brackets = false, wrapClass = '' } = opts;
        const items = collectPatternTags(titleId, btn, diff, opts);
        if (!items.length) return '';
        const inner = items.map(item => renderTagChip(item, preset, brackets)).join('');
        return wrapClass ? `<div class="${wrapClass}">${inner}</div>` : inner;
    }

    function getSongTagsHtml(titleId, btn = null, diff = null, justifyClass = null) {
        const jc = justifyClass || (State.getMode() === 'versus' ? 'justify-center' : 'justify-start');
        return renderPatternTags(titleId, btn, diff, {
            preset: 'card',
            includeBpm: true,
            brackets: true,
            wrapClass: `flex flex-wrap items-center gap-1 ${jc} mt-1.5`
        });
    }

    function generalCellTagsHtml(titleId, btn, diff) {
        return renderPatternTags(titleId, btn, diff, {
            preset: 'cell',
            wrapClass: 'cell-tags flex flex-wrap items-center justify-center gap-1 mt-1 w-full'
        });
    }

    // 메모·태그·내 기록이 바뀌면 스샷 히스토리에 보관된 카드까지 한꺼번에 갱신한다.
    function refreshViews() {
        const sh = State.shotHistory;
        sh.versus.forEach(entry => entry.rows.forEach(row => {
            const tC = row.querySelector('.tags-container');
            const bS = row.querySelector('.btn-select');
            const dS = row.querySelector('.diff-select');
            if (tC && bS && dS) tC.innerHTML = getSongTagsHtml(row.getAttribute('data-title-id'), bS.value, dS.value, 'justify-center');
        }));
        ['general', 'freestyle'].forEach(m => sh[m].forEach(entry => entry.rows.forEach(row => {
            const tId = row.getAttribute('data-title-id');
            row.querySelectorAll('.grid-cell[data-btn]').forEach(cell => {
                cell.querySelector('.cell-tags')?.remove();
                const html = generalCellTagsHtml(tId, cell.dataset.btn, cell.dataset.diff);
                if (html) cell.insertAdjacentHTML('beforeend', html);
            });
        })));
        global.VMH.Popup?.update();
    }

    if (Memo) Memo.onChange(refreshViews);
    if (global.VMH.VArchive) global.VMH.VArchive.onRecordsChange(refreshViews);
    if (SongDB) SongDB.onChange(kind => { if (kind === 'tags') refreshViews(); });

    global.VMH.Floor.Tags = {
        getSongTagList,
        getMyRecordTagItem,
        collectPatternTags,
        renderTagChip,
        renderPatternTags,
        getSongTagsHtml,
        generalCellTagsHtml,
        refreshViews
    };
})(typeof window !== 'undefined' ? window : globalThis);
