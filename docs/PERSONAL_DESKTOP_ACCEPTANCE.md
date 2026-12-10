# Study Anchor 桌面个人使用版验收

**范围：单人、自己使用的桌面版。** 暂缓校方统一 OAuth、jAccount 和面向其他同学的正式接入；它们不挡个人本地版，也不记为通过。原 [PRD V1.0 P0](PRD.md) 和[正式验收清单](w5/137_P0_RELEASE_EVIDENCE.md)保持有效，不能拿个人版的结果替代。这里不宣布面向他人的发布或新增外部权限。

## 个人版要实际验什么

| 项目 | 要核对 |
| --- | --- |
| SELF-01 本机任务和日历 | 创建、修改、完成与重启恢复；只用测试 CSV/ICS 验预览和重复处理。 |
| SELF-02 知识库和复习 | 用可共享样例验证导入、搜索、定位原文以及复习进度落盘。 |
| SELF-03 专注 | 验现有计时、暂停、恢复、紧急退出。不把提醒或全屏模式算成系统级应用封锁。 |
| SELF-04 安装及数据恢复 | 在目标平台、隔离档案中启动候选包，验证备份、升级与恢复，记录是否签名；不拿唯一的个人数据库做首次验收。 |
| SELF-05 断网和授权 | 不登录学校账号也能用基础流程；断网后仍能访问本地数据，未批准时不云同步、不把内容发给 AI、不发送邮件。 |
| SELF-06 工作台和数据出口 | 看得到真实本机状态；按现有能力导出合成数据。不把导出冒充云同步。 |
| CI | 核对该提交、该平台的 CI 记录；CI 不代替本机操作观察。 |

选择 `personal-windows` 或 `personal-macos`，两者证据不可互用。双平台仓库 CI 不因这里选择某一台机器而关闭。个人账号的可选功能只有在用户授权了该服务和用途后才单独验收；没有这类验证，报告只写本地版通过或待验，不声称正式登录或同步已完成。团队和广泛外部接入不在个人验收门槛；大文件原件是否属于个人首版仍未决定，现有小文件支持不等于支持大文件。

## 生成和核对清单

在仓库外保留脱敏材料。以下 Windows 示例；macOS 选择对应口径。

```text
node scripts/p0-readiness.mjs init <本机清单.json> <候选SHA> --profile=personal-windows
node scripts/p0-readiness.mjs check <本机清单.json> <同一SHA> <本机证据目录> --profile=personal-windows
```

初始项全部待验。状态、每项独立证据及 SHA-256 格式沿用[原清单说明](w5/137_P0_RELEASE_EVIDENCE.md#记录方法)。不加 `--profile` 时仍检查完整正式 P0。个人清单和正式清单相互拒绝；记录齐全只表示可交人工复核，不能批准上线。不要保存真实课程、密钥或账号操作原文。

## Windows：隔离验收安装、迁移和恢复

在一次性 Windows 虚拟机或 [Windows Sandbox](https://learn.microsoft.com/windows/security/application-security/application-isolation/windows-sandbox/windows-sandbox-configure-using-wsb-file) 内做。Windows Sandbox 不可用时用独立 Windows 虚拟机；不要为了验收直接在日常 Windows 上双击候选安装器。禁用来宾网络、共享剪贴板和可写共享目录。只给来宾读一个新建的目录，其中只放安装器及校验清单、合成导入样例；不共享 Downloads、真实 Study Anchor 数据目录、密钥、课程材料或个人备份。不要降低宿主的 Windows 安全设置。

1. 从仓库的 [Build internal Alpha installers (manual, unsigned)](https://github.com/yanpr1332/study-anchor/actions/workflows/internal-alpha-installers.yml) 工作流取得 Windows QA 包。启动时选择目标分支或标签、`platform=win`，并填写独立核验的完整小写候选 SHA（`expected_commit`）。若选中的分支已移动到别的提交，构建应在打包前失败。完成后从对应运行的 Artifacts 下载 `study-anchor-unsigned-win-<候选SHA>`，再执行 `npm run verify:alpha-artifact -- "<解包目录>" win <候选SHA>`。哈希一致不是数字签名。未取得候选包则 SELF-04 的安装部分待验。
2. 在离线来宾内安装候选包，记录工作流运行、候选提交和安装器哈希。用一个**全新、专用于本次验收**的目录启动，创建合成任务，例如 `SELF04-在备份前创建`，完全退出并再次从同一目录启动，确认仍可打开且任务恰好一条。不要设置旧变量 `ATE_USER_DATA_DIR`；这两项若冲突，应用会主动退出而不是使用默认目录。
3. 在应用内生成本地备份，再添加第二条任务 `SELF04-备份后创建`。检查刚生成的备份，选择“创建独立恢复配置”，将数据恢复到来宾内一个此前不存在的目录。关闭应用，使用下面的 PowerShell 方法把恢复目录作为启动档案。连续启动两次，应仅看到第一条任务，不应出现备份之后创建的任务。重新打开最初的测试档案，两条任务都应还在。不要把隔离恢复当作覆盖现役数据的操作。
4. **另验升级 / 旧档迁移。** 如有独立核验的较早安装包，另开一台干净来宾，同一来宾内先安装旧包并创建合成任务，再安装候选包。核对升级后数据、第二次启动以及备份恢复。若要专验旧 `ate-*.sqlite` 档案名迁移，旧包须确实使用旧文件名；核对原文件保留，不用真实旧档作为输入。没有可核验的旧包、或只有同一构建的安装器，记录“升级未测”；不要用重装冒充升级。
5. 分开记下包的提交、构建出处、签名状态、来宾系统、断网方式和实际看见的结果。来宾关闭前记录脱敏观察；不把真实资料带入或导出。脚本测试或 CI 通过不等于上述人工步骤已完成。

Windows 工作流还会在临时 GitHub Windows 机器上静默安装、确认应用进程显示窗口并就绪、退出、用生产代码的备份和恢复函数保存一条合成任务，再往原档案新增另一条；用已安装程序打开原档和独立恢复档各两次，验证只有原档包含备份后的任务。这验证恢复出来的档案能启动且不覆盖原档，不代表完成恢复界面的手动操作、断网或旧版升级验收，也不会在你的电脑上运行安装器。

在**来宾**的 PowerShell 中运行（先将占位符替换为该次实际安装路径和合成档案路径；每次切换前完整退出应用）：

```powershell
Remove-Item Env:ATE_USER_DATA_DIR -ErrorAction SilentlyContinue
$env:STUDY_ANCHOR_USER_DATA_DIR = '<来宾内本次验收的档案目录>'
Start-Process -FilePath '<来宾内已安装的 Study Anchor.exe 完整路径>' -Wait
Remove-Item Env:STUDY_ANCHOR_USER_DATA_DIR -ErrorAction SilentlyContinue
```

### 个人任务和日历导入（Windows 安装版自动验证）

使用两条合成 CSV 任务和两条合成 ICS 日程：先预览，确认未落盘，再确认导入；完成一条任务，重复导入时不新增或重置任务。核对已安装应用重启之后任务日期、完成状态、日程日期及开始时间，并核对独立恢复档。此测试调用正常的预览逻辑和 SQLite 存储，不模拟手点文件框。临时构建机并未断网，不计作 SELF-05 的断网验收；联网时未授权不外发也需另验。
