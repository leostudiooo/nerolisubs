# NeroliSubs

为音乐演出制作侧屏歌词视频的打轴工具，支持波形编辑、JK 交替打轴、双语字幕和无头格式转换。桌面版使用 Tauri，网页版使用 Vue 和 Vuetify。

在仓库根目录运行 `pnpm install` 和 `pnpm dev`，打开 http://localhost:5178 。桌面开发用 `pnpm tauri dev`，macOS 打包用 `pnpm tauri build --bundles app`，需要 Rust 和 Xcode 命令行工具。

1. 拖入浏览器可解码的音频。已有时间轴时，直接拖入 UTF-8 SRT、WebVTT、LRC、ASS、SSA 或生成器 JSON。再次导入时间轴会替换当前字幕，可以撤销。ASS 和 SSA 仅提取普通对白与时间。
2. 无时间轴时粘贴文稿或拖入 TXT。默认每行一句，设置中选择外文＋中文或中文＋外文后每两行一组。按 Esc 离开输入框。译文和单语字幕的字形默认使用简体中文（SC）。字形控制生成器的字体区域，不会转换繁简。
3. 按住 J 或 K 开始，松开结束。交替按下两键连续切句。空格暂停。也可以拖动波形划出区间，或把指定文稿行拖到时间轴。点击字幕块改字，拖两端改时间。Ctrl / Cmd + Z 撤销，配合 Shift 重做。
4. 导出 SRT、VTT、LRC 或 JSON。LRC 只保存起点，导入取下一时间戳、起点加上限和音频结尾中的最早值。上限默认 5 秒，手动改过时间的条目不再跟随上限。
5. JSON 和音频默认放在同一目录。检查设置里的 audio 和 output 相对路径，再在 generator 目录用 pnpm install 安装依赖，准备 Chrome 和 FFmpeg，再从仓库根目录运行 `node generator/build.js 路径/曲名.json`。导出只包含已经打轴的条目。关闭前请先保存导出文件。

选中文稿中的相邻几行，或在字幕列表按 Shift 连选，使用 Ctrl / ⌘ + G 分组，Ctrl / ⌘ + Shift + G 解除分组。编辑器预览当前选区，点击波形后跟随播放头。

每个 slide 用秒数 start 和 end 表示左闭右开区间。生成器自动留空，重叠歌词合并显示，标题不可与其他页重叠。旧文件缺少 end 时延续到下一页或音频末尾。若旧版末页缺少结束时间且没有音频，编辑器先暂用 5 秒，导出前请加载音频。

运行 `pnpm test` 检查格式与生成器兼容性。启动开发服务后，安装了 Chrome 和 FFmpeg 的机器可以运行 `node smoke.mjs` 测试键盘、拖动和导出。

## 命令行

macOS 直接调用应用主程序。无参数打开窗口，check 和 convert 自动无头执行，也可显式传 --headless。运行已打包的应用无需安装 Node.js 或 Bun。以下命令在仓库根目录运行。

    app="src-tauri/target/debug/bundle/macos/NeroliSubs.app/Contents/MacOS/nerolisubs"
    "$app" --help
    "$app" check examples/manifest.example.json
    "$app" --headless convert song.srt song.json --mode en-zh --source jp --target sc --audio ./song.wav
    "$app" convert song.lrc song.srt --limit 5

输出文件须为新文件。检查结果以 JSON 写入标准输出，失败时写入标准错误并返回非零状态。构建桌面版需要本机安装 Bun，构建脚本会将共用解析器编译成应用内的独立程序。源码调试可用 node cli/nerolisubs.mjs --help。

原文使用 sourceVariant，支持 auto、jp、kr、sc、tc、hc。自动识别假名和谚文，纯汉字回退到译文设置。纯汉字日文请选日语，导入时用外文或外文＋中文分栏。译文和中文单语使用 fontVariant，默认 sc。JSON 保留分组，SRT 和 VTT 只保留多行文本及时间。

## License

[MITNC-1.0](LICENSE) · [the-shop/mitnc](https://github.com/the-shop/mitnc)

Cloudflare Pages 跟踪 `main` 分支，使用 `bun run build` 构建并发布 `dist`。

## 侧屏预览与导出

在预览区选择版式，MP4 按当前画面导出。默认竖屏 1080 × 1920，横屏 1920 × 1080。演奏厅开启 LED 拉伸后，按 3200 × 1520 排版再缩放至 1920 × 1080。预览和 MP4 共用生成器模板及画布绘制逻辑。西文使用 Source Serif 4，简中使用思源宋体，优先使用本机对应的地区和字重。缺少字体时，按字符加载 SS4、思源宋体 SC 和 Noto Serif JP、KR、TC、HK 分片。字体请求发往 jsDelivr 镜像或其备用源，只包含字体文件路径。地区间不做字形差分。

浏览器和 PWA 使用 Cache Storage，清除站点数据或浏览器回收空间后会重新下载。桌面版使用应用缓存下的 fonts 目录。离线时可复用已缓存的分片。字体下载时可以继续编辑、导出字幕文件。MP4 会先检查整首歌需要的分片，下载失败可联网后重试。编码优先请求 H.264 硬件加速，实际由浏览器和系统决定。
