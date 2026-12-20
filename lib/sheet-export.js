/* 공용 시트 이미지 내보내기 모듈 (html2canvas).
   성과 스캔(비교표·통계)과 놀이터(닮은 자켓·태그 퀴즈)가 함께 사용한다. */
(function (global) {
    'use strict';

    const UI = () => global.VMH && global.VMH.UI;
    const pad2 = (n) => (UI()?.pad2 ? UI().pad2(n) : String(n).padStart(2, '0'));
    const dateText = (d = new Date()) => (UI()?.dateText ? UI().dateText(d) : d.getFullYear() + '.' + pad2(d.getMonth() + 1) + '.' + pad2(d.getDate()));
    const ymdText = (d = new Date()) => (UI()?.ymdText ? UI().ymdText(d) : d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()));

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
            const filename = filenamePrefix + '_' + safeDj + '_' + ymdText() + '.png';
            if (UI()?.downloadBlob) UI().downloadBlob(blob, filename, 5000);
            else {
                const url = URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 5000);
            }
            return saveLabel;
        } finally {
            sheet.remove();
        }
    }

    const SheetExport = { pad2, dateText, ymdText, renderSheetToImage };
    global.VMH = global.VMH || {};
    global.VMH.SheetExport = SheetExport;
    global.VMH.ScanExport = SheetExport; // 하위 호환 별칭
})(typeof window !== 'undefined' ? window : globalThis);
