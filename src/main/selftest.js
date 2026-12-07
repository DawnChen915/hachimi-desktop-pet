// 端到端自测（npx electron . --self-test）：
// 往页面里注入真实的鼠标事件（不会动你的鼠标），走一遍
// “页面识别点击 / 摸头 → 主进程 → 大脑 → 反应” 的完整链路，逐项打印 PASS / FAIL。
// 追鼠标用模拟的光标位置。声音默认静音，只检查页面有没有收到、认不认识（页面会打印 [sound] ...）。
// 全部通过时退出码为 0。

const { BrowserWindow, screen } = require('electron');
const { windowHandle } = require('./fullscreen');

async function runSelfTest({ win, pet, brain, watch, setFakeCursor, setFullscreenProbe, areaFor }) {
  // 猫总是画在窗口底部正中。脚底往上 50 像素在每个姿势里都点得到猫身上：
  // 蹲下准备跳、准备扑的时候猫只有 80 像素高，点高了会落空
  const size = win.getBounds();
  const CAT = { x: Math.round(size.width / 2), y: size.height - 50 };
  const events = [];
  watch((e) => events.push({ ...e, at: Date.now() }));
  const sounds = []; // 页面打印的 [sound] ...
  win.webContents.on('console-message', (e) => {
    const m = /^\[sound\] (.+)$/.exec(e.message);
    if (m) sounds.push({ text: m[1], at: Date.now() });
  });
  const heard = (t, re) => sounds.some((x) => x.at >= t && re.test(x.text));
  const heardList = (t) =>
    sounds
      .filter((x) => x.at >= t)
      .map((x) => x.text)
      .join(',');
  const results = [];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const input = (ev) => {
    const b = win.getBounds();
    win.webContents.sendInputEvent({ ...ev, globalX: b.x + ev.x, globalY: b.y + ev.y });
  };
  const move = (x, y) => input({ type: 'mouseMove', x, y });
  const click = async (x = CAT.x, y = CAT.y) => {
    move(x, y);
    input({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    await sleep(30);
    input({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  };
  /** 在猫身上（脚底往上 60 像素）来回轻晃 ms 毫秒（每 25ms 动一下，左右各 30 像素） */
  const strokeFor = async (ms) => {
    const end = Date.now() + ms;
    let i = 0;
    while (Date.now() < end) {
      const k = (i++ % 8) / 8;
      const x = CAT.x - 30 + 60 * (k < 0.5 ? k * 2 : 2 - k * 2);
      move(x, size.height - 60);
      await sleep(25);
    }
  };
  const waitFor = async (pred, ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred()) return true;
      await sleep(50);
    }
    return pred();
  };
  const saw = (t, pred) => events.some((e) => e.at >= t && pred(e));
  const behavior = (name) => (e) => e.type === 'behavior' && e.name === name;
  const check = (name, ok, detail = '') => {
    results.push(ok);
    console.log(`[self-test] ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  (' + detail + ')' : ''}`);
  };
  const recent = (t) =>
    events
      .filter((e) => e.at >= t && e.type === 'behavior')
      .map((e) => e.name)
      .join(',');

  brain.needs.energy = 90; // 精神饱满，别测着测着睡着了
  // 真实鼠标在哪儿会影响猫往哪边走开（生气时背离鼠标），测试时固定在右上角，结果才稳定
  const area0 = areaFor(pet.x, pet.y);
  const parked = { x: area0.right - 5, y: area0.top + 5 };
  setFakeCursor(() => parked);
  await sleep(1500);

  // 1. 单击 → 开心
  let t = Date.now();
  await click();
  check('单击后开心', await waitFor(() => saw(t, behavior('happy')), 1000), recent(t));
  // 有逐帧动画时喵声要等动画演到张嘴那一下（0.35 秒）才出来
  check('单击后喵一声', await waitFor(() => heard(t, /^meow(（静音）)?$/), 1500), heardList(t));
  await sleep(1500);

  // 2. 双击 → 跳起来
  t = Date.now();
  const clickPose = pet.pose;
  await click();
  await sleep(120);
  await click();
  check('双击后先蹲一下再跳起来', await waitFor(() => saw(t, behavior('hop')) && pet.mode === 'air', 800), `mode=${pet.mode} 点的时候在 ${clickPose}，之后 ${recent(t)}`);
  await waitFor(() => !pet.busy, 3000);
  await sleep(800);

  // 3. 连点 5 下 → 生气
  t = Date.now();
  for (let i = 0; i < 5; i++) {
    await click();
    await sleep(150);
  }
  check('连点 5 下后生气', await waitFor(() => saw(t, behavior('angry')) && brain.grumpy, 3000), recent(t));

  // 4. 生气时点它 → 扭头不理
  await waitFor(() => !pet.busy, 3000);
  await sleep(2500);
  t = Date.now();
  await click();
  const refused = await waitFor(() => saw(t, behavior('refuse')), 1000);
  check('生气时点它会背过身去哼一声', refused && pet.pose === 'refuse', `${recent(t)} 姿势=${pet.pose}`);

  // 5. 生气时摸 2 秒多 → 消气
  t = Date.now();
  await strokeFor(3000);
  check('摸头让它消气', saw(t, (e) => e.type === 'calm') && !brain.grumpy, recent(t));
  await sleep(2000);

  // 6. 平时摸它 → 享受
  t = Date.now();
  await strokeFor(2000);
  check('摸头时眯眼享受', saw(t, behavior('petted')) && brain.current?.name === 'petted', recent(t));
  check('摸头时打呼噜', heard(t, /^purr 开始(（静音）)?$/), heardList(t));
  move(5, 5); // 鼠标移开
  await sleep(1500);

  // 7. 叫它睡觉，睡着后点它 → 吓一跳。有过渡动画时要先转身坐下、犯困、打哈欠、趴下，十几秒
  t = Date.now();
  brain.command('sleep');
  const slept = await waitFor(() => brain.sleeping, 16000);
  check('菜单“让它睡觉”后睡着', slept, recent(t));
  t = Date.now();
  await click(CAT.x, size.height - 30); // 趴着的猫比较矮，点低一点
  check('睡着时点它会吓一跳', await waitFor(() => saw(t, behavior('surprised')), 1000), recent(t));
  await sleep(3000);

  // 8. 喂小鱼干
  t = Date.now();
  brain.command('feed');
  check('喂小鱼干会吃', await waitFor(() => saw(t, behavior('eat')), 1000), recent(t));
  await sleep(3500);

  // 9. 在附近快速晃（模拟的）鼠标 → 追过去、扑上去
  const a = areaFor(pet.x, pet.y);
  const cx = Math.min(pet.x + 250, a.right - 150);
  const t0 = Date.now();
  setFakeCursor(() => ({
    x: Math.round(cx + 150 * Math.sin((2 * Math.PI * 3 * (Date.now() - t0)) / 1000)),
    y: a.bottom - 100,
  }));
  t = Date.now();
  const chased = await waitFor(() => saw(t, behavior('chase')), 3000);
  const pounced = await waitFor(() => saw(t, (e) => e.type === 'pounce'), 8000);
  check('附近晃鼠标会追过去', chased, recent(t));
  check('追到跟前会扑', pounced, `猫 x=${Math.round(pet.x)} 鼠标中心 x=${Math.round(cx)}`);
  setFakeCursor(() => parked);

  // 10. 拎到高处用力往下甩 → 咚一声，摔晕
  await waitFor(() => !pet.busy, 3000);
  t = Date.now();
  pet.startDrag();
  pet.dragTo(pet.x, areaFor(pet.x, pet.y).top + 300);
  await sleep(300);
  pet.endDrag(0, 2000);
  check('用力甩下来会摔晕', await waitFor(() => saw(t, behavior('dizzy')), 3000), recent(t));
  check('摔下来咚一声', heard(t, /^thud(（静音）)?$/), heardList(t));
  await sleep(3000);

  // 11. 有程序全屏时躲起来，全屏结束后回来。开一个全屏的深灰窗口模拟（会盖住屏幕两三秒）
  await waitFor(() => !pet.busy, 3000);
  const display = screen.getDisplayNearestPoint({ x: Math.round(pet.x), y: Math.round(pet.y - 60) });
  const probe = new BrowserWindow({
    ...display.bounds,
    fullscreen: true,
    frame: false,
    show: false,
    skipTaskbar: true,
    backgroundColor: '#2b2b2b',
    title: '哈基米自测：模拟全屏',
  });
  setFullscreenProbe(windowHandle(probe));
  probe.show();
  probe.focus();
  check('有程序全屏时躲起来', await waitFor(() => !win.isVisible(), 4000));
  probe.destroy();
  check('全屏结束后回来', await waitFor(() => win.isVisible(), 4000));
  setFullscreenProbe(null);

  const failed = results.filter((ok) => !ok).length;
  console.log(`[self-test] ${results.length - failed}/${results.length} 通过`);
  return failed === 0;
}

module.exports = { runSelfTest };
