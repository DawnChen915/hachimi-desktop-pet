; 卸载时把“开机时自动启动”的登记也删掉（名字和 src/main/main.js 的 LOGIN_ITEM_NAME 一致），
; 免得留下一条指向已删除程序的启动项。
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "HachimiDesktopPet"
!macroend
