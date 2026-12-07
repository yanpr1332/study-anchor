# FOC-02/03：原生前台窗口限制预览

新增一个独立的预览模式：Windows 将匹配的前台窗口最小化；macOS 请求用 AppKit 隐藏匹配的前台应用。只对预置名单中且在标准安装路径的 Steam、Epic Games Launcher 生效。黑名单限制所选预置应用，白名单只在该预置名单内计算差集；其他应用不在限制范围内。启动时的系统确认框展示本次确切限制目标。一般浏览器、聊天软件、系统设置和恢复功能不会进入原生名单。

这不是阻止应用启动，也不终止进程、安装常驻服务、拦截键盘或改写 AppLocker／系统安全策略。未验证的安装路径不会被操作。操作成功状态只表示系统调用请求成功，不保证应用不会自行再次显示。结束后不再处理窗口，用户可正常恢复窗口；不擅自恢复之前的窗口位置。

仅在 Windows/macOS 明确设定 `STUDY_ANCHOR_NATIVE_FOCUS_PREVIEW=1` 的测试运行中展示，默认关闭。维持原有仅计时、名单提醒、全屏保护。每次启用都必须确认并抢占成功的退出快捷键；锁屏、休眠、退出、崩溃、超时和本机操作失败都应停止。子进程接受此次短截止时间，取消或超时会中止未完成的探测；不在重启后恢复。紧急退出：Ctrl/Cmd+Shift+F12 或专注页按钮。

自动化使用模拟子进程，不动真机。真实 Windows 和 macOS 仍需分别验证应用识别、最小化／隐藏、用户自行恢复、快捷键冲突、取消与挂起过程、主进程崩溃和重启。系统级禁止启动若作为发布要求，需要另做有权限的适配与安全验收，不能把本预览标记为已通过。技术参考：[Windows ShowWindowAsync](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-showwindowasync)、[macOS NSRunningApplication](https://developer.apple.com/documentation/appkit/nsrunningapplication)。
