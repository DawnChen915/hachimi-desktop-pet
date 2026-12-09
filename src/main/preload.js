// 页面能调用的主进程能力，只开放这几个。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:set-ignore-mouse', ignore),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  click: () => ipcRenderer.send('pet:click'),
  stroke: () => ipcRenderer.send('pet:stroke'), // 鼠标在猫身上来回轻晃（摸头）
  squishStart: () => ipcRenderer.send('pet:squish-start'), // 长按揉脸/捏团子开始
  squishEnd: () => ipcRenderer.send('pet:squish-end'), // 松开揉脸
  wheel: () => ipcRenderer.send('pet:wheel'), // 鼠标在猫身上滚动滚轮

  showMenu: () => ipcRenderer.send('pet:context-menu'),
  ready: () => ipcRenderer.send('pet:ready'),
  // 主进程告诉页面现在是什么姿势、朝哪边：{ pose, facing, seq, speed, grumpy, struggling, lx, ly, next }
  onState: (cb) => ipcRenderer.on('pet:state', (_e, state) => cb(state)),
  // 一次性事件：落地 { type: 'land', speed }、特效 { type: 'hearts' }、声音 { type: 'sound', name }
  onFx: (cb) => ipcRenderer.on('pet:fx', (_e, fx) => cb(fx)),
  // 音量：{ volume: 0~1, log }
  onVolume: (cb) => ipcRenderer.on('pet:volume', (_e, v) => cb(v)),
  // 显示配置：{ catHeight, opacity, clickThrough }
  onConfig: (cb) => ipcRenderer.on('pet:config', (_e, cfg) => cb(cfg)),
  // 窗口是否处于显示活跃状态（藏起来时暂停渲染循环省电）
  onActive: (cb) => ipcRenderer.on('pet:active', (_e, active) => cb(active)),
});
