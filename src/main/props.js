// 实体互动道具物理：可扔小鱼干（fish）、蓝毛线球（yarn）、可视化羽毛逗猫棒（wand）。
// 纯逻辑、不依赖 Electron，方便单独测试。

const PROP_GRAVITY = 2200; // DIP/s²
const YARN_RADIUS = 19; // 毛线球半径（DIP）
const FISH_HALF_H = 12; // 小鱼干半高（DIP）
const WALL_PAD = 24;

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

class PropWorld {
  constructor() {
    this.prop = null; // 当前活跃的道具（同一时间最多 1 个，保持桌面清爽）
    this.lastCursor = null;
    this.events = [];
  }

  get active() {
    return this.prop !== null;
  }

  /** 在 (x, y) 抛出一条实体小鱼干，落地后等猫自己跑过来捡着吃 */
  spawnFish(x, y, vx = 0, vy = -260) {
    this.prop = {
      type: 'fish',
      x,
      y,
      vx,
      vy,
      angle: 0,
      landed: false,
      age: 0,
      ttl: 25,
      consumed: false,
    };
    return this.prop;
  }

  /** 抛出设定图同款蓝毛线球，猫会追着拍飞弹墙玩耍 duration 秒，用户鼠标也能轻拨 */
  spawnYarn(x, y, vx = 260, vy = -220, duration = 20) {
    this.prop = {
      type: 'yarn',
      x,
      y,
      vx,
      vy,
      angle: 0,
      landed: false,
      age: 0,
      ttl: duration,
      batCooldown: 0,
      bats: 0,
    };
    return this.prop;
  }

  /** 开启可视化羽毛逗猫棒（挂在鼠标旁随鼠标速度自然摆动） */
  spawnWand(cursor, duration = 15) {
    const x = cursor?.x ?? 400;
    const y = cursor?.y ?? 400;
    this.prop = {
      type: 'wand',
      x,
      y,
      vx: 0,
      vy: 0,
      angle: 0,
      angVel: 0,
      age: 0,
      ttl: duration,
    };
    this.lastCursor = { x, y };
    return this.prop;
  }

  clear() {
    this.prop = null;
  }

  /** 猫用爪子拍飞毛线球 */
  batYarn(dir, speed = 520, lift = 300) {
    const p = this.prop;
    if (!p || p.type !== 'yarn') return false;
    const d = dir >= 0 ? 1 : -1;
    p.vx = d * speed;
    p.vy = -lift;
    p.landed = false;
    p.batCooldown = 0.55;
    p.bats++;
    this.events.push({ type: 'yarn-bat', dir: d });
    return true;
  }

  /** 猫吃到小鱼干，标记为已被吃掉并清场 */
  consumeFish() {
    if (this.prop?.type !== 'fish') return false;
    this.prop.consumed = true;
    this.prop = null;
    this.events.push({ type: 'fish-eaten' });
    return true;
  }

  /**
   * 每帧更新道具物理。
   * area: { left, right, top, bottom, openLeft, openRight }（道具所在屏幕的工作区）
   */
  update(dt, area, cursor = null) {
    const p = this.prop;
    if (!p) {
      this.lastCursor = cursor ? { x: cursor.x, y: cursor.y } : null;
      return;
    }

    p.age += dt;
    if (p.age >= p.ttl) {
      this.events.push({ type: 'prop-expired', propType: p.type });
      this.prop = null;
      return;
    }

    if (p.type === 'wand') {
      if (cursor) {
        const vx = this.lastCursor && dt > 0 ? (cursor.x - this.lastCursor.x) / dt : 0;
        const vy = this.lastCursor && dt > 0 ? (cursor.y - this.lastCursor.y) / dt : 0;
        p.vx += (vx - p.vx) * Math.min(1, 14 * dt);
        p.vy += (vy - p.vy) * Math.min(1, 14 * dt);
        p.x = cursor.x;
        p.y = cursor.y;
      }
      // 羽毛端受水平运动惯性驱动的阻尼单摆
      const targetAngle = clamp(-p.vx * 0.00055, -0.65, 0.65);
      p.angVel += (85 * (targetAngle - p.angle) - 8 * p.angVel) * dt;
      p.angle += p.angVel * dt;
      this.lastCursor = cursor ? { x: cursor.x, y: cursor.y } : null;
      return;
    }

    const halfH = p.type === 'yarn' ? YARN_RADIUS : FISH_HALF_H;
    const groundY = area.bottom - halfH;

    if (p.type === 'yarn') {
      p.batCooldown = Math.max(0, p.batCooldown - dt);
      // 用户用鼠标快速扫过毛线球时也可以顺手拨动它
      if (cursor && this.lastCursor && dt > 0) {
        const d = Math.hypot(cursor.x - p.x, cursor.y - p.y);
        const cvx = (cursor.x - this.lastCursor.x) / dt;
        const cvy = (cursor.y - this.lastCursor.y) / dt;
        const cSpeed = Math.hypot(cvx, cvy);
        if (d < YARN_RADIUS + 20 && cSpeed > 260) {
          p.vx = clamp(cvx * 0.55, -720, 720);
          p.vy = Math.min(p.vy, clamp(cvy * 0.35 - 120, -340, -60));
          p.landed = false;
        }
      }
    }

    // 重力与水平运动
    p.vy += PROP_GRAVITY * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // 地面反弹与滚动摩擦
    if (p.y >= groundY) {
      p.y = groundY;
      const bounce = p.type === 'yarn' ? 0.52 : 0.25;
      if (Math.abs(p.vy) > 130) {
        p.vy = -p.vy * bounce;
        p.landed = false;
      } else {
        p.vy = 0;
        p.landed = true;
      }
      const friction = p.type === 'yarn' ? 1.55 : 6.0;
      p.vx *= Math.exp(-friction * dt);
      if (Math.abs(p.vx) < 6) p.vx = 0;
    }

    // 旋转（毛线球滚动角速度 = 线速度 / 半径；小鱼干落地放平）
    if (p.type === 'yarn') {
      p.angle += (p.vx * dt) / YARN_RADIUS;
    } else if (p.landed) {
      p.angle *= Math.exp(-10 * dt);
    } else {
      p.angle += p.vx * 0.004 * dt;
    }

    // 屏幕外边界反弹（接壤多屏的内侧允许自由滚过去）
    const minX = area.left + WALL_PAD;
    const maxX = area.right - WALL_PAD;
    if (!area.openLeft && p.x < minX) {
      p.x = minX;
      p.vx = Math.abs(p.vx) * 0.72;
    }
    if (!area.openRight && p.x > maxX) {
      p.x = maxX;
      p.vx = -Math.abs(p.vx) * 0.72;
    }
    if (p.y < area.top + halfH && p.vy < 0) {
      p.y = area.top + halfH;
      p.vy = -p.vy * 0.4;
    }

    this.lastCursor = cursor ? { x: cursor.x, y: cursor.y } : null;
  }

  /** 传给道具悬浮窗绘制的轻量快照 */
  snapshot() {
    const p = this.prop;
    if (!p) return null;
    const fade = p.ttl - p.age < 0.8 ? clamp((p.ttl - p.age) / 0.8, 0, 1) : 1;
    return {
      type: p.type,
      x: Math.round(p.x),
      y: Math.round(p.y),
      angle: Math.round(p.angle * 1000) / 1000,
      fade: Math.round(fade * 100) / 100,
    };
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

module.exports = { PropWorld, YARN_RADIUS, FISH_HALF_H };
