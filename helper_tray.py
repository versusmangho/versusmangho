"""Windows 트레이 아이콘 및 vmh:// 프로토콜 등록 (exe 전용).
표준 라이브러리 ctypes/winreg만 사용하며, 실행될 때만 Win32 핸들을 초기화한다.
"""
import ctypes
import sys
import threading
import webbrowser

from helper_win import APP_NAME, IS_WIN

SITE_DEFAULT = 'https://versusmangho.github.io/versusmangho/'


def register_scheme(frozen=False):
    """HKCU에 vmh:// URL 스킴을 등록한다 (exe 전용, 관리자 권한 불필요)."""
    if not (IS_WIN and frozen):
        return
    import winreg
    cmd = f'"{sys.executable}" --from-url'
    try:
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Classes\vmh\shell\open\command') as k:
                if winreg.QueryValueEx(k, None)[0] == cmd:
                    return
        except OSError:
            pass
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r'Software\Classes\vmh') as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, 'URL:' + APP_NAME)
            winreg.SetValueEx(k, 'URL Protocol', 0, winreg.REG_SZ, '')
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r'Software\Classes\vmh\DefaultIcon') as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, f'"{sys.executable}",0')
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r'Software\Classes\vmh\shell\open\command') as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, cmd)
        print('vmh:// 등록:', cmd)
    except OSError as e:
        print('vmh:// 등록 실패:', e)


def run_tray(server, port, *, version, site_seen, win_ctrl):
    """알림 영역(트레이) 아이콘을 띄우고 HTTP 서버 스레드를 백그라운드로 돌린다."""
    from ctypes import wintypes

    u32 = win_ctrl.user32
    k32 = win_ctrl.kernel32
    s32 = ctypes.WinDLL('shell32', use_last_error=True)

    LRESULT = ctypes.c_ssize_t
    WNDPROC = ctypes.WINFUNCTYPE(LRESULT, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    u32.DefWindowProcW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    u32.DefWindowProcW.restype = LRESULT
    u32.CreateWindowExW.restype = wintypes.HWND
    u32.CreateWindowExW.argtypes = (
        wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int,
        ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID,
    )
    u32.CreatePopupMenu.restype = wintypes.HMENU
    u32.AppendMenuW.argtypes = (wintypes.HMENU, wintypes.UINT, ctypes.c_size_t, wintypes.LPCWSTR)
    u32.TrackPopupMenu.argtypes = (wintypes.HMENU, wintypes.UINT, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.LPVOID)
    u32.TrackPopupMenu.restype = wintypes.BOOL
    u32.DestroyMenu.argtypes = (wintypes.HMENU,)
    u32.DestroyMenu.restype = wintypes.BOOL
    u32.DestroyWindow.argtypes = (wintypes.HWND,)
    u32.DestroyWindow.restype = wintypes.BOOL
    u32.GetCursorPos.argtypes = (ctypes.POINTER(wintypes.POINT),)
    u32.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
    u32.PostQuitMessage.argtypes = (ctypes.c_int,)
    u32.RegisterWindowMessageW.argtypes = (wintypes.LPCWSTR,)
    u32.RegisterWindowMessageW.restype = wintypes.UINT
    u32.LoadIconW.argtypes = (wintypes.HINSTANCE, wintypes.LPCWSTR)
    u32.LoadIconW.restype = wintypes.HICON
    u32.GetMessageW.argtypes = (ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT)
    u32.GetMessageW.restype = wintypes.BOOL
    u32.TranslateMessage.argtypes = (ctypes.POINTER(wintypes.MSG),)
    u32.DispatchMessageW.argtypes = (ctypes.POINTER(wintypes.MSG),)
    u32.DispatchMessageW.restype = LRESULT
    s32.ExtractIconW.restype = wintypes.HICON
    s32.ExtractIconW.argtypes = (wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT)
    s32.Shell_NotifyIconW.argtypes = (wintypes.DWORD, ctypes.c_void_p)
    s32.Shell_NotifyIconW.restype = wintypes.BOOL
    k32.GetModuleHandleW.argtypes = (wintypes.LPCWSTR,)
    k32.GetModuleHandleW.restype = wintypes.HMODULE

    class WNDCLASSW(ctypes.Structure):
        _fields_ = [
            ('style', wintypes.UINT), ('lpfnWndProc', WNDPROC), ('cbClsExtra', ctypes.c_int), ('cbWndExtra', ctypes.c_int),
            ('hInstance', wintypes.HINSTANCE), ('hIcon', wintypes.HICON), ('hCursor', wintypes.HANDLE),
            ('hbrBackground', wintypes.HBRUSH), ('lpszMenuName', wintypes.LPCWSTR), ('lpszClassName', wintypes.LPCWSTR),
        ]

    class NOTIFYICONDATAW(ctypes.Structure):
        _fields_ = [
            ('cbSize', wintypes.DWORD), ('hWnd', wintypes.HWND), ('uID', wintypes.UINT), ('uFlags', wintypes.UINT),
            ('uCallbackMessage', wintypes.UINT), ('hIcon', wintypes.HICON), ('szTip', wintypes.WCHAR * 128),
            ('dwState', wintypes.DWORD), ('dwStateMask', wintypes.DWORD), ('szInfo', wintypes.WCHAR * 256),
            ('uVersion', wintypes.UINT), ('szInfoTitle', wintypes.WCHAR * 64), ('dwInfoFlags', wintypes.DWORD),
            ('guidItem', ctypes.c_byte * 16), ('hBalloonIcon', wintypes.HICON),
        ]

    WM_DESTROY, WM_USER = 0x0002, 0x0400
    WM_TRAY = WM_USER + 20
    WM_LBUTTONDBLCLK, WM_RBUTTONUP, WM_LBUTTONUP = 0x0203, 0x0205, 0x0202
    NIM_ADD, NIM_DELETE = 0, 2
    NIF_MESSAGE, NIF_ICON, NIF_TIP, NIF_INFO = 0x1, 0x2, 0x4, 0x10
    MF_STRING, MF_GRAYED, MF_SEPARATOR = 0x0, 0x1, 0x800
    TPM_RIGHTBUTTON, TPM_RETURNCMD = 0x2, 0x100
    CMD_OPEN, CMD_QUIT = 1, 2
    taskbar_created = u32.RegisterWindowMessageW('TaskbarCreated')
    tip = f'{APP_NAME} v{version} — 켜져 있음 (127.0.0.1:{port})'

    def open_site():
        webbrowser.open((site_seen['url'] or SITE_DEFAULT) + '#scan')

    def icon_data(info=None):
        nid = NOTIFYICONDATAW()
        nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
        nid.hWnd, nid.uID = hwnd, 1
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | (NIF_INFO if info else 0)
        nid.uCallbackMessage, nid.hIcon, nid.szTip = WM_TRAY, hicon, tip[:127]
        if info:
            nid.szInfoTitle, nid.szInfo = APP_NAME, info
        return nid

    def show_menu():
        menu = u32.CreatePopupMenu()
        u32.AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, tip)
        u32.AppendMenuW(menu, MF_SEPARATOR, 0, None)
        u32.AppendMenuW(menu, MF_STRING, CMD_OPEN, '성과 스캔 열기')
        u32.AppendMenuW(menu, MF_STRING, CMD_QUIT, '끄기')
        pt = wintypes.POINT()
        u32.GetCursorPos(ctypes.byref(pt))
        u32.SetForegroundWindow(hwnd)
        cmd = u32.TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, pt.x, pt.y, 0, hwnd, None)
        u32.PostMessageW(hwnd, 0, 0, 0)
        u32.DestroyMenu(menu)
        if cmd == CMD_OPEN:
            open_site()
        elif cmd == CMD_QUIT:
            u32.DestroyWindow(hwnd)

    def wndproc(h, msg, wp, lp):
        if msg == WM_TRAY:
            if lp == WM_RBUTTONUP or lp == WM_LBUTTONUP:
                show_menu()
            elif lp == WM_LBUTTONDBLCLK:
                open_site()
            return 0
        if msg == taskbar_created:
            s32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(icon_data()))
            return 0
        if msg == WM_DESTROY:
            s32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(icon_data()))
            u32.PostQuitMessage(0)
            return 0
        return u32.DefWindowProcW(h, msg, wp, lp)

    proc = WNDPROC(wndproc)  # 창이 사는 동안 콜백 참조를 유지한다
    hinst = k32.GetModuleHandleW(None)
    wc = WNDCLASSW(lpfnWndProc=proc, hInstance=hinst, lpszClassName='VMHHelperTray')
    u32.RegisterClassW(ctypes.byref(wc))
    hwnd = u32.CreateWindowExW(0, 'VMHHelperTray', APP_NAME, 0, 0, 0, 0, 0, None, None, hinst, None)
    hicon = s32.ExtractIconW(hinst, sys.executable, 0) or u32.LoadIconW(None, ctypes.c_wchar_p(32512))

    threading.Thread(target=server.serve_forever, daemon=True).start()
    s32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(icon_data(
        '켜졌습니다. 이 아이콘(시계 옆)으로 끄거나 성과 스캔을 열 수 있습니다. 브라우저가 "이 기기의 다른 앱 및 서비스에 액세스"를 물으면 허용하세요.'
    )))
    msg = wintypes.MSG()
    while u32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
        u32.TranslateMessage(ctypes.byref(msg))
        u32.DispatchMessageW(ctypes.byref(msg))
    server.shutdown()
