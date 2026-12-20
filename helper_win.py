"""Windows Win32 제어 계층 — 키 입력(SendInput), 게임 창 포커스 확인/전환/복원, 클립보드.
임포트 시점에는 Win32 DLL을 열지 않고 WinController가 처음 필요할 때 지연 초기화한다.
단위 테스트에서는 의존성(user32/kernel32/time_mod 등)을 직접 주입해 AST 수정 없이 검증할 수 있다.
"""
import ctypes
import os
import sys
import time

IS_WIN = sys.platform == 'win32'
APP_NAME = '버망호 도우미'
GAME_TITLE = 'DJMAX'

# 게임은 스캔 코드로 키를 읽는 경우가 많아 가상 키가 아니라 스캔 코드로 보낸다.
# 방향키는 확장 키라 EXTENDEDKEY를 같이 켠다.
KEYS = {
    'down': (0x50, True), 'up': (0x48, True), 'left': (0x4B, True), 'right': (0x4D, True),
    'enter': (0x1C, False), 'esc': (0x01, False), 'tab': (0x0F, False), 'shift': (0x2A, False),
    'backspace': (0x0E, False), 'f3': (0x3D, False), 'f5': (0x3F, False), 'f9': (0x43, False),
}
# 조합 키 — 앞의 것을 누른 채 뒤의 것을 치고 거꾸로 뗀다.
COMBOS = {'paste': [(0x1D, False), (0x2F, False)]}

KEYEVENTF_EXTENDEDKEY = 0x1
KEYEVENTF_KEYUP = 0x2
KEYEVENTF_SCANCODE = 0x8
CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002


def is_game(title):
    return GAME_TITLE.lower() in (title or '').lower()


def _load_win_api():
    """Win32 구조체·DLL 함수 시그니처를 한 번만 준비해 반환한다."""
    from ctypes import wintypes

    ULONG_PTR = ctypes.c_size_t

    class MOUSEINPUT(ctypes.Structure):
        _fields_ = [
            ('dx', wintypes.LONG), ('dy', wintypes.LONG), ('mouseData', wintypes.DWORD),
            ('dwFlags', wintypes.DWORD), ('time', wintypes.DWORD), ('dwExtraInfo', ULONG_PTR),
        ]

    class KEYBDINPUT(ctypes.Structure):
        _fields_ = [
            ('wVk', wintypes.WORD), ('wScan', wintypes.WORD), ('dwFlags', wintypes.DWORD),
            ('time', wintypes.DWORD), ('dwExtraInfo', ULONG_PTR),
        ]

    class HARDWAREINPUT(ctypes.Structure):
        _fields_ = [('uMsg', wintypes.DWORD), ('wParamL', wintypes.WORD), ('wParamH', wintypes.WORD)]

    class _INPUTUNION(ctypes.Union):
        # 가장 큰 MOUSEINPUT까지 넣어야 INPUT 크기가 Windows가 기대하는 값과 같아진다.
        _fields_ = [('mi', MOUSEINPUT), ('ki', KEYBDINPUT), ('hi', HARDWAREINPUT)]

    class INPUT(ctypes.Structure):
        _fields_ = [('type', wintypes.DWORD), ('u', _INPUTUNION)]

    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    user32 = ctypes.WinDLL('user32', use_last_error=True)
    user32.SendInput.argtypes = (wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int)
    user32.SendInput.restype = wintypes.UINT
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    user32.EnumWindows.argtypes = (WNDENUMPROC, wintypes.LPARAM)
    user32.IsWindowVisible.argtypes = (wintypes.HWND,)
    user32.IsWindow.argtypes = (wintypes.HWND,)
    user32.IsIconic.argtypes = (wintypes.HWND,)
    user32.ShowWindow.argtypes = (wintypes.HWND, ctypes.c_int)
    user32.SetForegroundWindow.argtypes = (wintypes.HWND,)
    user32.BringWindowToTop.argtypes = (wintypes.HWND,)
    user32.GetClassNameW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    user32.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    user32.AttachThreadInput.argtypes = (wintypes.DWORD, wintypes.DWORD, wintypes.BOOL)
    user32.OpenClipboard.argtypes = (wintypes.HWND,)
    user32.SetClipboardData.restype = wintypes.HANDLE
    user32.SetClipboardData.argtypes = (wintypes.UINT, wintypes.HANDLE)

    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.QueryFullProcessImageNameW.argtypes = (
        wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)
    )
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel32.GetCurrentThreadId.restype = wintypes.DWORD
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalAlloc.argtypes = (wintypes.UINT, ctypes.c_size_t)
    kernel32.GlobalLock.restype = wintypes.LPVOID
    kernel32.GlobalLock.argtypes = (wintypes.HGLOBAL,)
    kernel32.GlobalUnlock.argtypes = (wintypes.HGLOBAL,)
    kernel32.GlobalFree.argtypes = (wintypes.HGLOBAL,)

    return {
        'wintypes': wintypes,
        'user32': user32,
        'kernel32': kernel32,
        'INPUT': INPUT,
        'KEYBDINPUT': KEYBDINPUT,
        '_INPUTUNION': _INPUTUNION,
        'WNDENUMPROC': WNDENUMPROC,
    }


class WinController:
    """Windows 게임 창 확인·포커스 전환·키 입력·클립보드 제어기."""

    def __init__(self, *, is_win=IS_WIN, api=None, time_mod=time):
        self.is_win = bool(is_win)
        self._api = api
        self._time = time_mod
        self._focus_prev = None

    def _ensure_api(self):
        if self._api is None:
            if not self.is_win:
                return None
            self._api = _load_win_api()
        return self._api

    @property
    def user32(self):
        api = self._ensure_api()
        return api['user32'] if api else None

    @property
    def kernel32(self):
        api = self._ensure_api()
        return api['kernel32'] if api else None

    def window_title(self, hwnd):
        api = self._ensure_api()
        if not api or not hwnd:
            return ''
        buf = ctypes.create_unicode_buffer(512)
        api['user32'].GetWindowTextW(hwnd, buf, 512)
        return buf.value

    def foreground_title(self):
        api = self._ensure_api()
        if not api:
            return ''
        return self.window_title(api['user32'].GetForegroundWindow())

    def window_exe(self, hwnd):
        api = self._ensure_api()
        if not api or not hwnd:
            return ''
        wintypes = api['wintypes']
        pid = wintypes.DWORD()
        api['user32'].GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        h = api['kernel32'].OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return ''
        try:
            buf, size = ctypes.create_unicode_buffer(520), wintypes.DWORD(520)
            return buf.value if api['kernel32'].QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)) else ''
        finally:
            api['kernel32'].CloseHandle(h)

    def is_game_window(self, hwnd):
        api = self._ensure_api()
        if not api or not hwnd or not api['user32'].IsWindow(hwnd) or not is_game(self.window_title(hwnd)):
            return False
        exe = os.path.basename(self.window_exe(hwnd)).lower()
        return exe.startswith('djmax') and exe.endswith('.exe')

    def foreground_is_game(self):
        api = self._ensure_api()
        if not api:
            return False
        return self.is_game_window(api['user32'].GetForegroundWindow())

    def find_game(self):
        api = self._ensure_api()
        if not api:
            return None
        games = []

        def each(hwnd, _):
            if api['user32'].IsWindowVisible(hwnd) and self.is_game_window(hwnd):
                games.append(hwnd)
            return True

        api['user32'].EnumWindows(api['WNDENUMPROC'](each), 0)
        return (games or [None])[0]

    def send_scan(self, scan, extended, up):
        api = self._ensure_api()
        if not api:
            return False
        flags = KEYEVENTF_SCANCODE | (KEYEVENTF_EXTENDEDKEY if extended else 0) | (KEYEVENTF_KEYUP if up else 0)
        inp = api['INPUT'](
            type=1,
            u=api['_INPUTUNION'](ki=api['KEYBDINPUT'](wVk=0, wScan=scan, dwFlags=flags, time=0, dwExtraInfo=0)),
        )
        return api['user32'].SendInput(1, ctypes.byref(inp), ctypes.sizeof(api['INPUT'])) == 1

    def bring_to_front(self, hwnd):
        api = self._ensure_api()
        if not api:
            return False
        u32, k32 = api['user32'], api['kernel32']
        if u32.IsIconic(hwnd):
            u32.ShowWindow(hwnd, 9)  # SW_RESTORE
        fg = u32.GetForegroundWindow()
        me = k32.GetCurrentThreadId()
        fg_tid = u32.GetWindowThreadProcessId(fg, None) if fg else 0
        attached = bool(fg_tid and fg_tid != me and u32.AttachThreadInput(me, fg_tid, True))
        try:
            u32.BringWindowToTop(hwnd)
            u32.SetForegroundWindow(hwnd)
        finally:
            if attached:
                u32.AttachThreadInput(me, fg_tid, False)
        if u32.GetForegroundWindow() != hwnd:
            # Alt를 누르고 있는 동안은 포커스 전환이 허용된다.
            self.send_scan(0x38, False, False)
            u32.SetForegroundWindow(hwnd)
            self.send_scan(0x38, False, True)
        for _ in range(25):
            if u32.GetForegroundWindow() == hwnd:
                return True
            self._time.sleep(0.02)
        return False

    def activate_game(self):
        api = self._ensure_api()
        if not api:
            return False
        if self.foreground_is_game():
            return True
        game = self.find_game()
        if not game:
            return False
        prev = api['user32'].GetForegroundWindow()
        if not self.bring_to_front(game):
            return False
        if self._focus_prev is None and prev and prev != game:
            self._focus_prev = prev
        self._time.sleep(0.12)
        return api['user32'].GetForegroundWindow() == game and self.is_game_window(game)

    def restore_focus(self):
        api = self._ensure_api()
        prev, self._focus_prev = self._focus_prev, None
        if not api or not prev or not api['user32'].IsWindow(prev) or not self.foreground_is_game():
            return False
        return self.bring_to_front(prev)

    def press(self, key, hold_ms):
        if not self.is_win:
            return False, 0
        keys = COMBOS[key] if key in COMBOS else [KEYS[key]]
        pressed, ok, err_code = [], True, 0
        try:
            for scan, ext in keys:
                if not self.foreground_is_game():
                    ok = False
                    break
                if not self.send_scan(scan, ext, False):
                    err_code = ctypes.get_last_error()
                    ok = False
                    break
                pressed.append((scan, ext))
                if len(keys) > 1:
                    self._time.sleep(0.02)
            if ok:
                until = self._time.monotonic() + hold_ms / 1000
                while self._time.monotonic() < until:
                    if not self.foreground_is_game():
                        ok = False
                        break
                    self._time.sleep(min(0.01, max(0, until - self._time.monotonic())))
        finally:
            # 두 번째 키 입력이 실패하거나 포커스가 바뀌어도 Ctrl 등을 반드시 해제한다.
            for scan, ext in reversed(pressed):
                if not self.send_scan(scan, ext, True):
                    if not err_code:
                        err_code = ctypes.get_last_error()
                    ok = False
        return ok, err_code

    def set_clipboard(self, text):
        api = self._ensure_api()
        if not api:
            return False
        u32, k32 = api['user32'], api['kernel32']
        buf = ctypes.create_unicode_buffer(text)
        size = ctypes.sizeof(buf)
        handle = k32.GlobalAlloc(GMEM_MOVEABLE, size)
        if not handle:
            return False
        ptr = k32.GlobalLock(handle)
        if not ptr:
            k32.GlobalFree(handle)
            return False
        ctypes.memmove(ptr, buf, size)
        k32.GlobalUnlock(handle)
        for _ in range(5):
            if u32.OpenClipboard(None):
                break
            self._time.sleep(0.02)
        else:
            k32.GlobalFree(handle)
            return False
        try:
            if not self.foreground_is_game():
                k32.GlobalFree(handle)
                return False
            u32.EmptyClipboard()
            if not u32.SetClipboardData(CF_UNICODETEXT, handle):
                k32.GlobalFree(handle)
                return False
        finally:
            u32.CloseClipboard()
        return True  # 성공하면 메모리는 클립보드가 소유한다 (GlobalFree 금지)

    def message_box(self, text, warn=False):
        if self.is_win:
            ctypes.windll.user32.MessageBoxW(None, text, APP_NAME, 0x30 if warn else 0x40)

    def set_console_title(self, title=APP_NAME):
        if self.is_win:
            ctypes.windll.kernel32.SetConsoleTitleW(title)
