"""버망호 도우미 로컬 서버 진입점 (표준 라이브러리 전용).

두 가지로 실행된다:
  - python helper.py [포트] (start.bat): 이 폴더를 http://localhost:8777 로 서빙하고 /helper/* 도 연다.
  - download/vmh-helper.exe (build-helper.bat): /helper/* 만 열고 콘솔 없이 트레이 아이콘으로 동작한다.

기능별 구현은 helper_win.py(Win32 입력·포커스·클립보드), helper_tray.py(트레이·vmh://),
helper_server.py(HTTP·CORS·업로드 중계)에 분리되어 있다.
"""
import os
import sys
import tempfile
from functools import partial

import helper_server
import helper_tray
import helper_win

VERSION = 11                             # 11: 모듈 분리(helper_win/tray/server) 및 지연 Win32 초기화
HOST = '127.0.0.1'
DEFAULT_PORT = 8777
FROZEN = getattr(sys, 'frozen', False)   # PyInstaller로 만든 exe

# 외부 참조·호환용 재노출
IS_WIN = helper_win.IS_WIN
APP_NAME = helper_win.APP_NAME
Server = helper_server.Server
Handler = helper_server.Handler
NoUploadRedirect = helper_server.NoUploadRedirect


def main():
    args = sys.argv[1:]
    from_url = '--from-url' in args      # vmh:// 로 켜졌다
    nums = [a for a in args if a.isdigit()]
    port = int(nums[0]) if nums else DEFAULT_PORT
    root = os.path.dirname(os.path.abspath(__file__))

    win_ctrl = helper_win.WinController(is_win=IS_WIN)
    site_seen = {'url': None}

    class BoundHandler(helper_server.Handler):
        pass

    BoundHandler.version = VERSION
    BoundHandler.frozen = bool(FROZEN)
    BoundHandler.site_seen = site_seen
    BoundHandler.win_ctrl = win_ctrl

    try:
        server = Server((HOST, port), partial(BoundHandler, directory=root))
    except OSError:
        if from_url:
            return
        text = f'{port}번 포트를 이미 쓰고 있습니다. 도우미 프로그램(트레이의 아이콘)이나 start.bat이 벌써 켜져 있는지 확인하세요.'
        if sys.stdout is not None:
            print(text)
        if FROZEN:
            win_ctrl.message_box(text, warn=True)
        return

    if FROZEN and sys.stdout is None:
        # 포트 바인딩 성공 뒤에 로그 파일을 열어 중복 실행이 기존 로그를 덮어쓰지 않게 한다.
        sys.stdout = sys.stderr = open(
            os.path.join(tempfile.gettempdir(), 'vmh-helper.log'), 'w', encoding='utf-8', buffering=1
        )

    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors='replace')
        except (AttributeError, ValueError):
            pass

    helper_tray.register_scheme(frozen=FROZEN)
    print(
        f'{APP_NAME} v{VERSION}: 127.0.0.1:{port}'
        + ('' if FROZEN else f'  →  http://localhost:{port}/index.html')
        + ('' if IS_WIN else ' (키 입력 없음)')
    )
    if FROZEN and IS_WIN:
        helper_tray.run_tray(server, port, version=VERSION, site_seen=site_seen, win_ctrl=win_ctrl)
        return
    win_ctrl.set_console_title(APP_NAME)
    print('이 창을 닫으면 꺼집니다.')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
