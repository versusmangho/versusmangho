/* 놀이터 서브 3: 가짜 뉴스 만들기 (VMH.Playground.FakeNews).
   글·이미지·댓글을 받아 뉴스 기사 화면처럼 그리고 PNG로 내보낸다.
   로고와 기사 끝 안내 문구는 가짜임을 알 수 있도록 고정하고 편집 칸을 두지 않는다. 문구 속 매체 이름만 입력한 뉴스 이름을 따른다. */
(function (global) {
    'use strict';

    global.VMH = global.VMH || {};
    global.VMH.Playground = global.VMH.Playground || {};

    const DEFAULT_OUTLET = '버망뉴스';
    const LOGO_SRC = 'logos/vibe.webp';   // 아트스타일과 무관하게 고정
    const disclaimer = outlet => `저작권자 ⓒ ${outlet}. 이 기사는 재미로 만든 가짜 뉴스이며 사실이 아닙니다.`;
    const CATEGORIES = ['종합', '사회', '경제', '연예', '스포츠', '게임'];
    const DEFAULT_CATEGORY = '게임';

    // DJMAX RESPECT V 캐릭터. 나무위키 'DJMAX RESPECT/캐릭터'에 독립 항목이나 단독 문서가 있는 인물 중에서 고른다.
    const REPORTERS = [
        '엘 클리어', '엘 페일', '플레이', '레나', '다인',
        '가야', '안지영', '타이포스', '저지먼트', '서버', '리미트',
        '프레이야', '카밀리아', '리룰르', '요르문간드',
        '마린', '달리', '로페', '에라', '셜리', '스이'
    ];

    const STORAGE_KEY = 'fakeNewsDraftV1';
    const SHEET_WIDTH = 720;
    const IMAGE_MAX_WIDTH = SHEET_WIDTH * 2;   // 2배 해상도로 내보내므로 그 이상은 용량만 늘린다
    const IMAGE_MAX_HEIGHT = 4000;
    const MAX_COUNT = 99999999;

    const esc = s => global.VMH.escapeHtml(s ?? '');
    const text = v => (typeof v === 'string' ? v : '');
    const pad2 = n => String(n).padStart(2, '0');

    function toCount(v) {
        const n = Math.floor(Number(v));
        return Number.isFinite(n) ? Math.max(0, Math.min(MAX_COUNT, n)) : 0;
    }

    function pickReporter(current, rnd = Math.random) {
        const pool = REPORTERS.filter(name => name !== current);
        return pool[Math.floor(rnd() * pool.length)];
    }

    function nowStamp(d = new Date()) {
        return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }

    function formatStamp(stamp) {
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(stamp || '');
        if (!m) return null;
        const [year, month, day, hour] = m.slice(1, 5).map(Number);
        const weekday = '일월화수목금토'[new Date(year, month - 1, day).getDay()];
        return {
            mast: `${year}년 ${month}월 ${day}일 ${weekday}요일`,
            byline: `${m[1]}.${m[2]}.${m[3]}. ${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}:${m[5]}`
        };
    }

    function normalizeEntry(raw) {
        const c = raw && typeof raw === 'object' ? raw : {};
        return {
            name: text(c.name), id: text(c.id), time: text(c.time), text: text(c.text),
            up: toCount(c.up), down: toCount(c.down)
        };
    }

    function normalizeDraft(raw) {
        const d = raw && typeof raw === 'object' ? raw : {};
        return {
            category: CATEGORIES.includes(d.category) ? d.category : DEFAULT_CATEGORY,
            outlet: text(d.outlet), title: text(d.title), sub: text(d.sub), body: text(d.body), caption: text(d.caption),
            stamp: formatStamp(d.stamp) ? d.stamp : nowStamp(),
            reporter: REPORTERS.includes(d.reporter) ? d.reporter : pickReporter(),
            comments: (Array.isArray(d.comments) ? d.comments : []).map(c => ({
                ...normalizeEntry(c),
                replies: (Array.isArray(c?.replies) ? c.replies : []).map(normalizeEntry)
            }))
        };
    }

    const countComments = comments => comments.reduce((n, c) => n + 1 + c.replies.length, 0);

    /* ── 기사 화면 ───────────────── */

    // 줄마다 블록으로 나눈다. html2canvas는 한 텍스트 노드 안의 줄바꿈을 안정적으로 그리지 못한다.
    const linesHtml = value => value.trim()
        ? value.replace(/\s+$/, '').split('\n')
            .map(line => (line.trim() ? `<div>${esc(line)}</div>` : '<div class="fn-gap"></div>')).join('')
        : '';

    const SHEET_HTML = `
        <div class="fn-mast">
            <img class="fn-logo" src="${LOGO_SRC}" width="67" height="40" alt="" />
            <span class="fn-brand"></span>
            <span class="fn-mast-date"></span>
        </div>
        <div class="fn-nav"></div>
        <div class="fn-article">
            <div class="fn-cat"></div>
            <div class="fn-title"></div>
            <div class="fn-byline">
                <span class="fn-reporter"></span>
                <span class="fn-stamp"></span>
                <span class="fn-count"></span>
            </div>
            <div class="fn-sub"></div>
            <div class="fn-photo" hidden>
                <img class="fn-photo-img" alt="" />
                <div class="fn-caption"></div>
            </div>
            <div class="fn-body"></div>
            <div class="fn-copy"></div>
        </div>
        <div class="fn-comments" hidden></div>`;

    function entryHtml(c, isReply) {
        const replies = c.replies || [];
        return `
            <div class="fn-c${isReply ? ' is-reply' : ''}">
                <div class="fn-c-head">
                    <span class="fn-c-name">${esc(c.name.trim() || '익명')}</span>
                    ${c.id.trim() ? `<span class="fn-c-id">(${esc(c.id.trim())})</span>` : ''}
                    ${c.time.trim() ? `<span class="fn-c-time">${esc(c.time.trim())}</span>` : ''}
                </div>
                <div class="fn-c-text">${linesHtml(c.text)}</div>
                <div class="fn-c-foot">
                    ${isReply ? '' : `<span class="fn-c-replycount">답글 ${replies.length}</span>`}
                    <span class="fn-votes">
                        <span class="fn-vote is-up">추천 ${c.up.toLocaleString('ko-KR')}</span>
                        <span class="fn-vote">비추천 ${c.down.toLocaleString('ko-KR')}</span>
                    </span>
                </div>
            </div>
            ${replies.map(r => entryHtml(r, true)).join('')}`;
    }

    function renderSheet(sheet, draft) {
        const q = sel => sheet.querySelector(sel);
        const stamp = formatStamp(draft.stamp);
        const total = countComments(draft.comments);
        const outlet = draft.outlet.trim() || DEFAULT_OUTLET;

        q('.fn-brand').textContent = outlet;
        q('.fn-copy').textContent = disclaimer(outlet);
        q('.fn-mast-date').textContent = stamp ? stamp.mast : '';
        q('.fn-nav').innerHTML = CATEGORIES
            .map(c => `<span class="fn-nav-item${c === draft.category ? ' is-on' : ''}">${esc(c)}</span>`).join('');
        q('.fn-cat').textContent = draft.category;

        const title = draft.title.trim();
        q('.fn-title').innerHTML = title ? linesHtml(title) : '제목을 입력하세요';
        q('.fn-title').classList.toggle('is-empty', !title);
        q('.fn-reporter').textContent = `${draft.reporter} 기자`;
        q('.fn-stamp').textContent = stamp ? `입력 ${stamp.byline}` : '';
        q('.fn-count').textContent = `댓글 ${total.toLocaleString('ko-KR')}`;

        q('.fn-sub').innerHTML = linesHtml(draft.sub);
        q('.fn-sub').hidden = !draft.sub.trim();
        q('.fn-body').innerHTML = linesHtml(draft.body);
        q('.fn-body').hidden = !draft.body.trim();
        q('.fn-caption').textContent = draft.caption.trim();
        q('.fn-caption').hidden = !draft.caption.trim();

        const comments = q('.fn-comments');
        comments.hidden = !total;
        comments.innerHTML = total ? `
            <div class="fn-comments-head">댓글 <span>${total.toLocaleString('ko-KR')}</span></div>
            ${draft.comments.map(c => entryHtml(c, false)).join('')}` : '';
    }

    /* ── 댓글 편집 칸 ───────────────── */

    function entryEditorHtml(c, path, index, siblings) {
        const isReply = path.includes('.');
        const kind = isReply ? '답글' : '댓글';
        const field = (label, name, attrs) =>
            `<label class="fn-field"><span>${label}</span><input data-f="${name}" value="${esc(c[name])}" ${attrs} autocomplete="off" /></label>`;
        return `
            <div class="fn-cedit${isReply ? ' is-reply' : ''}" data-path="${path}" role="group" aria-label="${kind} ${index + 1}">
                <div class="fn-cedit-head">
                    <span class="fn-cedit-name">${kind} ${index + 1}</span>
                    <button type="button" class="secondary" data-act="up" aria-label="${kind} 위로" ${index === 0 ? 'disabled' : ''}>↑</button>
                    <button type="button" class="secondary" data-act="down" aria-label="${kind} 아래로" ${index === siblings - 1 ? 'disabled' : ''}>↓</button>
                    <button type="button" class="quiet-danger" data-act="remove">삭제</button>
                </div>
                <div class="fn-cedit-fields">
                    ${field('작성자', 'name', 'type="text" placeholder="익명"')}
                    ${field('아이디', 'id', 'type="text"')}
                    ${field('작성 시각', 'time', 'type="text" placeholder="3분 전"')}
                    ${field('추천 수', 'up', `type="number" min="0" max="${MAX_COUNT}" step="1"`)}
                    ${field('비추천 수', 'down', `type="number" min="0" max="${MAX_COUNT}" step="1"`)}
                </div>
                <label class="fn-field"><span>내용</span><textarea data-f="text" rows="2">${esc(c.text)}</textarea></label>
                ${isReply ? '' : `
                    ${c.replies.map((r, i) => entryEditorHtml(r, `${path}.${i}`, i, c.replies.length)).join('')}
                    <button type="button" class="secondary fn-add-reply" data-act="reply">답글 추가</button>`}
            </div>`;
    }

    /* ── 이미지 ───────────────── */

    function loadImage(url) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('이미지를 읽지 못했습니다. 다른 파일로 시도해 주세요.'));
            img.src = url;
        });
    }

    async function fileToDataUrl(file) {
        if (!file?.type?.startsWith('image/')) throw new Error('이미지 파일만 올릴 수 있습니다.');
        const url = URL.createObjectURL(file);
        try {
            const img = await loadImage(url);
            const w = img.naturalWidth, h = img.naturalHeight;
            if (!w || !h) throw new Error('이미지 크기를 알 수 없습니다. 다른 파일로 시도해 주세요.');
            const scale = Math.min(1, IMAGE_MAX_WIDTH / w, IMAGE_MAX_HEIGHT / h);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(w * scale));
            canvas.height = Math.max(1, Math.round(h * scale));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';   // JPEG는 투명을 검게 만들므로 기사 바탕색을 먼저 깐다
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            return canvas.toDataURL('image/jpeg', 0.92);
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    /* ── 화면 연결 ───────────────── */

    function init(shared) {
        const $ = id => document.getElementById(id);
        const form = $('fn-form');
        const sheet = $('fn-sheet');
        const scaleBox = $('fn-scale');
        if (!form || !sheet || !scaleBox) return;

        const Storage = global.VMH.Storage;
        const dropzone = $('fn-dropzone');
        const fileInput = $('fn-file');
        const dropTitle = $('fn-drop-title');
        const imageRemove = $('fn-image-remove');
        const captionField = $('fn-caption-field');
        const reporterName = $('fn-reporter-name');
        const commentList = $('fn-comment-list');
        const commentAdd = $('fn-comment-add');
        const copyBtn = $('fn-copy');
        const saveBtn = $('fn-save');
        const statusEl = $('fn-status');
        const fields = Array.from(form.querySelectorAll('[data-field]'));

        let draft = normalizeDraft(Storage.getJson(STORAGE_KEY, null));
        let renderRaf = 0;
        let fitRaf = 0;
        let imageJob = 0;

        const setStatus = msg => { statusEl.textContent = msg || ''; };

        sheet.innerHTML = SHEET_HTML;
        const photo = sheet.querySelector('.fn-photo');
        const photoImg = sheet.querySelector('.fn-photo-img');
        $('fn-category').innerHTML = CATEGORIES.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');

        // 기사는 항상 720px로 그리고 미리보기 칸에는 줄여서 보여 준다 — 저장본과 줄바꿈이 같아야 한다.
        function fit() {
            fitRaf = 0;
            const width = scaleBox.clientWidth;
            if (!width) return;
            const scale = Math.min(1, width / SHEET_WIDTH);
            sheet.style.transform = `scale(${scale})`;
            scaleBox.style.height = `${Math.ceil(sheet.offsetHeight * scale)}px`;
        }
        const scheduleFit = () => { if (!fitRaf) fitRaf = requestAnimationFrame(fit); };
        const observer = new ResizeObserver(scheduleFit);
        observer.observe(scaleBox);
        observer.observe(sheet);

        function update() {
            renderRaf = 0;
            renderSheet(sheet, draft);
            Storage.setJson(STORAGE_KEY, draft);
        }
        const scheduleUpdate = () => { if (!renderRaf) renderRaf = requestAnimationFrame(update); };

        function renderComments(focusSelector) {
            commentList.innerHTML = draft.comments
                .map((c, i) => entryEditorHtml(c, String(i), i, draft.comments.length)).join('');
            if (!focusSelector) return;
            const target = commentList.querySelector(focusSelector);
            // 맨 끝까지 옮기면 그 방향 버튼이 꺼지므로 옆 버튼으로 넘긴다
            (target?.disabled ? target.parentElement.querySelector('button:not(:disabled)') : target)?.focus();
        }

        function renderForm() {
            fields.forEach(el => { el.value = draft[el.dataset.field]; });
            reporterName.textContent = `${draft.reporter} 기자`;
            renderComments();
        }

        function setImage(dataUrl) {
            if (dataUrl) photoImg.src = dataUrl;
            else photoImg.removeAttribute('src');
            photo.hidden = !dataUrl;
            imageRemove.hidden = !dataUrl;
            captionField.hidden = !dataUrl;
            dropTitle.textContent = dataUrl ? '다른 이미지로 바꾸기' : '이미지를 올리거나 끌어다 놓으세요';
        }

        async function useFile(file) {
            const job = ++imageJob;
            try {
                setStatus('');
                const dataUrl = await fileToDataUrl(file);
                if (job === imageJob) setImage(dataUrl);
            } catch (err) {
                if (job === imageJob) setStatus(err?.message || '이미지를 읽지 못했습니다.');
            }
        }

        fields.forEach(el => el.addEventListener('input', () => {
            draft[el.dataset.field] = el.value;
            setStatus('');
            scheduleUpdate();
        }));

        $('fn-reroll').addEventListener('click', () => {
            draft.reporter = pickReporter(draft.reporter);
            reporterName.textContent = `${draft.reporter} 기자`;
            scheduleUpdate();
        });

        $('fn-reset').addEventListener('click', () => {
            if (!confirm('작성한 기사와 이미지, 댓글을 모두 지우고 새로 쓸까요?')) return;
            imageJob++;
            draft = normalizeDraft(null);
            setImage('');
            renderForm();
            setStatus('');
            scheduleUpdate();
        });

        /* 이미지 */
        dropzone.addEventListener('click', () => fileInput.click());
        dropzone.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
        });
        // 파일 칸의 클릭이 다시 올라와 파일 창을 두 번 여는 것을 막는다
        fileInput.addEventListener('click', e => e.stopPropagation());
        fileInput.addEventListener('change', () => {
            if (fileInput.files?.[0]) useFile(fileInput.files[0]);
            fileInput.value = '';
        });
        ['dragenter', 'dragover'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.add('is-dragover'); }));
        ['dragleave', 'drop'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.remove('is-dragover'); }));
        dropzone.addEventListener('drop', e => {
            const file = e.dataTransfer?.files?.[0];
            if (file) useFile(file);
        });
        imageRemove.addEventListener('click', () => {
            imageJob++;
            setImage('');
            dropzone.focus();
        });
        global.addEventListener('paste', e => {
            if (global.VMH.Tabs?.active !== 'playground' || shared.getActiveMode() !== 'fakenews') return;
            const data = e.clipboardData;
            const item = Array.from(data?.items || []).find(i => i.type.startsWith('image/'));
            if (!item) return;
            // 문서에서 복사하면 글과 그림이 함께 온다. 입력 칸에서는 글을 우선한다.
            if (e.target?.closest?.('input, textarea') && data.types.includes('text/plain')) return;
            const file = item.getAsFile();
            if (file) { e.preventDefault(); useFile(file); }
        });

        /* 댓글 */
        // "2"는 세 번째 댓글, "2.0"은 그 댓글의 첫 답글
        function locate(path) {
            const [ci, ri] = path.split('.').map(Number);
            return ri === undefined
                ? { list: draft.comments, index: ci, prefix: '' }
                : { list: draft.comments[ci].replies, index: ri, prefix: `${ci}.` };
        }

        commentAdd.addEventListener('click', () => {
            draft.comments.push({ ...normalizeEntry(null), replies: [] });
            renderComments(`[data-path="${draft.comments.length - 1}"] [data-f="name"]`);
            scheduleUpdate();
        });

        commentList.addEventListener('input', e => {
            const name = e.target.dataset.f;
            const path = e.target.closest('[data-path]')?.dataset.path;
            if (!name || !path) return;
            const { list, index } = locate(path);
            list[index][name] = name === 'up' || name === 'down' ? toCount(e.target.value) : e.target.value;
            scheduleUpdate();
        });

        commentList.addEventListener('click', e => {
            const btn = e.target.closest('[data-act]');
            const path = btn?.closest('[data-path]')?.dataset.path;
            if (!path) return;
            const { list, index, prefix } = locate(path);
            const act = btn.dataset.act;
            if (act === 'reply') {
                const replies = list[index].replies;
                replies.push(normalizeEntry(null));
                renderComments(`[data-path="${index}.${replies.length - 1}"] [data-f="name"]`);
            } else if (act === 'remove') {
                list.splice(index, 1);
                renderComments();
                commentAdd.focus({ preventScroll: true });
            } else {
                const to = act === 'up' ? index - 1 : index + 1;
                if (to < 0 || to >= list.length) return;
                [list[index], list[to]] = [list[to], list[index]];
                renderComments(`[data-path="${prefix}${to}"] > .fn-cedit-head [data-act="${act}"]`);
            }
            scheduleUpdate();
        });

        /* 내보내기 */
        async function handleExport(mode) {
            const title = draft.title.trim();
            if (!title) {
                setStatus('제목을 먼저 입력해 주세요.');
                $('fn-title').focus();
                return;
            }
            renderSheet(sheet, draft);
            const copy = sheet.cloneNode(true);
            copy.removeAttribute('id');
            copy.style.cssText = 'position:fixed;left:-99999px;top:0;';
            copy.querySelectorAll('[hidden]').forEach(el => el.remove());

            copyBtn.disabled = saveBtn.disabled = true;
            setStatus('기사 이미지를 생성하는 중…');
            try {
                setStatus(await shared.exportSheet(copy, {
                    mode,
                    isLight: true,
                    filenamePrefix: '놀이터_가짜뉴스',
                    dj: title.slice(0, 24),
                    maxTallFor2x: 7000
                }));
            } catch (err) {
                setStatus(err?.message || '이미지 생성에 실패했습니다.');
            } finally {
                copyBtn.disabled = saveBtn.disabled = false;
            }
        }
        copyBtn.addEventListener('click', () => handleExport('copy'));
        saveBtn.addEventListener('click', () => handleExport('download'));

        setImage('');
        renderForm();
        renderSheet(sheet, draft);
    }

    global.VMH.Playground.FakeNews = {
        REPORTERS, pickReporter, formatStamp, normalizeDraft, countComments, init
    };
})(typeof window !== 'undefined' ? window : globalThis);
