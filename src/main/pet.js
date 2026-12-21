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
const CLIMB_SPEED = 56; // DIP/s，一步一步往上爬屏幕的平均速度
const CLIMB_STEP_DIST = 38; // 每爬这么高（1x）交替伸一次爪并留下一枚肉垫印
const SLIDE_SPEED = 115; // DIP/s，贴着屏幕玻璃慢悠悠滑落的速度
const SLIDE_MARK_DIST = 64; // 滑落每经过这么长留下一段微痕
const PEEK_INSET = 48; // 屏边偷看时猫中心离屏幕外边线的距离（1x），刚好让 peek.webp 的隐形竖边贴齐显示器物理边框
const EDGE_CLING_SPEED = 260; // 拎到屏幕边缘附近轻放（低于这个速度）会顺势扣住屏幕边

const MODES = ['idle', 'walk', 'dragged', 'air', 'land', 'climb', 'slide', 'peek'];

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
    this.climbWall = null; // 爬屏幕时贴在哪条边：'left' | 'right' | null（直接爬屏幕玻璃）
    this.climbTargetY = 0;
    this.climbSpeed = CLIMB_SPEED;
    this.climbDone = false;
    this.climbPhase = 0;
    this.climbStepDist = 0;
    this.climbFoot = -1; // 左右爪交替（-1 左爪，1 右爪）
    this.slideAge = 0;
    this.slideMarkDist = 0;
    this.peekWall = null; // 屏边偷看时藏在哪一侧：'left' | 'right'
    this.peekProgress = 0;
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

  clearScreenModes() {
    this.climbWall = null;
    this.climbDone = false;
    this.climbPhase = 0;
    this.climbStepDist = 0;
    this.slideAge = 0;
    this.slideMarkDist = 0;
    this.peekWall = null;
    this.peekProgress = 0;
  }

  /** 是否正在向上迈爪攀爬（爬到顶悬停张望时为 false） */
  get climbing() {
    return this.mode === 'climb' && !this.climbDone;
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
      case 'climb':
        return 'climb';
      case 'slide':
        return 'slide';
      case 'peek':
        return 'peek';
      default:
        return this.action;
    }
  }

  // ---------- 大脑可以下的指令 ----------

  /** 停在原地做某个动作（sit、look、yawn、sleep……）。facing 不传就保持原朝向 */
  act(action, facing) {
    if (this.busy) return false;
    this.clearScreenModes();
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
    this.clearScreenModes();
    this.mode = 'walk';
    this.walkSpeed = speed;
    this.walkDir = nextDir;
    this.facing = this.walkDir;
    return true;
  }

  /** 原地起跳（双击、扑鼠标、跳上窗口）。只能从地面、窗口顶边、爬屏或偷看时起跳 */
  jump(vx, vy) {
    if (this.busy) return false;
    this.clearScreenModes();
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

  /** 爪子扣住屏幕玻璃或屏幕左右边缘，一步一步往上爬 */
  climb(targetY, { wall = null, speed = CLIMB_SPEED } = {}) {
    if (this.busy) return false;
    this.clearScreenModes();
    this.leavePerch();
    this.mode = 'climb';
    this.action = 'climb';
    this.actSeq++;
    this.vx = 0;
    this.vy = 0;
    this.walkDir = 0;
    this.turnTimer = 0;
    this.climbWall = wall === 'left' || wall === 'right' ? wall : null;
    this.climbTargetY = targetY;
    this.climbSpeed = speed;
    this.climbDone = false;
    if (this.climbWall === 'left') this.facing = -1;
    else if (this.climbWall === 'right') this.facing = 1;
    return true;
  }

  /** 贴着屏幕玻璃慢悠悠滑落回任务栏或下方窗口 */
  slide(speed = SLIDE_SPEED) {
    if (this.busy) return false;
    this.clearScreenModes();
    this.leavePerch();
    this.mode = 'slide';
    this.action = 'slide';
    this.actSeq++;
    this.vx = 0;
    this.vy = speed;
    this.walkDir = 0;
    this.turnTimer = 0;
    return true;
  }

  /** 半个身子躲出屏幕外沿，露出小脑袋和一只爪子偷看桌面 */
  peek(wall) {
    if (this.busy) return false;
    const side = wall === 'right' ? 'right' : 'left';
    this.clearScreenModes();
    this.leavePerch();
    this.mode = 'peek';
    this.action = 'peek';
    this.actSeq++;
    this.peekWall = side;
    this.peekProgress = 0;
    this.facing = side === 'left' ? 1 : -1;
    this.vx = 0;
    this.vy = 0;
    this.walkDir = 0;
    this.turnTimer = 0;
    return true;
  }

  // ---------- 拖拽 ----------

  startDrag() {
    this.clearScreenModes();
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

  /**
   * 拎到屏幕左/右外边缘半空中轻轻放手时，顺势一爪扣住屏幕边开始攀爬。
   * 返回 { wall: 'left' | 'right' }；不满足条件返回 null（由调用方走普通 endDrag 下落）。
   */
  tryEdgeCling(area, vx = 0, vy = 0) {
    if (this.mode !== 'dragged' || !area) return null;
    if (Math.hypot(vx, vy) > EDGE_CLING_SPEED) return null;
    const minOffGround = Math.round(90 * this.scale);
    if (this.y > area.bottom - minOffGround || this.y < area.top + this.catTop + 36) return null;
    const tol = this.edgeMargin + 26;
    let wall = null;
    if (!area.openLeft && this.x <= area.left + tol) wall = 'left';
    else if (!area.openRight && this.x >= area.right - tol) wall = 'right';
    if (!wall) return null;

    const clingX = wall === 'left'
      ? area.left + Math.round(this.edgeMargin * 0.72)
      : area.right - Math.round(this.edgeMargin * 0.72);
    this.x = clingX;
    this.mode = 'idle';
    const targetY = Math.max(area.top + this.catTop + 36, this.y - Math.round(120 * this.scale));
    this.climb(targetY, { wall });
    return { wall };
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
    this.clearScreenModes();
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

      case 'climb': {
        const minY = area.top + this.catTop + 20;
        const targetY = clamp(this.climbTargetY, minY, Math.max(minY, ground - 40));
        if (this.climbWall === 'left' && !openLeft) {
          const wallX = area.left + Math.round(margin * 0.72);
          this.x += (wallX - this.x) * Math.min(1, 10 * dt);
        } else if (this.climbWall === 'right' && !openRight) {
          const wallX = area.right - Math.round(margin * 0.72);
          this.x += (wallX - this.x) * Math.min(1, 10 * dt);
        } else {
          if (!openLeft && this.x < minX) this.x = minX;
          if (!openRight && this.x > maxX) this.x = maxX;
        }
        if (!this.climbDone) {
          this.climbPhase += dt * Math.PI * 2 * 1.45;
          // 节奏感：伸爪发力时往上窜一下，扣稳换爪时短暂蓄力
          const cadence = 0.45 + 0.55 * Math.abs(Math.sin(this.climbPhase));
          const dy = this.climbSpeed * cadence * dt;
          this.y -= dy;
          this.climbStepDist += dy;
          const stepLen = CLIMB_STEP_DIST * this.scale;
          while (this.climbStepDist >= stepLen) {
            this.climbStepDist -= stepLen;
            this.climbFoot = -this.climbFoot;
            this.events.push({
              type: 'climb-step',
              x: this.x + this.climbFoot * 20 * this.scale,
              y: this.y - this.catTop * 0.68,
              side: this.climbFoot,
              wall: this.climbWall,
            });
          }
          if (this.y <= targetY) {
            this.y = targetY;
            this.climbDone = true;
            this.events.push({ type: 'climb-top' });
          }
        }
        return;
      }

      case 'slide': {
        const prevY = this.y;
        this.slideAge += dt;
        const speed = Math.min(185, (this.vy || SLIDE_SPEED) + 26 * dt);
        this.vy = speed;
        const eff = speed * (0.76 + 0.24 * Math.sin(this.slideAge * 11));
        const dy = eff * dt;
        this.y += dy;
        this.slideMarkDist += dy;
        const markStep = SLIDE_MARK_DIST * this.scale;
        if (this.slideMarkDist >= markStep) {
          this.slideMarkDist -= markStep;
          this.events.push({
            type: 'slide-mark',
            x: this.x,
            y: this.y - this.catTop * 0.55,
          });
        }
        // 滑落过程中如果正好经过可见程序窗口顶边，也会稳稳落上去
        if (platforms.length) {
          const landMargin = Math.min(margin, 44);
          const plat = findLandingPlatform(platforms, this.x, prevY, this.y, landMargin);
          if (plat) {
            this.y = plat.top;
            this.vy = 0;
            this.perchId = plat.id;
            this.perchLeft = plat.left;
            this.clearScreenModes();
            this.mode = 'idle';
            this.action = 'sit';
            this.events.push({ type: 'land', speed: Math.min(eff, 220), perchId: plat.id });
            this.events.push({ type: 'perch', id: plat.id });
            return;
          }
        }
        if (this.y >= ground) {
          this.y = ground;
          this.vy = 0;
          this.leavePerch();
          this.clearScreenModes();
          this.mode = 'idle';
          this.action = 'sit';
          this.events.push({ type: 'land', speed: Math.min(eff, 220) });
        }
        return;
      }

      case 'peek': {
        this.y = ground;
        this.peekProgress = Math.min(1, this.peekProgress + dt * 3.8);
        const inset = Math.round(PEEK_INSET * this.scale);
        const targetX = this.peekWall === 'right' ? area.right - inset : area.left + inset;
        this.x += (targetX - this.x) * Math.min(1, 10 * dt);
        this.facing = this.peekWall === 'right' ? -1 : 1;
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

module.exports = {
  Pet, MODES, GRAVITY, WALK_SPEED, RUN_SPEED, EDGE_MARGIN, HARD_LANDING,
  CLIMB_SPEED, SLIDE_SPEED, PEEK_INSET, EDGE_CLING_SPEED,
};
