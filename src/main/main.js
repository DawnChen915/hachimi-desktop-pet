// 主进程：透明置顶的小窗口、每帧驱动猫的大脑和身体、窗口顶边停靠、多屏漫游、实体道具悬浮窗、托盘、右键菜单。
// 猫怎么画、鼠标有没有点在猫身上，在渲染进程（src/renderer）里判断。

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, protocol, net, nativeImage, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Pet } = require('./pet');
const { Brain, BEHAVIORS } = require('./brain');
const { Settings } = require('./settings');
const { Memory } = require('./memory');
const { catHeightFor, windowSize, boundsFor, boundsKey } = require('./layout');
const { roamArea, unionBounds } = require('./displays');
const { extractPlatforms, listVisibleWindows, queryWindowRect } = require('./windows');
const { PropWorld } = require('./props');
const { ScreenMarkWorld } = require('./marks');
const { Logger } = require('./logger');
const { CrashGuard } = require('./recovery');
const { detectFullscreen, windowHandle } = require('./fullscreen');
const { runSelfTest } = require('./selftest');

const ROOT = path.resolve(__dirname, '..', '..');
const CLIPS = loadClipMeta(); // 已导入的逐帧动画（assets/clips/clips.json）
const TICK_HZ = 60;
const HIDDEN_TICK_HZ = 2; // 窗口藏起来且不在空中时降到 2Hz，省电省 CPU
const PLATFORM_SCAN_MS = 120; // 普通窗口顶边扫描周期（停靠中会按 60Hz 单窗追踪）
const MEMORY_SAVE_MS = 60_000; // 记忆存档周期（有变化才落盘）
const PROP_WIN_SIZE = 96; // 实体道具悬浮窗尺寸（DIP）
const SOUND_LEVELS = { normal: 1, quiet: 0.35, off: 0 }; // 菜单“声音”的三档
const THROW_WINDOW_MS = 100; // 松手前这么长时间内鼠标的移动算作“甩”的速度
const FULLSCREEN_CHECK_MS = 1000; // 多久看一次有没有程序全屏
// 开机自启时登记在注册表 HKCU...Run 里的名字；卸载时按这个名字删掉（build/installer.nsh）
const LOGIN_ITEM_NAME = 'HachimiDesktopPet';

// 只把这两个目录通过 app:// 提供给页面。用自定义协议而不是 file://，
// 是为了让页面里的模块脚本、图片和 canvas 像素读取都算同源。
const SERVED_DIRS = ['src/renderer', 'assets'].map((d) => path.join(ROOT, d) + path.sep);

const args = parseArgs(process.argv);
const SNAPSHOT_PATH = args.snapshot
  ? path.resolve(args.snapshot === true ? path.join(ROOT, 'snapshot.png') : args.snapshot)
  : null;
const DEBUG = Boolean(args['pet-debug']);
const SELF_TEST = Boolean(args['self-test']); // 端到端自测，见 selftest.js
// 自测、截图时默认不出声（加 --sound 才响）
const SILENT = (SELF_TEST || Boolean(args.snapshot)) && !args.sound;
// 调试用：让大脑的时间流逝加快（需求值变化、行为时长），比如 --pet-speed=20
const BRAIN_SPEED = Math.max(1, Number(args['pet-speed']) || 1);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let win = null;
let propWin = null;
let propWinReady = false;
let marksWin = null;
let marksWinReady = false;
let tray = null;
let pet = null;
let brain = null;
let settings = null;
let memory = null;
let pendingGreeting = null;
const props = new PropWorld();
const marks = new ScreenMarkWorld();
let logger = null;
const crashGuard = new CrashGuard();
let catHeight = catHeightFor(1);
let winSize = windowSize(CLIPS, catHeight);
let drag = null; // { offsetX, offsetY, samples: [{t, x, y}] }
let lastTick = 0;
let tickTimer = null;
let tickIntervalMs = 0;
let fullscreenTimer = null;
let memoryTimer = null;
let recoverTimer = null;
let quitting = false;
let lastBounds = '';
let lastStateKey = '';
let lastPropBounds = '';
let lastPropDrawKey = '';
let lastMarksBounds = '';
let lastMarksDrawKey = '';
let locked = false; // 锁屏或休眠中
let userIdleSec = 0;
let idleCheckedAt = 0;
let fakeCursor = null; // 自测时用模拟的鼠标位置

// 窗口顶边检测缓存
let lastPlatformScanAt = 0;
let visibleWindows = [];
let platforms = [];
const hwndMap = new Map(); // BigInt id -> koffi raw hwnd

// 窗口显示与否：你手动藏起来了，或者有程序全屏（且设置里开着“全屏时躲起来”）就不显示
let windowReady = false; // 页面第一次画好之前窗口不显示
let hiddenByUser = false;
let fullscreenNow = false;
let fullscreenOverride = false; // 全屏时你又把它叫出来了：这次全屏就不躲了
let fullscreenProbe = null; // 自测开的全屏窗口的句柄；自测时只认它
const brainWatchers = []; // 自测时监听大脑事件

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', callBack); // 再次启动时不开第二只，而是把现有的这只叫回来
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(tickTimer);
    clearInterval(fullscreenTimer);
    clearInterval(memoryTimer);
    clearTimeout(recoverTimer);
    if (memory && brain) {
      memory.syncNeeds(brain.needs);
      memory.save(true);
    }
    if (propWin && !propWin.isDestroyed()) propWin.destroy();
    if (marksWin && !marksWin.isDestroyed()) marksWin.destroy();
  });
  app.whenReady().then(start);
}

function start() {
  const userData = app.getPath('userData');
  logger = new Logger(path.join(userData, 'logs', 'app.log'));
  process.on('uncaughtException', (err) => {
    console.error('[uncaughtException]', err);
    logger.error('uncaughtException', err);
  });
  process.on('unhandledRejection', (err) => {
    console.error('[unhandledRejection]', err);
    logger.error('unhandledRejection', err instanceof Error ? err : String(err));
  });
  app.on('child-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') {
      logger.warn('child-process-gone', details);
    }
  });

  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const filePath = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    if (!SERVED_DIRS.some((dir) => filePath.startsWith(dir))) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });

  settings = new Settings(path.join(userData, 'settings.json'));
  const scale = effectiveScale();
  catHeight = catHeightFor(scale);
  winSize = windowSize(CLIPS, catHeight);

  const wa = screen.getPrimaryDisplay().workArea;
  pet = new Pet(homeX(wa), wa.y + wa.height);
  pet.setScale(scale);
  if (SNAPSHOT_PATH) {
    brain = null; // 自检时让猫保持不动
  } else {
    let initialNeeds = null;
    if (!SELF_TEST) {
      memory = new Memory(path.join(userData, 'memory.json'));
      const session = memory.beginSession();
      initialNeeds = session.needs;
      pendingGreeting = session.greeting;
      memory.save();
    }
    brain = new Brain({
      durations: clipDurations(CLIPS),
      loops: clipLoops(CLIPS),
      ...(initialNeeds ?? {}),
      getPersonality: memory ? () => memory.personality : null,
    });
    if (!SELF_TEST) pet.teleport(homeX(wa), dropY(wa)); // 登场：从屏幕上方掉到任务栏上
  }

  // 锁屏、休眠时算主人离开
  powerMonitor.on('lock-screen', () => (locked = true));
  powerMonitor.on('unlock-screen', () => (locked = false));
  powerMonitor.on('suspend', () => (locked = true));
  powerMonitor.on('resume', () => (locked = false));

  // 显示器插拔或缩放变化时刷新窗口位置和尺寸，避免停在屏幕外或 DPI 错位
  screen.on('display-metrics-changed', onDisplayChanged);
  screen.on('display-removed', onDisplayChanged);

  createWindow();
  createTray();
  registerIpc();
  if (memory && !memoryTimer) {
    memoryTimer = setInterval(() => {
      if (memory && brain) {
        memory.syncNeeds(brain.needs);
        memory.save();
        refreshTray();
      }
    }, MEMORY_SAVE_MS);
  }
  // 帧循环等页面画好第一帧（pet:ready）再开始，不然登场的下落会在窗口出现前就结束
}

function loadClipMeta() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'clips', 'clips.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** 一次性动画的时长交给大脑，按动画长度安排行为，免得播到一半被切走 */
function clipDurations(clips) {
  return Object.fromEntries(Object.entries(clips).filter(([, c]) => !c.loop).map(([name, c]) => [name, c.duration]));
}

/** 循环动画一圈多长：大脑让张望、犯困、吃东西这些动作刚好演完整圈再换，不在半路切走 */
function clipLoops(clips) {
  return Object.fromEntries(Object.entries(clips).filter(([, c]) => c.loop).map(([name, c]) => [name, c.duration]));
}

function effectiveScale() {
  if (SELF_TEST) return 1;
  if (SNAPSHOT_PATH) {
    const n = Number(args.scale);
    return Number.isFinite(n) && n > 0 ? n : 1;
  }
  return settings.get('scale');
}

function effectiveOpacity() {
  return SELF_TEST || SNAPSHOT_PATH ? 1 : settings.get('opacity');
}

function effectiveClickThrough() {
  return SELF_TEST || SNAPSHOT_PATH ? false : settings.get('clickThrough');
}

function effectivePerchOnWindows() {
  return SELF_TEST || SNAPSHOT_PATH ? false : settings.get('perchOnWindows');
}

function effectiveMultiMonitor() {
  return SELF_TEST || SNAPSHOT_PATH ? false : settings.get('multiMonitor');
}

function effectiveScreenMarks() {
  return SELF_TEST || SNAPSHOT_PATH ? false : settings.get('screenMarks');
}

function ownHandles() {
  const out = [];
  if (win && !win.isDestroyed()) out.push(windowHandle(win));
  if (propWin && !propWin.isDestroyed()) out.push(windowHandle(propWin));
  if (marksWin && !marksWin.isDestroyed()) out.push(windowHandle(marksWin));
  return out;
}

function desiredTickMs() {
  if (!win || win.isDestroyed() || SELF_TEST || drag || pet.busy || props.active || marks.active) return 1000 / TICK_HZ;
  return win.isVisible() ? 1000 / TICK_HZ : 1000 / HIDDEN_TICK_HZ;
}

function syncTickRate() {
  if (!lastTick) return;
  const ms = Math.round(desiredTickMs());
  if (ms === tickIntervalMs) return;
  clearInterval(tickTimer);
  tickIntervalMs = ms;
  tickTimer = setInterval(tick, tickIntervalMs);
}

function startTicking() {
  if (lastTick) {
    syncTickRate();
    return;
  }
  lastTick = performance.now();
  syncTickRate();
}

function homeX(wa) {
  return wa.x + wa.width - winSize.width / 2 - 80;
}

function dropY(wa) {
  return wa.y + Math.min(400, wa.height * 0.4);
}

// ---------- 窗口 ----------

function createWindow() {
  windowReady = false;
  lastBounds = '';
  lastStateKey = '';

  const w = new BrowserWindow({
    ...boundsFor(pet, winSize),
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false, // 窗口不在前台时动画也要继续跑（藏起来时由主进程主动暂停）
      autoplayPolicy: 'no-user-gesture-required', // 不用先点一下页面就能出声
    },
  });
  win = w;

  applyMouseIgnore(w);

  w.webContents.on('console-message', (event) => {
    if (event.level === 'error') logger?.error('[renderer]', event.message);
    if (SNAPSHOT_PATH || SELF_TEST || DEBUG || event.level === 'error') console.log('[renderer]', event.message);
  });
  w.webContents.on('render-process-gone', (_e, details) => {
    console.error('[renderer gone]', details.reason, details.exitCode, new Date().toISOString());
    logger?.error('render-process-gone', details);
    if (w !== win || quitting || details.reason === 'clean-exit' || SELF_TEST || SNAPSHOT_PATH) return;
    scheduleRecover();
  });

  w.loadURL('app://pet/src/renderer/index.html');
  w.once('ready-to-show', () => {
    if (w !== win) return;
    windowReady = true;
    applyVisibility();
    // 截图自检时不管全屏，免得截到一片空白；全屏检查全局只启一个定时器
    if (!SNAPSHOT_PATH && !fullscreenTimer) {
      fullscreenTimer = setInterval(checkFullscreen, FULLSCREEN_CHECK_MS);
    }
  });
  // 藏起来的猫不出声、暂停渲染并降频；重新显示时补齐位置与状态
  w.on('show', () => {
    if (w !== win) return;
    lastBounds = '';
    lastStateKey = '';
    syncWindowBounds(false);
    sendState(true);
    sendVolume();
    sendActive(true);
    syncTickRate();
  });
  w.on('hide', () => {
    if (w !== win) return;
    if (props.active) {
      props.clear();
      hidePropWindow();
    }
    if (marks.active) {
      marks.clear();
      hideMarksWindow();
    }
    sendVolume();
    sendActive(false);
    syncTickRate();
  });
  w.on('closed', () => {
    if (w === win) win = null;
  });
}

/** 轻量透明道具悬浮窗（懒创建，仅在扔小鱼干 / 蓝毛线球 / 可视逗猫棒期间显示） */
function ensurePropWindow() {
  if (propWin && !propWin.isDestroyed()) return propWin;
  propWinReady = false;
  lastPropBounds = '';
  lastPropDrawKey = '';
  const pw = new BrowserWindow({
    x: 0,
    y: 0,
    width: PROP_WIN_SIZE,
    height: PROP_WIN_SIZE,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    focusable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'prop-preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  pw.setIgnoreMouseEvents(true);
  pw.loadURL('app://pet/src/renderer/prop.html');
  pw.webContents.once('did-finish-load', () => {
    propWinReady = true;
    lastPropDrawKey = '';
  });
  pw.on('closed', () => {
    if (pw === propWin) {
      propWin = null;
      propWinReady = false;
    }
  });
  propWin = pw;
  return pw;
}

function hidePropWindow() {
  if (propWin && !propWin.isDestroyed() && propWin.isVisible()) {
    propWin.hide();
  }
  lastPropBounds = '';
  lastPropDrawKey = '';
}

function syncPropOverlay() {
  const snap = props.snapshot();
  if (!snap || !win || !win.isVisible()) {
    hidePropWindow();
    return;
  }
  const pw = ensurePropWindow();
  if (!propWinReady) return;
  const disp = displayFor(snap.x, snap.y);
  const b = {
    x: Math.round(snap.x - PROP_WIN_SIZE / 2),
    y: Math.round(snap.y - PROP_WIN_SIZE / 2),
    width: PROP_WIN_SIZE,
    height: PROP_WIN_SIZE,
  };
  const bKey = boundsKey(b, disp.scaleFactor);
  if (bKey !== lastPropBounds) {
    lastPropBounds = bKey;
    pw.setBounds(b);
  }
  const drawKey = `${snap.type}|${snap.angle}|${snap.fade}`;
  if (drawKey !== lastPropDrawKey) {
    lastPropDrawKey = drawKey;
    pw.webContents.send('prop:draw', snap);
  }
  if (!pw.isVisible()) pw.showInactive();
}

/** 轻量透明屏幕痕迹覆盖窗（懒创建、点击穿透、无痕迹隐藏零开销） */
function ensureMarksWindow() {
  if (marksWin && !marksWin.isDestroyed()) return marksWin;
  marksWinReady = false;
  lastMarksBounds = '';
  lastMarksDrawKey = '';
  const wa = screen.getPrimaryDisplay().workArea;
  const mw = new BrowserWindow({
    x: wa.x,
    y: wa.y,
    width: wa.width,
    height: wa.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    focusable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'marks-preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  mw.setIgnoreMouseEvents(true);
  mw.loadURL('app://pet/src/renderer/marks.html');
  mw.webContents.once('did-finish-load', () => {
    marksWinReady = true;
    lastMarksDrawKey = '';
  });
  mw.on('closed', () => {
    if (mw === marksWin) {
      marksWin = null;
      marksWinReady = false;
    }
  });
  marksWin = mw;
  return mw;
}

function hideMarksWindow() {
  if (marksWin && !marksWin.isDestroyed() && marksWin.isVisible()) {
    marksWin.hide();
  }
  lastMarksBounds = '';
  lastMarksDrawKey = '';
}

function syncMarksOverlay() {
  if (!effectiveScreenMarks() || !marks.active || !win || !win.isVisible()) {
    hideMarksWindow();
    return;
  }
  const anchor = marks.anchorPoint();
  if (!anchor) {
    hideMarksWindow();
    return;
  }
  const disp = screen.getDisplayNearestPoint({ x: Math.round(anchor.x), y: Math.round(anchor.y) });
  const wa = disp.workArea;
  const snap = marks.snapshotForBounds(wa);
  if (!snap) {
    hideMarksWindow();
    return;
  }
  const mw = ensureMarksWindow();
  if (!marksWinReady) return;
  const bKey = boundsKey(wa, disp.scaleFactor);
  if (bKey !== lastMarksBounds) {
    lastMarksBounds = bKey;
    mw.setResizable(true);
    mw.setBounds(wa);
    mw.setResizable(false);
    lastMarksDrawKey = '';
  }
  if (snap.key !== lastMarksDrawKey) {
    lastMarksDrawKey = snap.key;
    mw.webContents.send('marks:draw', snap);
  }
  if (!mw.isVisible()) mw.showInactive();
}

function clearScreenMarks() {
  marks.clear();
  hideMarksWindow();
}

function scheduleRecover() {
  clearTimeout(recoverTimer);
  recoverTimer = null;
  drag = null;
  windowReady = false;
  lastBounds = '';
  lastStateKey = '';
  if (win && !win.isDestroyed()) win.destroy();
  win = null;

  const plan = crashGuard.recordCrash();
  if (!plan.recover) {
    logger?.error('渲染进程短时间内多次崩溃，已暂停自动恢复；可点击托盘“叫它回来”手动重启', plan);
    refreshTray();
    return;
  }
  logger?.warn(`将在 ${plan.delayMs}ms 后自动重建窗口（第 ${plan.attempt} 次尝试）`);
  recoverTimer = setTimeout(() => {
    recoverTimer = null;
    if (!quitting && !win) createWindow();
  }, plan.delayMs);
}

function applyMouseIgnore(target = win) {
  if (!target || target.isDestroyed()) return;
  if (SELF_TEST) {
    // 自测时连移动也不转发：只认自测注入的鼠标事件，你真实的鼠标在旁边晃不会被当成摸头
    target.setIgnoreMouseEvents(true, { forward: false });
    return;
  }
  if (effectiveClickThrough()) {
    target.setIgnoreMouseEvents(true);
  } else {
    // 默认整个窗口都“点不到”，鼠标移动仍转发给页面，页面发现鼠标停在猫身上时再关掉穿透
    target.setIgnoreMouseEvents(true, { forward: true });
  }
}

function displayFor(x, y) {
  return screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y - 60) });
}

/** 猫所在显示器的活动区（开启多屏漫游时相邻屏幕内侧开放） */
function areaFor(x, y) {
  return roamArea(screen.getAllDisplays(), x, y, { allowCross: effectiveMultiMonitor() });
}

/** 扫描当前屏幕上可供落脚的可见程序窗口顶边；停靠在某窗口上时按 60Hz 单窗快跟 */
function refreshPlatforms(now, area) {
  if (!effectivePerchOnWindows()) {
    platforms = [];
    if (pet?.perched) pet.leavePerch();
    return platforms;
  }
  if (now - lastPlatformScanAt >= PLATFORM_SCAN_MS) {
    lastPlatformScanAt = now;
    visibleWindows = listVisibleWindows(screen, ownHandles());
    hwndMap.clear();
    for (const w of visibleWindows) hwndMap.set(w.id, w.hwnd);
    platforms = extractPlatforms(visibleWindows, area, {
      minWidth: Math.max(170, pet.edgeMargin * 2 + 16),
      headroom: Math.round(catHeight * 0.65),
    });
  } else if (pet?.perched) {
    // 60Hz 追踪用户拖动中的停靠窗口，猫咪丝滑跟着窗口移动
    const idx = platforms.findIndex((p) => p.id === pet.perchId);
    const rawHwnd = hwndMap.get(pet.perchId);
    if (idx >= 0 && rawHwnd) {
      const r = queryWindowRect(screen, pet.perchId, rawHwnd);
      const minHead = area.top + Math.round(catHeight * 0.65);
      if (r && r.y >= minHead && r.y <= area.bottom - 36 && r.width >= 160) {
        const prev = platforms[idx];
        const left = Math.max(r.x, area.left);
        const right = Math.min(r.x + r.width, area.right);
        if (right - left >= Math.max(150, pet.edgeMargin * 1.5)) {
          platforms[idx] = { ...prev, left, right, top: r.y, width: right - left };
        } else {
          platforms.splice(idx, 1);
        }
      } else {
        platforms.splice(idx, 1);
      }
    }
  }
  return platforms;
}

function syncWindowBounds(sizeChanged = false) {
  if (!win || win.isDestroyed() || !pet) return;
  const display = displayFor(pet.x, pet.y);
  const bounds = boundsFor(pet, winSize);
  const key = boundsKey(bounds, display.scaleFactor);
  if (!sizeChanged && key === lastBounds) return;
  lastBounds = key;
  if (sizeChanged) {
    win.setResizable(true);
    win.setBounds(bounds);
    win.setResizable(false);
  } else {
    win.setBounds(bounds);
  }
}

function onDisplayChanged() {
  if (!pet) return;
  lastBounds = '';
  lastMarksBounds = '';
  lastPlatformScanAt = 0;
  const area = areaFor(pet.x, pet.y);
  if (pet.mode !== 'peek') {
    if (!area.openLeft && pet.x < area.left + pet.edgeMargin) pet.x = area.left + pet.edgeMargin;
    if (!area.openRight && pet.x > area.right - pet.edgeMargin) pet.x = area.right - pet.edgeMargin;
  }
  if (pet.y > area.bottom) pet.y = area.bottom;
  if (win && !win.isDestroyed() && win.isVisible()) syncWindowBounds(false);
}

// ---------- 每帧 ----------

function tick() {
  const now = performance.now();
  const rawDt = (now - lastTick) / 1000;
  lastTick = now;
  if (!win || win.isDestroyed()) return;

  const visible = win.isVisible();
  // 隐藏且无物理运动时进入低功耗 tick：只慢速推进大脑需求，不轮询鼠标、不设窗口边界、不发渲染消息
  if (!visible && !SELF_TEST && !drag && !pet.busy) {
    const dt = Math.min(rawDt, 1);
    const area = areaFor(pet.x, pet.y);
    if (brain) brain.update(dt * BRAIN_SPEED, pet, brainEnv(now, area, false, []));
    pet.update(dt, area, []);
    pet.takeEvents();
    if (brain) {
      for (const e of brain.takeEvents()) {
        for (const fn of brainWatchers) fn(e);
      }
    }
    syncTickRate();
    return;
  }

  const dt = Math.min(rawDt, 0.05);
  if (drag) followCursor(now);
  const area = areaFor(pet.x, pet.y);
  const curPlatforms = refreshPlatforms(now, area);
  const cursor = fakeCursor ? fakeCursor() : screen.getCursorScreenPoint();

  // 更新实体道具物理并同步道具悬浮窗
  if (props.active) {
    const pArea = areaFor(props.prop.x, props.prop.y);
    props.update(dt, pArea, cursor);
    props.takeEvents();
    // 逗猫棒提前结束追逐时同步收起可视化逗猫棒
    if (props.prop?.type === 'wand' && brain && brain.current?.name !== 'chase' && brain.reaction?.name !== 'chase') {
      if (brain.clock >= brain.playUntil) props.clear();
    }
  }
  syncPropOverlay();

  if (marks.active && effectiveScreenMarks()) {
    marks.update(dt, cursor);
    for (const me of marks.takeEvents()) {
      if (DEBUG && me.type === 'mark-wiped') console.log(`[marks] wiped ${me.markType}`);
    }
  }
  syncMarksOverlay();

  if (brain) brain.update(dt * BRAIN_SPEED, pet, brainEnv(now, area, true, curPlatforms, cursor));
  pet.update(dt, area, curPlatforms);

  const bounds = boundsFor(pet, winSize);
  const key = boundsKey(bounds, area.scaleFactor);
  if (key !== lastBounds) {
    lastBounds = key;
    win.setBounds(bounds);
  }

  sendState();
  for (const e of pet.takeEvents()) {
    if (DEBUG) console.log(`[pet] event ${JSON.stringify(e)}`);
    if (e.type === 'land') {
      win.webContents.send('pet:fx', { type: 'land', speed: e.speed });
      brain?.onLand(e.speed);
      if (pendingGreeting && brain) {
        const g = pendingGreeting;
        pendingGreeting = null;
        brain.greet(g);
      }
    }
    if (e.type === 'perch') memory?.record('perch');
    if (e.type === 'climb-step') {
      if (effectiveScreenMarks()) {
        marks.addPawprint(e.x, e.y, { scale: pet.scale, side: e.side, angle: e.side * 0.18 });
        ensureMarksWindow();
      }
      win.webContents.send('pet:fx', { type: 'sound', name: 'tap', gain: 0.28 });
    }
    if (e.type === 'slide-mark' && effectiveScreenMarks()) {
      marks.addSlide(e.x, e.y, { scale: pet.scale });
      ensureMarksWindow();
    }
  }
  if (brain) {
    for (const e of brain.takeEvents()) {
      if (e.type === 'fx') win.webContents.send('pet:fx', { type: e.fx });
      if (e.type === 'sound') win.webContents.send('pet:fx', { type: 'sound', name: e.name });
      if (e.type === 'screen-mark' && effectiveScreenMarks()) {
        if (e.kind === 'scratch') marks.addScratch(e.x, e.y, { scale: e.scale ?? pet.scale, angle: e.angle, side: e.side, big: e.big });
        else if (e.kind === 'pawprint') marks.addPawprint(e.x, e.y, { scale: e.scale ?? pet.scale, angle: e.angle, side: e.side, small: e.small });
        else if (e.kind === 'fog') marks.addFog(e.x, e.y, { scale: e.scale ?? pet.scale });
        else if (e.kind === 'ripple') marks.addRipple(e.x, e.y, { scale: e.scale ?? pet.scale });
        ensureMarksWindow();
      }
      if (e.type === 'calm') marks.speedUpFade('scratch', 2.4);
      if (e.type === 'eat-fish') props.consumeFish();
      if (e.type === 'bat-yarn') {
        props.batYarn(e.dir);
        memory?.record('catch');
      }
      // 同步互动记忆统计
      if (e.type === 'behavior') {
        if (e.name === 'eat') memory?.record('feed');
        else if (e.name === 'petted' || e.name === 'squish') memory?.record('pet');
        else if (e.name === 'chase' || e.name === 'yarnPlay') memory?.record('play');
        else if (e.name === 'dizzy') memory?.record('angered');
        else if (['screenClimb', 'screenRub', 'screenScratch', 'screenPeek', 'screenTap', 'screenPress', 'screenKnead'].includes(e.name)) {
          memory?.record('screen-play');
        }
      } else if (e.type === 'catch') {
        memory?.record('catch');
      } else if (e.type === 'rub-rewarded') {
        memory?.record('rub-reward');
      } else if (e.type === 'knead-rewarded') {
        memory?.record('knead-reward');
      } else if (e.type === 'peek-found') {
        memory?.record('peek-found');
      } else if (e.type === 'grumpy') {
        memory?.record('angered');
      }
      for (const fn of brainWatchers) fn(e);
      if (!DEBUG) continue;
      // 用英文缩写：终端重定向到文件时中文容易乱码。E=精力 B=无聊 M=心情
      const n = brain.needs;
      const needs = `E=${n.energy.toFixed(0)} B=${n.boredom.toFixed(0)} M=${n.mood.toFixed(0)}`;
      const what = e.name ?? e.fx ?? '';
      console.log(`[brain] ${e.type} ${what}${e.duration ? ` ${e.duration}s` : ''}  ${needs}`);
    }
  }
  syncTickRate();
}

/** 大脑需要知道的外部情况。系统空闲时间每秒查一次就够了 */
function brainEnv(now, area, readCursor = true, curPlatforms = [], cursorOverride = null) {
  if (now - idleCheckedAt > 1000) {
    idleCheckedAt = now;
    userIdleSec = powerMonitor.getSystemIdleTime();
  }
  // 自测往页面里注入的鼠标事件不算系统输入；不管真实的你离开多久，自测时都当你在电脑前
  const idle = SELF_TEST ? 0 : userIdleSec;
  let cursor = null;
  if (readCursor) cursor = cursorOverride ?? (fakeCursor ? fakeCursor() : screen.getCursorScreenPoint());
  return {
    area,
    platforms: curPlatforms,
    prop: props.prop,
    userIdleSec: idle,
    hour: new Date().getHours(),
    locked: locked && !SELF_TEST,
    cursor,
  };
}

/** 即将执行的下一个动作对应的动画名，供渲染端提前预热缓存 */
function nextClipHint() {
  if (!brain) return null;
  const upcoming = brain.planned?.name ?? brain.queue[0];
  if (!upcoming) return null;
  const def = BEHAVIORS[upcoming];
  if (!def) return null;
  return def.clip ?? def.pose ?? (def.walk ? 'walk' : null);
}

/** 计算鼠标相对猫的视线引导方向（-1~1，量化到 0.1 档，远离或睡觉时为 0） */
function cursorLook() {
  if (!pet || !brain || brain.sleeping || brain.grumpy || pet.mode === 'dragged' || SELF_TEST || effectiveClickThrough()) {
    return { lx: 0, ly: 0 };
  }
  const c = fakeCursor ? fakeCursor() : screen.getCursorScreenPoint();
  if (!c) return { lx: 0, ly: 0 };
  const dx = c.x - pet.x;
  const dy = c.y - (pet.y - catHeight * 0.55);
  if (Math.hypot(dx, dy) > 380) return { lx: 0, ly: 0 };
  return {
    lx: Math.round(clamp(dx / 220, -1, 1) * 10) / 10,
    ly: Math.round(clamp(dy / 220, -1, 1) * 10) / 10,
  };
}

function sendState(force = false) {
  if (!win || win.isDestroyed()) return;
  // speed：走路、跑步或正在攀爬的速度，原地转身或爬到顶悬停时为 0，页面据此调整动画快慢
  const speed = pet.mode === 'walk' && !pet.turning ? pet.walkSpeed : pet.climbing ? pet.climbSpeed : 0;
  const wall = pet.climbWall ?? pet.peekWall ?? null;
  const next = nextClipHint();
  const struggling = Boolean(brain?.struggling);
  const { lx, ly } = cursorLook();
  // grumpy：还在生气，页面据此时不时冒个 💢；lx/ly：鼠标在附近时的微倾视线方向
  const state = {
    pose: pet.pose,
    facing: pet.facing,
    seq: pet.actSeq,
    speed,
    wall,
    grumpy: Boolean(brain?.grumpy),
    struggling,
    lx,
    ly,
    next,
  };
  const key = `${state.pose}|${state.facing}|${state.seq}|${speed}|${wall ?? ''}|${state.grumpy}|${struggling}|${lx}|${ly}|${next ?? ''}`;
  if (!force && key === lastStateKey) return;
  lastStateKey = key;
  win.webContents.send('pet:state', state);
  if (DEBUG) console.log(`[pet] ${pet.mode} pose=${state.pose} facing=${state.facing} x=${Math.round(pet.x)} y=${Math.round(pet.y)}`);
}

function sendConfig() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('pet:config', {
    catHeight,
    opacity: effectiveOpacity(),
    clickThrough: effectiveClickThrough(),
  });
}

function sendActive(active) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('pet:active', Boolean(active));
}

// ---------- 拖动与扔出 ----------
// 由主进程按帧读取鼠标的屏幕坐标来移动窗口，不依赖页面事件的坐标，
// 所以不会抖，也不怕鼠标甩得太快跑出窗口。

function dragStart() {
  if (!pet || drag || effectiveClickThrough()) return;
  const c = screen.getCursorScreenPoint();
  drag = { offsetX: c.x - pet.x, offsetY: c.y - pet.y, samples: [] };
  pet.startDrag();
  syncTickRate();
}

function followCursor(now) {
  const c = screen.getCursorScreenPoint();
  let loX;
  let hiX;
  let loY;
  let hiY;
  if (effectiveMultiMonitor()) {
    const u = unionBounds(screen.getAllDisplays());
    loX = u.left;
    hiX = u.right;
    loY = u.top + 60;
    hiY = u.bottom + 40;
  } else {
    const b = screen.getDisplayNearestPoint(c).bounds;
    loX = b.x;
    hiX = b.x + b.width;
    loY = b.y + 60;
    hiY = b.y + b.height + 40;
  }
  const x = clamp(c.x - drag.offsetX, loX, hiX);
  const y = clamp(c.y - drag.offsetY, loY, hiY);
  pet.dragTo(x, y);
  drag.samples.push({ t: now, x: c.x, y: c.y });
  while (drag.samples.length > 2 && now - drag.samples[0].t > THROW_WINDOW_MS) drag.samples.shift();
}

function dragEnd() {
  if (!drag) return;
  const s = drag.samples;
  let vx = 0;
  let vy = 0;
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    const span = (last.t - first.t) / 1000;
    if (span > 0.02) {
      vx = (last.x - first.x) / span;
      vy = (last.y - first.y) / span;
    }
  }
  drag = null;
  // 拎到屏幕左/右外边缘半空轻轻松手时，顺势一爪扣住屏幕边往上爬！
  const cling = pet.tryEdgeCling(areaFor(pet.x, pet.y), vx, vy);
  if (cling) {
    brain?.onEdgeCling(cling.wall);
    syncTickRate();
    return;
  }
  pet.endDrag(vx, vy);
}

// ---------- 道具触发 ----------

function triggerThrowFish() {
  if (!brain || !pet) return;
  if (!brain.command('throw-fish')) return;
  const area = areaFor(pet.x, pet.y);
  // 往离猫较宽敞的一侧抛出一块香脆小鱼干
  const spaceLeft = pet.x - area.left;
  const spaceRight = area.right - pet.x;
  const dir = spaceRight >= spaceLeft ? 1 : -1;
  const dist = Math.min(340, Math.max(180, (dir > 0 ? spaceRight : spaceLeft) * 0.55));
  const dropX = clamp(pet.x + dir * dist, area.left + 80, area.right - 80);
  props.spawnFish(dropX, area.bottom - 240, dir * 55, -160);
  ensurePropWindow();
  syncTickRate();
}

function triggerYarnBall() {
  if (!brain || !pet) return;
  if (!brain.command('yarn')) return;
  const area = areaFor(pet.x, pet.y);
  const dir = area.right - pet.x >= pet.x - area.left ? 1 : -1;
  const spawnX = clamp(pet.x + dir * 130, area.left + 60, area.right - 60);
  props.spawnYarn(spawnX, area.bottom - 180, dir * 280, -220, 20);
  ensurePropWindow();
  syncTickRate();
}

function triggerFeatherWand() {
  if (!brain || !pet) return;
  if (!brain.command('play')) return;
  const cursor = fakeCursor ? fakeCursor() : screen.getCursorScreenPoint();
  props.spawnWand(cursor, 15);
  ensurePropWindow();
  syncTickRate();
}

// ---------- 菜单与托盘 ----------

function callBack() {
  // 叫回来：如果窗口因连续崩溃停掉了，顺便清零计数重新建出来；再从主屏右侧上方掉下来
  hiddenByUser = false;
  fullscreenOverride = fullscreenNow;
  if (!win || win.isDestroyed()) {
    clearTimeout(recoverTimer);
    recoverTimer = null;
    crashGuard.reset();
    createWindow();
    refreshTray();
  } else {
    applyVisibility();
  }
  if (drag) return;
  const wa = screen.getPrimaryDisplay().workArea;
  pet.teleport(homeX(wa), dropY(wa));
  syncTickRate();
}

function applyScale(scale) {
  settings.set('scale', scale);
  const eff = effectiveScale();
  catHeight = catHeightFor(eff);
  winSize = windowSize(CLIPS, catHeight);
  pet.setScale(eff);
  const area = areaFor(pet.x, pet.y);
  if (!area.openLeft && pet.x < area.left + pet.edgeMargin) pet.x = area.left + pet.edgeMargin;
  if (!area.openRight && pet.x > area.right - pet.edgeMargin) pet.x = area.right - pet.edgeMargin;
  syncWindowBounds(true);
  sendConfig();
  refreshTray();
}

function applyOpacity(opacity) {
  settings.set('opacity', opacity);
  sendConfig();
  refreshTray();
}

function applyClickThrough(on) {
  settings.set('clickThrough', on);
  if (effectiveClickThrough() && drag) dragEnd();
  applyMouseIgnore();
  sendConfig();
  refreshTray();
}

function profileMenu() {
  if (!memory) return null;
  const info = memory.summary(brain?.needs);
  const e = Math.round(info.needs?.energy ?? 0);
  const m = Math.round(info.needs?.mood ?? 0);
  return {
    label: `哈基米小档案（${info.personality.label}）`,
    submenu: [
      { label: `相伴第 ${info.days} 天 · 亲密度 ${info.stars} (${info.affection})`, enabled: false },
      { label: `当前状态：精力 ${e} · 心情 ${m}`, enabled: false },
      { type: 'separator' },
      { label: `摸头 ${info.stats.pets} 次 · 投喂 ${info.stats.feeds} 次 · 逗玩 ${info.stats.plays} 次`, enabled: false },
      { label: `扑中/拍球 ${info.stats.catches} 次 · 爬窗口 ${info.stats.perches} 次 · 屏幕互动 ${info.stats.screenPlays ?? 0} 次`, enabled: false },
      { type: 'separator' },
      {
        label: '清空互动档案',
        click: () => {
          memory.reset();
          refreshTray();
        },
      },
    ],
  };
}

function screenInteractMenu() {
  const cmd = (name) => () => {
    if (!brain) return;
    brain.command(name);
    syncTickRate();
  };
  return {
    label: '屏幕互动',
    submenu: [
      { label: '爬屏幕（扣住往上爬）', click: cmd('climb') },
      { label: '贴屏蹭蹭（求撸撒娇）', click: cmd('rub') },
      { label: '怒挠屏幕（划出爪痕）', click: cmd('scratch') },
      { label: '屏边偷看（捉迷藏）', click: cmd('peek') },
      { label: '敲屏幕玻璃（求关注）', click: cmd('tap') },
      { label: '扁脸贴玻璃（发呆卖萌）', click: cmd('press') },
      { label: '隔屏踩奶（呼噜治愈）', click: cmd('knead') },
      { type: 'separator' },
      { label: '擦干净屏幕痕迹', click: clearScreenMarks },
    ],
  };
}

function petMenu() {
  const cmd = (name) => () => brain && brain.command(name);
  const sleeping = brain ? brain.sleeping : false;
  const profile = profileMenu();
  const items = [
    { label: '喂小鱼干', click: cmd('feed') },
    { label: '扔小鱼干（跑去捡着吃）', click: triggerThrowFish },
    { label: '抛蓝毛线球（玩 20 秒）', click: triggerYarnBall },
    { label: '羽毛逗猫棒（追鼠标 15 秒）', click: triggerFeatherWand },
    screenInteractMenu(),
    sleeping ? { label: '叫醒它', click: cmd('wake') } : { label: '让它睡觉', click: cmd('sleep') },
    { type: 'separator' },
  ];
  if (profile) items.push(profile);
  items.push(
    settingsMenu(),
    { label: '藏起来', click: () => setHiddenByUser(true) },
    { type: 'separator' },
    { label: '退出哈基米', click: () => app.quit() }
  );
  return Menu.buildFromTemplate(items);
}

/** “设置”子菜单：声音、大小、透明度、窗口顶边停靠、多屏漫游、鼠标穿透、开机自启、全屏时躲起来 */
function settingsMenu() {
  return {
    label: '设置',
    submenu: [
      soundMenu(),
      scaleMenu(),
      opacityMenu(),
      { type: 'separator' },
      {
        label: '可以跳到程序窗口顶边上',
        type: 'checkbox',
        checked: settings.get('perchOnWindows'),
        click: (item) => {
          settings.set('perchOnWindows', item.checked);
          if (!item.checked && pet?.perched) pet.leavePerch();
          lastPlatformScanAt = 0;
          refreshTray();
        },
      },
      {
        label: '多显示器自由漫游',
        type: 'checkbox',
        checked: settings.get('multiMonitor'),
        click: (item) => {
          settings.set('multiMonitor', item.checked);
          refreshTray();
        },
      },
      {
        label: '屏幕互动留痕（爪痕 / 肉垫 / 雾气）',
        type: 'checkbox',
        checked: settings.get('screenMarks'),
        click: (item) => {
          settings.set('screenMarks', item.checked);
          if (!item.checked) clearScreenMarks();
          refreshTray();
        },
      },
      {
        label: '鼠标穿透（不响应点击，从托盘恢复）',
        type: 'checkbox',
        checked: settings.get('clickThrough'),
        click: (item) => applyClickThrough(item.checked),
      },
      { type: 'separator' },
      {
        label: '开机时自动启动',
        type: 'checkbox',
        checked: autostartEnabled(),
        click: (item) => {
          setAutostart(item.checked);
          refreshTray();
        },
      },
      {
        label: '有程序全屏时躲起来（玩游戏、看视频、放幻灯片）',
        type: 'checkbox',
        checked: settings.get('hideInFullscreen'),
        click: (item) => {
          settings.set('hideInFullscreen', item.checked);
          applyVisibility();
          refreshTray();
        },
      },
    ],
  };
}

/** “声音”子菜单：正常 / 小声 / 关 */
function soundMenu() {
  const item = (label, value) => ({
    label,
    type: 'radio',
    checked: settings.get('sound') === value,
    click: () => {
      settings.set('sound', value);
      sendVolume();
      refreshTray(); // 两个菜单里的勾要一致
    },
  });
  return { label: '声音', submenu: [item('正常', 'normal'), item('小声', 'quiet'), item('关', 'off')] };
}

/** “大小”子菜单：75% / 100% / 125% / 150% */
function scaleMenu() {
  const item = (label, value) => ({
    label,
    type: 'radio',
    checked: settings.get('scale') === value,
    click: () => applyScale(value),
  });
  return {
    label: '大小',
    submenu: [item('小（75%）', 0.75), item('标准（100%）', 1), item('大（125%）', 1.25), item('特大（150%）', 1.5)],
  };
}

/** “透明度”子菜单：100% / 80% / 50% */
function opacityMenu() {
  const item = (label, value) => ({
    label,
    type: 'radio',
    checked: settings.get('opacity') === value,
    click: () => applyOpacity(value),
  });
  return {
    label: '透明度',
    submenu: [item('清晰（100%）', 1), item('柔和（80%）', 0.8), item('半透明（50%）', 0.5)],
  };
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icons', 'tray.png'));
  tray = new Tray(icon);
  refreshTray();
  tray.on('click', toggleVisible);
}

function refreshTray() {
  if (!tray) return;
  let tip = '哈基米';
  if (crashGuard.halted) tip = '哈基米（画面异常，点“叫它回来”可重启）';
  else if (settings && effectiveClickThrough()) tip = '哈基米（鼠标穿透中）';
  tray.setToolTip(tip);
  const items = [
    { label: '显示 / 藏起来', click: toggleVisible },
    { label: '叫它回来', click: callBack },
    {
      label: '鼠标穿透（专注模式）',
      type: 'checkbox',
      checked: settings.get('clickThrough'),
      click: (item) => applyClickThrough(item.checked),
    },
    { type: 'separator' },
    { label: '扔小鱼干', click: triggerThrowFish },
    { label: '抛蓝毛线球', click: triggerYarnBall },
    { label: '羽毛逗猫棒', click: triggerFeatherWand },
    screenInteractMenu(),
    { type: 'separator' },
  ];
  const profile = profileMenu();
  if (profile) items.push(profile);
  items.push(settingsMenu(), { type: 'separator' }, { label: '退出哈基米', click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

/** 页面的音量：菜单里选的那档；藏起来、自测、截图时为 0 */
function sendVolume() {
  if (!win || win.isDestroyed()) return;
  const volume = SILENT || !win.isVisible() ? 0 : SOUND_LEVELS[settings.get('sound')];
  win.webContents.send('pet:volume', { volume, log: SELF_TEST || DEBUG });
}

function toggleVisible() {
  if (!win || win.isDestroyed()) {
    callBack();
    return;
  }
  if (win.isVisible()) setHiddenByUser(true);
  else {
    fullscreenOverride = fullscreenNow; // 全屏时你特意叫它出来，就别再自动躲了
    setHiddenByUser(false);
  }
}

function setHiddenByUser(hidden) {
  hiddenByUser = hidden;
  applyVisibility();
}

function applyVisibility() {
  if (!win || win.isDestroyed() || !windowReady) return;
  const autoHide = fullscreenNow && !fullscreenOverride && (SELF_TEST || settings.get('hideInFullscreen'));
  const hide = hiddenByUser || autoHide;
  if (hide === !win.isVisible()) return;
  if (DEBUG || SELF_TEST) console.log(`[window] ${hide ? '藏起来' : '显示'}（${hiddenByUser ? '你藏的' : autoHide ? '有程序全屏' : '恢复'}）`);
  if (hide) win.hide();
  else win.showInactive();
}

// ---------- 全屏时躲起来 ----------

/** 每秒看一次：猫所在的屏幕上有没有程序全屏（支持副屏失焦全屏检测） */
function checkFullscreen() {
  if (!win || win.isDestroyed() || drag) return;
  const catDisplay = displayFor(pet.x, pet.y).id;
  // 自测时只看自测自己开的全屏窗口：你正在用的程序（比如全屏看图）不算，免得干扰别的检查
  const none = { fullscreen: false, displayId: null, reason: 'none' };
  let r;
  if (!SELF_TEST) {
    const own = ownHandles();
    const wins = visibleWindows.length ? visibleWindows : listVisibleWindows(screen, own);
    r = detectFullscreen(screen, own, null, { displayId: catDisplay, windows: wins });
  } else {
    r = fullscreenProbe ? detectFullscreen(screen, [], fullscreenProbe) : none;
  }
  const now = r.fullscreen && (r.displayId === null || r.displayId === catDisplay);
  if (now === fullscreenNow) return;
  fullscreenNow = now;
  if (!now) fullscreenOverride = false;
  if (DEBUG || SELF_TEST) console.log(`[fullscreen] ${now ? '有程序全屏' : '没有全屏了'}（${r.reason}）`);
  applyVisibility();
}

// ---------- 开机自启 ----------
// 打包后登记 exe 本身；开发时登记 electron.exe 加项目目录。两种用同一个名字，后登记的覆盖先登记的。

function loginItemOptions() {
  const opts = { path: process.execPath, name: LOGIN_ITEM_NAME };
  if (!app.isPackaged) opts.args = [app.getAppPath()];
  return opts;
}

function autostartEnabled() {
  try {
    return app.getLoginItemSettings(loginItemOptions()).openAtLogin;
  } catch {
    return false;
  }
}

function setAutostart(on) {
  app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: on });
}

// ---------- 与页面通信 ----------

function registerIpc() {
  ipcMain.on('pet:set-ignore-mouse', (_e, ignore) => {
    if (!win || win.isDestroyed() || SELF_TEST || effectiveClickThrough()) return;
    if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  });
  ipcMain.on('pet:drag-start', dragStart);
  ipcMain.on('pet:drag-end', dragEnd);
  ipcMain.on('pet:click', () => {
    memory?.record('click');
    brain && brain.onClick();
  });
  ipcMain.on('pet:stroke', () => brain && brain.onStroke());
  ipcMain.on('pet:squish-start', () => brain && brain.onSquishStart());
  ipcMain.on('pet:squish-end', () => brain && brain.onSquishEnd());
  ipcMain.on('pet:wheel', () => brain && brain.onWheel());
  ipcMain.on('pet:context-menu', () => {
    if (win && !win.isDestroyed() && !effectiveClickThrough()) petMenu().popup({ window: win });
  });
  ipcMain.on('pet:ready', onRendererReady);
}

let selfTestStarted = false;

function onRendererReady() {
  sendConfig();
  sendState(true); // 页面刚加载好（或重新加载），补发当前状态
  sendVolume();
  sendActive(win && !win.isDestroyed() ? win.isVisible() : false);
  startTicking();
  if (SELF_TEST && !selfTestStarted) {
    selfTestStarted = true;
    runSelfTest({
      win,
      pet,
      brain,
      areaFor,
      watch: (fn) => brainWatchers.push(fn),
      setFakeCursor: (fn) => (fakeCursor = fn),
      setFullscreenProbe: (handle) => (fullscreenProbe = handle),
    })
      .then((ok) => app.exit(ok ? 0 : 1))
      .catch((err) => {
        console.error('[self-test] 出错', err);
        app.exit(2);
      });
  }
  if (!SNAPSHOT_PATH) return;

  // 自检模式：可以用 --snapshot-pose=walk --snapshot-facing=1 指定姿势，
  // 截下窗口画面、打印窗口位置，然后退出。
  if (args['snapshot-pose']) {
    const pose = args['snapshot-pose'];
    const facing = Number(args['snapshot-facing'] || (pose === 'peek' ? 1 : -1));
    const speed = pose === 'climb' ? 56 : 0;
    win.webContents.send('pet:state', { pose, facing, speed });
  }
  if (args['snapshot-fx']) {
    // 比如 --snapshot-fx=hearts，稍等一下再放，好让截图时特效正飘在半空
    setTimeout(() => win.webContents.send('pet:fx', { type: args['snapshot-fx'] }), 300);
  }
  setTimeout(async () => {
    const wa = displayFor(pet.x, pet.y);
    console.log('[snapshot] window bounds', JSON.stringify(win.getBounds()));
    console.log('[snapshot] work area   ', JSON.stringify(wa.workArea), 'scale', wa.scaleFactor);
    console.log('[snapshot] pet', JSON.stringify({ x: pet.x, y: pet.y, mode: pet.mode }));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(SNAPSHOT_PATH, image.toPNG());
    console.log('[snapshot] saved', SNAPSHOT_PATH);
    app.quit();
  }, Number(args['snapshot-delay'] || 800));
}

// 托盘常驻程序：只有主动退出、自测或截图模式结束时，所有窗口关闭才退出（崩溃自动恢复期间不退出）
app.on('window-all-closed', () => {
  if (quitting || SELF_TEST || SNAPSHOT_PATH) app.quit();
});

// ---------- 小工具 ----------

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const m = /^--([\w-]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] === undefined ? true : m[2];
  }
  return out;
}
