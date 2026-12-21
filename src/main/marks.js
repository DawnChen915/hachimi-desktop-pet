// 屏幕互动留痕世界：管理猫在屏幕玻璃上留下的爪痕（scratch）、小肉垫印（pawprint）、
// 蹭屏暖雾（fog）、滑落拖痕（slide）、敲玻璃涟漪（ripple）以及鼠标来回擦拭产生的清洁星光。
// 纯逻辑、不依赖 Electron，方便单独测试。

const MAX_MARKS = 30; // 最多同时保留的印子数量，避免弄花整块桌面
const MAX_SPARKLES = 24;
const WIPE_MIN_SPEED = 180; // DIP/s，鼠标在印子上快速划过才算“擦拭”
const WIPE_GRACE_AGE = 0.25; // 刚留下的印子短时间内不误擦
const SPARKLE_COOLDOWN = 0.08; // 擦拭星光节流间隔（秒）

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

class ScreenMarkWorld {
  constructor() {
    this.marks = [];
    this.sparkles = [];
    this.nextId = 1;
    this.lastCursor = null;
    this.sparkleTimer = 0;
    this.events = [];
  }

  get active() {
    return this.marks.length > 0 || this.sparkles.length > 0;
  }

  get count() {
    return this.marks.length;
  }

  /** 添加通用痕迹并做数量上限淘汰 */
  addMark(mark) {
    const m = {
      id: this.nextId++,
      age: 0,
      wipe: 0,
      scale: 1,
      angle: 0,
      side: 1,
      big: false,
      radius: 0,
      ...mark,
    };
    this.marks.push(m);
    if (this.marks.length > MAX_MARKS) {
      // 优先淘汰最老的非 scratch 印子，否则淘汰最早的一条
      const idx = this.marks.findIndex((x) => x.type !== 'scratch');
      this.marks.splice(idx >= 0 ? idx : 0, 1);
    }
    return m;
  }

  /** 生气用爪子把屏幕划出三道利爪印子 */
  addScratch(x, y, { scale = 1, angle = -0.58, side = 1, big = true } = {}) {
    return this.addMark({
      type: 'scratch',
      x,
      y,
      scale,
      angle,
      side: side >= 0 ? 1 : -1,
      big,
      ttl: big ? 28 : 18,
      radius: (big ? 62 : 44) * scale,
    });
  }

  /** 爬屏幕 / 偷看 / 敲屏留下的粉嫩小肉垫爪印 */
  addPawprint(x, y, { scale = 1, angle = 0, side = 1, small = false } = {}) {
    return this.addMark({
      type: 'pawprint',
      x,
      y,
      scale: small ? scale * 0.82 : scale,
      angle,
      side: side >= 0 ? 1 : -1,
      big: !small,
      ttl: small ? 11 : 15,
      radius: (small ? 26 : 34) * scale,
    });
  }

  /** 贴屏幕蹭蹭留下的暖呼呼呼吸雾气 + 粉红鼻印 */
  addFog(x, y, { scale = 1 } = {}) {
    // 同一位置附近若已有雾气，刷新寿命与面积而不是无限叠加
    const near = this.marks.find((m) => m.type === 'fog' && Math.hypot(m.x - x, m.y - y) < 42 * scale);
    if (near) {
      near.x = (near.x + x) / 2;
      near.y = (near.y + y) / 2;
      near.age = Math.min(near.age, 0.2);
      near.wipe = Math.max(0, near.wipe - 0.35);
      near.ttl = 12;
      return near;
    }
    return this.addMark({
      type: 'fog',
      x,
      y,
      scale,
      ttl: 12,
      radius: 56 * scale,
    });
  }

  /** 贴屏滑落留下的双爪玻璃摩擦微痕 */
  addSlide(x, y, { scale = 1, length = 68 } = {}) {
    return this.addMark({
      type: 'slide',
      x,
      y,
      scale,
      length,
      ttl: 9,
      radius: 44 * scale,
    });
  }

  /** 敲玻璃瞬间荡开的清脆玻璃水波涟漪 */
  addRipple(x, y, { scale = 1 } = {}) {
    return this.addMark({
      type: 'ripple',
      x,
      y,
      scale,
      ttl: 0.85,
      radius: 0, // 瞬态涟漪不需要擦拭
    });
  }

  /** 哄消气等场景下让某类痕迹更快自然淡掉 */
  speedUpFade(type, remainingSec = 2.8) {
    for (const m of this.marks) {
      if (type && m.type !== type) continue;
      if (m.ttl - m.age > remainingSec) m.ttl = m.age + remainingSec;
    }
  }

  /** 一键擦干净全部屏幕痕迹 */
  clear() {
    this.marks = [];
    this.sparkles = [];
  }

  /**
   * 每帧更新痕迹寿命与鼠标擦拭互动。
   * 鼠标在可擦拭痕迹上来回快速划过时，痕迹实时淡出并冒出闪亮清洁星光。
   */
  update(dt, cursor = null) {
    if (this.sparkleTimer > 0) this.sparkleTimer = Math.max(0, this.sparkleTimer - dt);

    let cursorSpeed = 0;
    let cursorDist = 0;
    if (cursor && this.lastCursor && dt > 0) {
      cursorDist = Math.hypot(cursor.x - this.lastCursor.x, cursor.y - this.lastCursor.y);
      if (cursorDist < 600) cursorSpeed = cursorDist / dt; // 过滤跨屏瞬移
      else cursorDist = 0;
    }

    let wipedAny = false;
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const m = this.marks[i];
      m.age += dt;
      if (cursor && m.radius > 0 && m.age >= WIPE_GRACE_AGE && cursorSpeed >= WIPE_MIN_SPEED) {
        const d = Math.hypot(cursor.x - m.x, cursor.y - m.y);
        if (d <= m.radius) {
          const delta = clamp(cursorDist / (m.radius * 2.4), 0.06, 0.34);
          m.wipe = clamp(m.wipe + delta, 0, 1);
          wipedAny = true;
          if (m.wipe >= 1) {
            this.events.push({ type: 'mark-wiped', markType: m.type, x: m.x, y: m.y });
            this.marks.splice(i, 1);
            continue;
          }
        }
      }
      if (m.age >= m.ttl) {
        this.marks.splice(i, 1);
      }
    }

    if (wipedAny && cursor && this.sparkleTimer <= 0) {
      this.sparkleTimer = SPARKLE_COOLDOWN;
      this.sparkles.push({
        id: this.nextId++,
        x: cursor.x,
        y: cursor.y,
        age: 0,
        life: 0.42,
      });
      if (this.sparkles.length > MAX_SPARKLES) this.sparkles.shift();
      this.events.push({ type: 'wipe-sparkle', x: cursor.x, y: cursor.y });
    }

    for (let i = this.sparkles.length - 1; i >= 0; i--) {
      this.sparkles[i].age += dt;
      if (this.sparkles[i].age >= this.sparkles[i].life) this.sparkles.splice(i, 1);
    }

    this.lastCursor = cursor ? { x: cursor.x, y: cursor.y } : null;
  }

  /** 计算每条痕迹的当前透明度（淡入、末尾淡出、叠加擦拭衰减） */
  alphaOf(m) {
    const fadeIn = m.type === 'ripple' ? 1 : clamp((m.age + 0.04) / 0.14, 0, 1);
    const tail = m.type === 'ripple' ? m.ttl : Math.min(2.6, m.ttl * 0.35);
    const left = m.ttl - m.age;
    const fadeOut = left < tail ? clamp(left / tail, 0, 1) : 1;
    return clamp(fadeIn * fadeOut * (1 - m.wipe), 0, 1);
  }

  /** 找出一处当前仍然活跃痕迹的锚点坐标（用于定位痕迹覆盖窗落在哪块显示器） */
  anchorPoint() {
    if (this.marks.length) {
      const m = this.marks[this.marks.length - 1];
      return { x: m.x, y: m.y };
    }
    if (this.sparkles.length) {
      const s = this.sparkles[this.sparkles.length - 1];
      return { x: s.x, y: s.y };
    }
    return null;
  }

  /**
   * 为指定显示器的边界生成轻量绘制快照，坐标已转为覆盖窗内局部 DIP 坐标。
   * 同时返回量化后的 key，状态不变时覆盖窗零重绘。
   */
  snapshotForBounds(bounds) {
    if (!this.active || !bounds) return null;
    const pad = 120;
    const bx0 = bounds.x;
    const by0 = bounds.y;
    const bx1 = bx0 + bounds.width;
    const by1 = by0 + bounds.height;

    const marks = [];
    const parts = [];
    for (const m of this.marks) {
      if (m.x < bx0 - pad || m.x > bx1 + pad || m.y < by0 - pad || m.y > by1 + pad) continue;
      const a = Math.round(this.alphaOf(m) * 50) / 50;
      if (a <= 0) continue;
      const lx = Math.round(m.x - bx0);
      const ly = Math.round(m.y - by0);
      const prog = m.type === 'ripple' ? Math.round(clamp(m.age / m.ttl, 0, 1) * 50) / 50 : 0;
      const item = {
        id: m.id,
        type: m.type,
        x: lx,
        y: ly,
        angle: Math.round(m.angle * 100) / 100,
        scale: Math.round(m.scale * 100) / 100,
        side: m.side,
        big: m.big,
        length: m.length ?? 0,
        alpha: a,
        progress: prog,
      };
      marks.push(item);
      parts.push(`${m.id}:${a}:${prog}`);
    }

    const sparkles = [];
    for (const s of this.sparkles) {
      if (s.x < bx0 - 40 || s.x > bx1 + 40 || s.y < by0 - 40 || s.y > by1 + 40) continue;
      const p = Math.round(clamp(s.age / s.life, 0, 1) * 25) / 25;
      sparkles.push({
        x: Math.round(s.x - bx0),
        y: Math.round(s.y - by0),
        progress: p,
      });
      parts.push(`s${s.id}:${p}`);
    }

    if (!marks.length && !sparkles.length) return null;
    return { marks, sparkles, key: parts.join('|') };
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

module.exports = { ScreenMarkWorld, MAX_MARKS, WIPE_MIN_SPEED, WIPE_GRACE_AGE };
