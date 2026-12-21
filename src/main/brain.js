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

const { GRAVITY, RUN_SPEED, EDGE_MARGIN } = require('./pet');
const { findJumpPlatform } = require('./windows');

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
const CATCH_RADIUS = 75; // 扑出去在空中离鼠标这么近算扑中了
const PLAY_TIME = 15; // 菜单“逗猫棒”的追逐时长
const DIZZY_SPEED = 2300; // 落地速度（DIP/秒）超过这个就摔晕了

const CURIOUS_MIN_X = 40; // 鼠标靠近到这个水平区间会引起好奇歪头盯看
const CURIOUS_MAX_X = 260;
const CURIOUS_MAX_Y = 260;
const CURIOUS_DWELL = 0.4; // 在好奇区有轻缓活动并停留这么久触发好奇
const PAW_MAX_X = 135; // 好奇盯看时鼠标凑到这么近轻晃就会伸爪轻拍
const PAW_MAX_Y = 190;
const FLINCH_APPROACH = 1100; // 鼠标直冲猫脸的逼近速度（DIP/秒）超过这个会吓得往后一缩
const DRAG_PROTEST_TIME = 3.5; // 拎在空中超过这么久不放手会抗议挣扎
const DRAG_DIZZY_SHAKE = 2400; // 拎着短时间内剧烈狂晃这么长路程落地也会晕
const NUZZLE_AFTER = 3.2; // 连续摸头超过这么久，停手后会意犹未尽地蹭蹭撒娇
const WHEEL_PAW_TICKS = 6; // 0.6 秒内快速猛滚滚轮这么多次会痒得伸爪轻拍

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
  groom: { pose: 'groom', duration: [2.8, 4.5], loopFit: true, cooldown: 55, needs: { mood: 2 } }, // 舔毛洗脸
  // 对人的反应
  happy: { pose: 'happy', duration: [1.6, 1.6], fx: 'hearts', sound: 'meow', needs: { mood: 4 } },
  curious: { pose: 'curious', duration: [2.4, 3.8], fx: 'curious', loopFit: true, cooldown: 10, needs: { boredom: -6 } }, // 好奇歪头盯鼠标
  paw: { pose: 'paw', duration: [1.1, 1.1], fx: 'paw', sound: 'trill', cooldown: 4, needs: { mood: 3, boredom: -8 } }, // 伸爪轻拍鼠标
  nuzzle: { pose: 'nuzzle', duration: [1.8, 1.8], fx: 'hearts', sound: 'trill', needs: { mood: 6 } }, // 久摸后撒娇蹭蹭
  squish: { pose: 'squish', duration: [0.6, 0.6], needs: { mood: 2 } }, // 长按揉脸/捏团子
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
  // 实体道具与爬窗口（v0.3）
  fetch: { fetch: true, duration: [16, 16], allowAir: true }, // 奔跑去捡扔在桌面的小鱼干
  yarnPlay: { yarnPlay: true, duration: [22, 22], allowAir: true }, // 追着蓝毛线球拍飞弹墙玩耍
  perchJump: { perchJump: true, windup: 0.2, duration: [0.45, 0.45], sound: 'trill', cooldown: 35 }, // 瞄准跳上程序窗口顶边
  hopDown: { hopDown: true, windup: 0.16, duration: [0.35, 0.35], sound: 'trill', cooldown: 20 }, // 从窗口跳回任务栏
  // 屏幕互动（第四面墙）：均已拥有专属逐帧视频动画，循环动作按整圈对齐、一次性动作精确匹配动画时长
  screenClimb: { screenClimb: true, pose: 'climb', duration: [5.0, 8.0], cooldown: 55, needs: { boredom: -16, mood: 5, energy: -4 } }, // 扣住屏幕一步步往上爬
  screenSlide: { screenSlide: true, pose: 'slide', duration: [8.0, 8.0], sound: 'slide', needs: { boredom: -6, mood: 4 } }, // 贴着屏幕玻璃慢悠悠滑落
  screenRub: { pose: 'rub', duration: [3.5, 4.5], loopFit: true, fx: 'hearts', cooldown: 50, needs: { mood: 5, boredom: -6 } }, // 贴屏蹭蹭求撸（页面跟着姿势放轻柔呼噜声，收到抚摸时咕噜撒娇）
  screenScratch: { pose: 'scratch', duration: [2.4, 2.4], fx: 'anger', sound: 'hiss', cooldown: 10, needs: { mood: -8, boredom: -5 } }, // 生气用爪子把屏幕划出印子（对齐 scratch.webp 2.40s）
  screenPeek: { screenPeek: true, pose: 'peek', duration: [6.0, 8.5], cooldown: 70, needs: { boredom: -10, mood: 4 } }, // 屏边偷看捉迷藏
  screenTap: { pose: 'tap', duration: [2.8, 2.8], cooldown: 55, needs: { boredom: -8, mood: 2 } }, // 仰头轻敲屏幕玻璃求关注（对齐 tap.webp 2.80s）
  screenPress: { pose: 'press', duration: [4.5, 4.5], loopFit: true, cooldown: 60, needs: { boredom: -6, mood: 2 } }, // 扁脸贴玻璃发呆卖萌
  screenKnead: { pose: 'knead', duration: [3.0, 4.6], loopFit: true, fx: 'hearts', cooldown: 60, needs: { mood: 8, boredom: -8 } }, // 高好感/心情好时隔屏踩奶（页面循环呼噜声）
  // 过渡动作（有动画时才做，见 transitionBefore）
  sitdown: { pose: 'sitdown', duration: [1.2, 1.2] }, // 侧身站着 → 转过来正面坐下
  standup: { pose: 'standup', clip: 'sitdown', facing: 'next', duration: [1.2, 1.2] }, // 倒着播：站起来转过身去
  liedown: { pose: 'liedown', duration: [2.2, 2.2] }, // 坐着 → 趴下
  getup: { pose: 'getup', clip: 'liedown', duration: [2.2, 2.2] }, // 倒着播：醒来坐起
};

// 每个姿势看上去的样子，用来判断换动作时要不要过渡
const STANCE = {
  walk: 'side', run: 'side', look: 'side', stretch: 'side', crouch: 'side', standup: 'side',
  sit: 'front', drowsy: 'front', yawn: 'front', groom: 'front', happy: 'front', curious: 'front',
  paw: 'front', nuzzle: 'front', squish: 'front', surprised: 'front', angry: 'front',
  petted: 'front', eat: 'front', dizzy: 'front', sitdown: 'front', getup: 'front',
  slide: 'front', rub: 'front', scratch: 'front', peek: 'front', tap: 'front', press: 'front', knead: 'front',
  sleep: 'lying', liedown: 'lying',
  pout: 'back', refuse: 'back', climb: 'back',
};
const TRANSITIONS = { 'side>front': 'sitdown', 'front>side': 'standup', 'front>lying': 'liedown', 'lying>front': 'getup', 'lying>side': 'getup' };
const CALM = ['sit', 'look', 'walk', 'stretch', 'drowsy', 'yawn', 'sleep', 'groom']; // 自己做的事，换的时候可以先过渡

const SLEEP_CHAIN = ['drowsy', 'yawn', 'sleep'];
const SLEEPING_IN = [...SLEEP_CHAIN, 'liedown']; // 正在去睡的路上
const DISTRACTIBLE = ['sit', 'look', 'walk', 'stretch', 'yawn', 'groom', 'curious']; // 这些行为中途可以被鼠标吸引去追
const CURIOUS_FROM = ['sit', 'look', 'walk', 'groom']; // 这些悠闲行为中途可以被靠近的鼠标吸引好奇盯看或惊吓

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
  constructor({ rng = Math.random, energy, boredom = 30, mood = 60, durations = {}, loops = {}, getPersonality = null } = {}) {
    this.rng = rng;
    this.loops = loops;
    this.getPersonality = getPersonality;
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
    // 刚启动前十几二十秒先在任务栏稳稳溜达待机，再自然展开自主屏幕探索互动（手动菜单/边缘吸附不受冷却限制）
    this.cooldowns = { screenClimb: 18, screenRub: 22, screenPeek: 28, screenTap: 25, screenPress: 32, screenKnead: 36 };
    this.userAway = false;
    this.events = [];

    this.clickQueue = []; // 还没处理的点击时间
    this.recentClicks = [];
    this.pendingClick = null; // 等着看是不是双击的那次单击
    this.grumpyUntil = 0;
    this.lastStroke = -Infinity;
    this.strokeStart = null;
    this.pettedDuration = 0;
    this.lastDreamHeart = -Infinity;
    this.lastFed = -Infinity;
    this.playUntil = 0; // 逗猫棒时间
    this.chase = null; // 追鼠标的内部状态
    this.trail = []; // 最近 1.5 秒的鼠标位置 { t, x, y }
    this.curiousHover = 0; // 鼠标在好奇区温和停留了多久
    this.squishing = false; // 正在被长按揉脸
    this.lastSquishHeart = -Infinity;
    this.recentWheels = []; // 最近 0.6 秒的滚轮时间戳
    this.dragTime = 0; // 当前被拎在空中的累计时长
    this.dragShake = 0; // 当前被拎着晃动的累计路程
    this.dragLastPos = null;
    this.dragProtested = false;
    this.dragDizzyPending = false;
    this.jumpTarget = null; // 准备起跳上去的窗口平台信息 { vx, vy, platform }
    this.yarnState = null; // 玩毛线球的内部状态 { batPause }
    this.grumpyPokes = 0; // 生气期间被继续戳的次数：第 1 下哼一声不理，第 2 下直接怒挠屏幕
    this.climbState = null; // 爬屏幕的内部状态 { phase, wall, hangTimer, maxClimbSec, endWithSlide }
    this.peekState = null; // 屏边偷看的内部状态 { phase, wall, peekTimer, approachTime, marked }
    this.pendingClimbWall = null; // 拖拽贴边轻放时预设的攀爬边
    this.rubFogStage = 0; // 贴屏蹭蹭已释放的雾气阶段（0 → 1 → 2）
    this.scratchStage = 0; // 怒挠屏幕已划出的爪痕次数（0 → 1 → 2）
    this.angryScratched = false; // 普通生气发作时是否已顺手划出一道小抓痕
    this.tapStage = 0; // 敲屏幕玻璃已敲击次数（0 → 1 → 2 → 3）
    this.pressFogDone = false; // 扁脸贴玻璃发呆是否已哈出呼吸白雾
    this.kneadStage = 0; // 隔屏踩奶留下左右小肉垫印的计数
  }

  get traits() {
    return this.getPersonality?.() ?? { clingy: 0, playful: 0, tsundere: 0 };
  }

  get grumpy() {
    return this.grumpyUntil > this.clock;
  }

  get sleeping() {
    return this.current?.name === 'sleep';
  }

  get struggling() {
    return this.dragProtested;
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

  /** 长按猫不动：揉脸/捏团子开始 */
  onSquishStart() {
    this.squishing = true;
    this.pendingClick = null;
    if (this.sleeping) {
      this.emit({ type: 'fx', fx: 'heart' });
      return;
    }
    if (!this.grumpy) {
      this.react('squish');
      this.emit({ type: 'fx', fx: 'heart' });
      this.lastSquishHeart = this.clock;
    }
  }

  /** 松开长按揉脸：Q 弹回弹并开心叫一声 */
  onSquishEnd() {
    if (!this.squishing) return;
    this.squishing = false;
    if (this.current?.name === 'squish') this.react('happy');
  }

  /** 鼠标在猫身上滚轮：轻滚当作顺毛撸猫，快滚多次会痒得伸爪轻拍 */
  onWheel() {
    const t = this.clock;
    this.recentWheels = this.recentWheels.filter((w) => t - w < 0.6);
    this.recentWheels.push(t);
    this.onStroke();
    if (!this.sleeping && !this.grumpy && this.recentWheels.length >= WHEEL_PAW_TICKS && (this.cooldowns.paw ?? 0) <= 0) {
      this.recentWheels = [];
      this.react('paw');
    }
  }

  /** 落地了（speed：落地速度）。被用力甩下来或拎在空中剧烈狂晃就摔晕，等落地缓冲完再晕 */
  onLand(speed) {
    if (speed >= DIZZY_SPEED || this.dragDizzyPending) {
      this.dragDizzyPending = false;
      this.react('dizzy');
    }
  }

  /** 拎到屏幕左/右外边缘轻放：顺势扣住屏幕边开始往上爬 */
  onEdgeCling(wall) {
    this.pendingClimbWall = wall === 'left' || wall === 'right' ? wall : null;
    this.emit({ type: 'sound', name: 'trill' });
    this.react('screenClimb');
  }

  /** 右键菜单：feed 喂小鱼干 / throw-fish 扔小鱼干 / yarn 抛毛线球 / play 逗猫棒 / sleep 去睡 / wake 叫醒 / climb / rub / scratch / peek / tap */
  command(name) {
    switch (name) {
      case 'feed':
        if (this.clock - this.lastFed < FEED_COOLDOWN) {
          this.react('refuse');
          return false;
        }
        this.lastFed = this.clock;
        this.react('eat');
        return true;
      case 'throw-fish':
        if (this.clock - this.lastFed < FEED_COOLDOWN) {
          this.react('refuse');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'fetch', this.sleeping ? ['fetch'] : []);
        return true;
      case 'yarn':
        if (this.needs.energy < 15) {
          this.react('yawn');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'yarnPlay', this.sleeping ? ['yarnPlay'] : []);
        return true;
      case 'play':
        if (this.needs.energy < 15) {
          this.react('yawn'); // 太困了，玩不动
          return false;
        }
        this.playUntil = this.clock + PLAY_TIME;
        this.react(this.sleeping ? 'stretch' : 'chase', this.sleeping ? ['chase'] : []);
        return true;
      case 'climb':
        if (this.needs.energy < 15) {
          this.react('yawn');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'screenClimb', this.sleeping ? ['screenClimb'] : []);
        return true;
      case 'rub':
        this.react(this.sleeping ? 'stretch' : 'screenRub', this.sleeping ? ['screenRub'] : []);
        return true;
      case 'scratch':
        this.react('screenScratch');
        return true;
      case 'peek':
        if (this.needs.energy < 15) {
          this.react('yawn');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'screenPeek', this.sleeping ? ['screenPeek'] : []);
        return true;
      case 'tap':
        if (this.needs.energy < 15) {
          this.react('yawn');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'screenTap', this.sleeping ? ['screenTap'] : []);
        return true;
      case 'press':
        if (this.needs.energy < 15) {
          this.react('yawn');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'screenPress', this.sleeping ? ['screenPress'] : []);
        return true;
      case 'knead':
        if (this.needs.energy < 15) {
          this.react('yawn');
          return false;
        }
        this.react(this.sleeping ? 'stretch' : 'screenKnead', this.sleeping ? ['screenKnead'] : []);
        return true;
      case 'sleep':
        if (!this.sleeping) this.react(SLEEP_CHAIN[0], SLEEP_CHAIN.slice(1));
        return true;
      case 'wake':
        if (this.sleeping) this.react('stretch');
        return true;
      default:
        return false;
    }
  }

  /** 启动问候（每日首见或久别重逢） */
  greet(kind) {
    if (kind === 'miss') {
      this.emit({ type: 'sound', name: 'trill' });
      this.react('nuzzle');
    } else if (kind === 'daily') {
      this.emit({ type: 'sound', name: 'trill' });
      this.emit({ type: 'fx', fx: 'hearts' });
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
    if (!this.grumpy) this.grumpyPokes = 0;
    this.tickClicks(now, pet);
    this.tickStroking(dt, now, pet);
    this.tickSquish(dt, now);
    this.tickDragging(dt, pet);

    if (pet.busy) {
      // 追鼠标扑出去在空中时，检测有没有扑中鼠标
      if (pet.mode === 'air' && this.current?.name === 'chase') this.checkChaseCatch(pet, env);
      // 被拎起：当前行为作废。在空中、刚落地：除了追鼠标（扑出去也算在追），其余作废，落地后重新决定
      const keep = pet.mode !== 'dragged' && this.current && BEHAVIORS[this.current.name].allowAir;
      if (this.current && !keep) {
        this.remember(this.current.name);
        this.current = null;
        this.queue = [];
        this.chase = null;
        this.yarnState = null;
        this.climbState = null;
        this.peekState = null;
      }
      if (pet.mode === 'dragged') {
        this.reaction = null;
        this.squishing = false;
      }
      return;
    }

    if (this.reaction) {
      // 正在高处爬屏或贴屏滑落时收到地面指令（如喂小鱼干、蹭屏、睡觉）：先松爪落地，保留指令待落地立刻执行，不被下落打断吞掉
      const rDef = BEHAVIORS[this.reaction.name];
      const needsGround = rDef && !rDef.screenClimb && !rDef.screenSlide && !rDef.allowAir && this.reaction.name !== 'surprised';
      if (needsGround && (pet.mode === 'climb' || pet.mode === 'slide') && pet.y < env.area.bottom - 1) {
        if (this.current) this.remember(this.current.name);
        this.current = null;
        this.climbState = null;
        pet.jump(0, 0);
        return;
      }
      const { name, follow } = this.reaction;
      this.reaction = null;
      if (this.current) this.remember(this.current.name);
      this.current = null;
      this.chase = null;
      this.yarnState = null;
      this.climbState = null;
      this.peekState = null;
      this.queue = [name, ...follow];
    } else if (this.current) {
      if (CURIOUS_FROM.includes(this.current.name) && this.wantsFlinch(now, pet, env)) {
        this.cooldowns.flinch = 12;
        this.remember(this.current.name);
        this.queue = [];
        const away = env.cursor && env.cursor.x >= pet.x ? -1 : 1;
        this.begin('surprised', pet, env);
        // 没顶在墙边就顺势往后小蹦半步
        const margin = pet.edgeMargin ?? EDGE_MARGIN;
        if (!pet.perched && ((away < 0 && pet.x > env.area.left + margin + 50) || (away > 0 && pet.x < env.area.right - margin - 50))) {
          pet.jump(away * 140, -260);
        }
        return;
      }
      if (DISTRACTIBLE.includes(this.current.name) && this.wantsChase(now, pet, env)) {
        this.remember(this.current.name);
        this.queue = [];
        this.begin('chase', pet, env);
        return;
      }
      if (this.current.name === 'curious' && this.wantsPaw(now, pet, env)) {
        this.remember(this.current.name);
        this.queue = [];
        const toward = env.cursor && env.cursor.x !== pet.x ? Math.sign(env.cursor.x - pet.x) : pet.facing;
        pet.facing = toward;
        this.begin('paw', pet, env);
        return;
      }
      if (CURIOUS_FROM.includes(this.current.name) && this.wantsCurious(dt, now, pet, env)) {
        this.remember(this.current.name);
        this.queue = [];
        const toward = env.cursor && env.cursor.x !== pet.x ? Math.sign(env.cursor.x - pet.x) : pet.facing;
        pet.facing = toward;
        this.begin('curious', pet, env);
        return;
      }
      this.current.elapsed += dt;
      if (this.current.name === 'chase') this.tickChase(dt, now, pet, env);
      if (this.current.name === 'fetch') this.tickFetch(pet, env);
      if (this.current.name === 'yarnPlay') this.tickYarnPlay(dt, pet, env);
      if (this.current.name === 'screenClimb') this.tickScreenClimb(dt, pet, env);
      if (this.current.name === 'screenSlide') this.tickScreenSlide(pet);
      if (this.current.name === 'screenRub') this.tickScreenRub(pet);
      if (this.current.name === 'screenScratch') this.tickScreenScratch(pet);
      if (this.current.name === 'angry') this.tickAngry(pet);
      if (this.current.name === 'screenPeek') this.tickScreenPeek(dt, pet, env);
      if (this.current.name === 'screenTap') this.tickScreenTap(pet);
      if (this.current.name === 'screenPress') this.tickScreenPress(pet);
      if (this.current.name === 'screenKnead') this.tickScreenKnead(pet);
      if (this.current.name === 'curious' && env.cursor && Math.abs(env.cursor.x - pet.x) > 16) {
        pet.facing = Math.sign(env.cursor.x - pet.x);
      }
      if (this.current.windup !== undefined) this.tickWindup(pet);
      if (!this.isDone(this.current)) return;
      this.finish(this.current);
      if (pet.busy) {
        this.current = null;
        return;
      }
    }
    const next = this.queue.length ? this.queue.shift() : this.choose(pet, env);
    this.begin(next, pet, env);
  }

  // ---------- 需求值 ----------

  tickNeeds(dt, pet, env) {
    let kind = 'rest';
    if (
      pet.mode === 'dragged' ||
      pet.mode === 'air' ||
      this.current?.name === 'chase' ||
      this.current?.name === 'yarnPlay' ||
      this.current?.name === 'screenClimb'
    ) {
      kind = 'excited';
    } else if (pet.mode === 'walk' || pet.mode === 'slide') {
      kind = 'walk';
    } else if (pet.mode === 'idle' && pet.action === 'sleep') {
      kind = 'sleep';
    }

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

  tickClicks(now, pet) {
    for (const t of this.clickQueue) this.handleClick(t, pet);
    this.clickQueue = [];
    // 单击后等一小会儿，确定不是双击，再开心
    if (this.pendingClick !== null && now - this.pendingClick >= DOUBLE_CLICK) {
      this.pendingClick = null;
      this.react('happy');
    }
  }

  handleClick(t, pet) {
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
      this.grumpyPokes = 0;
      this.grumpyUntil = t + GRUMPY_TIME + Math.round(this.traits.tsundere * 6);
      this.react('angry', ['sulk', 'pout']);
      this.emit({ type: 'grumpy' });
      return;
    }
    if (this.grumpyUntil > t) {
      this.pendingClick = null;
      // 还在生气：第 1 下扭头哼一声，继续戳（第 2 下起）就忍无可忍把屏幕挠花！
      if (this.reaction?.name !== 'angry') {
        this.grumpyPokes++;
        if (this.grumpyPokes >= 2 && (this.cooldowns.screenScratch ?? 0) <= 0) {
          this.grumpyPokes = 0;
          this.react('screenScratch');
        } else {
          this.react('refuse');
        }
      }
      return;
    }
    // 爬屏或滑落时被点到：脚一滑吓一跳，松爪掉下来
    if (pet && (pet.mode === 'climb' || pet.mode === 'slide') && !this.reaction) {
      this.pendingClick = null;
      const pushDir = pet.climbWall === 'left' ? 1 : pet.climbWall === 'right' ? -1 : -pet.facing || 1;
      pet.jump(pushDir * 110, -180);
      this.emit({ type: 'fx', fx: 'shock' });
      this.emit({ type: 'sound', name: 'yelp' });
      this.react('surprised');
      return;
    }
    // 屏边偷看时被点到：捉迷藏被发现了！欢快蹦回桌面
    if (pet && pet.mode === 'peek' && !this.reaction) {
      this.pendingClick = null;
      const inward = pet.peekWall === 'left' ? 1 : -1;
      this.needs.mood = clamp(this.needs.mood + 10, 0, 100);
      this.emit({ type: 'peek-found' });
      this.emit({ type: 'fx', fx: 'hearts' });
      this.emit({ type: 'sound', name: 'trill' });
      pet.jump(inward * 240, -400);
      this.react('happy');
      return;
    }
    // 贴屏蹭蹭求撸时点它：立刻开心回应撒娇
    if (this.current?.name === 'screenRub' && !this.reaction) {
      this.pendingClick = null;
      this.needs.mood = clamp(this.needs.mood + 10, 0, 100);
      this.emit({ type: 'rub-rewarded' });
      this.react('nuzzle');
      return;
    }
    // 扁脸贴玻璃发呆时戳它小鼻子：吓一跳退开，紧接着被逗乐
    if (this.current?.name === 'screenPress' && !this.reaction) {
      this.pendingClick = null;
      this.needs.mood = clamp(this.needs.mood + 6, 0, 100);
      this.react('surprised', ['happy']);
      return;
    }
    // 隔屏踩奶时点它：超幸福回应蹭蹭撒娇
    if (this.current?.name === 'screenKnead' && !this.reaction) {
      this.pendingClick = null;
      this.needs.mood = clamp(this.needs.mood + 10, 0, 100);
      this.emit({ type: 'knead-rewarded' });
      this.react('nuzzle');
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
        this.grumpyPokes = 0;
        if (this.traits.tsundere >= 0.4) this.needs.mood = clamp(this.needs.mood + 10, 0, 100);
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
    // 正在贴屏蹭蹭求撸或隔屏踩奶时收到摸头：双倍开心奖励！
    if ((name === 'screenRub' || name === 'screenKnead') && !this.reaction && !pet.busy) {
      this.needs.mood = clamp(this.needs.mood + 12, 0, 100);
      this.emit({ type: name === 'screenKnead' ? 'knead-rewarded' : 'rub-rewarded' });
      this.emit({ type: 'fx', fx: 'hearts' });
      this.emit({ type: 'sound', name: 'trill' });
      this.pettedDuration = 0;
      this.react('petted');
      return;
    }
    // 正在爬屏时挠它肚子：痒得松爪贴屏滑下来
    if (pet.mode === 'climb' && !this.reaction) {
      this.emit({ type: 'fx', fx: 'hearts' });
      this.react('screenSlide');
      return;
    }
    if (name === 'petted') {
      this.current.elapsed = 0; // 还在摸，继续享受
      this.pettedDuration += dt;
    } else if (name !== 'chase' && name !== 'squish' && name !== 'screenPeek' && !this.reaction && !pet.busy) {
      this.pettedDuration = 0;
      this.react('petted');
    }
  }

  tickSquish(dt, now) {
    if (!this.squishing) return;
    this.needs.mood = clamp(this.needs.mood + 5 * dt, 0, 100);
    if (this.current?.name === 'squish') {
      this.current.elapsed = 0;
      if (now - this.lastSquishHeart > 0.65) {
        this.lastSquishHeart = now;
        this.emit({ type: 'fx', fx: 'heart' });
      }
    }
  }

  tickDragging(dt, pet) {
    if (pet.mode === 'dragged') {
      this.dragTime += dt;
      if (this.dragLastPos) {
        this.dragShake += Math.hypot(pet.x - this.dragLastPos.x, pet.y - this.dragLastPos.y);
      }
      this.dragLastPos = { x: pet.x, y: pet.y };
      if (!this.dragProtested && this.dragTime >= DRAG_PROTEST_TIME) {
        this.dragProtested = true;
        this.needs.mood = clamp(this.needs.mood - 6, 0, 100);
        this.emit({ type: 'sound', name: 'yelp' });
        this.emit({ type: 'fx', fx: 'sweat' });
        this.emit({ type: 'drag-protest' });
      }
      if (this.dragShake >= DRAG_DIZZY_SHAKE && this.dragTime <= 3.0) {
        this.dragDizzyPending = true;
      }
      return;
    }
    if (this.dragTime > 0) {
      this.dragTime = 0;
      this.dragShake = 0;
      this.dragLastPos = null;
      this.dragProtested = false;
    }
    if (!pet.busy) this.dragDizzyPending = false;
  }

  // ---------- 鼠标靠近：惊吓 / 好奇 / 轻拍 ----------

  wantsFlinch(now, pet, env) {
    const c = env.cursor;
    if (!c || this.grumpy || this.userAway || this.sleeping) return false;
    if ((this.cooldowns.flinch ?? 0) > 0 || now - this.lastStroke < 1) return false;
    const headY = pet.y - 75;
    const dNow = Math.hypot(c.x - pet.x, c.y - headY);
    if (dNow >= 75) return false;
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const p = this.trail[i];
      const span = now - p.t;
      if (span < 0.08) continue;
      if (span > 0.28) break;
      const dOld = Math.hypot(p.x - pet.x, p.y - headY);
      if (dOld > 220 && (dOld - dNow) / span > FLINCH_APPROACH) return true;
    }
    return false;
  }

  wantsCurious(dt, now, pet, env) {
    const c = env.cursor;
    if (!c || this.grumpy || this.userAway || this.sleeping || now < this.playUntil) {
      this.curiousHover = 0;
      return false;
    }
    if ((this.cooldowns.curious ?? 0) > 0 || now - this.lastStroke < 1.2 || this.needs.energy < 20) {
      this.curiousHover = 0;
      return false;
    }
    const dx = Math.abs(c.x - pet.x);
    const height = env.area.bottom - c.y;
    const path = this.cursorPath(now, 0.6);
    const inZone = dx >= CURIOUS_MIN_X && dx <= CURIOUS_MAX_X && height >= -20 && height <= CURIOUS_MAX_Y;
    if (inZone && path >= 12 && path < CHASE_TRIGGER * 0.85) {
      this.curiousHover += dt;
      if (this.curiousHover >= CURIOUS_DWELL) {
        this.curiousHover = 0;
        return true;
      }
    } else {
      this.curiousHover = Math.max(0, this.curiousHover - dt * 2);
    }
    return false;
  }

  wantsPaw(now, pet, env) {
    const c = env.cursor;
    if (!c || this.grumpy || this.userAway || (this.cooldowns.paw ?? 0) > 0 || now - this.lastStroke < 1) return false;
    const dx = Math.abs(c.x - pet.x);
    const height = env.area.bottom - c.y;
    if (dx > PAW_MAX_X || height < -10 || height > PAW_MAX_Y) return false;
    const path = this.cursorPath(now, 0.5);
    return path >= 45 && this.cursorPath(now, 0.6) < CHASE_TRIGGER;
  }

  checkChaseCatch(pet, env) {
    const c = env.cursor;
    if (!c || !this.chase || (this.chase.catchCooldown ?? 0) > 0) return;
    const d = Math.hypot(c.x - pet.x, c.y - (pet.y - 70));
    if (d < CATCH_RADIUS) {
      this.chase.everCaught = true;
      this.chase.catchCooldown = 1.2;
      this.needs.mood = clamp(this.needs.mood + 5, 0, 100);
      this.emit({ type: 'catch' });
      this.emit({ type: 'fx', fx: 'paw' });
      this.emit({ type: 'sound', name: 'trill' });
    }
  }

  // ---------- 追鼠标 ----------

  trackCursor(now, env) {
    if (!env.cursor) return;
    this.trail.push({ t: now, x: env.cursor.x, y: env.cursor.y });
    while (this.trail.length > 2 && now - this.trail[0].t > 1.5) this.trail.shift();
  }

  /** 最近 seconds 秒鼠标走过的路程（过滤单帧瞬移跳变，避免数位板/跨屏瞬移误触发追逐） */
  cursorPath(now, seconds) {
    let sum = 0;
    for (let i = 1; i < this.trail.length; i++) {
      if (this.trail[i].t < now - seconds) continue;
      const d = Math.hypot(this.trail[i].x - this.trail[i - 1].x, this.trail[i].y - this.trail[i - 1].y);
      if (d < 500) sum += d;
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
    // 如果猫正趴在窗口顶边上而鼠标在下面任务栏逗它，先轻盈跳下窗口再去追
    if (pet.perched && c.y > pet.y + 40) {
      const dir = Math.sign(c.x - pet.x) || pet.facing;
      pet.jump(dir * 140, -240);
      return;
    }
    const margin = pet.edgeMargin ?? EDGE_MARGIN;
    const minX = a.openLeft ? -Infinity : a.left + margin;
    const maxX = a.openRight ? Infinity : a.right - margin;
    const tx = clamp(c.x, minX, maxX); // 跑不到外侧屏幕边缘外
    const dx = tx - pet.x;
    const height = a.bottom - c.y; // 鼠标离地面多高
    cs.pounceCooldown -= dt;
    cs.catchCooldown = Math.max(0, (cs.catchCooldown ?? 0) - dt);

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

  /** 跑去捡扔在桌面的实体小鱼干 */
  tickFetch(pet, env) {
    const p = env.prop;
    if (!p || p.type !== 'fish') {
      this.current.elapsed = Infinity;
      return;
    }
    // 如果猫在窗口顶边而小鱼干在下方任务栏，先跳下来再去捡
    if (pet.perched && p.y > pet.y + 30) {
      const dir = Math.sign(p.x - pet.x) || pet.facing;
      pet.jump(dir * 150, -220);
      return;
    }
    const dx = p.x - pet.x;
    const dy = Math.abs(p.y - pet.y);
    const toward = Math.sign(dx) || pet.facing;
    if (Math.abs(dx) < 52 && dy < 72) {
      this.lastFed = this.clock;
      this.emit({ type: 'eat-fish' });
      this.current.elapsed = Infinity;
      this.queue = ['eat'];
      return;
    }
    pet.walk(toward, RUN_SPEED);
  }

  /** 追着蓝毛线球拍飞弹墙玩耍 */
  tickYarnPlay(dt, pet, env) {
    const p = env.prop;
    if (!p || p.type !== 'yarn') {
      this.current.elapsed = Infinity;
      return;
    }
    const ys = this.yarnState ?? (this.yarnState = { batPause: 0, everBatted: false });
    if (ys.batPause > 0) {
      ys.batPause -= dt;
      return;
    }
    if (pet.perched && p.y > pet.y + 30) {
      const dir = Math.sign(p.x - pet.x) || pet.facing;
      pet.jump(dir * 160, -240);
      return;
    }
    const dx = p.x - pet.x;
    const dy = pet.y - p.y;
    const toward = Math.sign(dx) || pet.facing;
    if (Math.abs(dx) < 56 && dy >= -20 && dy < 110 && (p.batCooldown ?? 0) <= 0) {
      // 追到毛线球跟前：一爪拍飞！如果球靠近边缘就往屏幕中间拍
      let batDir = toward;
      const a = env.area;
      if (!a.openRight && p.x > a.right - 140) batDir = -1;
      else if (!a.openLeft && p.x < a.left + 140) batDir = 1;
      pet.act('paw', batDir);
      ys.batPause = 0.42;
      ys.everBatted = true;
      this.needs.mood = clamp(this.needs.mood + 2, 0, 100);
      this.emit({ type: 'bat-yarn', dir: batDir });
      this.emit({ type: 'fx', fx: 'paw' });
      this.emit({ type: 'sound', name: 'trill' });
      return;
    }
    pet.walk(toward, RUN_SPEED);
  }

  // ---------- 屏幕互动（爬屏 / 滑落 / 蹭屏 / 挠屏 / 偷看 / 敲屏） ----------

  /** 爬屏幕：一步步往上爬 → 爬到高处扒着悬停张望一会儿 → 贴屏滑落或轻盈跳下 */
  tickScreenClimb(dt, pet, env) {
    const cs = this.climbState;
    if (!cs) {
      this.current.elapsed = Infinity;
      return;
    }
    if (pet.mode !== 'climb') {
      this.current.elapsed = Infinity;
      return;
    }
    if (cs.phase === 'climb') {
      if (pet.climbDone || this.current.elapsed >= cs.maxClimbSec) {
        pet.climbDone = true;
        cs.phase = 'hang';
        cs.hangTimer = 1.2 + this.rng() * 1.1;
        this.current.duration = Math.max(this.current.duration, this.current.elapsed + cs.hangTimer + 0.2);
        this.emit({ type: 'fx', fx: 'curious' });
      }
      return;
    }
    // 扒在高处回头张望一小会儿，然后滑落或跳下来
    cs.hangTimer -= dt;
    if (cs.hangTimer <= 0) {
      this.current.elapsed = Infinity;
      if (cs.endWithSlide) {
        this.queue = ['screenSlide'];
      } else {
        const dir = cs.wall === 'left' ? 1 : cs.wall === 'right' ? -1 : this.rng() < 0.5 ? -1 : 1;
        pet.jump(dir * 135, -220);
      }
    }
  }

  /** 贴屏滑落：滑到任务栏或程序窗口顶边自动结束 */
  tickScreenSlide(pet) {
    if (pet.mode !== 'slide') {
      this.current.elapsed = Infinity;
      if (!this.queue.length) this.queue = ['sit'];
    }
  }

  /** 贴屏蹭蹭：脸蛋贴玻璃蹭出暖呼呼的呼吸雾气与粉鼻印 */
  tickScreenRub(pet) {
    const el = this.current.elapsed;
    const sc = pet.scale ?? 1;
    if (this.rubFogStage === 0 && el >= 0.5) {
      this.rubFogStage = 1;
      this.emit({ type: 'screen-mark', kind: 'fog', x: pet.x, y: pet.y - Math.round(pet.catTop * 0.54), scale: sc });
    } else if (this.rubFogStage === 1 && el >= 2.0) {
      this.rubFogStage = 2;
      this.emit({ type: 'screen-mark', kind: 'fog', x: pet.x + 8 * sc, y: pet.y - Math.round(pet.catTop * 0.52), scale: sc });
    }
  }

  /** 怒挠屏幕：精准卡帧对齐 scratch.webp 两次出爪瞬间（0.58s 右侧爪下划、1.02s 左侧爪反手下划） */
  tickScreenScratch(pet) {
    const el = this.current.elapsed;
    const sc = pet.scale ?? 1;
    if (this.scratchStage === 0 && el >= 0.58) {
      this.scratchStage = 1;
      this.emit({ type: 'sound', name: 'scratch' });
      this.emit({ type: 'fx', fx: 'paw' });
      this.emit({
        type: 'screen-mark',
        kind: 'scratch',
        big: true,
        x: pet.x + 18 * sc,
        y: pet.y - Math.round(pet.catTop * 0.64),
        angle: -0.6,
        side: 1,
        scale: sc,
      });
    } else if (this.scratchStage === 1 && el >= 1.02) {
      this.scratchStage = 2;
      this.emit({ type: 'sound', name: 'scratch' });
      this.emit({ type: 'fx', fx: 'paw' });
      this.emit({
        type: 'screen-mark',
        kind: 'scratch',
        big: true,
        x: pet.x - 18 * sc,
        y: pet.y - Math.round(pet.catTop * 0.54),
        angle: 0.58,
        side: -1,
        scale: sc,
      });
    }
  }

  /** 普通生气发作（连点 5 下）：在哈气高潮顺手划出一道小爪痕，不改变原有行为序列 */
  tickAngry(pet) {
    if (!this.angryScratched && this.current.elapsed >= 0.48) {
      this.angryScratched = true;
      const sc = pet.scale ?? 1;
      this.emit({ type: 'sound', name: 'scratch' });
      this.emit({
        type: 'screen-mark',
        kind: 'scratch',
        big: false,
        x: pet.x,
        y: pet.y - Math.round(pet.catTop * 0.58),
        angle: -0.56,
        side: pet.facing || 1,
        scale: sc,
      });
    }
  }

  /** 屏边偷看：先快步走到物理屏边 → 半个身子躲到屏外探头偷看 → 结束时轻跳回桌面 */
  tickScreenPeek(dt, pet, env) {
    const ps = this.peekState;
    const a = env.area;
    if (!ps || !a) {
      this.current.elapsed = Infinity;
      return;
    }
    const margin = pet.edgeMargin ?? EDGE_MARGIN;
    if (ps.phase === 'approach') {
      ps.approachTime += dt;
      const targetX = ps.wall === 'right' ? a.right - margin : a.left + margin;
      const dx = targetX - pet.x;
      if (Math.abs(dx) <= 28 || ps.approachTime >= 4.5) {
        ps.phase = 'peeking';
        ps.peekTimer = 3.2 + this.rng() * 2.0;
        this.current.duration = Math.max(this.current.duration, this.current.elapsed + ps.peekTimer + 0.2);
        pet.peek(ps.wall);
      } else {
        pet.walk(Math.sign(dx), RUN_SPEED * 0.72);
      }
      return;
    }
    if (pet.mode !== 'peek') {
      this.current.elapsed = Infinity;
      return;
    }
    ps.peekAge += dt;
    if (!ps.marked && ps.peekAge >= 0.35) {
      ps.marked = true;
      const sc = pet.scale ?? 1;
      this.emit({ type: 'fx', fx: 'curious' });
      this.emit({
        type: 'screen-mark',
        kind: 'pawprint',
        small: true,
        x: ps.wall === 'right' ? a.right - 16 * sc : a.left + 16 * sc,
        y: pet.y - Math.round(pet.catTop * 0.52),
        side: ps.wall === 'right' ? -1 : 1,
        angle: ps.wall === 'right' ? -0.55 : 0.55,
        scale: sc,
      });
    }
    ps.peekTimer -= dt;
    if (ps.peekTimer <= 0) {
      this.current.elapsed = Infinity;
      const inward = ps.wall === 'right' ? -1 : 1;
      pet.jump(inward * 185, -310);
    }
  }

  /** 敲屏幕玻璃：精准对齐 tap.webp 三次抬爪轻敲玻璃的时刻（0.55s / 0.95s / 1.33s） */
  tickScreenTap(pet) {
    const el = this.current.elapsed;
    const sc = pet.scale ?? 1;
    const times = [0.55, 0.95, 1.33];
    while (this.tapStage < times.length && el >= times[this.tapStage]) {
      const idx = this.tapStage++;
      // tap.webp 中抬起贴玻璃的粉肉垫小前爪位于猫右侧胸口高度
      const tx = pet.x + 34 * sc;
      const ty = pet.y - Math.round(pet.catTop * 0.42);
      this.emit({ type: 'sound', name: 'tap' });
      this.emit({ type: 'screen-mark', kind: 'ripple', x: tx, y: ty, scale: sc });
      if (idx === 2) {
        this.emit({ type: 'screen-mark', kind: 'pawprint', small: true, x: tx, y: ty, side: 1, angle: 0.12, scale: sc });
      }
    }
  }

  /** 扁脸贴玻璃发呆：脸贴着玻璃哈出一团圆圆的呼吸白雾 */
  tickScreenPress(pet) {
    if (!this.pressFogDone && this.current.elapsed >= 0.85) {
      this.pressFogDone = true;
      const sc = pet.scale ?? 1;
      this.emit({ type: 'screen-mark', kind: 'fog', x: pet.x, y: pet.y - Math.round(pet.catTop * 0.52), scale: sc });
    }
  }

  /** 隔屏踩奶：左右粉肉垫交替按压玻璃，轻留一对小肉垫印 */
  tickScreenKnead(pet) {
    const el = this.current.elapsed;
    const sc = pet.scale ?? 1;
    if (this.kneadStage === 0 && el >= 0.7) {
      this.kneadStage = 1;
      this.emit({ type: 'screen-mark', kind: 'pawprint', small: true, x: pet.x - 24 * sc, y: pet.y - Math.round(pet.catTop * 0.44), side: -1, angle: -0.14, scale: sc });
    } else if (this.kneadStage === 1 && el >= 1.75) {
      this.kneadStage = 2;
      this.emit({ type: 'screen-mark', kind: 'pawprint', small: true, x: pet.x + 24 * sc, y: pet.y - Math.round(pet.catTop * 0.48), side: 1, angle: 0.14, scale: sc });
    }
  }

  /** 蹲够了就跳（双击、跳上窗口顶边、从窗口跳下）。跳起来以后身体在空中，交还给物理 */
  tickWindup(pet) {
    const cur = this.current;
    if (cur.elapsed < cur.windup) return;
    delete cur.windup;
    if (cur.name === 'perchJump' && this.jumpTarget) {
      const { vx, vy } = this.jumpTarget;
      this.jumpTarget = null;
      pet.jump(vx, vy);
    } else if (cur.name === 'hopDown') {
      pet.jump(pet.facing * 110, -260);
    } else {
      pet.jump(0, -900);
    }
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
      const won = Boolean(this.chase?.everCaught);
      this.chase = null;
      this.cooldowns.chase = 5;
      this.playUntil = 0;
      if (won && !this.queue.length) this.queue = ['happy'];
    }
    if (cur.name === 'yarnPlay') {
      const fun = Boolean(this.yarnState?.everBatted);
      this.yarnState = null;
      if (fun && !this.queue.length) this.queue = ['happy'];
    }
    if (cur.name === 'screenClimb') this.climbState = null;
    if (cur.name === 'screenPeek') this.peekState = null;
    if (cur.name === 'petted') {
      const needSec = NUZZLE_AFTER - this.traits.clingy * 0.8;
      if (this.pettedDuration >= needSec && !this.queue.length) this.queue = ['nuzzle'];
      this.pettedDuration = 0;
    }
    if (cur.name === 'sleep' && !this.queue.length) {
      // 自然醒：有时先打个哈欠，再伸懒腰
      this.queue = this.rng() < 0.5 ? ['yawn', 'stretch'] : ['stretch'];
    }
  }

  choose(pet, env) {
    const n = this.needs;
    if (this.userAway || n.energy < EXHAUSTED) {
      this.queue = SLEEP_CHAIN.slice(1);
      return SLEEP_CHAIN[0];
    }

    const tr = this.traits;
    const weights = {
      sit: 3 + tr.clingy * 0.5,
      look: 2 + Math.max(0, 50 - n.mood) / 15, // 心情差时更爱一个人待着
      walk: 1.5 + n.boredom / 20 + tr.playful * 0.6, // 越无聊/越活泼越想溜达
      stretch: 0.6,
      groom: n.energy > 30 && n.mood >= 40 ? 0.55 + tr.clingy * 0.25 : 0, // 精神和心情都不错时偶尔舔毛洗脸
      yawn: n.energy < 50 ? 0.5 + (50 - n.energy) / 12 : 0.15, // 越困越常打哈欠
      nap: n.energy < SLEEPY ? 2 + (SLEEPY - n.energy) / 3 : 0, // 去睡觉（整串动作）
      // 屏幕互动（第四面墙）：探索爬屏、求撸蹭屏、屏边偷看、无聊敲屏、生气挠屏
      screenClimb: n.energy > 40 && !this.grumpy && !pet?.perched ? 0.45 + n.boredom / 110 + tr.playful * 0.65 : 0,
      screenRub: n.energy > 30 && !this.grumpy ? 0.42 + tr.clingy * 0.75 + (this.clock - this.lastStroke > 50 ? 0.25 : 0) : 0,
      screenPeek: n.energy > 38 && !this.grumpy && !pet?.perched && hasClosedEdge(env?.area) ? 0.35 + tr.playful * 0.4 + tr.tsundere * 0.3 : 0,
      screenTap: n.energy > 32 && !this.grumpy && n.boredom > 48 ? 0.38 + (n.boredom - 48) / 80 + tr.clingy * 0.35 : 0,
      screenPress: n.energy > 30 && !this.grumpy ? 0.35 + (n.boredom > 40 ? 0.25 : 0) : 0,
      screenKnead: n.energy > 35 && !this.grumpy && n.mood >= 62 ? 0.4 + tr.clingy * 0.7 : 0,
      screenScratch: this.grumpy && n.energy > 20 ? 1.8 : n.mood < 25 && n.energy > 25 ? 0.4 + tr.tsundere * 0.45 : 0,
    };

    // 如果上方有可达的普通窗口顶边，偶尔主动跳上去巡逻/打盹
    let jumpCand = null;
    if (pet && env?.platforms?.length && n.energy > 35 && !this.grumpy && (this.cooldowns.perchJump ?? 0) <= 0) {
      jumpCand = findJumpPlatform(env.platforms, pet, { margin: pet.edgeMargin ?? EDGE_MARGIN, gravity: GRAVITY });
      if (jumpCand) weights.perchJump = 0.75 + tr.playful * 0.85;
    }
    // 已经趴在窗口上时，过一阵子会自然跳回任务栏继续溜达
    if (pet?.perched && (this.cooldowns.hopDown ?? 0) <= 0 && n.energy > 25) {
      weights.hopDown = 0.45 + n.boredom / 140;
    }

    for (const name of Object.keys(weights)) {
      if ((this.cooldowns[name] ?? 0) > 0) weights[name] = 0;
      if (name === this.lastName) weights[name] *= REPEAT_PENALTY ** this.repeatCount;
    }

    const picked = weightedPick(weights, this.rng);
    if (picked === 'nap') {
      this.queue = SLEEP_CHAIN.slice(1);
      return SLEEP_CHAIN[0];
    }
    if (picked === 'perchJump') this.jumpTarget = jumpCand;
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
    } else if (def.hop || def.perchJump || def.hopDown) {
      const aimFacing = def.perchJump && this.jumpTarget ? Math.sign(this.jumpTarget.vx) || pet.facing : undefined;
      pet.act('crouch', aimFacing); // 先蹲下，tickWindup 里再跳
    } else if (def.chase) {
      this.chase = { phase: 'run', crouch: 0, pounceCooldown: 0.3, quiet: 0 };
    } else if (def.fetch) {
      // 由 tickFetch 每帧奔向小鱼干
    } else if (def.yarnPlay) {
      this.yarnState = { batPause: 0, everBatted: false };
    } else if (def.screenClimb) {
      const a = env.area;
      const presetWall = this.pendingClimbWall;
      this.pendingClimbWall = null;
      const nearLeft = !a.openLeft && pet.x <= a.left + (pet.edgeMargin ?? EDGE_MARGIN) + 80;
      const nearRight = !a.openRight && pet.x >= a.right - (pet.edgeMargin ?? EDGE_MARGIN) - 80;
      const wall = presetWall ?? (nearLeft ? 'left' : nearRight ? 'right' : null);
      const span = Math.max(200, a.bottom - a.top);
      const frac = 0.32 + this.rng() * 0.32; // 爬到屏幕高度的 32%~64%
      const targetY = Math.max(a.top + pet.catTop + 28, Math.round(a.bottom - span * frac));
      if (!(presetWall && pet.mode === 'climb')) {
        pet.climb(targetY, { wall });
      }
      this.climbState = {
        phase: 'climb',
        wall: pet.climbWall,
        hangTimer: 0,
        maxClimbSec: 3.4 + this.rng() * 1.8,
        endWithSlide: this.rng() < 0.65,
      };
    } else if (def.screenSlide) {
      pet.slide();
    } else if (def.screenPeek) {
      const a = env.area;
      const wall = pickClosedEdge(a, pet.x, this.rng);
      if (!wall) {
        // 如果左右两侧都接壤其他显示器没有物理边框，退回成好奇张望
        pet.act('curious');
        this.peekState = null;
      } else {
        this.peekState = { phase: 'approach', wall, peekTimer: 0, peekAge: 0, approachTime: 0, marked: false };
      }
    } else {
      pet.act(def.pose, facing);
    }

    if (name === 'screenRub') this.rubFogStage = 0;
    if (name === 'screenScratch') this.scratchStage = 0;
    if (name === 'angry') this.angryScratched = false;
    if (name === 'screenTap') this.tapStage = 0;
    if (name === 'screenPress') this.pressFogDone = false;
    if (name === 'screenKnead') this.kneadStage = 0;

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
      const margin = pet.edgeMargin ?? EDGE_MARGIN;
      if ((dir > 0 && pet.x > env.area.right - margin - 40) || (dir < 0 && pet.x < env.area.left + margin + 40)) dir = -dir;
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

function hasClosedEdge(area) {
  if (!area) return false;
  return !area.openLeft || !area.openRight;
}

function pickClosedEdge(area, x, rng) {
  if (!area) return null;
  const canL = !area.openLeft;
  const canR = !area.openRight;
  if (!canL && !canR) return null;
  if (canL && !canR) return 'left';
  if (!canL && canR) return 'right';
  const distL = Math.abs(x - area.left);
  const distR = Math.abs(area.right - x);
  // 倾向于去离自己更近的屏幕边缘，减少跑路时间
  if (Math.abs(distL - distR) > 160) return distL < distR ? 'left' : 'right';
  return rng() < 0.5 ? 'left' : 'right';
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

module.exports = {
  Brain, BEHAVIORS, AWAY_AFTER, SLEEPY, RESTED, DOUBLE_CLICK, GRUMPY_TIME, FEED_COOLDOWN, DIZZY_SPEED,
  DRAG_PROTEST_TIME, NUZZLE_AFTER,
};
