// 检测“有程序在全屏”（玩游戏、看全屏视频、放幻灯片），好让猫躲起来。
// Electron 没有这个接口，用 koffi 直接调 Windows 的 user32 / shell32。
//
// 怎么算全屏：
//   - 前台窗口盖满了一整块屏幕（连任务栏那一条也盖住），不是桌面本身，也不是“带标题栏的最大化窗口”
//     （任务栏设成自动隐藏时，普通的最大化窗口也会盖满屏幕，不能算）；
//   - 或者系统报告正在跑独占全屏的 D3D 游戏、或者开着“演示模式”。
// 不是 Windows、或者 koffi 载入失败时，永远当作没有全屏（猫不躲）。
// isFullscreenWindow 不依赖 Electron 和 koffi，方便单独测试。

const WS_CAPTION = 0x00c00000; // 标题栏
const WS_MAXIMIZE = 0x01000000;
const GWL_STYLE = -16;
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;
const QUNS_PRESENTATION_MODE = 4;
const DESKTOP_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);
const TOLERANCE = 2; // 像素

/**
 * 这个窗口是不是盖满了某块屏幕的全屏窗口。是的话返回那块屏幕，否则 null。
 * win = { rect: {x, y, width, height}（DIP）, style, className }；displays = [{ id, bounds }]
 */
function isFullscreenWindow(win, displays) {
  if (!win || DESKTOP_CLASSES.has(win.className)) return null;
  const maximizedWithTitle = (win.style & WS_MAXIMIZE) !== 0 && (win.style & WS_CAPTION) === WS_CAPTION;
  if (maximizedWithTitle) return null;
  const r = win.rect;
  for (const d of displays) {
    const b = d.bounds;
    if (
      r.x <= b.x + TOLERANCE &&
      r.y <= b.y + TOLERANCE &&
      r.x + r.width >= b.x + b.width - TOLERANCE &&
      r.y + r.height >= b.y + b.height - TOLERANCE
    ) {
      return d;
    }
  }
  return null;
}

let api; // undefined：还没载入；null：载入失败或不是 Windows

function load() {
  if (api !== undefined) return api;
  api = null;
  if (process.platform !== 'win32') return api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const shell32 = koffi.load('shell32.dll');
    koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
    api = {
      foreground: user32.func('void * __stdcall GetForegroundWindow()'),
      rect: user32.func('bool __stdcall GetWindowRect(void *hWnd, _Out_ RECT *lpRect)'),
      style: user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)'),
      className: user32.func('int __stdcall GetClassNameW(void *hWnd, _Out_ uint8_t *lpClassName, int nMaxCount)'),
      notifyState: shell32.func('long __stdcall SHQueryUserNotificationState(_Out_ int *pquns)'),
    };
  } catch (err) {
    console.error('全屏检测不可用（猫在全屏时不会自动躲起来）：', err.message);
    api = null;
  }
  return api;
}

/**
 * 现在有没有全屏的程序。
 *   screen：Electron 的 screen 模块（用来拿各块屏幕、把物理像素换成 DIP）
 *   ownHandles：自己的窗口句柄（BigInt），不算
 *   target：只看这个窗口（BigInt 句柄），不看前台窗口和系统状态。自测用：
 *           自测跑了一阵之后 Windows 不让它把窗口调到最前面，只能指定窗口来查
 * 返回 { fullscreen, displayId, reason, hwnd }；displayId 为 null 表示说不清是哪块屏幕（D3D 游戏、演示模式），
 * hwnd 是那个全屏窗口的句柄（BigInt，说不清是哪个窗口时没有）。
 */
function detectFullscreen(screen, ownHandles = [], target = null) {
  const w = load();
  if (!w) return { fullscreen: false, displayId: null, reason: 'unavailable' };

  const state = [0];
  if (!target && w.notifyState(state) === 0) {
    if (state[0] === QUNS_RUNNING_D3D_FULL_SCREEN) return { fullscreen: true, displayId: null, reason: 'd3d' };
    if (state[0] === QUNS_PRESENTATION_MODE) return { fullscreen: true, displayId: null, reason: 'presentation' };
  }

  const hwnd = target ?? w.foreground();
  if (!hwnd || ownHandles.includes(BigInt(hwnd))) return { fullscreen: false, displayId: null, reason: 'none' };
  const r = {};
  if (!w.rect(hwnd, r)) return { fullscreen: false, displayId: null, reason: 'none' };
  const buf = Buffer.alloc(512);
  const n = w.className(hwnd, buf, 256);
  const info = {
    rect: screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }),
    style: Number(w.style(hwnd, GWL_STYLE)),
    className: buf.toString('utf16le', 0, Math.max(0, n) * 2),
  };
  const d = isFullscreenWindow(info, screen.getAllDisplays());
  if (!d) return { fullscreen: false, displayId: null, reason: 'none' };
  return { fullscreen: true, displayId: d.id, reason: info.className, hwnd: BigInt(hwnd) };
}

/** BrowserWindow 的窗口句柄，换成和 GetForegroundWindow 一样的 BigInt */
function windowHandle(win) {
  const b = win.getNativeWindowHandle();
  return b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0));
}

module.exports = { isFullscreenWindow, detectFullscreen, windowHandle, WS_CAPTION, WS_MAXIMIZE };
