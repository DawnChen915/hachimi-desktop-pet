// 多显示器空间计算：找到猫所在的屏幕、判断是否与左右显示器接壤，支持无缝跨屏漫游与拖拽。
// 不依赖 Electron，方便单独测试。

const SEAM_TOLERANCE = 24; // 相邻显示器坐标接缝容差（DIP）

/** 找到包含 (x, y) 或距离它最近的显示器 */
function displayForPoint(displays, x, y) {
  if (!displays || !displays.length) return null;
  let best = displays[0];
  let bestDist = Infinity;
  for (const d of displays) {
    const b = d.bounds;
    const dx = x < b.x ? b.x - x : x > b.x + b.width ? x - (b.x + b.width) : 0;
    const dy = y < b.y ? b.y - y : y > b.y + b.height ? y - (b.y + b.height) : 0;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
      if (dist === 0) break;
    }
  }
  return best;
}

/**
 * 计算猫当前所在活动区域：
 *   { left, right, top, bottom, displayId, scaleFactor, openLeft, openRight }
 * 开启 allowCross 且左右存在接壤显示器时，对应边的 openLeft / openRight 为 true，
 * 猫走路或被扔飞时可以顺滑穿过屏幕边界，不再被内侧边界弹回。
 */
function roamArea(displays, x, y, { allowCross = true } = {}) {
  const cur = displayForPoint(displays, x, y - 60);
  if (!cur) return { left: 0, right: 1920, top: 0, bottom: 1040, displayId: 0, scaleFactor: 1, openLeft: false, openRight: false };

  const wa = cur.workArea;
  const cb = cur.bounds;
  let openLeft = false;
  let openRight = false;

  if (allowCross && displays.length > 1) {
    for (const other of displays) {
      if (other.id === cur.id) continue;
      const ob = other.bounds;
      const owa = other.workArea;
      // 纵向高度需要有合理交叠（允许两屏底部任务栏存在一定落差，猫跨屏后会自动落下去或踏上去）
      const verticalOk = owa.y <= wa.y + wa.height + 160 && owa.y + owa.height >= wa.y - 40;
      if (!verticalOk) continue;
      if (Math.abs(ob.x + ob.width - cb.x) <= SEAM_TOLERANCE) openLeft = true;
      if (Math.abs(ob.x - (cb.x + cb.width)) <= SEAM_TOLERANCE) openRight = true;
    }
  }

  return {
    left: wa.x,
    right: wa.x + wa.width,
    top: wa.y,
    bottom: wa.y + wa.height,
    displayId: cur.id,
    scaleFactor: cur.scaleFactor ?? 1,
    openLeft,
    openRight,
  };
}

/** 所有显示器并集外框（用于拖拽跨屏时不卡边） */
function unionBounds(displays) {
  if (!displays || !displays.length) return { left: 0, right: 1920, top: 0, bottom: 1080 };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const d of displays) {
    const b = d.bounds;
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.width);
    bottom = Math.max(bottom, b.y + b.height);
  }
  return { left, right, top, bottom };
}

module.exports = { displayForPoint, roamArea, unionBounds };
