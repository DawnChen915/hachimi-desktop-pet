# 桌宠哈基米

一只住在任务栏上的桌面宠物猫：自己溜达、打哈欠、趴下睡觉，会被你点开心、点生气、摸得打呼噜，还会追你的鼠标。

![哈基米：走路、开心、被摸头、生气、生闷气、睡觉](docs/images/showcase.gif)

## 下载安装

**[下载 Hachimi-Setup-0.1.0.exe](https://github.com/DawnChen915/hachimi-desktop-pet/releases/download/v0.1.0/Hachimi-Setup-0.1.0.exe)**（约 130 MB，Windows 10 / 11 64 位）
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
| 声音 | 正常 / 小声 / 关。猫藏起来时不出声 |
| 开机时自动启动 | 默认关。登记在系统的启动项里，卸载时会一起删掉 |
| 有程序全屏时躲起来 | 默认开。猫所在的屏幕上有程序全屏（全屏游戏、全屏视频、全屏看图、放幻灯片）时自动藏起来，退出全屏就回来。全屏时从托盘叫它出来，这次全屏就不躲了 |

设置存在 `%APPDATA%\桌宠哈基米\settings.json`。

## 它会做什么

- 自己溜达、发呆、侧身张望、伸懒腰、打哈欠；走完路会转过身来坐下，要走时先站起来转身
- 精力低了会犯困点头、打哈欠，然后趴下睡觉（冒 Zzz），睡够了坐起来伸懒腰
- 你 3 分钟没碰键盘鼠标，或锁屏、休眠时，它也去睡；你回来它就醒
- 深夜（23 点到 7 点）更容易困
- 可以拎起来晃、甩出去，撞到屏幕边会反弹，落地会压扁

## 怎么和它玩

| 操作 | 反应 |
|---|---|
| 单击 | 开心地蹦两下，喵一声，冒爱心 |
| 双击 | 先蹲一下，咕噜一声跳起来 |
| 2 秒内连点 5 下 | 生气哈气、冒 💢，气呼呼走开、背对你 20 秒，头上时不时冒个小 💢；这期间点它只会回头瞥你一眼，“哼”一声扭回去 |
| 鼠标在它身上来回轻晃 | 当作摸头：眯眼享受、打呼噜、冒爱心，心情变好；生气时摸 2 秒就消气 |
| 睡着时点它 | 吓一跳（叫一声、冒黄色惊吓线），然后伸懒腰 |
| 睡着时摸它 | 不会醒，在梦里冒爱心 |
| 在它附近（任务栏上方）快速晃鼠标 | 跑过来追，追到跟前、鼠标又不太高时蹲下扑上去；鼠标停下就不追了 |
| 右键 | 喂小鱼干（吧唧吧唧地吃；刚吃完不吃）、逗猫棒（追 15 秒）、让它睡觉 / 叫醒它、声音、藏起来、退出 |
| 拎起来用力往下甩 | 摔得“咚”一声，晕乎乎地晃脑袋，头上转圈冒星星 |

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
| `src/main/main.js` | 主进程：透明置顶窗口、每帧驱动大脑和身体、拖动与扔出、托盘、右键菜单 |
| `src/main/brain.js` | 行为大脑：需求值、加权随机、冷却、睡觉流程、主人离开检测（可单测） |
| `src/main/pet.js` | 猫的身体：走路、下落、撞墙、落地（可单测） |
| `src/main/selftest.js` | 端到端自测脚本 |
| `src/main/settings.js` | 设置（声音、全屏时躲起来），存在用户数据目录的 settings.json |
| `src/main/fullscreen.js` | 检测有没有程序全屏（用 koffi 调 Windows 接口） |
| `src/main/preload.js` | 页面可调用的主进程接口 |
| `src/renderer/renderer.js` | 页面：按姿势画猫（有逐帧动画播动画，没有用单张图加程序动画）、点击判定、摸头识别 |
| `src/renderer/sprites.js` | 载入单张图和逐帧动画，生成点击判定用的透明度表 |
| `src/renderer/effects.js` | 特效：Zzz、爱心、惊吓线、小鱼干、💢、喷鼻气、转圈的星星 |
| `src/renderer/sound.js` | 载入和播放音效，呼噜声循环播放 |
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
