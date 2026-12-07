// 行为大脑：决定猫接下来做什么。
//
// 三个需求值（0~100）随时间和行为变化：
//   精力 energy  —— 醒着时慢慢下降（走路、追鼠标降得快，深夜也降得快），睡觉时恢复
//   无聊 boredom —— 发呆时上升，走动时下降；越无聊越想溜达
//   心情 mood    —— 慢慢回到 60；点它、摸它、喂它会变好，连点惹它会变差
//
// 每个行为结束时，按需求值算出各行为的权重，加权随机选下一个。
// 刚做过的行为权重打折，有些行为有冷却时间，所以不会机械地重复。
//
// 睡觉是一串连续动作：犯困 → 打哈欠 → 睡觉 → （睡够了）→ 打哈欠/伸懒腰。
// 用户离开电脑（一段时间没碰键鼠，或锁屏）时猫也去睡，用户回来时醒。
//
// 互动（第 4 步）：
//   单击 → 开心；双击 → 跳起来；睡着时点它 → 吓一跳，然后伸懒腰
//   2 秒内连点 5 下 → 生气，走开、背对你一阵子；生气期间点它只会扭头不理
//   在它身上来回轻轻晃鼠标 → 当作摸头，眯眼享受；生气时摸 2 秒就消气；睡着时摸它会在梦里开心
//   在它附近快速晃鼠标 → 追鼠标，追到跟前、鼠标又不太高时就蹲下扑上去
//   右键菜单：喂小鱼干、逗猫棒（追 15 秒）、睡觉 / 叫醒
//
// 特效和声音（第 6 步）：行为开始时发出 { type: 'fx' } 和 { type: 'sound' } 事件，页面去放。
// 跳之前先蹲一下（windup）；有逐帧动画的循环动作，时长取整圈（loopFit），不在半路切走。
//
// 过渡动作：自己换动作时姿势差得多（侧身走着 → 正面坐下、坐着 → 趴下睡），先做个过渡
// （转身坐下、趴下，以及倒着播的站起来、醒来坐起）。只在有过渡动画时做；对人的反应不等过渡，马上做。
// 被用力甩下来摔晕（onLand）。
//
// 不依赖 Electron，方便单独测试。

const { RUN_SPEED, EDGE_MARGIN } = require('./pet');

const AWAY_AFTER = 180; // 用户多少秒没碰键鼠算离开

const DOUBLE_CLICK = 0.3; // 两次点击间隔小于这个算双击
const ANGRY_CLICKS = 5; // ANGRY_WINDOW 秒内点这么多下会生气
const ANGRY_WINDOW = 2;
const GRUMPY_TIME = 20; // 生气后多久不理人
const STROKE_GAP = 0.6; // 摸头的鼠标动作间隔超过这个算停了
const CALM_DOWN = 2; // 生气时连续摸这么久就消气
const FEED_COOLDOWN = 60; // 吃完多久内再喂会不吃

const CHASE_TRIGGER = 550; // 0.6 秒内鼠标移动超过这么多（DIP）算“在逗它”
const CHASE_NEAR_X = 420; // 鼠标离猫水平这么近才会注意到
const CHASE_NEAR_Y = 380; // 鼠标离地面这么高以内才会注意到
const CHASE_QUIET_END = 1.8; // 鼠标停下这么久，追逐结束
const CHASE_FAR_END = 900; // 鼠标跑这么远，追逐结束
const POUNCE_HEIGHT = 260; // 鼠标离地面这么高以内才扑
const PLAY_TIME = 15; // 菜单“逗猫棒”的追逐时长
const DIZZY_SPEED = 2300; // 落地速度（DIP/秒）超过这个就摔晕了

// fx / sound：开始时放的特效和声音（声音的名字见 assets/sounds/sounds.json）
// loopFit：有循环动画时，时长取整圈；windup：起跳前蹲多久（秒）
// clip：过渡动作借用哪个动画（倒着播），时长跟着它；facing: 'next' 表示朝向和下一个动作一致
const BEHAVIORS = {
  // 自己会做的
  sit: { pose: 'sit', duration: [3, 8], loopFit: true },
  look: { pose: 'look', duration: [2.5, 6], facing: 'random', loopFit: true }, // 侧身张望
  walk: { walk: 'random', duration: [3, 9] },
  stretch: { pose: 'stretch', duration: [2.4, 2.4], facing: 'random', cooldown: 60 },
  drowsy: { pose: 'drowsy', duration: [3, 5], loopFit: true }, // 犯困点头
  yawn: { pose: 'yawn', duration: [2.6, 2.6], cooldown: 30, sound: 'yawn' },
  sleep: { pose: 'sleep', duration: [40, 40] }, // 至少睡这么久，之后精力满了才自然醒
  // 对人的反应
  happy: { pose: 'happy', duration: [1.6, 1.6], fx: 'hearts', sound: 'meow', needs: { mood: 4 } },
  surprised: { pose: 'surprised', duration: [1.1, 1.1], fx: 'shock', sound: 'yelp', needs: { mood: -5 } },
  angry: { pose: 'angry', duration: [1.8, 1.8], fx: 'anger', sound: 'hiss', needs: { mood: -25 } },
  sulk: { walk: 'away', duration: [2.5, 4] }, // 气呼呼地走开
  pout: { pose: 'pout', duration: [5, 8], loopFit: true }, // 背对着你生闷气
  refuse: { pose: 'refuse', duration: [1.8, 1.8], fx: 'huff', sound: 'huff' }, // 背过身去，回头瞥一眼，哼一声
  dizzy: { pose: 'dizzy', duration: [2.2, 2.2], fx: 'dizzy', needs: { mood: -3 } }, // 摔晕了
  petted: { pose: 'petted', duration: [0.9, 0.9] }, // 被摸时一直续上（呼噜声由页面跟着姿势放）
  eat: { pose: 'eat', duration: [2.4, 2.4], fx: 'fish', sound: 'nom', loopFit: true, needs: { energy: 15, mood: 15, boredom: -10 } },
  hop: { hop: true, windup: 0.16, duration: [0.36, 0.36], sound: 'trill' }, // 先蹲一下再跳
  chase: { chase: true, duration: [12, 12], allowAir: true },
  // 过渡动作（有动画时才做，见 transitionBefore）
  sitdown: { pose: 'sitdown', duration: [1.2, 1.2] }, // 侧身站着 → 转过来正面坐下
  standup: { pose: 'standup', clip: 'sitdown', facing: 'next', duration: [1.2, 1.2] }, // 倒着播：站起来转过身去
  liedown: { pose: 'liedown', duration: [2.2, 2.2] }, // 坐着 → 趴下
  getup: { pose: 'getup', clip: 'liedown', duration: [2.2, 2.2] }, // 倒着播：醒来坐起
};

// 每个姿势看上去的样子，用来判断换动作时要不要过渡
const STANCE = {
  walk: 'side', run: 'side', look: 'side', stretch: 'side', crouch: 'side', standup: 'side',
  sit: 'front', drowsy: 'front', yawn: 'front', happy: 'front', surprised: 'front', angry: 'front',
  petted: 'front', eat: 'front', dizzy: 'front', sitdown: 'front', getup: 'front',
  sleep: 'lying', liedown: 'lying',
  pout: 'back', refuse: 'back',
};
const TRANSITIONS = { 'side>front': 'sitdown', 'front>side': 'standup', 'front>lying': 'liedown', 'lying>front': 'getup', 'lying>side': 'getup' };
const CALM = ['sit', 'look', 'walk', 'stretch', 'drowsy', 'yawn', 'sleep']; // 自己做的事，换的时候可以先过渡

const SLEEP_CHAIN = ['drowsy', 'yawn', 'sleep'];
const SLEEPING_IN = [...SLEEP_CHAIN, 'liedown']; // 正在去睡的路上
const DISTRACTIBLE = ['sit', 'look', 'walk', 'stretch', 'yawn']; // 这些行为中途可以被鼠标吸引去追

// 需求值每秒的变化量，按猫当前的状态分类
const RATES = {
  energy: { sleep: 0.35, walk: -0.13, rest: -0.07, excited: -0.2 },
  boredom: { sleep: -0.1, walk: -0.6, rest: 0.25, excited: -1 },
  mood: { sleep: 0, walk: 0, rest: 0, excited: 0.3 },
};
const NIGHT_DRAIN = 1.4; // 23 点到 7 点精力掉得快
const SLEEPY = 30; // 精力低于这个开始想睡
const EXHAUSTED = 10; // 低于这个直接去睡
const RESTED = 95; // 睡到这个才自然醒
const REPEAT_PENALTY = 0.35; // 和上一个行为相同时权重乘这个；连着重复 n 次就乘 n 次

class Brain {
  /**
   * durations：覆盖某些行为的时长（秒，或 [最短, 最长]）。有了逐帧动画后，
   * 一次性动作（打哈欠、伸懒腰……）按动画的实际长度来，免得播到一半被切走。
   * loops：循环动画一圈多长（秒），按姿势名。标了 loopFit 的行为时长取整圈。
   */
  constructor({ rng = Math.random, energy, boredom = 30, mood = 60, durations = {}, loops = {} } = {}) {
    this.rng = rng;
    this.loops = loops;
    this.durations = {};
    for (const [name, d] of Object.entries(durations)) {
      if (BEHAVIORS[name]) this.durations[name] = Array.isArray(d) ? d : [d, d];
    }
    for (const [name, def] of Object.entries(BEHAVIORS)) {
      if (def.clip && this.durations[def.clip]) this.durations[name] = this.durations[def.clip];
    }
    this.planned = null; // 过渡之后要做的动作和它的朝向 { name, facing }，过渡时就要知道往哪边转
    // 刚启动时精力 40~70：放着不管几分钟就能看到它犯困睡觉；睡饱后能清醒十来分钟
    this.needs = { energy: energy ?? 40 + rng() * 30, boredom, mood };
    this.clock = 0; // 大脑自己的时钟（秒）
    this.current = null; // { name, duration, elapsed }
    this.queue = []; // 接下来必须依次做的行为（睡觉、醒来的连续动作）
    this.reaction = null; // 待执行的反应 { name, follow }，下一帧打断当前行为
    this.lastName = null;
    this.repeatCount = 0; // lastName 连续出现了几次
    this.cooldowns = {};
    this.userAway = false;
    this.events = [];

    this.clickQueue = []; // 还没处理的点击时间
    this.recentClicks = [];
    this.pendingClick = null; // 等着看是不是双击的那次单击
    this.grumpyUntil = 0;
    this.lastStroke = -Infinity;
    this.strokeStart = null;
    this.lastDreamHeart = -Infinity;
    this.lastFed = -Infinity;
    this.playUntil = 0; // 逗猫棒时间
    this.chase = null; // 追鼠标的内部状态
    this.trail = []; // 最近 1.5 秒的鼠标位置 { t, x, y }
  }

  get grumpy() {
    return this.grumpyUntil > this.clock;
  }

  get sleeping() {
    return this.current?.name === 'sleep';
  }

  // ---------- 外部输入 ----------

  /** 猫被单击了一下（双击、连点由大脑自己根据时间判断） */
  onClick() {
    this.clickQueue.push(this.clock);
  }

  /** 鼠标在猫身上来回轻晃（页面判断出来的摸头动作），持续摸会持续调用 */
  onStroke() {
    if (this.clock - this.lastStroke > STROKE_GAP) this.strokeStart = this.clock;
    this.lastStroke = this.clock;
  }

  /** 落地了（speed：落地速度）。被用力甩下来就摔晕，等落地缓冲完再晕 */
  onLand(speed) {
    if (speed >= DIZZY_SPEED) this.react('dizzy');
  }

  /** 右键菜单：feed 喂小鱼干 / play 逗猫棒 / sleep 去睡 / wake 叫醒 */
  command(name) {
    switch (name) {
      case 'feed':
        if (this.clock - this.lastFed < FEED_COOLDOWN) this.react('refuse');
        else {
          this.lastFed = this.clock;
          this.react('eat');
        }
        break;
      case 'play':
        if (this.needs.energy < 15) {
          this.react('yawn'); // 太困了，玩不动
        } else {
          this.playUntil = this.clock + PLAY_TIME;
          this.react(this.sleeping ? 'stretch' : 'chase', this.sleeping ? ['chase'] : []);
        }
        break;
      case 'sleep':
        if (!this.sleeping) this.react(SLEEP_CHAIN[0], SLEEP_CHAIN.slice(1));
        break;
      case 'wake':
        if (this.sleeping) this.react('stretch');
        break;
    }
  }

  /** 打断当前行为，下一帧开始做 name，然后依次做 follow */
  react(name, follow = []) {
    this.reaction = { name, follow };
  }

  // ---------- 每帧 ----------

  /**
   * env = { area, userIdleSec, hour, locked, cursor }
   *   area        猫所在显示器的工作区 { left, right, top, bottom }
   *   userIdleSec 用户多少秒没碰键鼠
   *   hour        当前几点（0~23）
   *   locked      是否锁屏 / 休眠
   *   cursor      鼠标的屏幕坐标 { x, y }
   */
  update(dt, pet, env) {
    this.clock += dt;
    const now = this.clock;
    this.tickNeeds(dt, pet, env);
    this.tickPresence(env);
    this.trackCursor(now, env);
    for (const k of Object.keys(this.cooldowns)) this.cooldowns[k] -= dt;
    this.tickClicks(now);
    this.tickStroking(dt, now, pet);

    if (pet.busy) {
      // 被拎起：当前行为作废。在空中、刚落地：除了追鼠标（扑出去也算在追），其余作废，落地后重新决定
      const keep = pet.mode !== 'dragged' && this.current && BEHAVIORS[this.current.name].allowAir;
      if (this.current && !keep) {
        this.remember(this.current.name);
        this.current = null;
        this.queue = [];
        this.chase = null;
      }
      if (pet.mode === 'dragged') this.reaction = null;
      return;
    }

    if (this.reaction) {
      const { name, follow } = this.reaction;
      this.reaction = null;
      if (this.current) this.remember(this.current.name);
      this.current = null;
      this.chase = null;
      this.queue = [name, ...follow];
    } else if (this.current) {
      if (DISTRACTIBLE.includes(this.current.name) && this.wantsChase(now, pet, env)) {
        this.remember(this.current.name);
        this.queue = [];
        this.begin('chase', pet, env);
        return;
      }
      this.current.elapsed += dt;
      if (this.current.name === 'chase') this.tickChase(dt, now, pet, env);
      if (this.current.windup !== undefined) this.tickWindup(pet);
      if (!this.isDone(this.current)) return;
      this.finish(this.current);
    }
    const next = this.queue.length ? this.queue.shift() : this.choose();
    this.begin(next, pet, env);
  }

  // ---------- 需求值 ----------

  tickNeeds(dt, pet, env) {
    let kind = 'rest';
    if (pet.mode === 'dragged' || pet.mode === 'air' || this.current?.name === 'chase') kind = 'excited';
    else if (pet.mode === 'walk') kind = 'walk';
    else if (pet.mode === 'idle' && pet.action === 'sleep') kind = 'sleep';

    const night = env.hour >= 23 || env.hour < 7;
    let dEnergy = RATES.energy[kind];
    if (dEnergy < 0 && night) dEnergy *= NIGHT_DRAIN;

    const n = this.needs;
    n.energy = clamp(n.energy + dEnergy * dt, 0, 100);
    n.boredom = clamp(n.boredom + RATES.boredom[kind] * dt, 0, 100);
    n.mood = clamp(n.mood + RATES.mood[kind] * dt + (60 - n.mood) * 0.01 * dt, 0, 100);
  }

  // ---------- 用户在不在 ----------

  tickPresence(env) {
    const away = Boolean(env.locked) || env.userIdleSec >= AWAY_AFTER;
    if (away === this.userAway) return;
    this.userAway = away;
    this.emit({ type: away ? 'user-away' : 'user-back' });

    const name = this.current?.name;
    if (away) {
      // 主人走了：不在睡觉流程里的话，马上开始犯困
      if (!SLEEPING_IN.includes(name)) this.react(SLEEP_CHAIN[0], SLEEP_CHAIN.slice(1));
      return;
    }
    this.emit({ type: 'sound', name: 'trill' }); // 主人回来了，咕噜一声打招呼
    if (name === 'sleep') {
      // 主人回来了：醒过来伸个懒腰
      this.react('stretch');
    } else if (SLEEPING_IN.includes(name)) {
      // 正要睡还没睡着：不睡了
      this.queue = [];
    }
  }

  // ---------- 点击 ----------

  tickClicks(now) {
    for (const t of this.clickQueue) this.handleClick(t);
    this.clickQueue = [];
    // 单击后等一小会儿，确定不是双击，再开心
    if (this.pendingClick !== null && now - this.pendingClick >= DOUBLE_CLICK) {
      this.pendingClick = null;
      this.react('happy');
    }
  }

  handleClick(t) {
    this.recentClicks = this.recentClicks.filter((c) => t - c < ANGRY_WINDOW);
    this.recentClicks.push(t);

    if (this.sleeping && !this.reaction) {
      this.pendingClick = null;
      this.react('surprised', ['stretch']); // 被点醒，吓一跳
      return;
    }
    if (this.recentClicks.length >= ANGRY_CLICKS) {
      this.recentClicks = [];
      this.pendingClick = null;
      this.grumpyUntil = t + GRUMPY_TIME;
      this.react('angry', ['sulk', 'pout']);
      this.emit({ type: 'grumpy' });
      return;
    }
    if (this.grumpyUntil > t) {
      this.pendingClick = null;
      // 还在生气，扭头不理。刚被点生气、还没来得及发作（比如正在半空中）的，先让它把气发出来
      if (this.reaction?.name !== 'angry') this.react('refuse');
      return;
    }
    if (this.pendingClick !== null && t - this.pendingClick < DOUBLE_CLICK) {
      this.pendingClick = null;
      this.react('hop');
      return;
    }
    this.pendingClick = t;
  }

  // ---------- 摸头 ----------

  tickStroking(dt, now, pet) {
    if (now - this.lastStroke >= STROKE_GAP) return;
    this.needs.mood = clamp(this.needs.mood + 6 * dt, 0, 100);
    const name = this.current?.name;

    if (this.grumpy) {
      if (now - this.strokeStart >= CALM_DOWN) {
        this.grumpyUntil = 0;
        this.react('happy');
        this.emit({ type: 'calm' });
      }
      return;
    }
    if (this.sleeping) {
      // 睡着时摸它：不醒，在梦里冒爱心
      if (now - this.lastDreamHeart > 0.8) {
        this.lastDreamHeart = now;
        this.emit({ type: 'fx', fx: 'heart' });
      }
      return;
    }
    if (name === 'petted') {
      this.current.elapsed = 0; // 还在摸，继续享受
    } else if (name !== 'chase' && !this.reaction && !pet.busy) {
      this.react('petted');
    }
  }

  // ---------- 追鼠标 ----------

  trackCursor(now, env) {
    if (!env.cursor) return;
    this.trail.push({ t: now, x: env.cursor.x, y: env.cursor.y });
    while (this.trail.length > 2 && now - this.trail[0].t > 1.5) this.trail.shift();
  }

  /** 最近 seconds 秒鼠标走过的路程 */
  cursorPath(now, seconds) {
    let sum = 0;
    for (let i = 1; i < this.trail.length; i++) {
      if (this.trail[i].t < now - seconds) continue;
      sum += Math.hypot(this.trail[i].x - this.trail[i - 1].x, this.trail[i].y - this.trail[i - 1].y);
    }
    return sum;
  }

  wantsChase(now, pet, env) {
    const c = env.cursor;
    if (!c || this.grumpy || this.userAway) return false;
    if ((this.cooldowns.chase ?? 0) > 0) return false;
    if (now - this.lastStroke < 1) return false; // 正在摸它，不是在逗它
    if (now < this.playUntil) return true; // 逗猫棒时间
    if (this.needs.energy < 15 || this.needs.mood < 25) return false;
    const near = Math.abs(c.x - pet.x) < CHASE_NEAR_X && c.y > env.area.bottom - CHASE_NEAR_Y && c.y < env.area.bottom + 60;
    return near && this.cursorPath(now, 0.6) > CHASE_TRIGGER;
  }

  tickChase(dt, now, pet, env) {
    const cs = this.chase;
    const c = env.cursor;
    if (!cs || !c) {
      this.current.elapsed = Infinity;
      return;
    }
    const forced = now < this.playUntil;
    const a = env.area;
    const tx = clamp(c.x, a.left + EDGE_MARGIN, a.right - EDGE_MARGIN); // 跑不到屏幕边缘外
    const dx = tx - pet.x;
    const height = a.bottom - c.y; // 鼠标离地面多高
    cs.pounceCooldown -= dt;

    // 不是逗猫棒时间的话：鼠标停下来或跑远了，就不追了
    cs.quiet = this.cursorPath(now, 0.5) < 25 ? cs.quiet + dt : 0;
    if (!forced && (cs.quiet > CHASE_QUIET_END || Math.abs(c.x - pet.x) > CHASE_FAR_END)) {
      this.current.elapsed = Infinity;
      return;
    }
    if (forced) this.current.duration = Math.max(this.current.duration, this.current.elapsed + (this.playUntil - now));

    const toward = Math.sign(dx) || pet.facing;
    if (cs.phase === 'crouch') {
      // 蹲下瞄准一小会儿，然后扑出去
      cs.crouch -= dt;
      pet.act('crouch', toward);
      if (cs.crouch <= 0) {
        const vx = clamp(dx * 3, -450, 450);
        const vy = -(550 + clamp(height, 0, POUNCE_HEIGHT) * 2.4);
        pet.jump(vx, vy);
        cs.phase = 'run';
        cs.pounceCooldown = 1;
        this.emit({ type: 'pounce' });
      }
      return;
    }

    const close = Math.abs(dx) < (pet.mode === 'walk' ? 28 : 55); // 有回差，免得在目标附近来回抖
    if (!close) {
      pet.walk(toward, RUN_SPEED);
    } else if (height > -30 && height < POUNCE_HEIGHT && cs.pounceCooldown <= 0 && Math.abs(c.x - tx) < 5) {
      cs.phase = 'crouch';
      cs.crouch = 0.45;
      pet.act('crouch', toward);
    } else {
      pet.act('crouch', toward); // 鼠标太高或在够不着的地方：蹲着盯着看
    }
  }

  /** 蹲够了就跳（双击）。跳起来以后身体在空中，这个行为就交还给物理了 */
  tickWindup(pet) {
    const cur = this.current;
    if (cur.elapsed < cur.windup) return;
    delete cur.windup;
    pet.jump(0, -900);
  }

  // ---------- 行为的开始与结束 ----------

  isDone(cur) {
    if (cur.name === 'sleep') {
      if (this.userAway) return false;
      return cur.elapsed >= cur.duration && this.needs.energy >= RESTED;
    }
    return cur.elapsed >= cur.duration;
  }

  remember(name) {
    this.repeatCount = name === this.lastName ? this.repeatCount + 1 : 1;
    this.lastName = name;
  }

  finish(cur) {
    this.remember(cur.name);
    if (cur.name === 'chase') {
      this.chase = null;
      this.cooldowns.chase = 5;
      this.playUntil = 0;
    }
    if (cur.name === 'sleep' && !this.queue.length) {
      // 自然醒：有时先打个哈欠，再伸懒腰
      this.queue = this.rng() < 0.5 ? ['yawn', 'stretch'] : ['stretch'];
    }
  }

  choose() {
    const n = this.needs;
    if (this.userAway || n.energy < EXHAUSTED) {
      this.queue = SLEEP_CHAIN.slice(1);
      return SLEEP_CHAIN[0];
    }

    const weights = {
      sit: 3,
      look: 2 + Math.max(0, 50 - n.mood) / 15, // 心情差时更爱一个人待着
      walk: 1.5 + n.boredom / 20, // 越无聊越想溜达
      stretch: 0.6,
      yawn: n.energy < 50 ? 0.5 + (50 - n.energy) / 12 : 0.15, // 越困越常打哈欠
      nap: n.energy < SLEEPY ? 2 + (SLEEPY - n.energy) / 3 : 0, // 去睡觉（整串动作）
    };
    for (const name of Object.keys(weights)) {
      if ((this.cooldowns[name] ?? 0) > 0) weights[name] = 0;
      if (name === this.lastName) weights[name] *= REPEAT_PENALTY ** this.repeatCount;
    }

    const picked = weightedPick(weights, this.rng);
    if (picked === 'nap') {
      this.queue = SLEEP_CHAIN.slice(1);
      return SLEEP_CHAIN[0];
    }
    return picked;
  }

  begin(name, pet, env) {
    // 过渡之后接着做的那个动作，朝向在过渡开始时就定好了
    let planned = this.planned?.name === name ? this.planned : null;
    this.planned = null;
    const via = this.transitionBefore(name, pet);
    if (via) {
      this.queue.unshift(name);
      this.planned = { name, facing: planned ? planned.facing : this.pickFacing(BEHAVIORS[name], pet, env) };
      planned = null;
      name = via;
    }

    const def = BEHAVIORS[name];
    const [lo, hi] = this.durations[name] ?? def.duration;
    let duration = lo + (hi - lo) * this.rng();
    const loop = def.loopFit && this.loops[def.pose];
    if (loop) duration = Math.max(1, Math.round(duration / loop)) * loop;
    let facing;
    if (def.facing === 'next') facing = this.planned?.facing;
    else facing = planned ? planned.facing : this.pickFacing(def, pet, env);

    if (def.walk) {
      pet.walk(facing);
    } else if (def.hop) {
      pet.act('crouch'); // 先蹲下，tickWindup 里再跳
    } else if (def.chase) {
      this.chase = { phase: 'run', crouch: 0, pounceCooldown: 0.3, quiet: 0 };
    } else {
      pet.act(def.pose, facing);
    }

    if (def.needs) {
      for (const [k, v] of Object.entries(def.needs)) this.needs[k] = clamp(this.needs[k] + v, 0, 100);
    }
    if (def.fx) this.emit({ type: 'fx', fx: def.fx });
    if (def.sound) this.emit({ type: 'sound', name: def.sound });
    if (def.cooldown) this.cooldowns[name] = def.cooldown;
    this.current = { name, duration, elapsed: 0 };
    if (def.windup) this.current.windup = def.windup;
    this.emit({ type: 'behavior', name, duration: Math.round(duration * 10) / 10 });
  }

  /** 这个行为开始时朝哪边：走路是走的方向，随机朝向的抽一个，其余不变（undefined） */
  pickFacing(def, pet, env) {
    if (def.walk === 'away') {
      const cursorX = env.cursor?.x ?? pet.x;
      let dir = pet.x >= cursorX ? 1 : -1; // 背离鼠标的方向
      // 那边已经是墙了就往另一边走
      if ((dir > 0 && pet.x > env.area.right - EDGE_MARGIN - 40) || (dir < 0 && pet.x < env.area.left + EDGE_MARGIN + 40)) dir = -dir;
      return dir;
    }
    if (def.walk) {
      // 越靠近左边越可能往右走，免得总在边上掉头
      const a = env.area;
      const frac = (pet.x - a.left) / Math.max(1, a.right - a.left);
      return this.rng() < 1 - frac ? 1 : -1;
    }
    if (def.facing === 'random') return this.rng() < 0.5 ? -1 : 1;
    return undefined;
  }

  /** 自己换动作、姿势又差得多时，先做哪个过渡动作；不用过渡（或没有过渡动画）返回 null */
  transitionBefore(name, pet) {
    if (!CALM.includes(name)) return null;
    const def = BEHAVIORS[name];
    const from = STANCE[pet.pose];
    const to = STANCE[def.walk ? 'walk' : def.pose];
    const via = from && to ? TRANSITIONS[`${from}>${to}`] : null;
    return via && this.durations[via] ? via : null;
  }

  // ---------- 小工具 ----------

  emit(e) {
    this.events.push(e);
  }

  takeEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}

function weightedPick(weights, rng) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [name, w] of entries) {
    r -= w;
    if (r <= 0) return name;
  }
  return entries[entries.length - 1][0];
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

module.exports = { Brain, BEHAVIORS, AWAY_AFTER, SLEEPY, RESTED, DOUBLE_CLICK, GRUMPY_TIME, FEED_COOLDOWN, DIZZY_SPEED };
