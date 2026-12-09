// 轻量轮转日志：记录崩溃与异常到用户数据目录，超过上限自动切一份备份，避免无限增长。
// 不依赖 Electron，方便单独测试。

const fs = require('fs');
const path = require('path');

const DEFAULT_MAX_BYTES = 512 * 1024; // 单份日志最大 512 KB，保留一份 .1 备份

class Logger {
  constructor(file, { maxBytes = DEFAULT_MAX_BYTES, now = () => new Date() } = {}) {
    this.file = file;
    this.maxBytes = maxBytes;
    this.now = now;
  }

  info(message, detail) {
    this.write('INFO', message, detail);
  }

  warn(message, detail) {
    this.write('WARN', message, detail);
  }

  error(message, detail) {
    this.write('ERROR', message, detail);
  }

  write(level, message, detail) {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      this.rotateIfNeeded();
      const ts = this.now().toISOString();
      const extra = formatDetail(detail);
      const line = `[${ts}] [${level}] ${message}${extra ? ' ' + extra : ''}\n`;
      fs.appendFileSync(this.file, line, 'utf8');
    } catch {
      // 日志写失败不能把主程序拖垮
    }
  }

  rotateIfNeeded() {
    let size = 0;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      return;
    }
    if (size < this.maxBytes) return;
    const backup = `${this.file}.1`;
    try {
      fs.rmSync(backup, { force: true });
    } catch {
      // 忽略删除旧备份失败
    }
    fs.renameSync(this.file, backup);
  }
}

function formatDetail(detail) {
  if (detail === undefined || detail === null) return '';
  if (detail instanceof Error) return detail.stack || detail.message;
  if (typeof detail === 'string') return detail;
  try {
    return JSON.stringify(detail);
  } catch {
    return String(detail);
  }
}

module.exports = { Logger, DEFAULT_MAX_BYTES };
