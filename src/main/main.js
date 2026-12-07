// 主进程：透明置顶的小窗口、每帧驱动猫的大脑和身体、托盘、右键菜单。
// 猫怎么画、鼠标有没有点在猫身上，在渲染进程（src/renderer）里判断。

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, protocol, net, nativeImage, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Pet } = require('./pet');
const { Brain } = require('./brain');
const { Settings } = require('./settings');
const { detectFullscreen, windowHandle } = require('./fullscreen');
const { runSelfTest } = require('./selftest');

const ROOT = path.resolve(__dirname, '..', '..');
const CAT_HEIGHT = 150; // 坐姿正视图在屏幕上的高度，与 src/renderer/renderer.js 一致
const CLIPS = loadClipMeta(); // 已导入的逐帧动画（assets/clips/clips.json）
// 窗口大小：单张图的姿势 220×230 就够；逐帧动画里伸懒腰、吓一跳会伸得更远、跳得更高，按动画放大
const { WIN_W, WIN_H } = windowSize(CLIPS);
const TICK_HZ = 60;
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
let tray = null;
let pet = null;
let brain = null;
let settings = null;
let drag = null; // { offsetX, offsetY, samples: [{t, x, y}] }
let lastTick = 0;
let lastBounds = '';
let lastStateKey = '';
let locked = false; // 锁屏或休眠中
let userIdleSec = 0;
let idleCheckedAt = 0;
let fakeCursor = null; // 自测时用模拟的鼠标位置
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
  app.whenReady().then(start);
}

function start() {
  protocol.handle('app', (request) => {
    const { pathname } = new URL(request.url);
    const filePath = path.normalize(path.join(ROOT, decodeURIComponent(pathname)));
    if (!SERVED_DIRS.some((dir) => filePath.startsWith(dir))) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });

  settings = new Settings(path.join(app.getPath('userData'), 'settings.json'));
  const wa = screen.getPrimaryDisplay().workArea;
  pet = new Pet(homeX(wa), wa.y + wa.height);
  if (SNAPSHOT_PATH) {
    brain = null; // 自检时让猫保持不动
  } else {
    brain = new Brain({ durations: clipDurations(CLIPS), loops: clipLoops(CLIPS) });
    if (!SELF_TEST) pet.teleport(homeX(wa), dropY(wa)); // 登场：从屏幕上方掉到任务栏上
  }

  // 锁屏、休眠时算主人离开
  powerMonitor.on('lock-screen', () => (locked = true));
  powerMonitor.on('unlock-screen', () => (locked = false));
  powerMonitor.on('suspend', () => (locked = true));
  powerMonitor.on('resume', () => (locked = false));

  createWindow();
  createTray();
  registerIpc();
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

/** 窗口要装得下每个动画伸得最远的一帧（左右都要，因为会镜像），头顶再留些地方给特效 */
function windowSize(clips) {
  let side = 110 - 8;
  let top = 230 - 12;
  for (const c of Object.values(clips)) {
    const s = CAT_HEIGHT / c.unit;
    side = Math.max(side, c.anchorX * s, (c.cellW - c.anchorX) * s);
    top = Math.max(top, c.anchorY * s);
  }
  return { WIN_W: 2 * Math.ceil(side + 8), WIN_H: Math.ceil(top + 12) };
}

function startTicking() {
  if (lastTick) return;
  lastTick = performance.now();
  setInterval(tick, 1000 / TICK_HZ);
}

function homeX(wa) {
  return wa.x + wa.width - WIN_W / 2 - 80;
}

function dropY(wa) {
  return wa.y + Math.min(400, wa.height * 0.4);
}

// ---------- 窗口 ----------

function createWindow() {
  win = new BrowserWindow({
    ...boundsFor(pet),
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
      backgroundThrottling: false, // 窗口不在前台时动画也要继续跑
      autoplayPolicy: 'no-user-gesture-required', // 不用先点一下页面就能出声
    },
  });

  // 默认整个窗口都“点不到”，鼠标移动仍转发给页面，
  // 页面发现鼠标停在猫身上时再关掉穿透。
  // 自测时连移动也不转发：只认自测注入的鼠标事件，你真实的鼠标在旁边晃不会被当成摸头
  win.setIgnoreMouseEvents(true, { forward: !SELF_TEST });

  win.webContents.on('console-message', (event) => {
    if (SNAPSHOT_PATH || SELF_TEST || DEBUG || event.level === 'error') console.log('[renderer]', event.message);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error('[renderer gone]', details.reason, details.exitCode, new Date().toISOString());
  });

  win.loadURL('app://pet/src/renderer/index.html');
  win.once('ready-to-show', () => {
    windowReady = true;
    applyVisibility();
    // 截图自检时不管全屏，免得截到一片空白
    if (!SNAPSHOT_PATH) setInterval(checkFullscreen, FULLSCREEN_CHECK_MS);
  });
  // 藏起来的猫不出声
  win.on('show', sendVolume);
  win.on('hide', sendVolume);
  win.on('closed', () => {
    win = null;
  });
}

function boundsFor(p) {
  // 猫的 x 是窗口水平中心，y 是脚底 = 窗口底边。
  // 每次都带上宽高：跨不同缩放比例的显示器移动时，只设位置会让窗口越变越大。
  return { x: Math.round(p.x - WIN_W / 2), y: Math.round(p.y - WIN_H), width: WIN_W, height: WIN_H };
}

/** 猫所在显示器的工作区；工作区底边就是地面（任务栏上沿） */
function areaFor(x, y) {
  const wa = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y - 60) }).workArea;
  return { left: wa.x, right: wa.x + wa.width, top: wa.y, bottom: wa.y + wa.height };
}

// ---------- 每帧 ----------

function tick() {
  const now = performance.now();
  const dt = Math.min((now - lastTick) / 1000, 0.05);
  lastTick = now;
  if (!win) return;

  if (drag) followCursor(now);
  const area = areaFor(pet.x, pet.y);
  if (brain) brain.update(dt * BRAIN_SPEED, pet, brainEnv(now, area));
  pet.update(dt, area);

  const bounds = boundsFor(pet);
  const key = `${bounds.x},${bounds.y}`;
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
    }
  }
  if (brain) {
    for (const e of brain.takeEvents()) {
      if (e.type === 'fx') win.webContents.send('pet:fx', { type: e.fx });
      if (e.type === 'sound') win.webContents.send('pet:fx', { type: 'sound', name: e.name });
      for (const fn of brainWatchers) fn(e);
      if (!DEBUG) continue;
      // 用英文缩写：终端重定向到文件时中文容易乱码。E=精力 B=无聊 M=心情
      const n = brain.needs;
      const needs = `E=${n.energy.toFixed(0)} B=${n.boredom.toFixed(0)} M=${n.mood.toFixed(0)}`;
      const what = e.name ?? e.fx ?? '';
      console.log(`[brain] ${e.type} ${what}${e.duration ? ` ${e.duration}s` : ''}  ${needs}`);
    }
  }
}

/** 大脑需要知道的外部情况。系统空闲时间每秒查一次就够了 */
function brainEnv(now, area) {
  if (now - idleCheckedAt > 1000) {
    idleCheckedAt = now;
    userIdleSec = powerMonitor.getSystemIdleTime();
  }
  // 自测往页面里注入的鼠标事件不算系统输入；不管真实的你离开多久，自测时都当你在电脑前
  const idle = SELF_TEST ? 0 : userIdleSec;
  return { area, userIdleSec: idle, hour: new Date().getHours(), locked: locked && !SELF_TEST, cursor: fakeCursor ? fakeCursor() : screen.getCursorScreenPoint() };
}

function sendState(force = false) {
  // speed：走路、跑步的速度，页面据此调整动画快慢，让脚踩在地上不打滑
  const speed = pet.mode === 'walk' ? pet.walkSpeed : 0;
  // grumpy：还在生气，页面据此时不时冒个 💢
  const state = { pose: pet.pose, facing: pet.facing, seq: pet.actSeq, speed, grumpy: Boolean(brain?.grumpy) };
  const key = `${state.pose}|${state.facing}|${state.seq}|${speed}|${state.grumpy}`;
  if (!force && key === lastStateKey) return;
  lastStateKey = key;
  win.webContents.send('pet:state', state);
  if (DEBUG) console.log(`[pet] ${pet.mode} pose=${state.pose} facing=${state.facing} x=${Math.round(pet.x)} y=${Math.round(pet.y)}`);
}

// ---------- 拖动与扔出 ----------
// 由主进程按帧读取鼠标的屏幕坐标来移动窗口，不依赖页面事件的坐标，
// 所以不会抖，也不怕鼠标甩得太快跑出窗口。

function dragStart() {
  if (!pet || drag) return;
  const c = screen.getCursorScreenPoint();
  drag = { offsetX: c.x - pet.x, offsetY: c.y - pet.y, samples: [] };
  pet.startDrag();
}

function followCursor(now) {
  const c = screen.getCursorScreenPoint();
  const b = screen.getDisplayNearestPoint(c).bounds;
  const x = clamp(c.x - drag.offsetX, b.x, b.x + b.width);
  const y = clamp(c.y - drag.offsetY, b.y + 60, b.y + b.height + 40);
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
  pet.endDrag(vx, vy);
}

// ---------- 菜单与托盘 ----------

function callBack() {
  // 叫回来：从主显示器右侧上方掉下来
  if (!win) return;
  hiddenByUser = false;
  fullscreenOverride = fullscreenNow;
  applyVisibility();
  if (drag) return;
  const wa = screen.getPrimaryDisplay().workArea;
  pet.teleport(homeX(wa), dropY(wa));
}

function petMenu() {
  const cmd = (name) => () => brain && brain.command(name);
  const sleeping = brain ? brain.sleeping : false;
  return Menu.buildFromTemplate([
    { label: '喂小鱼干', click: cmd('feed') },
    { label: '逗猫棒（追鼠标 15 秒）', click: cmd('play') },
    sleeping ? { label: '叫醒它', click: cmd('wake') } : { label: '让它睡觉', click: cmd('sleep') },
    { type: 'separator' },
    settingsMenu(),
    { label: '藏起来', click: () => setHiddenByUser(true) },
    { type: 'separator' },
    { label: '退出哈基米', click: () => app.quit() },
  ]);
}

/** “设置”子菜单：声音、开机自启、全屏时躲起来。改了马上生效并记住 */
function settingsMenu() {
  return {
    label: '设置',
    submenu: [
      soundMenu(),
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

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icons', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('哈基米');
  refreshTray();
  tray.on('click', toggleVisible);
}

function refreshTray() {
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 / 藏起来', click: toggleVisible },
      { label: '叫它回来', click: callBack },
      settingsMenu(),
      { type: 'separator' },
      { label: '退出哈基米', click: () => app.quit() },
    ])
  );
}

/** 页面的音量：菜单里选的那档；藏起来、自测、截图时为 0 */
function sendVolume() {
  if (!win) return;
  const volume = SILENT || !win.isVisible() ? 0 : SOUND_LEVELS[settings.get('sound')];
  win.webContents.send('pet:volume', { volume, log: SELF_TEST || DEBUG });
}

function toggleVisible() {
  if (!win) return;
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
  if (!win || !windowReady) return;
  const autoHide = fullscreenNow && !fullscreenOverride && (SELF_TEST || settings.get('hideInFullscreen'));
  const hide = hiddenByUser || autoHide;
  if (hide === !win.isVisible()) return;
  if (DEBUG || SELF_TEST) console.log(`[window] ${hide ? '藏起来' : '显示'}（${hiddenByUser ? '你藏的' : autoHide ? '有程序全屏' : '恢复'}）`);
  if (hide) win.hide();
  else win.showInactive();
}

// ---------- 全屏时躲起来 ----------

/** 每秒看一次：猫所在的屏幕上有没有程序全屏（独占全屏的游戏、演示模式不分屏幕） */
function checkFullscreen() {
  if (!win || drag) return;
  // 自测时只看自测自己开的全屏窗口：你正在用的程序（比如全屏看图）不算，免得干扰别的检查
  const none = { fullscreen: false, displayId: null, reason: 'none' };
  let r;
  if (!SELF_TEST) r = detectFullscreen(screen, [windowHandle(win)]);
  else r = fullscreenProbe ? detectFullscreen(screen, [], fullscreenProbe) : none;
  const catDisplay = screen.getDisplayNearestPoint({ x: Math.round(pet.x), y: Math.round(pet.y - 60) }).id;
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
    // 自测时窗口一直保持点击穿透：注入的鼠标事件照样送到页面，而你真实的鼠标不在猫身上，
    // 关掉穿透的话系统会马上告诉页面“鼠标离开了”，把正在识别的摸头动作清掉
    if (!win || SELF_TEST) return;
    if (ignore) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  });
  ipcMain.on('pet:drag-start', dragStart);
  ipcMain.on('pet:drag-end', dragEnd);
  ipcMain.on('pet:click', () => brain && brain.onClick());
  ipcMain.on('pet:stroke', () => brain && brain.onStroke());
  ipcMain.on('pet:context-menu', () => {
    if (win) petMenu().popup({ window: win });
  });
  ipcMain.on('pet:ready', onRendererReady);
}

let selfTestStarted = false;

function onRendererReady() {
  sendState(true); // 页面刚加载好（或重新加载），补发当前状态
  sendVolume();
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
    const facing = Number(args['snapshot-facing'] || -1);
    win.webContents.send('pet:state', { pose: args['snapshot-pose'], facing });
  }
  if (args['snapshot-fx']) {
    // 比如 --snapshot-fx=hearts，稍等一下再放，好让截图时特效正飘在半空
    setTimeout(() => win.webContents.send('pet:fx', { type: args['snapshot-fx'] }), 300);
  }
  setTimeout(async () => {
    const wa = screen.getDisplayNearestPoint({ x: pet.x, y: pet.y - 60 });
    console.log('[snapshot] window bounds', JSON.stringify(win.getBounds()));
    console.log('[snapshot] work area   ', JSON.stringify(wa.workArea), 'scale', wa.scaleFactor);
    console.log('[snapshot] pet', JSON.stringify({ x: pet.x, y: pet.y, mode: pet.mode }));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(SNAPSHOT_PATH, image.toPNG());
    console.log('[snapshot] saved', SNAPSHOT_PATH);
    app.quit();
  }, Number(args['snapshot-delay'] || 800));
}

app.on('window-all-closed', () => app.quit());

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
