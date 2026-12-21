// 持久化记忆与轻度性格：存在用户数据目录的 memory.json 里。
// 记住相伴天数、好感度、互动统计、上次离开时的需求值，以及自然养成的性格倾向。
// 文件不存在或损坏时平稳回退默认值，不依赖 Electron，方便单独测试。

const fs = require('fs');
const path = require('path');

const MS_PER_HOUR = 3600 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

function localDateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function defaultData(nowDate) {
  return {
    version: 1,
    firstMetAt: nowDate.toISOString(),
    lastSeenAt: nowDate.toISOString(),
    lastGreetDate: null,
    affection: 20, // 0~100
    needs: null, // { energy, boredom, mood }
    stats: {
      pets: 0, // 摸头/揉脸/滚轮撸猫次数
      feeds: 0, // 喂小鱼干/扔小鱼干次数
      plays: 0, // 逗猫棒/毛线球/追鼠标次数
      catches: 0, // 扑中鼠标或拍中毛线球次数
      clicks: 0, // 单击次数
      angered: 0, // 被惹生气或甩晕次数
      perches: 0, // 跳上程序窗口顶边次数
      screenPlays: 0, // 屏幕互动次数（爬屏、蹭屏、挠屏、偷看、敲屏）
    },
  };
}

class Memory {
  constructor(file, { now = () => new Date() } = {}) {
    this.file = file;
    this.now = now;
    this.dirty = false;
    this.data = defaultData(this.now());
    this.load();
  }

  load() {
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!raw || typeof raw !== 'object') return;
      if (typeof raw.firstMetAt === 'string' && !Number.isNaN(Date.parse(raw.firstMetAt))) {
        this.data.firstMetAt = raw.firstMetAt;
      }
      if (typeof raw.lastSeenAt === 'string' && !Number.isNaN(Date.parse(raw.lastSeenAt))) {
        this.data.lastSeenAt = raw.lastSeenAt;
      }
      if (typeof raw.lastGreetDate === 'string') this.data.lastGreetDate = raw.lastGreetDate;
      if (Number.isFinite(raw.affection)) this.data.affection = clamp(raw.affection, 0, 100);
      if (raw.needs && typeof raw.needs === 'object') {
        const { energy, boredom, mood } = raw.needs;
        if (Number.isFinite(energy) && Number.isFinite(boredom) && Number.isFinite(mood)) {
          this.data.needs = {
            energy: clamp(energy, 0, 100),
            boredom: clamp(boredom, 0, 100),
            mood: clamp(mood, 0, 100),
          };
        }
      }
      if (raw.stats && typeof raw.stats === 'object') {
        for (const k of Object.keys(this.data.stats)) {
          const v = raw.stats[k];
          if (Number.isFinite(v) && v >= 0) this.data.stats[k] = Math.floor(v);
        }
      }
    } catch {
      // 首次启动或存档损坏时按默认来
    }
  }

  /**
   * 启动时调用：根据离线时长推算恢复后的初始需求值，并判断是否要触发“每日首次问候”或“久别重逢撒娇”。
   * 返回 { needs, greeting: 'miss' | 'daily' | null, awayHours }
   */
  beginSession() {
    const nowDate = this.now();
    const lastMs = Date.parse(this.data.lastSeenAt);
    const awayMs = Math.max(0, nowDate.getTime() - (Number.isFinite(lastMs) ? lastMs : nowDate.getTime()));
    const awayHours = awayMs / MS_PER_HOUR;
    const today = localDateKey(nowDate);

    let greeting = null;
    if (awayHours >= 18) greeting = 'miss'; // 超过 18 小时没见，非常想你
    else if (this.data.lastGreetDate !== today) greeting = 'daily'; // 今天第一次见面

    // 根据离线时长自然恢复精力，情绪缓缓回归常态
    let needs = null;
    if (this.data.needs) {
      const n = this.data.needs;
      const restedEnergy = clamp(n.energy + awayHours * 25, 45, 92);
      const settledBoredom = clamp(n.boredom * Math.exp(-awayHours * 0.4) + 25 * (1 - Math.exp(-awayHours * 0.4)), 15, 70);
      const settledMood = clamp(n.mood + (60 - n.mood) * Math.min(1, awayHours * 0.35), 40, 90);
      needs = { energy: restedEnergy, boredom: settledBoredom, mood: settledMood };
    }

    this.data.lastGreetDate = today;
    this.data.lastSeenAt = nowDate.toISOString();
    this.dirty = true;
    return { needs, greeting, awayHours };
  }

  /** 记录一次互动，轻微调整好感度与统计 */
  record(event) {
    const s = this.data.stats;
    switch (event) {
      case 'pet':
        s.pets++;
        this.addAffection(0.8);
        break;
      case 'feed':
        s.feeds++;
        this.addAffection(1.5);
        break;
      case 'play':
        s.plays++;
        this.addAffection(1.0);
        break;
      case 'catch':
        s.catches++;
        this.addAffection(0.6);
        break;
      case 'click':
        s.clicks++;
        this.addAffection(0.25);
        break;
      case 'angered':
        s.angered++;
        this.addAffection(-1.8);
        break;
      case 'perch':
        s.perches++;
        break;
      case 'screen-play':
        s.screenPlays++;
        this.addAffection(0.4);
        break;
      case 'rub-reward':
        s.pets++;
        s.screenPlays++;
        this.addAffection(1.8);
        break;
      case 'knead-reward':
        s.pets++;
        s.screenPlays++;
        this.addAffection(1.6);
        break;
      case 'peek-found':
        s.plays++;
        s.screenPlays++;
        this.addAffection(1.4);
        break;
      default:
        return;
    }
    this.dirty = true;
  }

  addAffection(delta) {
    this.data.affection = Math.round(clamp(this.data.affection + delta, 0, 100) * 10) / 10;
  }

  /** 同步大脑当前需求值并刷新时间戳 */
  syncNeeds(needs) {
    if (!needs) return;
    this.data.needs = {
      energy: Math.round(clamp(needs.energy, 0, 100) * 10) / 10,
      boredom: Math.round(clamp(needs.boredom, 0, 100) * 10) / 10,
      mood: Math.round(clamp(needs.mood, 0, 100) * 10) / 10,
    };
    this.data.lastSeenAt = this.now().toISOString();
    this.dirty = true;
  }

  /** 相伴第几天（当天算第 1 天） */
  get daysTogether() {
    const first = Date.parse(this.data.firstMetAt);
    const span = Math.max(0, this.now().getTime() - (Number.isFinite(first) ? first : this.now().getTime()));
    return Math.floor(span / MS_PER_DAY) + 1;
  }

  /**
   * 依据互动历史自然浮现的轻度性格倾向（温和影响行为权重，不会让猫变得怪异）：
   *   clingy（粘人）、playful（活泼）、tsundere（傲娇）、gentle（乖巧）
   */
  get personality() {
    const s = this.data.stats;
    const total = s.pets + s.feeds + s.plays + s.angered;
    if (total < 8) return { id: 'gentle', label: '乖巧小猫咪', clingy: 0, playful: 0, tsundere: 0 };

    const clingy = clamp((s.pets * 1.1 + s.feeds * 1.4) / Math.max(12, total * 1.5), 0, 1);
    const playful = clamp((s.plays * 1.3 + s.catches * 0.8 + s.perches * 0.5 + s.screenPlays * 0.45) / Math.max(12, total * 1.5), 0, 1);
    const tsundere = clamp((s.angered * 2.2) / Math.max(10, total), 0, 1);

    let id = 'gentle';
    let label = '乖巧小猫咪';
    if (tsundere >= 0.42 && tsundere >= clingy * 0.9) {
      id = 'tsundere';
      label = '傲娇小虎斑';
    } else if (playful >= clingy && playful >= 0.35) {
      id = 'playful';
      label = '活泼探险家';
    } else if (clingy >= 0.35) {
      id = 'clingy';
      label = '粘人小黏糕';
    }
    return { id, label, clingy, playful, tsundere };
  }

  /** 供托盘 / 右键“哈基米小档案”展示的摘要 */
  summary(needs = null) {
    const aff = Math.round(this.data.affection);
    const stars = Math.max(1, Math.min(5, Math.ceil(aff / 20)));
    return {
      days: this.daysTogether,
      affection: aff,
      stars: '★'.repeat(stars) + '☆'.repeat(5 - stars),
      personality: this.personality,
      stats: { ...this.data.stats },
      needs: needs ?? this.data.needs,
    };
  }

  reset() {
    this.data = defaultData(this.now());
    this.dirty = true;
    this.save(true);
  }

  save(force = false) {
    if (!this.file || (!this.dirty && !force)) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, this.file);
      this.dirty = false;
    } catch {
      // 写盘失败不影响运行
    }
  }
}

module.exports = { Memory };
