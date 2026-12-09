// 窗口尺寸与位置计算：统一管理猫的基准高度、体型缩放后的窗口大小和边界缓存键。
// 不依赖 Electron，方便单独测试。

const BASE_CAT_HEIGHT = 150; // 标准缩放（1x）下坐姿正视图在屏幕上的高度（DIP）

/** 按缩放比例算出猫的高度（DIP） */
function catHeightFor(scale = 1) {
  return Math.round(BASE_CAT_HEIGHT * scale);
}

/**
 * 窗口要装得下每个动画伸得最远的一帧（左右都要，因为会镜像），头顶再留些地方给特效。
 * 返回 { width, height }（DIP）。
 */
function windowSize(clips = {}, catHeight = BASE_CAT_HEIGHT) {
  const ratio = catHeight / BASE_CAT_HEIGHT;
  let side = (110 - 8) * ratio;
  let top = (230 - 12) * ratio;
  for (const c of Object.values(clips)) {
    const s = catHeight / c.unit;
    side = Math.max(side, c.anchorX * s, (c.cellW - c.anchorX) * s);
    top = Math.max(top, c.anchorY * s);
  }
  return { width: 2 * Math.ceil(side + 8), height: Math.ceil(top + 12) };
}

/**
 * 猫的 x 是窗口水平中心，y 是脚底 = 窗口底边。
 * 每次都带上宽高：跨不同缩放比例的显示器移动时，只设位置会让窗口越变越大。
 */
function boundsFor(pet, size) {
  return {
    x: Math.round(pet.x - size.width / 2),
    y: Math.round(pet.y - size.height),
    width: size.width,
    height: size.height,
  };
}

/** 用来判断需不需要重设窗口边界：跨屏换 DPI 或改了窗口大小时都要重新设一次 */
function boundsKey(bounds, scaleFactor = 1) {
  return `${bounds.x},${bounds.y},${bounds.width},${bounds.height},${scaleFactor}`;
}

module.exports = { BASE_CAT_HEIGHT, catHeightFor, windowSize, boundsFor, boundsKey };
