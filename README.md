# 桌宠哈基米

一只住在任务栏上的桌面宠物猫：自己溜达、打哈欠、趴下睡觉，会被你点开心、点生气、摸得打呼噜，还会追你的鼠标。

![哈基米：走路、开心、被摸头、生气、生闷气、睡觉](docs/images/showcase.gif)

## 下载安装

**[下载 Hachimi-Setup-0.3.0.exe](https://github.com/DawnChen915/hachimi-desktop-pet/releases/download/v0.3.0/Hachimi-Setup-0.3.0.exe)**（约 136 MB，Windows 10 / 11 64 位）
· [所有版本](https://github.com/DawnChen915/hachimi-desktop-pet/releases)

运行安装包，按提示装好后，桌面和开始菜单里会有“桌宠哈基米”。
安装包没有数字签名，第一次运行时 Windows 可能提示“已保护你的电脑”，点“更多信息”→“仍要运行”。
卸载：Windows 设置 → 应用 → 桌宠哈基米。

## 从源码运行

```powershell
npm install
npm start
```

退出：右键猫，或右键托盘里的猫头图标，选“退出哈基米”。

## 设置

右键猫或托盘图标 → “设置”，改了马上生效，下次启动还在：

| 设置 | 说明 |
|---|---|
| 声音 | 正常 / 小声 / 关。猫藏起来时不出声，无声时自动挂起音频引擎 |
| 大小 | 小（75%） / 标准（100%） / 大（125%） / 特大（150%），实时缩放窗口与特效 |
| 透明度 | 清晰（100%） / 柔和（80%） / 半透明（50%） |
| 可以跳到程序窗口顶边上 | 默认开。允许把猫扔到普通窗口标题栏上，猫也会偶尔自己跳上去巡逻或打盹；拖动窗口时猫跟着走，关闭或遮挡窗口时自动落回任务栏 |
| 多显示器自由漫游 | 默认开。左右相邻的显示器之间不再挡路，猫可以自己走过去、被扔飞过去，也能顺着高度差落到副屏任务栏 |
| 鼠标穿透 | 默认关。开启后点击会直接穿过猫（适合码字、看文档防误触），从托盘菜单可一键恢复 |
| 开机时自动启动 | 默认关。登记在系统的启动项里，卸载时会一起删掉 |
| 有程序全屏时躲起来 | 默认开。猫所在的屏幕上有程序全屏（支持副屏失焦全屏检测：副屏全屏看视频、焦点在主屏打字也能识别）时自动藏起来并暂停渲染降耗，退出全屏就回来。全屏时从托盘叫它出来，这次全屏就不躲了 |

设置存在 `%APPDATA%\桌宠哈基米\settings.json`，互动记忆与性格档案存在 `%APPDATA%\桌宠哈基米\memory.json`（可在右键或托盘的“哈基米小档案”里查看），异常与崩溃日志轮转保存在 `%APPDATA%\桌宠哈基米\logs\app.log`。

## 它会做什么

- 自己溜达、发呆、侧身张望、舔毛洗脸、伸懒腰、打哈欠；走完路会转过身来坐下，要走时先站起来转身；侧身掉头走专属立体转身动画（不压成纸片）
- 会自己瞄准跳上附近的普通程序窗口顶边巡逻或趴着睡觉，你拖着窗口移动时它也会稳稳跟着走；多显示器之间可自由跨屏漫游
- 记住你们的相伴天数、好感度与轻度性格（常摸常喂更粘人、爱玩更活泼、总惹它更傲娇），每天第一次见面或久别重逢会主动撒娇打招呼
- 精力低了会犯困点头、打哈欠，然后趴下睡觉（冒 Zzz），睡够了坐起来伸懒腰
- 你 3 分钟没碰键盘鼠标，或锁屏、休眠时，它也去睡；你回来它就醒
- 深夜（23 点到 7 点）更容易困
- 可以拎起来晃、甩出去（扔到程序窗口顶边上也会稳稳落上去），撞到屏幕边会反弹，落地会压扁；拎在空中超过 3.5 秒会抗议蹬腿冒汗，拎着狂晃后落地也会头晕

## 怎么和它玩

| 操作 | 反应 |
|---|---|
| 鼠标停在附近轻晃 | 视线和身子轻轻跟着鼠标偏，靠近停留一小会儿会好奇歪头盯鼠标、冒 `?`；再凑近轻逗会伸爪轻拍并冒爪影星光 |
| 鼠标从远处高速直冲猫脸 | 吓一跳（冒惊吓线、叫一声）并往反方向小跳退半步 |
| 单击 | 开心地蹦两下，喵一声，冒爱心 |
| 双击 | 先蹲一下，咕噜一声跳起来 |
| 长按不动（约 0.4 秒） | 揉脸 / 捏团子：软糯压扁、打呼噜冒爱心，松手时 Q 弹回弹并开心喵一声 |
| 鼠标滚轮在猫身上滚 | 轻滚当作顺毛撸猫（直接享受打呼噜）；快速连滚会痒得伸爪轻拍 |
| 2 秒内连点 5 下 | 生气哈气、冒 💢，气呼呼走开、背对你 20 秒，头上时不时冒个小 💢；这期间点它只会回头瞥你一眼，“哼”一声扭回去 |
| 鼠标在它身上来回轻晃 | 当作摸头：眯眼享受、打呼噜、冒爱心，心情变好；连续摸 3 秒以上停手后会意犹未尽地蹭蹭撒娇；生气时摸 2 秒就消气 |
| 睡着时点它 | 吓一跳（叫一声、冒黄色惊吓线），然后伸懒腰 |
| 睡着时摸它 | 不会醒，在梦里冒爱心 |
| 在它附近（任务栏上方）快速晃鼠标 | 跑过来追，追到跟前、鼠标又不太高时蹲下扑上去；空中扑中鼠标会弹出爪拍星光，追完还会开心庆祝；鼠标停下就不追了 |
| 右键 | 喂小鱼干、扔小鱼干（抛在远处跑去捡着吃）、抛蓝毛线球（追着拍飞弹墙玩 20 秒，你的鼠标也能扫飞球）、羽毛逗猫棒（鼠标旁出现摆动的彩色羽毛棒，追 15 秒）、让它睡觉 / 叫醒它、哈基米小档案、设置、藏起来、退出 |
| 拎起来用力往下甩 / 久拎 / 狂晃 | 摔狠了会“咚”一声摔晕冒星星；拎超过 3.5 秒会蹬腿抗议冒汗滴；在空中剧烈狂晃后轻放落地也会晕 |

你离开电脑再回来时，它会咕噜一声跟你打招呼。

## 逐帧动画

每个姿势默认用设定图里的一张图，加程序变形让它动起来。
用 Google Flow、即梦或可灵生成绿幕视频后导入，就能换成真正的逐帧动画：走路会迈腿，打哈欠会张嘴。
做好一个换一个，没做的继续用单张图。
提示词、首尾帧图片、导入命令都在 [docs/动画素材指南.md](docs/动画素材指南.md)。
仓库里放的是导入好的动画，生成的原始视频没有放进来（`assets/clips/raw/` 是空的）。

```powershell
.\.venv\Scripts\python.exe tools\import_clip.py --all
```

## 音效

喵叫、呼噜、哈气、哼、打哈欠、嚼东西、落地都是 `tools/make_sounds.py` 用程序合成的，放在 `assets/sounds/`。
想换成真猫的录音：把同名文件替换掉，或者改 `assets/sounds/sounds.json` 里的文件名（wav / mp3 / ogg 都行；
一种声音可以列好几个文件，每次随机挑一个）。重新运行合成脚本不会覆盖已有的文件，除非加 `--force`：

```powershell
.\.venv\Scripts\python.exe tools\make_sounds.py
```

有逐帧动画时，声音和特效等动画演到那一刻才出来（比如哈气等嘴张开），时间点在 `src/renderer/renderer.js` 的 `CLIP_CUES`。

## 调试

在终端里打印每次行为、需求值（E=精力 B=无聊 M=心情）、落地等事件和页面放的每个声音；
`--pet-speed=20` 让大脑的时间快 20 倍，几十秒就能看完一整轮清醒和睡觉：

```powershell
npx electron . --pet-debug --pet-speed=20
```

自检：截下窗口画面并打印窗口位置后自动退出。可指定姿势
sit / look / walk / air / held / drowsy / yawn / sleep / stretch：

```powershell
npx electron . --snapshot=snapshot.png --snapshot-pose=sleep --snapshot-delay=3000
```

单元测试（物理、模拟十几分钟的行为、各种互动）：

```powershell
npm test
```

端到端自测：启动一只猫，往页面里注入鼠标事件（不会动你的鼠标，也不受你鼠标位置、离没离开电脑影响），
把单击、双击、连点、摸头、点醒、喂食、追鼠标都走一遍，连同该出的声音，逐项打印 PASS / FAIL，大约 45 秒。
自测默认静音（只检查声音事件有没有送到页面），加 `--sound` 真的放出来。
最后会开一个深灰色的全屏窗口两三秒，检查猫会不会躲起来、关掉后会不会回来。
自测时别去点、拖那只猫或者点托盘图标，会打乱检查。
需要先退出正在运行的哈基米（同一时间只能有一只）：

```powershell
npm run self-test
```

## 打包

```powershell
npm run dist
```

在 `dist\` 里生成安装包 `Hachimi-Setup-版本号.exe`（约 130 MB），`dist\win-unpacked\` 是不用安装、直接能跑的版本。
只打包运行时用到的文件，视频原片、首尾帧、预览图、工具脚本都不会打进去。
打包要下载 Electron 和安装包工具，国内网络慢的话先设镜像再打包：

```powershell
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'; $env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'; npm run dist
```

## 目录

| 路径 | 内容 |
|---|---|
| `src/main/main.js` | 主进程：透明置顶窗口、自适应帧率驱动（隐藏时降频）、窗口顶边追踪、多屏漫游、实体道具联动、崩溃自愈、托盘与右键菜单 |
| `src/main/brain.js` | 行为大脑：需求值、加权随机、冷却、睡觉流程、爬窗/捡鱼/玩球、轻度性格与主人离开检测（可单测） |
| `src/main/pet.js` | 猫的身体：走路、下落、撞墙、落地、窗口顶边停靠/跟随、多屏跨边、缩放边距与碰撞（可单测） |
| `src/main/windows.js` | 窗口顶边检测：Win32 Z-order 遍历与 DWM 真实边框提取、遮挡区间剔除、跳窗抛物线计算（可单测） |
| `src/main/displays.js` | 多显示器空间计算：相邻屏幕接缝识别与跨屏漫游区域（可单测） |
| `src/main/props.js` | 实体道具物理：可扔小鱼干、蓝毛线球滚动弹墙、羽毛逗猫棒单摆物理（可单测） |
| `src/main/memory.js` | 持久化记忆与性格：好感度、相伴天数、互动统计、离线恢复与重逢问候（可单测） |
| `src/main/layout.js` | 布局计算：按体型缩放计算窗口尺寸、位置与 DPI 边界缓存键（可单测） |
| `src/main/recovery.js` | 崩溃自愈守卫：滑动时间窗内按退避策略自动重建渲染窗口（可单测） |
| `src/main/logger.js` | 轮转日志：记录主/渲染进程异常到用户数据目录，超上限自动切分备份（可单测） |
| `src/main/selftest.js` | 端到端自测脚本 |
| `src/main/settings.js` | 设置（声音、大小、透明度、窗口停靠、多屏漫游、鼠标穿透、全屏时躲起来），存在 settings.json |
| `src/main/fullscreen.js` | 全屏检测（用 koffi 调 Windows 接口，支持副屏失焦全屏补漏） |
| `src/main/preload.js` / `prop-preload.js` | 页面与道具悬浮窗可调用的主进程接口 |
| `src/renderer/renderer.js` | 页面：按姿势画猫（按需重绘、隐藏暂停、视线微倾）、长按揉脸、滚轮、点击判定、摸头识别 |
| `src/renderer/prop.html` / `prop.js` | 轻量点击穿透道具悬浮窗：手绘香脆小鱼干、蓝毛线球、彩色羽毛逗猫棒（事件驱动重绘、无道具隐藏零耗电） |
| `src/renderer/turn.js` | 立体转身控制：优先播专属 `turn`，否则借 `sitdown` 3D 过门或弹性急转，杜绝纸片翻面（可单测） |
| `src/renderer/sprites.js` | 载入单张图和逐帧动画（`ImageBitmap` 按需载入与释放），复用离屏画布生成透明度表 |
| `src/renderer/cache.js` | 纹理 LRU 缓存：高频动画常驻，其余按内存预算淘汰释放（可单测） |
| `src/renderer/effects.js` | 特效：Zzz、爱心、惊吓线、小鱼干、💢、喷鼻气、转圈的星星（随体型缩放） |
| `src/renderer/sound.js` | 载入和播放音效，呼噜声循环播放，闲置或静音自动挂起省电 |
| `tests/` | 单元测试 |
| `assets/reference/` | 角色设定图 |
| `assets/sprites/` | 从设定图抠出来的姿势，以及合成的全身表情帧（临时素材） |
| `assets/clips/` | 逐帧动画：`keyframes/` 首尾帧图片，`raw/` 放生成的视频，导入结果和 `clips.json`，`preview/` 预览动图 |
| `assets/sounds/` | 音效（合成的 wav）和 `sounds.json` |
| `assets/icons/` | 托盘图标、程序图标 |
| `build/installer.nsh` | 安装包的附加脚本：卸载时删掉开机启动项 |
| `docs/动画素材指南.md` | 用 Google Flow / 即梦 / 可灵做动画：每个动作的提示词和设置 |
| `tools/cut_sprites.py` | 抠图脚本 |
| `tools/compose_faces.py` | 把表情头像接到正视图身体上，生成打哈欠、开心、惊讶、生气的全身帧 |
| `tools/clip_spec.py` | 动画片段的规格：有哪些动作、尺寸约定、循环还是播一遍 |
| `tools/make_keyframes.py` | 生成做视频用的首尾帧图片 |
| `tools/import_clip.py` | 导入绿幕视频：找循环点、抠图、统一尺寸、拼成序列帧 |
| `tools/test_import_clip.py` | 导入工具的自测（合成几段假视频导入后检查） |
| `tools/make_sounds.py` | 合成音效 |

重新生成素材（需要先建 Python 环境；两个脚本按顺序跑，第二个依赖第一个的输出）：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install "rembg[cpu]" pillow numpy scipy imageio-ffmpeg
.\.venv\Scripts\python.exe tools\cut_sprites.py
.\.venv\Scripts\python.exe tools\compose_faces.py
```

导入工具的自测（约 1 分钟）：

```powershell
.\.venv\Scripts\python.exe tools\test_import_clip.py
```

## 许可证

- 代码：[MIT](LICENSE)，随便用、随便改。
- 哈基米的形象和 `assets/`、`docs/images/` 里的素材（设定图、图片、动画、音效、图标）：版权所有，保留所有权利，
  不能拿去用在别的项目或商品里，详见 [assets/LICENSE.md](assets/LICENSE.md)。
