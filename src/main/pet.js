// 猫的“身体”：位置、速度、走路、被拖、被扔、下落、落地。
// 不依赖 Electron，方便单独测试。决定“什么时候走、往哪走”的是大脑（第 3 步），
// 身体只负责把指令执行出来并遵守物理规则。
//
// 坐标都是屏幕 DIP（和 Electron 的 screen 模块一致）：
//   x = 猫（也是窗口）的水平中心
//   y = 脚底所在的水平线（窗口底边）
// area = 猫所在显示器的工作区 { left, right, top, bottom }，bottom 就是地面（任务栏上沿）。

const { findLandingPlatform } = require('./windows');

const GRAVITY = 3000; // DIP/s²，从屏幕顶端掉到底大约 0.8 秒
const WALK_SPEED = 60; // DIP/s，和走路动画里爪子踩地的速度差不多，脚才不会打滑
const RUN_SPEED = 170; // 追鼠标时的奔跑速度
const EDGE_MARGIN = 75; // 猫的中心离工作区左右边缘至少这么远（约等于身体半宽）
const CAT_TOP = 150; // 脚底到头顶的高度，用于撞天花板
const MAX_THROW = 2400; // 扔出去的速度上限
const WALL_BOUNCE = 0.45; // 撞墙后保留的速度比例
const GROUND_FRICTION = 7; // 落地后水平滑行的衰减速度（1/秒）
const HARD_LANDING = 500; // 落地速度超过这个算“重重落地”，有压扁和缓冲时间
const LANDING_TIME = 0.35; // 重重落地后缓多久才能再行动

const MODES = ['idle', 'walk', 'dragged', 'air', 'land'];

class Pet {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.mode = 'idle';
    this.facing = -1; // -1 朝左，1 朝右
    this.walkDir = 0;
    this.walkSpeed = WALK_SPEED;
    this.turnTimer = 0; // 走路掉头时的短暂原地转身停顿，避免边转边横移滑步
    this.landTimer = 0;
    this.action = 'sit'; // 站在原地时在做什么（大脑决定）：sit / look / yawn / sleep ...
    this.actSeq = 0; // 每次 act() 加一：同一个动作连做两次时，页面靠它知道要从头再播一遍
    this.scale = 1; // 体型缩放比例，影响边距和头顶碰撞高度
    this.perchId = null; // 当前停靠的程序窗口句柄（BigInt / id），null 表示在任务栏上
    this.perchLeft = 0; // 上一帧停靠窗口的左边界，拖动窗口时猫跟着平移
    this.events = []; // 本帧发生的事件，由调用方取走
  }

  get edgeMargin() {
    return Math.round(EDGE_MARGIN * this.scale);
  }

  get catTop() {
    return Math.round(CAT_TOP * this.scale);
  }

  setScale(scale) {
    if (Number.isFinite(scale) && scale > 0) this.scale = scale;
  }

  /** 正在原地转身停顿中 */
  get turning() {
    return this.turnTimer > 0;
  }

  /** 是否正停靠在普通程序窗口顶边上 */
  get perched() {
    return this.perchId !== null;
  }

  /** 主动离开当前停靠的窗口（跳回任务栏或去追地面道具） */
  leavePerch() {
    this.perchId = null;
    this.perchLeft = 0;
  }

  /** 拖拽、空中、落地缓冲期间不接受大脑的指令 */
  get busy() {
    return this.mode === 'dragged' || this.mode === 'air' || this.mode === 'land';
  }

  /** 给渲染层的语义姿势，具体用哪张图、怎么动由页面决定 */
  get pose() {
    switch (this.mode) {
      case 'walk':
        return this.walkSpeed > 100 ? 'run' : 'walk';
      case 'dragged':
        return 'held';
      case 'air':
        return 'air';
      case 'land':
        return 'sit';
      default:
        return this.action;
    }
  }

  // ---------- 大脑可以下的指令 ----------

  /** 停在原地做某个动作（sit、look、yawn、sleep……）。facing 不传就保持原朝向 */
  act(action, facing) {
    if (this.busy) return false;
    this.mode = 'idle';
    this.action = action;
    this.actSeq++;
    this.walkDir = 0;
    this.turnTimer = 0;
    this.vx = 0;
    if (facing) this.facing = facing < 0 ? -1 : 1;
    return true;
  }

  idle() {
    return this.act('sit');
  }

  walk(dir, speed = WALK_SPEED) {
    if (this.busy) return false;
    const nextDir = dir < 0 ? -1 : 1;
    if (this.mode === 'walk' && this.walkDir && this.walkDir !== nextDir) {
      this.turnTimer = speed <= 100 ? 0.34 : 0.08;
    } else if (this.mode !== 'walk') {
      this.turnTimer = 0;
    }
    this.mode = 'walk';
    this.walkSpeed = speed;
    this.walkDir = nextDir;
    this.facing = this.walkDir;
    return true;
  }

  /** 原地起跳（双击、扑鼠标、跳上窗口）。只能从地面或窗口顶边起跳 */
  jump(vx, vy) {
    if (this.busy) return false;
    this.mode = 'air';
    this.action = 'sit';
    this.walkDir = 0;
    this.turnTimer = 0;
    this.leavePerch();
    this.vx = vx;
    this.vy = vy;
    if (Math.abs(vx) > 30) this.facing = Math.sign(vx);
    return true;
  }

  // ---------- 拖拽 ----------

  startDrag() {
    this.mode = 'dragged';
    this.action = 'sit'; // 被拎起来，原来在做的事（比如睡觉）就中断了
    this.vx = 0;
    this.vy = 0;
    this.walkDir = 0;
    this.turnTimer = 0;
    this.leavePerch();
  }

  dragTo(x, y) {
    this.x = x;
    this.y = y;
  }

  /** 松手：带着鼠标甩动的速度飞出去，交给物理去处理下落 */
  endDrag(vx = 0, vy = 0) {
    if (this.mode !== 'dragged') return;
    const speed = Math.hypot(vx, vy);
    const k = speed > MAX_THROW ? MAX_THROW / speed : 1;
    this.vx = vx * k;
    this.vy = vy * k;
    this.mode = 'air';
    if (Math.abs(this.vx) > 50) this.facing = Math.sign(this.vx);
  }

  /** 直接放到某个位置（叫它回来时用）；如果在半空，会自己掉下去 */
  teleport(x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.walkDir = 0;
    this.turnTimer = 0;
    this.leavePerch();
    this.action = 'sit';
    this.mode = 'air';
  }

  // ---------- 每帧更新 ----------

  update(dt, area, platforms = []) {
    const margin = this.edgeMargin;
    let minX = area.left + margin;
    let maxX = area.right - margin;
    let ground = area.bottom;
    let openLeft = Boolean(area.openLeft);
    let openRight = Boolean(area.openRight);

    // 如果正趴在某个程序窗口顶边上：同步跟随窗口移动；窗口消失或被遮挡则脱离并自然下落
    if (this.perchId !== null && this.mode !== 'dragged' && this.mode !== 'air') {
      const plat = platforms.find((p) => p.id === this.perchId);
      const perchMargin = Math.min(margin, Math.max(24, Math.round((plat?.width ?? 0) * 0.25)));
      if (plat && plat.width >= perchMargin * 2 + 12) {
        const dx = plat.left - this.perchLeft;
        if (Math.abs(dx) > 0 && Math.abs(dx) < 400) this.x += dx;
        this.perchLeft = plat.left;
        minX = plat.left + perchMargin;
        maxX = plat.right - perchMargin;
        ground = plat.top;
        openLeft = false;
        openRight = false;
      } else {
        this.leavePerch();
      }
    }

    switch (this.mode) {
      case 'dragged':
        return;

      case 'idle':
      case 'walk': {
        if (this.y < ground - 1) {
          // 脚下的地面或窗口没了（任务栏变了、窗口移走/关了、跨到更低的副屏），掉下去
          this.vx = this.mode === 'walk' ? this.walkDir * this.walkSpeed : 0;
          this.vy = 0;
          this.action = 'sit';
          this.leavePerch();
          this.mode = 'air';
          break; // 跳出 switch，本帧就按空中处理
        }
        this.y = ground;
        if (this.mode === 'walk') {
          if (this.turnTimer > 0) {
            this.turnTimer = Math.max(0, this.turnTimer - dt);
            this.vx = 0;
          } else {
            this.vx = this.walkDir * this.walkSpeed;
            this.x += this.vx * dt;
            const hitLeft = !openLeft && this.x <= minX && this.walkDir < 0;
            const hitRight = !openRight && this.x >= maxX && this.walkDir > 0;
            if (hitLeft || hitRight) {
              this.walkDir = -this.walkDir;
              this.facing = this.walkDir;
              this.turnTimer = this.walkSpeed <= 100 ? 0.36 : 0.1;
              this.events.push({ type: 'turn' });
            }
          }
        }
        if (!openLeft && this.x < minX) this.x = minX;
        if (!openRight && this.x > maxX) this.x = maxX;
        return;
      }

      case 'land': {
        this.y = ground;
        this.vx *= Math.exp(-GROUND_FRICTION * dt);
        this.x += this.vx * dt;
        if (!openLeft && this.x < minX) {
          this.x = minX;
          this.vx = -this.vx * WALL_BOUNCE;
        } else if (!openRight && this.x > maxX) {
          this.x = maxX;
          this.vx = -this.vx * WALL_BOUNCE;
        }
        this.landTimer -= dt;
        if (this.landTimer <= 0) {
          this.mode = 'idle';
          this.vx = 0;
        }
        return;
      }
    }

    // ---- air ----
    const prevY = this.y;
    this.vy += GRAVITY * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    if (!openLeft && this.x < minX) {
      this.x = minX;
      this.vx = -this.vx * WALL_BOUNCE;
      if (Math.abs(this.vx) > 50) this.facing = Math.sign(this.vx);
    } else if (!openRight && this.x > maxX) {
      this.x = maxX;
      this.vx = -this.vx * WALL_BOUNCE;
      if (Math.abs(this.vx) > 50) this.facing = Math.sign(this.vx);
    }
    if (this.y - this.catTop < area.top && this.vy < 0) {
      this.y = area.top + this.catTop;
      this.vy = -this.vy * WALL_BOUNCE;
    }

    // 下落时优先检查是否落在某块可见程序窗口顶边上
    if (this.vy > 0 && platforms.length) {
      const landMargin = Math.min(margin, 44);
      const plat = findLandingPlatform(platforms, this.x, prevY, this.y, landMargin);
      if (plat) {
        const impact = this.vy;
        this.y = plat.top;
        this.vy = 0;
        this.perchId = plat.id;
        this.perchLeft = plat.left;
        this.events.push({ type: 'land', speed: impact, perchId: plat.id });
        this.events.push({ type: 'perch', id: plat.id });
        if (impact > HARD_LANDING || Math.abs(this.vx) > 80) {
          this.mode = 'land';
          this.landTimer = impact > HARD_LANDING ? LANDING_TIME : 0.15;
        } else {
          this.mode = 'idle';
          this.vx = 0;
        }
        return;
      }
    }

    if (this.y >= ground) {
      const impact = this.vy;
      this.y = ground;
      this.vy = 0;
      this.leavePerch();
      this.events.push({ type: 'land', speed: impact });
      if (impact > HARD_LANDING || Math.abs(this.vx) > 80) {
        this.mode = 'land';
        this.landTimer = impact > HARD_LANDING ? LANDING_TIME : 0.15;
      } else {
        this.mode = 'idle';
        this.vx = 0;
      }
    }
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

module.exports = { Pet, MODES, GRAVITY, WALK_SPEED, RUN_SPEED, EDGE_MARGIN, HARD_LANDING };
