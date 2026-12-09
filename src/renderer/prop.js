// 道具悬浮窗渲染：只在主进程发来 prop:draw 时绘制一帧，不跑空转 rAF，隐藏时零开销。
// 支持三种手绘道具：香脆小鱼干（fish）、设定图同款蓝毛线球（yarn）、羽毛逗猫棒（wand）。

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

function drawFish(cx, cy, angle, fade) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.globalAlpha = fade;

  // 淡阴影
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.beginPath();
  ctx.ellipse(0, 11, 18, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 鱼身与尾鳍轮廓
  ctx.beginPath();
  ctx.moveTo(19, 0);
  ctx.quadraticCurveTo(10, -10, -8, -7);
  ctx.lineTo(-20, -11);
  ctx.quadraticCurveTo(-15, 0, -20, 11);
  ctx.lineTo(-8, 7);
  ctx.quadraticCurveTo(10, 10, 19, 0);
  ctx.closePath();

  ctx.lineWidth = 3.2;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.stroke();

  const grad = ctx.createLinearGradient(0, -10, 0, 10);
  grad.addColorStop(0, '#b56e28');
  grad.addColorStop(0.45, '#e2a354');
  grad.addColorStop(1, '#f4d39c');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#8b4e18';
  ctx.stroke();

  // 背部烤痕纹路
  ctx.strokeStyle = 'rgba(139, 78, 24, 0.55)';
  ctx.lineWidth = 1.4;
  for (const x of [-4, 1, 6]) {
    ctx.beginPath();
    ctx.moveTo(x, -6);
    ctx.quadraticCurveTo(x - 2, -1, x, 3);
    ctx.stroke();
  }

  // 腮线与眼睛
  ctx.beginPath();
  ctx.arc(10, 0, 5, Math.PI * 0.65, Math.PI * 1.35);
  ctx.stroke();
  ctx.fillStyle = '#3b2410';
  ctx.beginPath();
  ctx.arc(13, -2, 1.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawYarn(cx, cy, angle, fade) {
  const r = 19;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = fade;

  // 底部轻阴影
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(0, r - 1, 15, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // 随球滚动轻飘的小线头
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(r * 0.6, r * 0.4);
  ctx.quadraticCurveTo(r + 6, r * 0.5 + Math.sin(angle * 2) * 4, r + 11, r * 0.1);
  ctx.stroke();
  ctx.strokeStyle = '#3c6ec4';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.restore();

  // 球体旋转
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.stroke();

  const grad = ctx.createRadialGradient(-6, -6, 3, 0, 0, r);
  grad.addColorStop(0, '#699bf0');
  grad.addColorStop(0.55, '#3b69b8');
  grad.addColorStop(1, '#23427d');
  ctx.fillStyle = grad;
  ctx.fill();

  // 交叉毛线纹理（裁剪在圆内）
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
  ctx.clip();
  ctx.lineCap = 'round';
  for (const [rot, color, w] of [
    [0.35, 'rgba(147,188,255,0.75)', 2.1],
    [-0.55, 'rgba(27,54,104,0.65)', 2.0],
    [1.35, 'rgba(130,175,248,0.65)', 1.8],
  ]) {
    ctx.save();
    ctx.rotate(rot);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    for (const off of [-10, -3, 4, 11]) {
      ctx.beginPath();
      ctx.moveTo(-r - 2, off);
      ctx.quadraticCurveTo(0, off + 6, r + 2, off - 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();

  ctx.restore();
}

function drawFeather(x, y, rot, len, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -6, len, 0);
  ctx.quadraticCurveTo(len * 0.45, 6, 0, 0);
  ctx.closePath();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawWand(cx, cy, angle, fade) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = fade;

  // 木杆（从中心斜向右上方）
  const tipX = -8;
  const tipY = -6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(36, -34);
  ctx.lineTo(tipX, tipY);
  ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#c88b50';
  ctx.stroke();

  // 随鼠标速度摆动的细绳 + 金铃铛 + 三片彩色羽毛
  ctx.translate(tipX, tipY);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(angle * 10, 12, 0, 22);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#f5f5f5';
  ctx.stroke();

  // 三片柔软羽毛
  drawFeather(0, 24, 1.15, 20, '#ff7b9c');
  drawFeather(0, 24, 1.58, 22, '#6ec6ff');
  drawFeather(0, 24, 2.02, 19, '#ffd166');

  // 小金铃铛
  ctx.beginPath();
  ctx.arc(0, 22, 5, 0, Math.PI * 2);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.fillStyle = '#f7c948';
  ctx.fill();
  ctx.fillStyle = '#a86b15';
  ctx.beginPath();
  ctx.arc(0, 23.5, 1.3, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

window.propOverlay.onDraw((state) => {
  ensureSize();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, winW, winH);
  if (!state) return;

  const cx = winW / 2;
  const cy = winH / 2;
  if (state.type === 'fish') drawFish(cx, cy, state.angle ?? 0, state.fade ?? 1);
  else if (state.type === 'yarn') drawYarn(cx, cy, state.angle ?? 0, state.fade ?? 1);
  else if (state.type === 'wand') drawWand(cx, cy, state.angle ?? 0, state.fade ?? 1);
});
