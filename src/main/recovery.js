// 渲染进程崩溃保护：滑动时间窗内允许有限次自动重建窗口，并按退避延迟重试；
// 短时间内连续崩溃超过上限则停止自动循环，等待用户手动恢复。
// 不依赖 Electron，方便单独测试。

const DEFAULT_DELAYS = [500, 1500, 3000];

class CrashGuard {
  constructor({ maxRetries = 3, windowMs = 60_000, delays = DEFAULT_DELAYS, now = () => Date.now() } = {}) {
    this.maxRetries = maxRetries;
    this.windowMs = windowMs;
    this.delays = delays;
    this.now = now;
    this.crashes = [];
    this.halted = false;
  }

  /** 记录一次异常崩溃，返回是否应该自动恢复以及等待毫秒数 */
  recordCrash() {
    const t = this.now();
    this.crashes = this.crashes.filter((ts) => t - ts < this.windowMs);
    if (this.crashes.length >= this.maxRetries) {
      this.halted = true;
      return { recover: false, attempt: this.crashes.length, delayMs: 0 };
    }
    this.crashes.push(t);
    this.halted = false;
    const attempt = this.crashes.length;
    const delayMs = this.delays[Math.min(attempt - 1, this.delays.length - 1)] ?? 1000;
    return { recover: true, attempt, delayMs };
  }

  /** 用户手动恢复（例如点托盘“叫它回来”）时清零计数 */
  reset() {
    this.crashes = [];
    this.halted = false;
  }
}

module.exports = { CrashGuard, DEFAULT_DELAYS };
