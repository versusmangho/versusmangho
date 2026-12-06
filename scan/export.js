/* 성과 스캔 이미지 내보내기 공통 모듈 (html2canvas).
   scan/app.js(비교 표 이미지)와 scan/stats.js(통계 이미지)가 함께 쓴다. */
(function (global) {
    'use strict';

    const pad2 = (n) => String(n).padStart(2, '0');
    const dateText = (d = new Date()) => d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate());
    const ymdText = (d = new Date()) => d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());

    async function renderSheetToImage(sheet, opts = {}) {
        const {
            mode = 'download',
            isLight = false,
            filenamePrefix = '성과',
            dj = 'record',
            copyLabel = '이미지를 클립보드에 복사했습니다',
            saveLabel = '이미지를 저장했습니다',
            copyUnsupportedMsg = '이 브라우저에서는 이미지 복사를 지원하지 않습니다 — 이미지 저장을 이용하세요',
            maxTallFor2x = 0
        } = opts;
        if (typeof global.html2canvas !== 'function') {
            throw new Error('html2canvas를 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 새로고침하세요.');
        }
        document.body.appendChild(sheet);
        try {
            const imgs = Array.from(sheet.querySelectorAll('img'));
            await Promise.all(imgs.map(img => img.decode ? img.decode().catch(() => {}) : Promise.resolve()));
            const scale = maxTallFor2x && sheet.offsetHeight > maxTallFor2x ? 1 : 2;
            const canvas = await global.html2canvas(sheet, {
                backgroundColor: isLight ? '#f8fafc' : '#0f172a',
                scale,
                useCORS: true,
                logging: false
            });
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error('이미지 생성에 실패했습니다');

            if (mode === 'copy') {
                if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem === 'undefined') {
                    throw new Error(copyUnsupportedMsg);
                }
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                return copyLabel;
            }
            const safeDj = (dj || 'record').replace(/[\\/:*?"<>|\s]+/g, '_');
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = filenamePrefix + '_' + safeDj + '_' + ymdText() + '.png';
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            return saveLabel;
        } finally {
            sheet.remove();
        }
    }

    global.VMH = global.VMH || {};
    global.VMH.ScanExport = { pad2, dateText, ymdText, renderSheetToImage };
})(window);
