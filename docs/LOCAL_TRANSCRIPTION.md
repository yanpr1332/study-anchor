# 本机录音转写（KB-02）

在「个人知识库 → 用本机录音生成转写草稿」选择一份你有权处理的录音或 MP4，将得到可另存的 SRT 文件。先核对文字和时间码，再手动导入。可继续在知识库逐段校正，也可以选择原录音跳到对应时间。不会因此修改原文件、自动入库、下载模型或上传音频，不要求 WSL。

## 一次性配置

- 使用可信来源的 [whisper.cpp v1.8.2](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.8.2) 本机 CPU 构建（Windows 原生或 macOS），或从官方标签自行构建。不要执行来源未知的程序。若构建包含 DLL 或动态库，请将整套原始运行库保留在可信目录，不能只验证 EXE 然后混用来历不明的 DLL。
- 单独下载 [ggml-tiny-q5_1.bin（多语种，固定版本）](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny-q5_1.bin)。尺寸 32,152,673 字节，SHA-256 为 818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7。每次运行前均核验后再使用；模型不打包进安装器。
- 给启动 Study Anchor 的进程设置以下三个变量，再启动应用。文件均须为普通文件的绝对路径，不接受文件链接。引擎的 SHA-256 必须来自你已核对的可信发行版或自行构建；记录哈希不能替代核对来源。Windows 可用 PowerShell 的 Get-FileHash，macOS 可用 shasum -a 256。

Windows PowerShell 示例（替换路径、可信哈希和安装位置）：

~~~powershell
$env:STUDY_ANCHOR_WHISPER_EXE = 'C:\Tools\Whisper\whisper-cli.exe'
$env:STUDY_ANCHOR_WHISPER_EXE_SHA256 = '<已核对的 64 位十六进制 SHA-256>'
$env:STUDY_ANCHOR_WHISPER_MODEL = 'C:\Tools\Whisper\ggml-tiny-q5_1.bin'
& 'C:\path\to\installed\Study Anchor.exe'
~~~

macOS 终端示例：

~~~sh
export STUDY_ANCHOR_WHISPER_EXE=/absolute/path/whisper-cli
export STUDY_ANCHOR_WHISPER_EXE_SHA256='<已核对的 64 位十六进制 SHA-256>'
export STUDY_ANCHOR_WHISPER_MODEL=/absolute/path/ggml-tiny-q5_1.bin
'/Applications/Study Anchor.app/Contents/MacOS/Study Anchor'
~~~

## 可选：在本机解码 MP3/M4A 或 MP4 音轨

WAV 不需要 FFmpeg。如果已经有可信的本机 [FFmpeg](https://ffmpeg.org/download.html)，给启动应用的进程设置两个变量再启动：`STUDY_ANCHOR_FFMPEG_EXE`（普通文件的绝对路径，Windows 文件名为 `ffmpeg.exe`，macOS 为 `ffmpeg`）和 `STUDY_ANCHOR_FFMPEG_EXE_SHA256`（64 位十六进制值，应与已核对的可信构建一致）。和 whisper.cpp 一样，动态运行库也要来自可信构建；应用不会安装、联网查询或从 PATH 猜测程序。

配置有效时，文件选择器也会列出 MP3、M4A 和 MP4。程序只读第一条音轨，用 [FFmpeg 的固定格式与本机文件选项](https://ffmpeg.org/ffmpeg-formats.html) 解码到临时 16 kHz 单声道 PCM。压缩输入不超过 96 MiB，解码后不超过十分钟，解码限时两分钟；不会把超限文件悄悄截成一份完整转写。MP3/M4A 的 SRT 零点对应音轨起点。MP4 按[媒体时间戳](https://ffmpeg.org/ffmpeg.html)保留首条音轨相对于媒体起点的偏移，例如开场有画面但无声时，字幕不因此提前。无可用音轨不会保存；成片应先核对时间码。取消或退出不保存草稿。

## 输入、取消与限制

接受最长 10 分钟的 16 位 PCM WAV，支持单声道、双声道和 16/22.05/24/32/44.1/48 kHz。应用在本机生成转写所需的 16 kHz 单声道副本，不改原文件；普通和扩展 PCM 头见 [Microsoft WAV 格式说明](https://learn.microsoft.com/en-us/windows/win32/api/mmreg/ns-mmreg-waveformatextensible)。其他视频容器、浮点 WAV 等仍需先在本机转换；例如，若你已安装 FFmpeg：

~~~sh
ffmpeg -i lecture.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le lecture.wav
~~~

可选普通话、英语或自动检测；当前使用小型 CPU 模型，长句、噪声、混合语种和专业术语可能识别错，不保证转写精度。没有说话人分离、画面识别或云端回退。每次只运行一份，15 分钟超时；可以取消，取消不会保存。程序只将受限音频和核验后的模型写入临时目录；可选解码阶段另有短暂的压缩录音副本，正常结束、失败或取消后删除；系统崩溃或强行终止时，系统临时目录可能留下待清理的副本。目标文件必须是新 SRT 文件。

云端构建测试与 Linux 实际模型验证不替代 Windows/macOS 安装版的兼容性验收。
