// 普通程序窗口顶边检测：按 Z-order 遍历可见未遮挡窗口，提取猫咪可以跳上/趴在上面的“平台”。
// 纯几何筛选与遮挡剔除逻辑（extractPlatforms / findLandingPlatform / findJumpPlatform）不依赖 Electron / koffi，方便单测；
// Windows 平台通过 koffi 调 user32 + dwmapi（DWMWA_EXTENDED_FRAME_BOUNDS / DWMWA_CLOAKED）拿真实可见边框。

const GW_HWNDNEXT = 2;
const GW_CHILD = 5;
const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;

const IGNORED_CLASSES = new Set([
  'Progman',
  'WorkerW',
  'Shell_TrayWnd',
  'Shell_SecondaryTrayWnd',
  'Shell_InputSwitchTopLevelWindow',
  'Windows.UI.Core.CoreWindow',
  'ForegroundStaging',
  'MultitaskingViewFrame',
  'NotifyIconOverflowWindow',
]);

/** 从一组区间 [a, b] 中减去一个遮挡区间 [c, d] */
function subtractInterval(segments, c, d) {
  const out = [];
  for (const [a, b] of segments) {
    if (d <= a || c >= b) {
      out.push([a, b]);
      continue;
    }
    if (c > a) out.push([a, c]);
    if (d < b) out.push([d, b]);
  }
  return out;
}

/**
 * 从按 Z-order（前→后）排好序的窗口列表中提取出 area 内所有未被上方窗口遮挡的可落脚顶边。
 * windows: [{ id, rect: { x, y, width, height }, exStyle, className, minimized, cloaked }]
 * 返回 [{ id, left, right, top, width }]（按从高到低/Z 序排列）。
 */
function extractPlatforms(windows, area, { minWidth = 180, headroom = 95, bottomGap = 48, maxPlatforms = 8 } = {}) {
  const platforms = [];
  const occluders = []; // 上层可见窗口的矩形（哪怕自身太高/最大化不能落脚，也会遮住下层窗口）

  for (const w of windows) {
    if (!w || w.minimized || w.cloaked) continue;
    if (IGNORED_CLASSES.has(w.className)) continue;
    const r = w.rect;
    if (!r || r.width <= 0 || r.height <= 0) continue;

    // 跳过屏幕外或极小辅助窗
    const overlapsArea =
      r.x + r.width > area.left && r.x < area.right && r.y + r.height > area.top && r.y < area.bottom + 80;
    if (!overlapsArea) continue;

    const isToolOnly = (w.exStyle & WS_EX_TOOLWINDOW) !== 0 && (w.exStyle & WS_EX_APPWINDOW) === 0;

    // 只有非工具窗口且顶边留有足够头顶空间、离任务栏也有高度差时，才可作为平台
    if (
      !isToolOnly &&
      platforms.length < maxPlatforms &&
      r.y >= area.top + headroom &&
      r.y <= area.bottom - bottomGap &&
      r.height >= 60
    ) {
      const segLeft = Math.max(r.x, area.left);
      const segRight = Math.min(r.x + r.width, area.right);
      if (segRight - segLeft >= minWidth) {
        // 剔除被更高层窗口盖住猫咪身体或顶边的横向区间
        let free = [[segLeft, segRight]];
        const bandTop = r.y - headroom * 0.65;
        const bandBottom = r.y + 8;
        for (const occ of occluders) {
          if (occ.y < bandBottom && occ.y + occ.height > bandTop) {
            free = subtractInterval(free, occ.x, occ.x + occ.width);
            if (!free.length) break;
          }
        }
        // 取最宽的一段可见顶边作为该窗口的可活动区间
        let best = null;
        for (const [a, b] of free) {
          if (b - a >= minWidth && (!best || b - a > best[1] - best[0])) best = [a, b];
        }
        if (best) {
          platforms.push({ id: w.id, left: best[0], right: best[1], top: r.y, width: best[1] - best[0] });
        }
      }
    }

    // 所有可见的非透明工具窗都会遮挡下层窗口
    if (!isToolOnly && r.width >= 80 && r.height >= 40) {
      occluders.push(r);
    }
  }
  return platforms;
}

/** 下落过程中（vy > 0）检测脚底是否穿过某块平台顶边 */
function findLandingPlatform(platforms, x, prevY, y, margin = 75) {
  if (!platforms || !platforms.length) return null;
  let landed = null;
  for (const p of platforms) {
    if (x < p.left + margin || x > p.right - margin) continue;
    if (prevY <= p.top + 10 && y >= p.top) {
      if (!landed || p.top < landed.top) landed = p;
    }
  }
  return landed;
}

/**
 * 找一块猫咪当前可以原地起跳上去的附近窗口顶边，并算出起跳初速度 (vx, vy)。
 * gravity 需与 pet.js 一致（默认 3000 DIP/s²）。
 */
function findJumpPlatform(
  platforms,
  pet,
  { minRise = 65, maxRise = 320, maxHoriz = 260, margin = 75, gravity = 3000 } = {}
) {
  if (!platforms || !platforms.length) return null;
  let best = null;
  let bestScore = Infinity;

  for (const p of platforms) {
    if (pet.perchId && p.id === pet.perchId) continue;
    const rise = pet.y - p.top;
    if (rise < minRise || rise > maxRise) continue;
    const lo = p.left + margin;
    const hi = p.right - margin;
    if (hi <= lo) continue;
    // 选平台上离猫最近的合法落点（稍微往平台内侧偏一点，落地更稳）
    const pad = Math.min(24, (hi - lo) * 0.25);
    const targetX = Math.min(Math.max(pet.x, lo + pad), hi - pad);
    const dx = targetX - pet.x;
    if (Math.abs(dx) > maxHoriz) continue;
    const score = Math.abs(dx) + rise * 0.5;
    if (score < bestScore) {
      bestScore = score;
      const apex = rise + 44; // 跳到比顶边高 44px 再落下，落脚自然
      const vy = -Math.sqrt(2 * gravity * apex);
      const tUp = -vy / gravity;
      const tDown = Math.sqrt((2 * 44) / gravity);
      const vx = dx / (tUp + tDown);
      best = { platform: p, targetX, vx, vy };
    }
  }
  return best;
}

// ---------- Win32 FFI（通过 koffi 枚举顶层窗口与读取 DWM 真实边框） ----------

let winApi; // undefined 未初始化；null 不可用

function loadWinApi() {
  if (winApi !== undefined) return winApi;
  winApi = null;
  if (process.platform !== 'win32') return winApi;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dwmapi = koffi.load('dwmapi.dll');
    winApi = {
      desktopWindow: user32.func('void * __stdcall GetDesktopWindow()'),
      topWindow: user32.func('void * __stdcall GetTopWindow(void *hWnd)'),
      nextWindow: user32.func('void * __stdcall GetWindow(void *hWnd, uint32_t uCmd)'),
      isVisible: user32.func('bool __stdcall IsWindowVisible(void *hWnd)'),
      isIconic: user32.func('bool __stdcall IsIconic(void *hWnd)'),
      rect: user32.func('bool __stdcall GetWindowRect(void *hWnd, _Out_ uint8_t *lpRect)'),
      style: user32.func('intptr_t __stdcall GetWindowLongPtrW(void *hWnd, int nIndex)'),
      className: user32.func('int __stdcall GetClassNameW(void *hWnd, _Out_ uint8_t *lpClassName, int nMaxCount)'),
      dwmAttrRect: dwmapi.func('long __stdcall DwmGetWindowAttribute(void *hWnd, uint32_t dwAttr, _Out_ uint8_t *pvAttr, uint32_t cbAttr)'),
      dwmAttrInt: dwmapi.func('long __stdcall DwmGetWindowAttribute(void *hWnd, uint32_t dwAttr, _Out_ uint32_t *pvAttr, uint32_t cbAttr)'),
    };
  } catch (err) {
    console.error('窗口顶边检测不可用（将仅在任务栏活动）：', err.message);
    winApi = null;
  }
  return winApi;
}

function readWindowRectDip(w, screen, hwnd) {
  const buf = Buffer.alloc(16);
  // 优先用 DWMWA_EXTENDED_FRAME_BOUNDS 拿到去掉 Win10/11 隐形阴影边的真实窗口边框
  const hr = w.dwmAttrRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, buf, 16);
  if (hr !== 0 && !w.rect(hwnd, buf)) return null;
  const left = buf.readInt32LE(0);
  const top = buf.readInt32LE(4);
  const right = buf.readInt32LE(8);
  const bottom = buf.readInt32LE(12);
  if (right <= left || bottom <= top) return null;
  return screen.screenToDipRect(null, { x: left, y: top, width: right - left, height: bottom - top });
}

/** 枚举当前桌面按 Z-order（从前到后）排列的可见顶层窗口（排除 ownHandles） */
function listVisibleWindows(screen, ownHandles = []) {
  const w = loadWinApi();
  if (!w) return [];
  const own = new Set(ownHandles.map((h) => BigInt(h)));
  const out = [];
  const clsBuf = Buffer.alloc(512);
  const cloaked = [0];
  let hwnd = w.topWindow(null) || w.nextWindow(w.desktopWindow(), GW_CHILD);
  let guard = 0;

  while (hwnd && guard++ < 400) {
    const id = BigInt(hwnd);
    if (!own.has(id) && w.isVisible(hwnd)) {
      const minimized = Boolean(w.isIconic(hwnd));
      cloaked[0] = 0;
      const isCloaked = w.dwmAttrInt(hwnd, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0] !== 0;
      if (!minimized && !isCloaked) {
        const rect = readWindowRectDip(w, screen, hwnd);
        if (rect && rect.width > 0 && rect.height > 0) {
          const n = w.className(hwnd, clsBuf, 256);
          out.push({
            id,
            hwnd,
            rect,
            style: Number(w.style(hwnd, GWL_STYLE)),
            exStyle: Number(w.style(hwnd, GWL_EXSTYLE)),
            className: clsBuf.toString('utf16le', 0, Math.max(0, n) * 2),
            minimized: false,
            cloaked: false,
          });
        }
      }
    }
    hwnd = w.nextWindow(hwnd, GW_HWNDNEXT);
  }
  return out;
}

/** 快速追踪单个已停靠窗口的最新真实边界（用于 60Hz 跟随用户拖动窗口） */
function queryWindowRect(screen, id, cachedHwnd = null) {
  const w = loadWinApi();
  if (!w || !cachedHwnd) return null;
  if (!w.isVisible(cachedHwnd) || w.isIconic(cachedHwnd)) return null;
  const cloaked = [0];
  if (w.dwmAttrInt(cachedHwnd, DWMWA_CLOAKED, cloaked, 4) === 0 && cloaked[0] !== 0) return null;
  return readWindowRectDip(w, screen, cachedHwnd);
}

module.exports = {
  extractPlatforms,
  findLandingPlatform,
  findJumpPlatform,
  listVisibleWindows,
  queryWindowRect,
  WS_EX_TOOLWINDOW,
  WS_EX_APPWINDOW,
};
