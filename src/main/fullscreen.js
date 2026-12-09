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

/**
 * 在按 Z-order（前→后）排列的可见窗口列表里，检查指定显示器上是否有未被遮挡的全屏窗口。
 * 解决多屏场景“副屏在全屏看视频、焦点在主屏打字时副屏的猫不躲”的盲区。
 */
function fullscreenOnDisplay(windows, display) {
  if (!windows || !display) return null;
  const displays = [display];
  for (const w of windows) {
    if (!w || w.minimized || w.cloaked || DESKTOP_CLASSES.has(w.className)) continue;
    const r = w.rect;
    if (!r || r.width <= 0 || r.height <= 0) continue;
    const b = display.bounds;
    const overlaps = r.x + r.width > b.x + 20 && r.x < b.x + b.width - 20 && r.y + r.height > b.y + 20 && r.y < b.y + b.height - 20;
    if (!overlaps) continue;
    if (isFullscreenWindow(w, displays)) return w;
    // 最靠前、覆盖该屏幕面积较大的非全屏普通窗口说明这块屏当前不是全屏占满状态
    const area = Math.min(r.x + r.width, b.x + b.width) - Math.max(r.x, b.x);
    const height = Math.min(r.y + r.height, b.y + b.height) - Math.max(r.y, b.y);
    if (area * height > b.width * b.height * 0.25) return null;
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
function detectFullscreen(screen, ownHandles = [], target = null, { displayId = null, windows = null } = {}) {
  const w = load();
  if (!w) return { fullscreen: false, displayId: null, reason: 'unavailable' };

  const state = [0];
  if (!target && w.notifyState(state) === 0) {
    if (state[0] === QUNS_RUNNING_D3D_FULL_SCREEN) return { fullscreen: true, displayId: null, reason: 'd3d' };
    if (state[0] === QUNS_PRESENTATION_MODE) return { fullscreen: true, displayId: null, reason: 'presentation' };
  }

  const displays = screen.getAllDisplays();
  const hwnd = target ?? w.foreground();
  if (hwnd && !ownHandles.includes(BigInt(hwnd))) {
    const r = {};
    if (w.rect(hwnd, r)) {
      const buf = Buffer.alloc(512);
      const n = w.className(hwnd, buf, 256);
      const info = {
        rect: screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }),
        style: Number(w.style(hwnd, GWL_STYLE)),
        className: buf.toString('utf16le', 0, Math.max(0, n) * 2),
      };
      const d = isFullscreenWindow(info, displays);
      if (d) return { fullscreen: true, displayId: d.id, reason: info.className, hwnd: BigInt(hwnd) };
    }
  }

  // 多屏补漏：前台窗口不在猫所在屏幕时，检查猫所在屏幕上最靠前的可见窗口是否全屏
  if (!target && displayId !== null && windows) {
    const catDisp = displays.find((d) => d.id === displayId);
    const hit = fullscreenOnDisplay(windows, catDisp);
    if (hit) return { fullscreen: true, displayId: catDisp.id, reason: hit.className, hwnd: hit.id };
  }

  return { fullscreen: false, displayId: null, reason: 'none' };
}

/** BrowserWindow 的窗口句柄，换成和 GetForegroundWindow 一样的 BigInt */
function windowHandle(win) {
  const b = win.getNativeWindowHandle();
  return b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0));
}

module.exports = { isFullscreenWindow, fullscreenOnDisplay, detectFullscreen, windowHandle, WS_CAPTION, WS_MAXIMIZE };
