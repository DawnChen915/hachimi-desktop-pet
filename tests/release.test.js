// 第 7 步：全屏判断、设置项、打包配置。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isFullscreenWindow, WS_CAPTION, WS_MAXIMIZE } = require('../src/main/fullscreen.js');
const { Settings } = require('../src/main/settings.js');

const ROOT = path.join(__dirname, '..');
const WS_POPUP = 0x80000000 | 0; // 按 32 位有符号数存，和 GetWindowLongPtr 拿到的一样
const DISPLAYS = [
  { id: 1, bounds: { x: 0, y: 0, width: 1728, height: 1080 } }, // 主屏，任务栏在底部
  { id: 2, bounds: { x: 1728, y: -200, width: 1920, height: 1080 } }, // 右边的副屏
];
const win = (rect, style = WS_POPUP, className = 'SomeApp') => ({ rect, style, className });

test('全屏判断：盖满整块屏幕的窗口算全屏，并认得是哪块屏幕', () => {
  assert.equal(isFullscreenWindow(win({ x: 0, y: 0, width: 1728, height: 1080 }), DISPLAYS)?.id, 1);
  assert.equal(isFullscreenWindow(win({ x: 1728, y: -200, width: 1920, height: 1080 }), DISPLAYS)?.id, 2);
  // 差一两个像素（缩放换算的误差）也算
  assert.equal(isFullscreenWindow(win({ x: 1, y: 0, width: 1727, height: 1079 }), DISPLAYS)?.id, 1);
});

test('全屏判断：普通窗口、最大化窗口、桌面本身都不算', () => {
  // 最大化：只盖到任务栏上沿
  assert.equal(isFullscreenWindow(win({ x: -6, y: -6, width: 1740, height: 1038 }, WS_CAPTION | WS_MAXIMIZE), DISPLAYS), null);
  // 任务栏自动隐藏时，带标题栏的最大化窗口也会盖满屏幕，仍然不算
  assert.equal(isFullscreenWindow(win({ x: -8, y: -8, width: 1744, height: 1096 }, WS_CAPTION | WS_MAXIMIZE), DISPLAYS), null);
  // 普通大小的窗口
  assert.equal(isFullscreenWindow(win({ x: 100, y: 100, width: 800, height: 600 }), DISPLAYS), null);
  // 横跨两块屏幕但哪块都没盖满
  assert.equal(isFullscreenWindow(win({ x: 1000, y: 0, width: 1500, height: 1080 }), DISPLAYS), null);
  // 点了桌面：桌面窗口盖满了屏幕，但不是程序全屏
  for (const cls of ['Progman', 'WorkerW']) {
    assert.equal(isFullscreenWindow(win({ x: 0, y: 0, width: 1728, height: 1080 }, WS_POPUP, cls), DISPLAYS), null);
  }
  assert.equal(isFullscreenWindow(null, DISPLAYS), null);
});

test('全屏判断：没有标题栏的“最大化”窗口（有的播放器这样全屏）算全屏', () => {
  assert.equal(isFullscreenWindow(win({ x: 0, y: 0, width: 1728, height: 1080 }, WS_POPUP | WS_MAXIMIZE), DISPLAYS)?.id, 1);
});

test('设置：全屏时躲起来默认开着，可以关掉并记住；不认识的值按默认来', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-'));
  const file = path.join(dir, 'settings.json');
  try {
    const s = new Settings(file);
    assert.equal(s.get('hideInFullscreen'), true);
    s.set('hideInFullscreen', false);
    assert.equal(new Settings(file).get('hideInFullscreen'), false);
    assert.equal(new Settings(file).get('sound'), 'normal'); // 改一项不影响别的
    assert.throws(() => s.set('hideInFullscreen', 'no'));
    fs.writeFileSync(file, '{"hideInFullscreen": "false"}');
    assert.equal(new Settings(file).get('hideInFullscreen'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('打包配置：运行时用到的文件都打进去了，视频原片和工具没有', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const files = pkg.build.files;
  // 页面和主进程读的目录
  for (const need of ['src/main/**', 'src/renderer/**', 'assets/sprites/**', 'assets/icons/**', 'assets/sounds/**', 'assets/clips/clips.json', 'assets/clips/*.webp']) {
    assert.ok(files.includes(need), `打包文件里缺少 ${need}`);
  }
  for (const bad of ['assets/**', 'assets/clips/**', 'tools/**', '.venv/**', '**/*']) {
    assert.ok(!files.includes(bad), `不该把 ${bad} 打进去`);
  }
  // 原生模块要解包，不然载入不了
  assert.ok(pkg.build.asarUnpack.includes('**/*.node'));
  assert.ok(pkg.dependencies.koffi, 'koffi 要放在 dependencies 里才会被打包');
  assert.ok(!pkg.dependencies.electron && pkg.devDependencies.electron, 'electron 只在开发时用');
});

test('卸载时删掉的开机启动项名字和程序里登记的一致', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const nsh = fs.readFileSync(path.join(ROOT, 'build/installer.nsh'), 'utf8');
  const name = /const LOGIN_ITEM_NAME = '([^']+)'/.exec(main)?.[1];
  assert.ok(name, 'main.js 里应该定义 LOGIN_ITEM_NAME');
  assert.match(nsh, new RegExp(`DeleteRegValue HKCU "Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Run" "${name}"`));
});
