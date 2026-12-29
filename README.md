# NeroliSubs

发布流程说明见私有仓库的 [CI/CD Pipeline 文档](https://github.com/leostudiooo/build-runner/blob/main/CI-CD.md)。需要仓库访问权限才能打开。

为音乐演出制作侧屏歌词视频的打轴工具，支持波形编辑、JK 交替打轴、双语字幕和无头格式转换。桌面版使用 Tauri，网页版使用 Vue 和 Vuetify。

首次构建 Web 或桌面版时请先用 rustup target add wasm32-unknown-unknown 安装 Rust WebAssembly 目标，并确保 cargo 和 rustc 来自同一工具链。在仓库根目录运行 `pnpm install` 和 `pnpm dev`，打开 http://localhost:5178 。桌面开发用 `pnpm tauri dev`，macOS 打包用 `pnpm tauri build --bundles app`，需要 Rust 和 Xcode 命令行工具。

1. 拖入 MP3、WAV、M4A、AAC、FLAC、OGG、Opus、AIFF、WMA 或 WebM。FFmpeg 读取第一条音轨，质检后统一生成 AAC-LC 工作副本（M4A，48 kHz 双声道，目标 256 kbps）。可修复项在同一次编码中处理，不能跳过。点击「更换音源」立即移除工程内的音频和报告，保留文稿和字幕，再拖入新音频。工程保存工作副本，MP4 导出复用该音轨。打开已保存的工程不会重新转码。已有时间轴时，直接拖入 UTF-8 SRT、WebVTT、LRC、ASS、SSA 或生成器 JSON。再次导入时间轴会替换当前字幕，可以撤销。ASS 和 SSA 仅提取普通对白与时间。
2. 无时间轴时粘贴文稿或拖入 TXT。默认每个非空行独立打轴。双语模式每两行配对。打轴后按住 Shift 点击字幕块或列表行连选，再点「分组」。按 Esc 离开输入框。译文和单语字幕的字形默认使用简体中文（SC）。字形控制生成器的字体区域，不会转换繁简。
3. 按住 J 或 K 开始，松开结束。交替按下两键连续切句。空格暂停。拖动波形定位播放头。右键点击时间轴空白处可插入普通歌词、标题页或空白页，每首歌都可以单独加标题页。切换到画轴工具或按住 Shift 拖动波形划出区间，或把指定文稿行拖到时间轴。单击字幕块选中，双击就地弹出编辑窗，不会挤压预览区；拖两端改时间，拖动整块会吸附或停在相邻字幕边界。多选后拖动任一选中块的中部，所有选中项等距移动，按一次撤销即可整组还原。Ctrl / Cmd + 滚轮或触控板双指捏合缩放时间线，Ctrl / Cmd + `+` / `-` 缩放，Ctrl / Cmd + 0 复位。Ctrl / Cmd + Z 撤销，配合 Shift 重做。
4. 保存为 .nsubs 单文件工程，或导出 SRT、VTT、LRC 或 JSON。LRC 只保存起点，导入取下一时间戳、起点加上限和音频结尾中的最早值。上限默认 5 秒，手动改过时间的条目不再跟随上限。
5. 使用旧生成器时，JSON 和音频默认放在同一目录。检查设置里的 audio 和 output 相对路径，再在 generator 目录用 pnpm install 安装依赖，准备 Chrome 和 FFmpeg，再从仓库根目录运行 `node generator/build.js 路径/曲名.json`。导出只包含已经打轴的条目。关闭前请先保存导出文件。

选中文稿中的相邻几行，或从字幕轨空白处拖动框选、按住 Shift 点击字幕块或列表行连选，使用 Ctrl / ⌘ + G 分组，Ctrl / ⌘ + Shift + G 解除分组。编辑器预览当前选区，点击波形后跟随播放头。

每个 slide 用秒数 start 和 end 表示左闭右开区间。生成器自动留空，重叠歌词合并显示，标题不可与其他页重叠。旧文件缺少 end 时延续到下一页或音频末尾。若旧版末页缺少结束时间且没有音频，编辑器先暂用 5 秒，导出前请加载音频。

运行 `pnpm test` 检查格式与生成器兼容性。启动开发服务后，安装了 Chrome 和 FFmpeg 的机器可以运行 `node smoke.mjs` 测试键盘、拖动和导出。

## 命令行

macOS 直接调用应用主程序。无参数打开窗口，普通 CLI 命令直接无头执行，qc、fix、preview 和 render 由主程序启动隐藏 WebView。也可显式传 --headless。运行已打包的应用无需安装 Node.js 或 Bun。以下命令在仓库根目录运行。

    app="src-tauri/target/debug/bundle/macos/NeroliSubs.app/Contents/MacOS/nerolisubs"
    "$app" --help
    "$app" check examples/manifest.example.json
    "$app" --headless convert song.srt song.json --mode en-zh --source jp --target sc --audio ./song.wav
    "$app" convert song.lrc song.srt --limit 5

    "$app" render song.json song.mp4
    "$app" render song.srt stage.mp4 --audio song.wav --layout led

render 使用应用内的隐藏系统 WebView、字体缓存和 MP4 导出器，不启动外部浏览器。系统 WebView 需要支持 H.264、AAC 编码。默认使用项目 JSON 的 layout，无设置时为 portrait。可用 --layout portrait、landscape 或 led 覆盖。--audio 相对于当前目录，JSON 中的 audio 相对于项目文件。

输出文件须为新文件。检查结果以 JSON 写入标准输出，失败时写入标准错误并返回非零状态。桌面 GUI、CLI 和 MCP 由同一个原生可执行文件分发，按启动参数进入对应模式。媒体命令通过同一主程序启动隐藏 WebView。Web 和桌面界面通过 WebAssembly 调用同一份 Rust 编辑逻辑。源码调试可用 node cli/nerolisubs.mjs --help。

原文使用 sourceVariant，支持 auto、jp、kr、sc、tc、hc。自动识别假名和谚文，纯汉字回退到译文设置。纯汉字日文请选日语，导入时用外文或外文＋中文分栏。译文和中文单语使用 fontVariant，默认 sc。JSON 保留分组，SRT 和 VTT 只保留多行文本及时间。

## License

[MITNC-1.0](LICENSE)
[the-shop/mitnc](https://github.com/the-shop/mitnc)

Cloudflare Workers 静态资源目录为 `dist`，构建命令为 `pnpm run build`，自定义域名为 https://nerolisubs.dramark.dev 。

## 侧屏预览与导出

网页、桌面和 CLI 的 MP4 导出使用 H.264 High 4.0、全范围 8 位 YUV 4:2:0（黑底 Y=0，白色 Y=255） 和固定 30 fps，索引写在文件开头。编码环境不支持 High 时会停止导出。字幕切换对齐到最近的帧，静止画面和留白也逐帧编码。视频按实际 AAC 音频包的时间轴生成，末尾不足一帧的部分保留完整音频。长片导出需要更多时间。

安装 Chrome 和 FFmpeg 后可运行 `node smoke-movie.mjs` 验证横屏、竖屏和两条音频编码路径。

在顶栏选择版式，MP4 按当前画面导出。默认竖屏 1080 × 1920，横屏 1920 × 1080。演奏厅开启 LED 拉伸后，按 LED 屏的 3200∶1520 比例排版，高度保持 1080，宽度取整为 2274，仅横向压缩至 1920。预览和 MP4 共用生成器模板及画布绘制逻辑。桌面版首次启动从镜像下载 Source Serif 4 西文和思源宋体 SC 常用字分片。打开工程或导入时，统一加载全部字幕、标题页和未打轴文稿所需的字体分片。编辑时只补充缺少的分片。预览和导出使用应用注册的字体。字体请求发往 jsDelivr 镜像或其备用源，只包含字体文件路径。地区间不做字形差分。

浏览器和 PWA 使用 Cache Storage，清除站点数据或浏览器回收空间后会重新下载。桌面版使用应用缓存下的 fonts 目录。离线时可复用已缓存的分片。出发前可在「语言与设置」的「高级设置」中选择「下载全部字体」。关闭设置不影响下载，暂停后可以继续。字体下载时可以继续编辑、导出字幕文件。MP4 会先检查整首歌需要的分片，下载失败可联网后重试。

设置中的「更好的界面字体」可开启按需下载的 Noto Sans SC，默认使用系统界面字体。该选项保存在本机，不影响字幕和导出。

## 网页版连接 WebMCP

浏览器提供 WebMCP 时，可在「帮助 → 连接 WebMCP」手动开启。浏览器 Agent 可读取和修改当前标签页内未保存的工程，请仅在信任该 Agent 时开启。关闭连接、刷新或退出页面会注销工具。网页不监听本地端口。

网页和桌面共享七个 gui_* 工具。先读取 gui_read_project，再带上 id 和 revision 预演并提交编辑。版本冲突时重新读取。需要 stdio 连接时请使用桌面版。

## 桌面更新与发布

网页版顶栏提供「下载桌面版」，窄窗口下显示为显示器下载图标。点击时查询 GitHub 最新正式版，只列出实际存在的安装包。

桌面编辑器启动时检查 GitHub Releases 的最新正式版。顶部「帮助」可手动检查，发现新版本后可打开对应系统、架构的下载链接。PWA 和命令行不检查更新。

运行 `pnpm tauri build` 时优先读取 GitHub Actions 当前标签，本地读取指向 HEAD 的版本标签。支持 `v1.2.3`、`1.2.3` 和 `v1.2.3-beta.1`。没有标签时沿用 Tauri 配置版本。

推送版本标签触发六个独立构建，Windows 使用 NSIS，macOS 使用 DMG，Linux 使用 DEB，每个平台各有 x86_64 和 aarch64 版本。全部成功后发布 GitHub Release。带预发布后缀的版本标记为预发布。macOS 应用使用 Ad-hoc 临时签名，构建时会校验签名。应用未经 Apple 公证，首次打开时 macOS 可能会拦截。

横屏标题和字幕从画面顶部 8% 开始，超出上半屏时预览提示，保留字号和完整排版。顶栏「背景」支持 JPEG、PNG 和 WebP，可调整位置和亮度。关闭「背景蒙版」可同时移除顶部渐暗和渐进模糊。项目 JSON 内嵌图片和设置，桌面命令行 render 读取同一份项目。

编辑器导入原始音频的上限为 256 MiB。超过 128 MiB 时跳过原音试听，待质检和 AAC 转码完成后加载。工程内嵌音频上限仍为 128 MiB。音频时长上限为 30 分钟，按声道数和采样率估算的单份浮点 PCM 上限为 672 MiB。任一超限时请先分段或转换格式。导入音频时自动质检。当前标准为 **NeroliSubs QC v1**（使用 ITU-R BS.1770 / EBU R128 测量方法）：48 kHz、综合响度 −18 ± 1 LUFS、真峰值 ≤ −1 dBTP、开头 20 ms 峰值、直流偏移、声道相关与合并衰减等。质检期间弹窗显示进度并暂停编辑。质检完成且有可用音源后，可继续试听和打轴，顶栏显示后台转码进度。至少双核、可用设备内存指标不低于 4 GB（或浏览器未提供该指标）时，30 秒以上且不超过 64 MiB 的音频使用两个 FFmpeg Worker 并行质检。黄色项自动修复，红色项保留在工程报告中供人工复核。播放中等待暂停后换源，已暂停时立即换源，完成前不能导出或保存工程。开头静音超过 0.5 秒、尾部静音超过 2 秒属于可自动修复项，修复时会裁掉首尾静音；修复生成独立 M4A，直接用于打轴和导出，不复检。工程会内嵌当前使用的修复副本。MP4 使用 48 kHz 双声道 AAC-LC，目标码率 256 kbps。

## 命令行快速开始

运行 `nerolisubs help --json` 可一次读取命令、参数、版式、时间规则、JSON Schema 和双语示例。用 `nerolisubs help render` 查看单个命令。准备至少 11.5 秒的 song.wav 后运行以下命令。

    nerolisubs schema > nerolisubs.schema.json
    nerolisubs example > song.json
    nerolisubs check song.json --duration 12
    nerolisubs convert song.json song.srt
    nerolisubs render song.json song.mp4 --audio song.wav

编辑器可在项目根对象添加 `"$schema": "./nerolisubs.schema.json"`。Schema 描述新项目结构，旧项目仍可导入。check 单独检查时间和标题重叠，追加 --json 可让错误以 JSON 写入 stderr。原文用 en，译文用 zh，时间单位为秒。生成视频需桌面版。

## 可移植工程

点击顶栏「保存工程」或按 Ctrl/⌘ + S，网页版下载 .nsubs 文件，桌面版保存到工程路径。音频、静态背景、标题、字幕起止秒数、分组、未打轴文稿、字形和版式随工程保存。未加载音频也可保存草稿。默认工程直接存储媒体字节。选择「兼容 JSON」时，音频用 audioBase64，图片用 background.data 的 Data URL，Base64 约增加三分之一体积。字体沿用本地缓存和按需下载。请只分享有权分发的素材。

    nerolisubs init draft.json --draft lyrics.txt --audio song.wav
    nerolisubs pack lyrics.srt show.json --audio song.wav --layout led --background stage.jpg --mask off
    nerolisubs inspect show.json > changes.json
    nerolisubs edit show.json revised.json --patch changes.json --shift 0.25
    nerolisubs qc revised.json
    nerolisubs fix revised.json fixed.json
    nerolisubs preview fixed.json frame.png --at 3
    nerolisubs render fixed.json show.mp4
    nerolisubs extract show.json original.wav

inspect 省略媒体字节。编辑 changes.json 后用 edit 合并，slides 整组替换，editor 和 background 按字段合并。--group 1-3 合并连续歌词，--split 1 恢复分组前时间。--shift=-0.2 提前 200 毫秒。质检、修复、预览和渲染由同一桌面可执行文件启动隐藏 WebView，修复遇红项需检查后追加 --accept-risk。旧版仅存路径的工程可用 pack 和 --audio 升级。

修复副本使用 M4A 封装 AAC-LC，48 kHz 双声道，目标 256 kbps。工程仅嵌入当前工作音频。修复后导出 MP4 直接复用 AAC 音轨。

桌面版通过文件菜单打开、保存和另存为工程，也会注册 `.nsubs` 文件关联；双击工程可直接在编辑器中打开。macOS、Windows NSIS 安装包和 Linux DEB 分别携带独立的 `.nsubs` 文档图标。快捷键为 Ctrl/⌘ O、Ctrl/⌘ S 和 Ctrl/⌘ Shift S。拖入工程后首次保存需选择位置。

共享时间轴操作在 src/core.js，输入为毫秒及从零开始的下标，CLI 对外使用秒和从一开始的编号。操作返回新时间轴，文件写入由调用方负责。

脚本和 MCP 适配器可直接使用 src/core.js 导出的 applyEdits(cues, batch)。nerolisubs help --json 的 operations 给出批处理参数。nerolisubs edit show.json new.json --ops ops.json 读取同一批操作，使用从 0 开始的序号和整数毫秒。每步读取上一步排序后的时间轴，整批成功才写入新工程。例如 ops.json 可写为

    [{"op":"retime","index":0,"start":0,"end":2500},{"op":"shift","ms":100}]

### 共享编辑接口

src/domain 中的 execute 接收 {cues,editor,meta} 和操作数组。命令行 edit --ops 也支持 draft、joinDraft、splitDraft、timeDraft。撤销和重做由 GUI 管理，批处理不接受 undo 或 redo。操作时间使用毫秒，工程 JSON 中 slides 使用秒。

桌面适配器可从 Vue 根组件调用 readProject() 读取当前未保存内容及 id、revision。editProject({id,revision,operations}) 在同一事件循环内校验并提交，整批写入一条撤销记录。STALE_PROJECT 时须重新读取并核对目标，PROJECT_BUSY 时稍后重试。版本只在当前打开的会话有效。文件模式 CLI 独立读写磁盘工程。要编辑桌面窗口中的内容，可用 live 或 stdio MCP 连接当前会话。

### 桌面协作

在「帮助 → 连接 MCP / CLI」开启本机连接，复制提示词给同一台电脑上的 Agent。每次开启会生成新的临时目录。连接期间同一系统用户的进程可以读写当前窗口，关闭后连接失效。请求和响应通过该目录短暂传递，正常读取后删除。无需网络端口。

用桌面可执行文件运行以下命令，SESSION 替换成面板配置里的目录。

    nerolisubs mcp-file
    nerolisubs mcp-gui "SESSION"
    nerolisubs live "SESSION"
    nerolisubs live "SESSION" gui_read_project
    nerolisubs live "SESSION" gui_read_cues '{"limit":10}'

文件自动化使用 mcp-file，按工具传入 input_path 和 output_path。转换和编辑省略输出路径时默认预演。原地写入需要 in_place，覆盖已有输出需要 overwrite。

桌面协作使用 mcp-gui，旧入口 mcp 仍指向桌面会话。先用 gui_read_project 取得 id 和 revision，带上 operations 调用 gui_plan_operations，确认差异后调用 gui_apply_operations。遇到 STALE_GUI_REVISION 或超时，重新读取并核对目标。提交进入 GUI 撤销历史，保存由用户决定。


### .nsubs 工程

用 ZIP 打开可见 project.json、可选的 audio.m4a 等原格式音频和 background.jpeg、background.png 或 background.webp。assets.version 为 1，assets.audio 和 assets.background 指向包内文件。仅压缩清单，媒体按原字节存储。解包总量上限 256 MiB，清单上限 16 MiB。旧 JSON 仍可导入和导出。打开旧工程后首次保存会另选 .nsubs 文件。

    nerolisubs pack lyrics.srt song.nsubs --audio song.m4a
    nerolisubs inspect song.nsubs
    nerolisubs convert song.nsubs legacy.json
    nerolisubs convert legacy.json restored.nsubs

旧 JSON 只有外部音频路径时，转换到 .nsubs 请传 --audio 指定文件以便一并打包。
