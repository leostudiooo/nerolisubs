# NeroliSubs

为音乐演出制作侧屏歌词视频的打轴工具，支持波形编辑、JK 交替打轴、双语字幕和无头格式转换。桌面版使用 Tauri，网页版使用 Vue 和 Vuetify。

在仓库根目录运行 `pnpm install` 和 `pnpm dev`，打开 http://localhost:5178 。桌面开发用 `pnpm tauri dev`，macOS 打包用 `pnpm tauri build --bundles app`，需要 Rust 和 Xcode 命令行工具。

1. 拖入浏览器可解码的音频。已有时间轴时，直接拖入 UTF-8 SRT、WebVTT、LRC、ASS、SSA 或生成器 JSON。再次导入时间轴会替换当前字幕，可以撤销。ASS 和 SSA 仅提取普通对白与时间。
2. 无时间轴时粘贴文稿或拖入 TXT。默认每行一句，设置中选择外文＋中文或中文＋外文后每两行一组。按 Esc 离开输入框。译文和单语字幕的字形默认使用简体中文（SC）。字形控制生成器的字体区域，不会转换繁简。
3. 按住 J 或 K 开始，松开结束。交替按下两键连续切句。空格暂停。也可以拖动波形划出区间，或把指定文稿行拖到时间轴。点击字幕块改字，拖两端改时间。Ctrl / Cmd + Z 撤销，配合 Shift 重做。
4. 保存为 .nsubs 单文件工程，或导出 SRT、VTT、LRC 或 JSON。LRC 只保存起点，导入取下一时间戳、起点加上限和音频结尾中的最早值。上限默认 5 秒，手动改过时间的条目不再跟随上限。
5. 使用旧生成器时，JSON 和音频默认放在同一目录。检查设置里的 audio 和 output 相对路径，再在 generator 目录用 pnpm install 安装依赖，准备 Chrome 和 FFmpeg，再从仓库根目录运行 `node generator/build.js 路径/曲名.json`。导出只包含已经打轴的条目。关闭前请先保存导出文件。

选中文稿中的相邻几行，或在字幕列表按 Shift 连选，使用 Ctrl / ⌘ + G 分组，Ctrl / ⌘ + Shift + G 解除分组。编辑器预览当前选区，点击波形后跟随播放头。

每个 slide 用秒数 start 和 end 表示左闭右开区间。生成器自动留空，重叠歌词合并显示，标题不可与其他页重叠。旧文件缺少 end 时延续到下一页或音频末尾。若旧版末页缺少结束时间且没有音频，编辑器先暂用 5 秒，导出前请加载音频。

运行 `pnpm test` 检查格式与生成器兼容性。启动开发服务后，安装了 Chrome 和 FFmpeg 的机器可以运行 `node smoke.mjs` 测试键盘、拖动和导出。

## 命令行

macOS 直接调用应用主程序。无参数打开窗口，check、convert 和 render 自动无头执行，也可显式传 --headless。运行已打包的应用无需安装 Node.js 或 Bun。以下命令在仓库根目录运行。

    app="src-tauri/target/debug/bundle/macos/NeroliSubs.app/Contents/MacOS/nerolisubs"
    "$app" --help
    "$app" check examples/manifest.example.json
    "$app" --headless convert song.srt song.json --mode en-zh --source jp --target sc --audio ./song.wav
    "$app" convert song.lrc song.srt --limit 5

    "$app" render song.json song.mp4
    "$app" render song.srt stage.mp4 --audio song.wav --layout led

render 使用应用内的隐藏系统 WebView、字体缓存和 MP4 导出器，不启动外部浏览器。系统 WebView 需要支持 H.264、AAC 编码。默认使用项目 JSON 的 layout，无设置时为 portrait。可用 --layout portrait、landscape 或 led 覆盖。--audio 相对于当前目录，JSON 中的 audio 相对于项目文件。

输出文件须为新文件。检查结果以 JSON 写入标准输出，失败时写入标准错误并返回非零状态。构建桌面版使用 Bun，Windows ARM64 使用 Node.js 26 的单文件打包功能。构建脚本会将共用解析器编译成应用内的独立程序。源码调试可用 node cli/nerolisubs.mjs --help。

原文使用 sourceVariant，支持 auto、jp、kr、sc、tc、hc。自动识别假名和谚文，纯汉字回退到译文设置。纯汉字日文请选日语，导入时用外文或外文＋中文分栏。译文和中文单语使用 fontVariant，默认 sc。JSON 保留分组，SRT 和 VTT 只保留多行文本及时间。

## License

[MITNC-1.0](LICENSE) · [the-shop/mitnc](https://github.com/the-shop/mitnc)

Cloudflare Pages 跟踪 `main` 分支，使用 `bun run build` 构建并发布 `dist`。

## 侧屏预览与导出

在顶栏选择版式，MP4 按当前画面导出。默认竖屏 1080 × 1920，横屏 1920 × 1080。演奏厅开启 LED 拉伸后，按 3200 × 1520 排版再缩放至 1920 × 1080。预览和 MP4 共用生成器模板及画布绘制逻辑。西文使用 Source Serif 4，简中使用思源宋体，优先使用本机对应的地区和字重。缺少字体时，按字符加载 SS4、思源宋体 SC 和 Noto Serif JP、KR、TC、HK 分片。字体请求发往 jsDelivr 镜像或其备用源，只包含字体文件路径。地区间不做字形差分。

浏览器和 PWA 使用 Cache Storage，清除站点数据或浏览器回收空间后会重新下载。桌面版使用应用缓存下的 fonts 目录。离线时可复用已缓存的分片。字体下载时可以继续编辑、导出字幕文件。MP4 会先检查整首歌需要的分片，下载失败可联网后重试。编码优先请求 H.264 硬件加速，实际由浏览器和系统决定。

设置中的「更好的界面字体」可开启 Noto Sans SC，默认使用系统界面字体。该选项保存在本机，不影响字幕和导出。


## 桌面更新与发布

桌面编辑器启动时检查 GitHub Releases 的最新正式版。顶部「帮助」可手动检查，发现新版本后可打开对应系统、架构的下载链接。PWA 和命令行不检查更新。

运行 `pnpm tauri build` 时优先读取 GitHub Actions 当前标签，本地读取指向 HEAD 的版本标签。支持 `v1.2.3`、`1.2.3` 和 `v1.2.3-beta.1`。没有标签时沿用 Tauri 配置版本。

推送版本标签触发六个独立构建，Windows 使用 NSIS，macOS 使用 DMG，Linux 使用 DEB，每个平台各有 x86_64 和 aarch64 版本。全部成功后发布 GitHub Release。带预发布后缀的版本标记为预发布。当前工作流未配置代码签名或公证。


横屏标题和字幕从画面顶部 8% 开始，超出上半屏时预览提示，保留字号和完整排版。顶栏「背景」支持 JPEG、PNG 和 WebP，可调整位置和亮度。关闭「背景蒙版」可同时移除顶部渐暗和渐进模糊。项目 JSON 内嵌图片和设置，桌面命令行 render 读取同一份项目。

导入音频时自动质检。绿色通过后自动关闭，黄色可修复，红色须确认后继续。修复生成独立 M4A，直接用于打轴和导出，不复检。工程会内嵌当前使用的修复副本。MP4 使用 48 kHz 双声道 AAC-LC，目标码率 256 kbps。

## 命令行快速开始

运行 `nerolisubs help --json` 可一次读取命令、参数、版式、时间规则、JSON Schema 和双语示例。用 `nerolisubs help render` 查看单个命令。准备至少 11.5 秒的 song.wav 后运行以下命令。

    nerolisubs schema > nerolisubs.schema.json
    nerolisubs example > song.json
    nerolisubs check song.json --duration 12
    nerolisubs convert song.json song.srt
    nerolisubs render song.json song.mp4 --audio song.wav

编辑器可在项目根对象添加 `"$schema": "./nerolisubs.schema.json"`。Schema 描述新项目结构，旧项目仍可导入。check 单独检查时间和标题重叠，追加 --json 可让错误以 JSON 写入 stderr。原文用 en，译文用 zh，时间单位为秒。生成视频需桌面版。


## 可移植工程

在导出菜单选择「工程 JSON」。音频、静态背景、标题、字幕起止秒数、分组、未打轴文稿、字形和版式随工程保存。未加载音频也可保存草稿。音频用 audioBase64，图片用 background.data 的 Data URL，Base64 约增加三分之一体积。字体沿用本地缓存和按需下载。请只分享有权分发的素材。

    nerolisubs init draft.json --draft lyrics.txt --audio song.wav
    nerolisubs pack lyrics.srt show.json --audio song.wav --layout led --background stage.jpg --mask off
    nerolisubs inspect show.json > changes.json
    nerolisubs edit show.json revised.json --patch changes.json --shift 0.25
    nerolisubs qc revised.json
    nerolisubs fix revised.json fixed.json
    nerolisubs preview fixed.json frame.png --at 3
    nerolisubs render fixed.json show.mp4
    nerolisubs extract show.json original.wav

inspect 省略媒体字节。编辑 changes.json 后用 edit 合并，slides 整组替换，editor 和 background 按字段合并。--group 1-3 合并连续歌词，--split 1 恢复分组前时间。--shift=-0.2 提前 200 毫秒。质检、修复、预览和渲染使用桌面主程序，修复遇红项需检查后追加 --accept-risk。旧版仅存路径的工程可用 pack 和 --audio 升级。

修复副本使用 M4A 封装 AAC-LC，48 kHz 双声道，目标 256 kbps。工程仅嵌入当前工作音频。修复后导出 MP4 直接复用 AAC 音轨。

桌面版通过文件菜单打开、保存和另存为工程。快捷键为 Ctrl/⌘ O、Ctrl/⌘ S 和 Ctrl/⌘ Shift S。拖入工程后首次保存需选择位置。

修复副本为 AAC-LC 音轨（M4A），工程只保存当前工作音频。共享时间轴操作在 src/core.js，输入为毫秒及从零开始的下标，CLI 对外使用秒和从一开始的编号。操作返回新时间轴，文件写入由调用方负责。

脚本和 MCP 适配器可直接使用 src/core.js 导出的 applyEdits(cues, batch)。nerolisubs help --json 的 operations 给出批处理参数。nerolisubs edit show.json new.json --ops ops.json 读取同一批操作，使用从 0 开始的序号和整数毫秒。每步读取上一步排序后的时间轴，整批成功才写入新工程。例如 ops.json 可写为

    [{"op":"retime","index":0,"start":0,"end":2500},{"op":"shift","ms":100}]

### 共享编辑接口

src/domain 中的 execute 接收 {cues,editor,meta} 和操作数组。命令行 edit --ops 也支持 draft、joinDraft、splitDraft、timeDraft 和批内 undo / redo。操作时间使用毫秒，工程 JSON 中 slides 使用秒。

桌面适配器可从 Vue 根组件调用 readProject() 读取当前未保存内容及 id、revision。editProject({id,revision,operations}) 在同一事件循环内校验并提交，整批写入一条撤销记录。STALE_PROJECT 时须重新读取并核对目标，PROJECT_BUSY 时稍后重试。版本只在当前打开的会话有效。文件模式 CLI 不连接 GUI，MCP 传输层尚未接入。

### 桌面协作

在「帮助 → 连接 MCP / CLI」开启本机连接，复制提示词给同一台电脑上的 Agent。每次开启会生成新的临时目录。连接期间同一系统用户的进程可以读写当前窗口，关闭后连接失效。请求和响应通过该目录短暂传递，正常读取后删除。无需网络端口。

用桌面可执行文件运行以下命令，SESSION 替换成面板配置里的目录。

    nerolisubs mcp "SESSION"
    nerolisubs live "SESSION"
    nerolisubs live "SESSION" project
    nerolisubs live "SESSION" cues '{"limit":10}'

第一条由 MCP 客户端通过 stdio 启动。第二条输出工具参数。project、cues、draft、quality 和 frame 读取当前工程，plan 预演，apply 提交。编辑参数为 id、revision 和 operations，索引从 0 开始，时间为毫秒。批内 undo 和 redo 只作用于本批。遇到 STALE_PROJECT 或超时，重新读取并核对目标。整个提交可在桌面端一次撤销。磁盘工程的打包和导出使用原有 CLI 文件命令。

### .nsubs 工程

用 ZIP 打开可见 project.json、可选的 audio.m4a 等原格式音频和 background.jpeg、background.png 或 background.webp。assets.version 为 1，assets.audio 和 assets.background 指向包内文件。仅压缩清单，媒体按原字节存储。解包总量上限 256 MiB，清单上限 16 MiB。旧 JSON 仍可导入和导出。打开旧工程后首次保存会另选 .nsubs 文件。

    nerolisubs pack lyrics.srt song.nsubs --audio song.m4a
    nerolisubs inspect song.nsubs
    nerolisubs convert song.nsubs legacy.json
    nerolisubs convert legacy.json restored.nsubs

旧 JSON 只有外部音频路径时，转换到 .nsubs 请传 --audio 指定文件以便一并打包。
