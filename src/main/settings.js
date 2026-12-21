// 设置：存在用户数据目录的 settings.json 里，下次启动还在。
// 文件不存在、坏了、或者某一项的值不认识，都按默认值来，不会因此起不来。
// 不依赖 Electron，方便单独测试。

const fs = require('fs');
const path = require('path');

// 每一项的默认值和允许的值。
// 开机自启不存在这里：以系统里登记的为准（见 main.js 的“开机自启”）。
const SCHEMA = {
  sound: { default: 'normal', choices: ['normal', 'quiet', 'off'] }, // 声音：正常 / 小声 / 关
  hideInFullscreen: { default: true, choices: [true, false] }, // 有程序全屏时躲起来
  scale: { default: 1, choices: [0.75, 1, 1.25, 1.5] }, // 体型缩放：小 / 标准 / 大 / 特大
  opacity: { default: 1, choices: [1, 0.8, 0.5] }, // 不透明度：清晰 / 柔和 / 半透明
  clickThrough: { default: false, choices: [true, false] }, // 鼠标穿透（专注模式，不响应点击）
  perchOnWindows: { default: true, choices: [true, false] }, // 允许跳上和趴在普通程序窗口顶边
  multiMonitor: { default: true, choices: [true, false] }, // 多显示器之间自由漫游
  screenMarks: { default: true, choices: [true, false] }, // 屏幕互动留痕（爪痕 / 肉垫印 / 雾气，鼠标可擦除）
};

class Settings {
  constructor(file) {
    this.file = file;
    this.values = Object.fromEntries(Object.entries(SCHEMA).map(([k, s]) => [k, s.default]));
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      // 第一次运行，或者文件坏了
    }
    for (const [k, v] of Object.entries(saved ?? {})) {
      if (SCHEMA[k]?.choices.includes(v)) this.values[k] = v;
    }
  }

  get(key) {
    return this.values[key];
  }

  /** 改一项并马上存盘；值不对会抛错 */
  set(key, value) {
    if (!SCHEMA[key]?.choices.includes(value)) throw new Error(`设置 ${key} 不能是 ${value}`);
    this.values[key] = value;
    this.save();
  }

  save() {
    // 先写临时文件再改名，写到一半断电也不会把原来的设置弄坏
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.values, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Settings, SCHEMA };
