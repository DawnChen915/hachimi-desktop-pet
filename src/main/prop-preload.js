// 道具悬浮窗的最小 preload：仅接收主进程推送的绘制状态。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('propOverlay', {
  onDraw: (cb) => ipcRenderer.on('prop:draw', (_e, state) => cb(state)),
});
