// 按内存上限淘汰的 LRU 缓存：高频动画常驻（pinned），其余动画按需载入、用完按最近最少使用顺序释放。
// 不依赖 DOM / Electron，方便单独测试。

export const DEFAULT_CLIP_BUDGET = 72 * 1024 * 1024; // 解码后 RGBA 总预算约 72 MB（原全量常驻约 255 MB）

/** 估算一张序列帧拼图解码成 RGBA 后的字节数 */
export function estimateClipBytes(info) {
  const rows = Math.ceil(info.frames / info.cols);
  const w = info.cols * (info.cellW + info.gutter);
  const h = rows * (info.cellH + info.gutter);
  return w * h * 4;
}

export class LruCache {
  constructor({ maxBytes = DEFAULT_CLIP_BUDGET, pinned = [], onEvict = () => {} } = {}) {
    this.maxBytes = maxBytes;
    this.pinned = new Set(pinned);
    this.onEvict = onEvict;
    this.map = new Map(); // key → { value, bytes }，Map 迭代顺序即从最旧到最新
    this.totalBytes = 0;
  }

  has(key) {
    return this.map.has(key);
  }

  /** 读取并刷新活跃度 */
  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  /** 写入缓存并按预算淘汰最久未用的非 pinned 项。keep 里的键本次保护不淘汰（比如正在播放或即将播放的动画） */
  set(key, value, bytes, keep = null) {
    const prev = this.map.get(key);
    if (prev) {
      this.totalBytes -= prev.bytes;
      this.map.delete(key);
      if (prev.value !== value) this.onEvict(key, prev.value);
    }
    this.map.set(key, { value, bytes });
    this.totalBytes += bytes;
    this.evict(keep);
  }

  evict(keep = null) {
    if (this.totalBytes <= this.maxBytes) return;
    for (const [k, entry] of [...this.map.entries()]) {
      if (this.totalBytes <= this.maxBytes) break;
      if (this.pinned.has(k)) continue;
      if (keep && keep.has(k)) continue;
      this.map.delete(k);
      this.totalBytes -= entry.bytes;
      this.onEvict(k, entry.value);
    }
  }

  delete(key) {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.map.delete(key);
    this.totalBytes -= entry.bytes;
    this.onEvict(key, entry.value);
    return true;
  }

  clear() {
    for (const [k, entry] of [...this.map.entries()]) {
      this.map.delete(k);
      this.totalBytes -= entry.bytes;
      this.onEvict(k, entry.value);
    }
  }

  stats() {
    let pinnedCount = 0;
    let pinnedBytes = 0;
    for (const [k, entry] of this.map.entries()) {
      if (this.pinned.has(k)) {
        pinnedCount++;
        pinnedBytes += entry.bytes;
      }
    }
    return { count: this.map.size, bytes: this.totalBytes, pinnedCount, pinnedBytes };
  }
}
