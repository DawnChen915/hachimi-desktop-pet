// 屏幕痕迹透明覆盖窗渲染：事件驱动重绘（无空转 rAF），支持爪痕、粉嫩肉垫印、
// 贴屏暖雾与粉鼻印、滑落微痕、敲玻璃涟漪和鼠标擦拭时的闪亮清洁星光。
// 所有图形都带明暗双层对比，在浅色和深色壁纸/程序窗口上都能清晰好看且柔和不刺眼。

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');

let dpr = 0;
let winW = 0;
let winH = 0;

function ensureSize() {
  const nextDpr = window.devicePixelRatio || 1;
  if (nextDpr === dpr && innerWidth === winW && innerHeight === winH) return;
  dpr = nextDpr;
  winW = innerWidth;
  winH = innerHeight;
  canvas.width = Math.round(winW * dpr);
  canvas.height = Math.round(winH * dpr);
}

/** 绘制一条两头尖锐、中间略粗的微弯爪痕路径 */
function scratchSlashPath(x0, y0, cx, cy, x1, y1, halfW) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(cx + nx * halfW, cy + ny * halfW, x1, y1);
  ctx.quadraticCurveTo(cx - nx * halfW, cy - ny * halfW, x0, y0);
  ctx.closePath();
}

/** 1. 生气挠出来的三道利爪玻璃划痕 */
function drawScratch(m) {
  const sc = m.scale || 1;
  const baseLen = (m.big ? 98 : 66) * sc;
  const gap = (m.big ? 15.5 : 11.5) * sc;

  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.rotate(m.angle || -0.58);
  if (m.side < 0) ctx.scale(-1, 1);
  ctx.globalAlpha = m.alpha;

  // 三根利爪（中间最长、两侧稍短并略微错开，更像真实猫爪一挥）
  const claws = [
    { offY: -gap, len: baseLen * 0.84, shiftX: -4 * sc, curve: -6 * sc, w: (m.big ? 2.6 : 2.0) * sc },
    { offY: 0, len: baseLen * 1.04, shiftX: 3 * sc, curve: -3 * sc, w: (m.big ? 3.2 : 2.4) * sc },
    { offY: gap, len: baseLen * 0.8, shiftX: -2 * sc, curve: 3 * sc, w: (m.big ? 2.4 : 1.9) * sc },
  ];

  for (const c of claws) {
    const x0 = -c.len / 2 + c.shiftX;
    const x1 = c.len / 2 + c.shiftX;
    const cx = c.shiftX;
    const cy = c.offY + c.curve;

    // 底层微暗玻璃凹槽阴影（保证在白色编辑器/网页背景上清晰立体）
    scratchSlashPath(x0 + 1.4 * sc, c.offY + 1.8 * sc, cx + 1.4 * sc, cy + 1.8 * sc, x1 + 1.4 * sc, c.offY + 1.8 * sc, c.w * 1.25);
    ctx.fillStyle = 'rgba(32, 42, 58, 0.34)';
    ctx.fill();

    // 冰白磨砂主划痕
    scratchSlashPath(x0, c.offY, cx, cy, x1, c.offY, c.w);
    const grad = ctx.createLinearGradient(x0, c.offY, x1, c.offY);
    grad.addColorStop(0, 'rgba(220, 240, 255, 0.25)');
    grad.addColorStop(0.22, 'rgba(255, 255, 255, 0.94)');
    grad.addColorStop(0.65, 'rgba(245, 252, 255, 0.92)');
    grad.addColorStop(1, 'rgba(210, 232, 255, 0.18)');
    ctx.fillStyle = grad;
    ctx.fill();

    // 细亮玻璃折光高光线
    ctx.beginPath();
    ctx.moveTo(x0 + c.len * 0.12, c.offY - c.w * 0.2);
    ctx.quadraticCurveTo(cx, cy - c.w * 0.35, x1 - c.len * 0.16, c.offY - c.w * 0.15);
    ctx.lineWidth = Math.max(0.9, 1.1 * sc);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.stroke();
  }

  // 大爪痕在中央点缀两道极细玻璃微裂纹丝，增强“划伤屏幕”的真实趣味感
  if (m.big) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
    ctx.lineWidth = Math.max(0.8, 0.95 * sc);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-6 * sc, -2 * sc);
    ctx.lineTo(-14 * sc, -10 * sc);
    ctx.moveTo(12 * sc, 2 * sc);
    ctx.lineTo(20 * sc, 11 * sc);
    ctx.stroke();
  }

  ctx.restore();
}

/** 2. 爬屏幕 / 偷看 / 敲屏留下的粉嫩小肉垫爪印 */
function drawPawprint(m) {
  const sc = m.scale || 1;
  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.rotate(m.angle || 0);
  if (m.side < 0) ctx.scale(-1, 1);
  ctx.globalAlpha = m.alpha * 0.82;

  // 玻璃表面淡淡一圈肉垫雾气底晕
  const mist = ctx.createRadialGradient(0, 0, 2 * sc, 0, 0, 22 * sc);
  mist.addColorStop(0, 'rgba(255, 245, 248, 0.34)');
  mist.addColorStop(1, 'rgba(255, 245, 248, 0)');
  ctx.fillStyle = mist;
  ctx.beginPath();
  ctx.arc(0, 0, 22 * sc, 0, Math.PI * 2);
  ctx.fill();

  // 辅助函数：画一颗带浅白描边 + 粉嫩渐变 + 小高光的肉垫
  const pad = (x, y, rx, ry, rot) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    // 微弱灰粉底影，浅色背景也能看清
    ctx.beginPath();
    ctx.ellipse(0.8 * sc, 1.1 * sc, rx + 0.8 * sc, ry + 0.8 * sc, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(130, 88, 98, 0.24)';
    ctx.fill();

    // 粉嫩主肉垫
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(246, 168, 184, 0.78)';
    ctx.fill();
    ctx.lineWidth = 1.4 * sc;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.stroke();

    // 玻璃贴合小反光
    ctx.beginPath();
    ctx.ellipse(-rx * 0.25, -ry * 0.28, rx * 0.26, ry * 0.2, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.fill();
    ctx.restore();
  };

  // 主掌心肉垫（略宽圆润的梅花底）
  pad(0, 5.5 * sc, 7.6 * sc, 6.2 * sc, 0);
  // 四颗圆滚滚脚趾豆
  pad(-10.2 * sc, -2.0 * sc, 3.3 * sc, 4.3 * sc, -0.38);
  pad(-3.8 * sc, -7.8 * sc, 3.5 * sc, 4.7 * sc, -0.14);
  pad(3.8 * sc, -7.8 * sc, 3.5 * sc, 4.7 * sc, 0.14);
  pad(10.2 * sc, -2.0 * sc, 3.3 * sc, 4.3 * sc, 0.38);

  ctx.restore();
}

/** 3. 贴屏蹭蹭留下的暖呼呼呼吸雾气 + 迷你粉鼻印 */
function drawFog(m) {
  const sc = m.scale || 1;
  const r = 54 * sc;
  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.globalAlpha = m.alpha;

  // 柔和双层呼吸水雾（中间乳白暖雾，外圈渐隐）
  const g1 = ctx.createRadialGradient(0, 0, 4 * sc, 0, 0, r);
  g1.addColorStop(0, 'rgba(255, 250, 252, 0.56)');
  g1.addColorStop(0.5, 'rgba(244, 248, 255, 0.34)');
  g1.addColorStop(0.82, 'rgba(235, 242, 252, 0.14)');
  g1.addColorStop(1, 'rgba(235, 242, 252, 0)');
  ctx.fillStyle = g1;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 1.12, r * 0.88, 0, 0, Math.PI * 2);
  ctx.fill();

  // 蹭脸颊留下的淡淡弧形毛绒擦纹
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 3.2 * sc;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 8 * sc, 24 * sc, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();

  // 正中一颗萌萌的淡粉色小鼻头印
  ctx.beginPath();
  ctx.moveTo(-4.8 * sc, -3.5 * sc);
  ctx.quadraticCurveTo(0, -6.2 * sc, 4.8 * sc, -3.5 * sc);
  ctx.quadraticCurveTo(3.6 * sc, 2.2 * sc, 0, 3.4 * sc);
  ctx.quadraticCurveTo(-3.6 * sc, 2.2 * sc, -4.8 * sc, -3.5 * sc);
  ctx.closePath();
  ctx.fillStyle = 'rgba(244, 154, 170, 0.58)';
  ctx.fill();
  ctx.lineWidth = 1.2 * sc;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.stroke();

  // 几颗晶莹小水珠点缀
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  for (const [dx, dy, dr] of [
    [-22, -10, 2.1],
    [24, -6, 1.8],
    [-14, 18, 1.6],
    [18, 15, 2.2],
  ]) {
    ctx.beginPath();
    ctx.arc(dx * sc, dy * sc, dr * sc, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/** 4. 贴屏滑落留下的两条淡淡玻璃摩擦拖痕 */
function drawSlide(m) {
  const sc = m.scale || 1;
  const len = (m.length || 68) * sc;
  const halfGap = 17 * sc;
  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.globalAlpha = m.alpha * 0.72;
  ctx.lineCap = 'round';

  for (const sx of [-halfGap, halfGap]) {
    const grad = ctx.createLinearGradient(sx, -len / 2, sx, len / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    grad.addColorStop(0.25, 'rgba(255, 248, 250, 0.55)');
    grad.addColorStop(0.75, 'rgba(245, 232, 238, 0.52)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

    // 淡灰底衬
    ctx.beginPath();
    ctx.moveTo(sx + 1 * sc, -len / 2);
    ctx.lineTo(sx + 1 * sc, len / 2);
    ctx.lineWidth = 7.5 * sc;
    ctx.strokeStyle = 'rgba(110, 120, 140, 0.14)';
    ctx.stroke();

    // 柔和雾状拖痕
    ctx.beginPath();
    ctx.moveTo(sx, -len / 2);
    ctx.lineTo(sx, len / 2);
    ctx.lineWidth = 6 * sc;
    ctx.strokeStyle = grad;
    ctx.stroke();
  }

  ctx.restore();
}

/** 5. 敲玻璃瞬间荡开的清脆玻璃波纹 */
function drawRipple(m) {
  const sc = m.scale || 1;
  const p = m.progress ?? 0;
  const ease = 1 - (1 - p) * (1 - p);
  const r1 = (10 + 44 * ease) * sc;
  const r2 = (5 + 26 * ease) * sc;

  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.globalAlpha = m.alpha;

  // 外圈双层对比描边
  ctx.beginPath();
  ctx.arc(0, 0, r1, 0, Math.PI * 2);
  ctx.lineWidth = 4.2 * sc * (1 - 0.5 * p);
  ctx.strokeStyle = 'rgba(70, 110, 165, 0.25)';
  ctx.stroke();
  ctx.lineWidth = 2.2 * sc * (1 - 0.5 * p);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.stroke();

  // 内圈次级回波
  if (p < 0.75) {
    ctx.globalAlpha = m.alpha * (1 - p / 0.75);
    ctx.beginPath();
    ctx.arc(0, 0, r2, 0, Math.PI * 2);
    ctx.lineWidth = 1.6 * sc;
    ctx.strokeStyle = 'rgba(255, 232, 240, 0.85)';
    ctx.stroke();
  }

  ctx.restore();
}

/** 鼠标擦拭痕迹时绽放的清洁四角星光 ✨ */
function drawSparkle(s) {
  const p = s.progress ?? 0;
  const pop = p < 0.25 ? p / 0.25 : 1 - (p - 0.25) / 0.75;
  const r = 9 * Math.max(0.1, pop);
  ctx.save();
  ctx.translate(s.x, s.y - p * 12);
  ctx.rotate(p * 0.8);
  ctx.globalAlpha = Math.max(0, pop);

  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rr = i % 2 === 0 ? r : r * 0.3;
    const px = Math.cos(a) * rr;
    const py = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.stroke();
  ctx.fillStyle = '#ffe066';
  ctx.fill();
  ctx.restore();
}

window.marksOverlay.onDraw((snapshot) => {
  ensureSize();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, winW, winH);
  if (!snapshot) return;

  for (const m of snapshot.marks ?? []) {
    switch (m.type) {
      case 'scratch':
        drawScratch(m);
        break;
      case 'pawprint':
        drawPawprint(m);
        break;
      case 'fog':
        drawFog(m);
        break;
      case 'slide':
        drawSlide(m);
        break;
      case 'ripple':
        drawRipple(m);
        break;
    }
  }
  for (const s of snapshot.sparkles ?? []) {
    drawSparkle(s);
  }
  ctx.globalAlpha = 1;
});
