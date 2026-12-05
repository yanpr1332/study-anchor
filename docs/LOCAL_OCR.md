# 图片离线识字（KB-01）

在「个人知识库 → 离线识别图片中的文字」选择语种和一张本机图片。识字文本进入本机索引，可检索、核对、制卡。原件不改动、不复制到库中，也不上传。核对时用「选择并核对原图」重新选取；只有文件 SHA-256 与当前资料一致才会显示。图片改动后，通过识字入口重新选取同一路径可更新；仅检查来源不会重新识别。

## 一次性配置

使用可信安装的 [Tesseract 5](https://tesseract-ocr.github.io/tessdoc/Installation.html)。如二进制为链接，填真实的可执行文件位置，不要填快捷方式。若发行版依赖 DLL 或动态库，保留并核对可信的整套运行时。语言文件从 [固定版本 tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast/tree/87416418657359cb625c412a48b6e1d6d41c29bd) 下载，按需放在同一个本机目录。应用不会下载任何内容。

| 语言文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| eng.traineddata | 4113088 | 7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2 |
| chi_sim.traineddata | 2469156 | a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730 |

向 Study Anchor 的启动进程设置以下环境变量，再重新启动：

- STUDY_ANCHOR_TESSERACT_EXE：可信的 tesseract（Windows 为 tesseract.exe）绝对路径。
- STUDY_ANCHOR_TESSERACT_EXE_SHA256：核对来源后记录该二进制的 SHA-256（PowerShell 可用 Get-FileHash，macOS 可用 shasum -a 256）。哈希不是来源核对的替代。
- STUDY_ANCHOR_TESSDATA_DIR：上述语言文件的绝对目录。双语模式需中、英两份。

Windows 和 macOS 的配置方式与 [本机转写](LOCAL_TRANSCRIPTION.md) 相同，但使用上面的 OCR 变量。先用不含隐私信息的图片运行，安装版兼容性需单独验收。

## 范围

每次仅一张 PNG 或 JPEG，最多 8 MiB、2400 万像素、单边 10000 像素。输入只在明确选择后读取；取消、损坏、超时或无可识别文字时不更新原索引。临时 OCR 文件在正常完成、取消和报错时清理，系统崩溃或强制结束后可能留在系统临时目录。当前不识别扫描 PDF、手写公式或复杂版面，不自动校正 OCR 误字。
