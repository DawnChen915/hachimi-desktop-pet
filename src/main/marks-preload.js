// 屏幕痕迹覆盖窗的最小 preload：仅接收主进程推送的绘制快照。
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('marksOverlay', {
  onDraw: (cb) => ipcRenderer.on('marks:draw', (_e, snapshot) => cb(snapshot)),
});
