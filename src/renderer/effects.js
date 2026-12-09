// 特效：睡觉的 Zzz、开心和被摸的爱心、受惊的黄色惊吓线、吃的小鱼干、
// 生气的 💢、扭头不理时喷的鼻气、摔狠了头上转圈的星星。颜色和画法照着设定图。
// 坐标都是窗口 CSS 像素；rect 是猫当前那一帧在窗口里的外框 { x, y, w, h }，
// cx 是脚底中点的 x（正面的姿势头就在它正上方；外框会被尾巴撑宽，不能拿外框中线当头的位置），
// u 是猫的“单位高度”（坐姿正视图的高度），头多大、特效离头多远按它算，不随每帧外框变。
// side：侧身的姿势头朝哪边（1 右、-1 左），正面的姿势为 0。
// 惊吓线和 💢 在正面的姿势上“粘”在头上，猫蹦起来、发抖时跟着动。

const particles = [];
let zzzTimer = 0.6;
let heartTimer = 0.15;
let zCount = 0;
let angerTimer = 0;

const rand = (lo, hi) => lo + Math.random() * (hi - lo);

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

function smoothstep(p) {
  const x = clamp(p, 0, 1);
  return x * x * (3 - 2 * x);
}

const ATTACH = new Set(['shock', 'anger']);

function headX(rect) {
  return rect.cx ?? rect.x + rect.w * 0.5;
}

function unit(rect) {
  return rect.u ?? rect.h;
}

/** 相对基准高度（150px）的缩放比例，让不同体型下的粒子大小协调 */
function fxScale(rect) {
  return unit(rect) / 150;
}

/** 头顶偏一侧的位置：正面的姿势在右耳边（像设定图里那样），侧身的在脸那一侧 */
function headCorner(rect, side) {
  if (side) return { x: rect.x + rect.w * (side > 0 ? 0.8 : 0.2), y: rect.y + rect.h * 0.1 };
  return { x: headX(rect) + unit(rect) * 0.29, y: rect.y + unit(rect) * 0.05 };
}

/** 放一个特效。kind: hearts / heart / shock / fish / z / anger / anger-small / huff / dizzy / curious / paw / sweat */
export function emit(kind, rect, { side = 0 } = {}) {
  if (!rect) return;
  const first = particles.length;
  spawn(kind, rect, side);
  if (side || rect.cx === undefined) return;
  for (const p of particles.slice(first)) {
    if (ATTACH.has(p.kind)) p.attach = { ox: p.x - rect.cx, oy: p.y - rect.y };
  }
}

function spawn(kind, rect, side) {
  const hx = headX(rect);
  const u = unit(rect);
  const sc = fxScale(rect);
  switch (kind) {
    case 'hearts':
      for (let i = 0; i < 3; i++) {
        particles.push({
          kind: 'heart',
          x: hx + (i - 1) * 24 * sc + rand(-4, 4) * sc,
          y: rect.y + rect.h * 0.12 + rand(-4, 6) * sc,
          age: -i * 0.12, // 一颗接一颗冒出来
          life: 1.4,
          size: rand(12, 16) * sc,
          drift: rand(-10, 10) * sc,
          sc,
        });
      }
      break;
    case 'heart':
      particles.push({
        kind: 'heart',
        x: rect.x + rect.w * rand(0.35, 0.65),
        y: rect.y + rect.h * 0.12,
        age: 0,
        life: 1.6,
        size: rand(10, 14) * sc,
        drift: rand(-10, 10) * sc,
        sc,
      });
      break;
    case 'shock':
      particles.push({ kind: 'shock', x: hx, y: rect.y + u * 0.3, r: u * 0.3, age: 0, life: 0.8, sc });
      break;
    case 'fish':
      particles.push({ kind: 'fish', x: hx, y: rect.y + u * 0.47, age: 0, life: 1.6, sc });
      break;
    case 'anger':
    case 'anger-small': {
      const big = kind === 'anger';
      const c = headCorner(rect, side);
      particles.push({ kind: 'anger', x: c.x, y: c.y, size: (big ? 13 : 9) * sc, pulses: big ? 3 : 2, age: 0, life: big ? 1.6 : 1.1 });
      break;
    }
    case 'huff': {
      // 鼻子在脸那一侧、头的中间高度；正面的姿势就从嘴边往两边喷
      const dirs = side ? [side] : [-1, 1];
      for (const dir of dirs) {
        const x = side ? rect.x + rect.w * (dir > 0 ? 0.93 : 0.07) : hx + dir * u * 0.1;
        for (let i = 0; i < 3; i++) {
          particles.push({
            kind: 'puff',
            x,
            y: side ? rect.y + rect.h * 0.4 : rect.y + u * 0.42,
            vx: dir * rand(30, 55) * sc,
            vy: rand(-14, 4) * sc,
            r: rand(3, 4.5) * sc,
            age: -i * 0.06,
            life: 0.7,
          });
        }
      }
      break;
    }
    case 'dizzy':
      particles.push({ kind: 'dizzy', x: hx, y: rect.y + u * 0.02, rx: u * 0.3, age: 0, life: 2, sc });
      break;
    case 'z':
      particles.push({
        kind: 'z',
        x: rect.x + rect.w * 0.68,
        y: rect.y + rect.h * 0.12,
        age: 0,
        life: 2.6,
        letter: zCount++ % 2 ? 'Z' : 'z',
        sc,
      });
      break;
    case 'curious': {
      // 头顶一侧冒出可爱的小问号
      const c = headCorner(rect, side);
      particles.push({ kind: 'curious', x: c.x, y: c.y - 4 * sc, age: 0, life: 1.35, sc });
      break;
    }
    case 'paw': {
      // 朝鼠标那一侧弹出三道轻快爪痕弧线 + 一颗小闪星
      const dir = side || 1;
      particles.push({
        kind: 'paw',
        x: hx + dir * u * 0.34,
        y: rect.y + u * 0.48,
        dir,
        age: 0,
        life: 0.55,
        sc,
      });
      break;
    }
    case 'sweat': {
      // 被拎久了额角滑落一颗卡通小汗滴
      const c = headCorner(rect, side);
      particles.push({ kind: 'sweat', x: c.x + 2 * sc, y: c.y + 8 * sc, age: 0, life: 1.0, sc });
      break;
    }
  }
}

/** 每帧调用：持续型特效（睡觉冒 z、被摸冒爱心、生着气时不时冒 💢）自动产生，旧的粒子老去消失 */
export function update(dt, pose, rect, { grumpy = false, side = 0 } = {}) {
  if (pose.zzz) {
    zzzTimer -= dt;
    if (zzzTimer <= 0) {
      zzzTimer = 1.3;
      emit('z', rect);
    }
  } else {
    zzzTimer = 0.6; // 刚睡着时稍等一下再冒第一个
  }
  if (pose.hearts) {
    heartTimer -= dt;
    if (heartTimer <= 0) {
      heartTimer = 0.45;
      emit('heart', rect);
    }
  } else {
    heartTimer = 0.15;
  }
  if (grumpy) {
    angerTimer -= dt;
    if (angerTimer <= 0) {
      angerTimer = 3;
      emit('anger-small', rect, { side });
    }
  } else {
    angerTimer = 1.5; // 生气那一下已经冒过大的了，过一会儿再冒小的
  }
  for (const p of particles) {
    p.age += dt;
    if (p.attach && rect.cx !== undefined) {
      p.x = rect.cx + p.attach.ox;
      p.y = rect.y + p.attach.oy;
    }
    if (p.kind === 'puff' && p.age > 0) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-3 * dt);
      p.vy -= 20 * dt; // 热气往上飘
    }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    if (particles[i].age > particles[i].life) particles.splice(i, 1);
  }
  return particles.length > 0;
}

export function hasParticles() {
  return particles.length > 0;
}

export function draw(ctx, dpr) {
  if (!particles.length) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const p of particles) {
    if (p.age < 0) continue;
    const k = p.age / p.life;
    switch (p.kind) {
      case 'z':
        drawZ(ctx, p, k);
        break;
      case 'heart':
        drawHeartParticle(ctx, p, k);
        break;
      case 'shock':
        drawShock(ctx, p, k);
        break;
      case 'fish':
        drawFish(ctx, p, k);
        break;
      case 'anger':
        drawAnger(ctx, p, k);
        break;
      case 'puff':
        drawPuff(ctx, p, k);
        break;
      case 'dizzy':
        drawDizzy(ctx, p, k);
        break;
      case 'curious':
        drawCurious(ctx, p, k);
        break;
      case 'paw':
        drawPaw(ctx, p, k);
        break;
      case 'sweat':
        drawSweat(ctx, p, k);
        break;
    }
  }
  ctx.globalAlpha = 1;
}

function drawZ(ctx, p, k) {
  const sc = p.sc ?? 1;
  const size = (11 + 9 * k) * sc;
  const x = p.x + (14 * k + 3 * Math.sin(p.age * 3)) * sc;
  const y = p.y - 54 * k * sc;
  ctx.globalAlpha = Math.min(1, p.age / 0.3) * (1 - smoothstep((k - 0.55) / 0.45));
  ctx.font = `bold ${size.toFixed(1)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3 * sc;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.strokeText(p.letter, x, y);
  ctx.fillStyle = '#7d879e';
  ctx.fillText(p.letter, x, y);
}

function drawHeartParticle(ctx, p, k) {
  const sc = p.sc ?? 1;
  const pop = smoothstep(k / 0.15); // 冒出来时从小变大
  const s = p.size * (0.4 + 0.6 * pop);
  const x = p.x + p.drift * k + 3 * sc * Math.sin(p.age * 5);
  const y = p.y - 48 * k * sc;
  ctx.globalAlpha = 1 - smoothstep((k - 0.6) / 0.4);
  heartPath(ctx, x, y, s);
  ctx.lineWidth = 2 * sc;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.stroke();
  ctx.fillStyle = '#ff6f91';
  ctx.fill();
}

/** 以 (x, y) 为中心、宽约 s 的爱心路径 */
function heartPath(ctx, x, y, s) {
  const top = y - s * 0.42;
  ctx.beginPath();
  ctx.moveTo(x, top + s * 0.25);
  ctx.bezierCurveTo(x, top, x - s * 0.5, top, x - s * 0.5, top + s * 0.28);
  ctx.bezierCurveTo(x - s * 0.5, top + s * 0.55, x - s * 0.1, top + s * 0.7, x, top + s * 0.85);
  ctx.bezierCurveTo(x + s * 0.1, top + s * 0.7, x + s * 0.5, top + s * 0.55, x + s * 0.5, top + s * 0.28);
  ctx.bezierCurveTo(x + s * 0.5, top, x, top, x, top + s * 0.25);
  ctx.closePath();
}

function drawShock(ctx, p, k) {
  // 头两侧各三道黄色短线，像设定图里“惊讶”那样，一下子弹出来再淡掉
  const grow = smoothstep(k / 0.2);
  ctx.globalAlpha = 1 - smoothstep((k - 0.55) / 0.45);
  const angles = [-158, -136, -114, -66, -44, -22];
  for (const pass of [
    { width: 5.5, color: 'rgba(255,255,255,0.85)' },
    { width: 3, color: '#f6c431' },
  ]) {
    ctx.lineWidth = pass.width;
    ctx.strokeStyle = pass.color;
    ctx.beginPath();
    for (const deg of angles) {
      const a = (deg * Math.PI) / 180;
      const r1 = p.r * (1.0 + 0.08 * grow);
      const r2 = p.r * (1.0 + 0.32 * grow);
      ctx.moveTo(p.x + Math.cos(a) * r1, p.y + Math.sin(a) * r1);
      ctx.lineTo(p.x + Math.cos(a) * r2, p.y + Math.sin(a) * r2);
    }
    ctx.stroke();
  }
}

function drawFish(ctx, p, k) {
  // 小鱼干从嘴边被一点点吃掉
  const sc = p.sc ?? 1;
  const eaten = smoothstep((k - 0.35) / 0.6);
  const size = 24 * sc * (1 - eaten * 0.85);
  ctx.globalAlpha = Math.min(1, p.age / 0.15) * (1 - smoothstep((k - 0.85) / 0.15));
  ctx.font = `${size.toFixed(1)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('🐟', p.x + 14 * sc * (1 - eaten), p.y + 2 * sc);
}

function drawAnger(ctx, p, k) {
  // 💢：四段往中间鼓的红色弯线，围出一个十字。弹出来后一跳一跳的，最后淡掉
  const beat = Math.abs(Math.sin(Math.PI * p.pulses * k));
  const s = p.size * (smoothstep(k / 0.12) * 0.85 + 0.15 * (1 - beat) + 0.15);
  ctx.globalAlpha = 1 - smoothstep((k - 0.7) / 0.3);
  const w = s * 0.2; // 十字缝的一半宽
  for (const pass of [
    { width: s * 0.36, color: 'rgba(255,255,255,0.9)' },
    { width: s * 0.2, color: '#e5383b' },
  ]) {
    ctx.lineWidth = pass.width;
    ctx.strokeStyle = pass.color;
    ctx.beginPath();
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      ctx.moveTo(p.x + sx * w, p.y + sy * s);
      ctx.quadraticCurveTo(p.x + sx * w, p.y + sy * w, p.x + sx * s, p.y + sy * w);
    }
    ctx.stroke();
  }
}

function drawPuff(ctx, p, k) {
  // 鼻子里喷出的一小团气：慢慢变大、变淡
  const r = p.r * (1 + 1.6 * smoothstep(k));
  ctx.globalAlpha = 0.75 * Math.min(1, p.age / 0.08) * (1 - smoothstep((k - 0.3) / 0.7));
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(140,150,170,0.6)';
  ctx.stroke();
}

function drawDizzy(ctx, p, k) {
  // 头顶三颗黄色小星星绕圈转，转着转着淡掉
  ctx.globalAlpha = Math.min(1, p.age / 0.15) * (1 - smoothstep((k - 0.7) / 0.3));
  const turn = p.age * 5;
  const stars = [];
  for (let i = 0; i < 3; i++) {
    const a = turn + (i * 2 * Math.PI) / 3;
    stars.push({ x: p.x + Math.cos(a) * p.rx, y: p.y + Math.sin(a) * p.rx * 0.25, depth: Math.sin(a) });
  }
  stars.sort((a, b) => a.depth - b.depth); // 转到后面的先画、画小一点
  const sc = p.sc ?? 1;
  for (const st of stars) {
    starPath(ctx, st.x, st.y, (6.5 + 1.5 * st.depth) * sc);
    ctx.lineWidth = 2 * sc;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.stroke();
    ctx.fillStyle = '#f6c431';
    ctx.fill();
  }
}

/** 以 (x, y) 为中心、外半径 r 的五角星 */
function starPath(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}

function drawCurious(ctx, p, k) {
  // 蓝色描边 Q 弹问号：弹起摇晃一下再淡掉
  const sc = p.sc ?? 1;
  const pop = smoothstep(k / 0.18);
  const bounce = 1 + 0.18 * Math.sin(Math.PI * Math.min(k / 0.35, 1));
  const x = p.x;
  const y = p.y - 16 * k * sc;
  const tilt = 0.16 * Math.sin(p.age * 9) * (1 - k);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(pop * bounce, pop * bounce);
  ctx.globalAlpha = Math.min(1, p.age / 0.12) * (1 - smoothstep((k - 0.65) / 0.35));
  ctx.font = `900 ${(22 * sc).toFixed(1)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 4 * sc;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.strokeText('?', 0, 0);
  ctx.fillStyle = '#4e89f7';
  ctx.fillText('?', 0, 0);
  ctx.restore();
}

function drawPaw(ctx, p, k) {
  // 三道轻快爪拍弧线 + 弹出小闪星
  const sc = p.sc ?? 1;
  const grow = smoothstep(k / 0.25);
  ctx.globalAlpha = 1 - smoothstep((k - 0.45) / 0.55);
  const spread = 12 * sc * (0.4 + 0.8 * grow);
  for (const pass of [
    { width: 4.5 * sc, color: 'rgba(255, 175, 195, 0.85)' },
    { width: 2.2 * sc, color: '#ffffff' },
  ]) {
    ctx.lineWidth = pass.width;
    ctx.strokeStyle = pass.color;
    ctx.beginPath();
    for (const off of [-1, 0, 1]) {
      const ox = p.x + p.dir * 6 * sc * grow;
      const oy = p.y + off * 7 * sc;
      ctx.moveTo(ox - p.dir * spread * 0.5, oy - 7 * sc);
      ctx.quadraticCurveTo(ox + p.dir * spread * 0.4, oy, ox - p.dir * spread * 0.2, oy + 8 * sc);
    }
    ctx.stroke();
  }
  // 小闪星点缀在拍击前沿
  starPath(ctx, p.x + p.dir * (14 * sc + 8 * sc * grow), p.y - 10 * sc * grow, 5 * sc * (1 - 0.4 * k));
  ctx.lineWidth = 1.6 * sc;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.fillStyle = '#ffd166';
  ctx.fill();
}

function drawSweat(ctx, p, k) {
  // 额角滑落的卡通水滴
  const sc = p.sc ?? 1;
  const x = p.x;
  const y = p.y + 22 * k * k * sc;
  const r = 4.5 * sc * (0.7 + 0.3 * smoothstep(k / 0.2));
  ctx.globalAlpha = Math.min(1, p.age / 0.12) * (1 - smoothstep((k - 0.65) / 0.35));
  ctx.beginPath();
  ctx.moveTo(x, y - r * 1.8);
  ctx.bezierCurveTo(x + r * 1.1, y - r * 0.2, x + r * 1.1, y + r, x, y + r);
  ctx.bezierCurveTo(x - r * 1.1, y + r, x - r * 1.1, y - r * 0.2, x, y - r * 1.8);
  ctx.closePath();
  ctx.lineWidth = 2 * sc;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.stroke();
  ctx.fillStyle = '#6ec6ff';
  ctx.fill();
}
