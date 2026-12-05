# W5/W6 切片验收矩阵

> 本文件是「哪些能力真的能跑」的唯一出处。任何文档里的"已实现"都必须能在下表找到对应格子；
> 没有证据的格子一律写「未验证」，不得用「代码已完成」代替验收。

## 1. 本次验证环境

| 项 | 值 |
| --- | --- |
| 时间 | 2026-11-11 18:40–18:55（Asia/Shanghai） |
| 基线提交 | `cd8347b`（`origin/main`，工作区与远端完全一致） |
| 操作系统 | Windows（用户本机桌面会话） |
| Node.js | v24.21.0（`engines` 要求 `>=24 <25`；[`.nvmrc`](../../.nvmrc) 钉 24.18.0，CI 亦为 24.18.0） |
| npm | 11.19.0 |
| Electron | 45.2.3 |

## 2. 工程三件套结果

| 命令 | 结果 | 证据 |
| --- | --- | --- |
| `npm run typecheck`（`tsc -b`） | ✅ 通过，无输出，退出码 0 | `node_modules/.tmp/tsconfig.node.tsbuildinfo`（66,062 B）与 `tsconfig.web.tsbuildinfo`（20,837 B）已生成 |
| `npm test`（默认 forks 池） | ⚠️ 环境失败，**非断言失败** | 全部测试文件报 `Timeout terminating forks worker`；沙箱禁止子进程 IPC |
| `node node_modules/vitest/vitest.mjs run --pool=threads` | ✅ **43 文件 / 190 用例全部通过**，3.06 s | 命中 `Test Files 43 passed (43)`、`Tests 190 passed (190)` |
| `node node_modules/electron-vite/bin/electron-vite.js build` | ✅ 通过，0.6 s | `out/main/index.js` 214.67 kB、`out/preload/index.js` 12.30 kB、`out/renderer/index.html` 0.60 kB、`index-*.css` 26.81 kB、`index-*.js` 780.93 kB |
| `npm run dev`（默认，沙箱开启） | ❌ 本机不可用 | 默认路径启动即退出；日志显示 GPU/沙箱子进程启动失败（`GPU process isn't usable. Goodbye.`）。兼容模式下应用可正常运行，但默认路径的根因仍需在真实桌面环境进一步复核；排查记录与替代参数见 [16 本地运行排障](16_LOCAL_RUNTIME_TROUBLESHOOTING.md) |
| `npm run dev:compat`（`--noSandbox`） | ✅ 已验证（CDP 自动化驱动） | 11 项断言全部通过：preload 桥、IPC、版本、9 个导航、SQLite 连接横幅、4 张指标卡、9 个页面均渲染标题且无全局错误横幅、表单建任务、SQLite 回读、主题切换；另独立验证重启后任务仍在并能清理。userData 下生成 6 个 SQLite 库 |

> `npm run build` = `typecheck && test && electron-vite build`，因第二段在本地环境受限，本次以分步执行替代；
> CI 使用的是同一组命令，以 CI 结果为准。

### CI 证据

| 项 | 链接 / 说明 |
| --- | --- |
| PR #22 Checks（始终反映最新提交） | <https://github.com/yanpr1332/Agent-to-Entrepreneurship/pull/22/checks> |
| 首个 Windows + macOS 双绿的 run（提交 `4067176`） | <https://github.com/yanpr1332/Agent-to-Entrepreneurship/actions/runs/43009081733> |
| 「CI」列的读法 | 指该 PR 的 Checks 全绿；此后新增的提交以 PR Checks 页面为准，不继承旧结果 |

两个 job（`Verify (windows-latest)`、`Verify (macos-latest)`）各自执行 `npm ci → typecheck → test → build`。

## 3. 切片状态

### V0.2-03 本地 E5/BGE 运行环境可安装/可检测（2026-11-26）

- **代码/模拟验证**：新只读 Python/ONNX CPU 环境诊断（同推理路径、缺少依赖/CPU 错误分类），用户主动选择在线 pip wheel 或离线 wheelhouse 的独立 venv 安装，Worker 严格 ONNX inputs、batch/维度检查与 CPU 最大 4 线程，知识库 UI 一键检测与按原因引导。见 [62](62_V02_03_NEURAL_RUNTIME.md)。
- **不可冒充真实完成**：没有打包 Python/wheels/权重，不自动下载；安装包打包 Worker/doctor 不等于用户设备可直接推理。真实 E5/BGE CPU、离线网络、许可证/SBOM、查询延迟、双语人工 ≥30 条标注与 P@5/Recall@10/MRR@10 仍待外部验收。



### V0.2-02 个人文件明确授权跨设备同步（2026-11-25）

- **代码层实现，真实服务仍待验收**：见 [61](61_V02_02_CONSENTED_FILE_SYNC.md)。单份小文件原生选择并持久暂存、用户额外上传确认、Main-only JWT 与原始字节、逐文件版本 CAS/哈希校验/本地下载及按版本删除；文件源路径不经 IPC。无任何知识库、Canvas、邮箱自动上云。
- 限制单文件 1 MiB、每账号 20 份。新 SQL 使用 postgres bytea 和 auth.uid 受限 RPC，非端到端加密：DB 管理员可访问文件，旧备份可能残存。新文件 SQLite staging 不在现有五库恢复包中。
- **Blocked**：第八份 SQL 未在真实项目部署，双电脑 B/A 同账号下载、不同账号跨 owner 负向 RLS、断网冲突、正式存储计费/性能及 Windows/macOS GUI 未真实验收。不能将 CI mock 合格视为上线。


### V0.2 第一轮：Electron 启动自检 + 云端会话/Realtime 稳定性（2026-11-25）

- **代码开发，CI 及真实验收须分开登记**：[60](60_V02_01_ELECTRON_CLOUD_STABILITY.md)。加入 dev/compat 只读 Electron preflight、用户显式二进制安装入口、Node 系统路径回归；Supabase A/B/项目异步登录刷新隔离、旧 REST 响应拒绝、不同 JWT 用户拒绝；Realtime 首次网络错误进入轮询+退避重连，已撤权用户停止重试，云端 UI 最近核对状态/手动刷新。
- **无真实证据不得标绿**：Windows/macOS 真机 Electron 下载/启动、两人真实网络断开恢复、五人 RLS/Realtime/成员撤权、真实 Canvas/交大邮箱/AI Provider 尚需独立授权和真人验收。既有 Alpha 的 20 项人工门禁仍有效。



### ALPHA-RC-01 八模块集成与 20 项人工验收门禁（2026-11-25）

- **本轮代码**：[58](58_ALPHA_RC_01_INTEGRATION_RELEASE_GATE.md)：新增合成数据、真实五 SQLite 存储的跨模块流程测试（Canvas/邮件/知识复习/专注/规划/本地 AI 确认和团队历史），完整在线快照→隔离恢复→重启读取与数据/凭据排除校验；`npm run alpha:rehearsal` 为专用回归命令。
- **安全发布判断**：新增默认全 `blocked` 的 `ALPHA-01..20` 严格本地证据模板/检查工具。自动化 CI 不得生成通过记录；完整填写仍只代表待独立人类复核，并非已验证。真实环境证据目前未提供，不能宣称 V0.1 Alpha Ready。
- **尚未完成**：Windows/macOS 真实安装+恢复、五个独立账号的 Supabase 真实 RLS/撤权、真实 Canvas/交大邮箱/模型 API 调用及真人 GUI 结果；所有项继续 Blocked/待验收，不能用模拟集成测试冒充。



### ALPHA-CLOSE-07 团队撤权、Canvas 恢复与安装包校验（2026-11-25）

- **代码开发中，CI 必须以最新提交为准**：[57](57_ALPHA_CLOSE_07_TEAM_CANVAS_RELEASE.md)。新增 owner-only 撤销成员、RLS 旧 JWT/旧邀请链接负向验收、任务解除指派；Canvas Token 身份验证、401 暂停轮询与人工重新授权；内部安装包下载后 SHA256/commit/平台复检的纯离线工具。
- **未实测**：Supabase 新 SQL 未在用户授权隔离项目执行，五账号 RLS/Realtime 与撤权缓存清理未经过真实网络验证；Canvas/交大邮箱/AI Key 真实接入及 Windows/macOS 安装/恢复仍不应标绿。

### ALPHA-CLOSE-05/06 集中开发：邮箱正文/草稿/回复及 AI 来源复习卡（2026-11-25）

- **代码开发中，最新 CI 需另行核对**：[56](56_ALPHA_CLOSE_05_06_MAIL_AI_CARDS.md)。邮件逐封确认只读正文，OS safeStorage 加密草稿、账户隔离、重启恢复、回复头、完整 SMTP 二次确认与不确定投递不可重试；知识库严格 JSON + 原文连续证据的 AI 候选，人工编辑/核对后才保存。
- **明确未验收**：尚未提供真实交大邮箱账号/IMAP/SMTP 收发、Canvas 授权账号、个人 AI API Key 真调用证据；Windows/macOS GUI、系统 Keychain/DPAPI、五账号 Supabase RLS 和团队撤权仍 Blocked/未验证。现有 Mock 测试和 CI 不代表真实邮箱或 AI 成功。

### ALPHA-CLOSE-04A Supabase 只读部署预检（2026-11-25）

- **代码待 CI**：[55](55_ALPHA_CLOSE_04_SUPABASE_PREFLIGHT.md) 新增独立 Node 预检、SQL 迁移完整性/危险权限回归测试、npm 脚本与人工部署顺序。检查不访问网络、不读取密码或 API Key、不执行 SQL。
- **真实验收未做（Blocked）**：尚无用户授权的隔离 Supabase 项目、五个独立账号与真实迁移部署；五账号 RLS、Realtime、双设备恢复、撤权、Windows/macOS GUI 全部不能标为已验收。

### ALPHA-CLOSE-03 内部安装包与数据安全恢复（2026-11-25）

- **代码范围**：[54](54_ALPHA_CLOSE_03_INSTALLER_AND_RECOVERY.md)。五 SQLite 数据库新增 manifest v2 SHA-256/字节数/user_version 与 quick_check；旧 v1 只能检查结构而没有原始历史哈希。Electron Main 原生选择器 + 10 分钟审查令牌、重复审查与原子复制到全新隔离 userData，不允许 Renderer 提交文件路径或覆盖正在使用的配置。
- **内部打包**：手动 GitHub Actions 在 Windows/macOS 生成未签名 NSIS/DMG+ZIP；提供 SHA256SUMS + BUILD_EVIDENCE，7 天可下载，不自动发布、不使用签名/账号凭据。
- **明确待验收**：如未人工触发打包并在真实 Windows/macOS 下载、核对哈希、安装、重启、恢复与安全卸载，仍不得宣称 Alpha 安装包可用。真实 Supabase/Canvas/交大邮箱/模型授权、OS 级凭据恢复和跨版本数据迁移仍需独立真机证据。



### ALPHA-CLOSE-02 八模块工作台与本机布局（2026-11-25）

- **代码**：[53 工作台实施及验收](53_ALPHA_CLOSE_02_EIGHT_MODULE_WORKBENCH.md)。主页复用真实 SQLite/IPC 的任务、确认日程、专注、知识复习、团队、Canvas、邮箱和 AI 状态，独立错误/未连接提示，不显示未经授权内容。
- **用户自定义**：八组件显隐/上移下移、三套布局预设、版本化本机 localStorage、异常配置自动回默认，隐藏全部仍可恢复；不修改 #48 的视觉规划与全局 CSS。
- **CI 与真机不可混淆**：双平台最新提交的 TypeScript、Vitest、Electron build、离线 Worker 以实际 workflow 结果登记；真实 Windows/macOS GUI 点击、布局重启、五账号 Supabase、Canvas/邮箱真实接入与付费模型验收尚未执行，不能作为发布通过证据。



### ALPHA-CLOSE-01 五人 V0.1 收尾计划 + 邮件 AI 人工审核（2026-11-25）

- **交付计划**：[51](51_V01_FIVE_PERSON_ALPHA_CLOSEOUT.md) 将五人 Alpha 的剩余工作固定为约 4–7 个大批次，仍要求八大模块、Windows/macOS 真实安装、真实五账号 Supabase RLS/Realtime、Canvas 课程/作业、交大邮箱 IMAP/SMTP、个人 AI Provider 调用与安全/恢复证据。外部审批未获授权的情况必须标记 Blocked。
- **本轮功能开发**：[52](52_ALPHA_CLOSE_01_MAIL_AI_REVIEW.md) 增加明确选择 1–3 封本机邮箱邮件头、OpenAI 付费调用前完整 prompt 预览、模型严格 JSON 候选/日期校验、二次人工编辑确认与 SQLite 原任务表幂等写入。撤权、来源变化、过期审阅令牌安全失败；不读正文、不自动发信或创建任务。
- **代码 CI / 真机必须分离**：双平台最新 SHA 的 npm/TypeScript/Vitest/Electron bundle/offline Worker smoke 单独记录；真实 SJTU 邮箱、OpenAI 用户 Key、费用与实际候选、Windows/macOS GUI 的人工证据目前缺失，不能标注验收通过。


状态定义：**代码**＝仓库有实现；**单测**＝有 Vitest 覆盖并通过；**CI**＝Windows+macOS 双平台工作流通过；**真机**＝实际运行过（⚠️ 自动化＝由 CDP 脚本真实点击 DOM 验证，未由人手工走查）。

| # | 切片 | 设计文档 | 代码 | 单测 | CI | 真机 |
| --- | --- | --- | --- | --- | --- | --- |
| 01 | 工程基线 + Electron 骨架（IPC 白名单、可信 sender、安全基线） | [README](README.md) | ✅ | ✅ | ✅ | ⚠️ 自动化 |
| 02 | 本地 SQLite：任务 / 日历 / 专注积分 | [02](02_LOCAL_WORKFLOWS.md) | ✅ | ✅ | ✅ | ⚠️ 自动化（任务 CRUD 与主题已验证；日历逐日切换、专注计时交互未点） |
| 03 | Canvas 个人 Token 只读连接器（仅开发者本机） | [03](03_CANVAS_CONNECTOR.md) | ✅ | ✅ | ✅ | ❌ 无真实 Token |
| 04 | Canvas 作业自动同步 + 隐藏六个月保留 | [04](04_CANVAS_TASK_SYNC.md) | ✅ | ✅ | ✅ | ❌ |
| 05 | 交大邮箱 IMAP 只读同步 / SMTP 逐次确认发送 | [05](05_SJTU_MAIL_CONNECTOR.md) | ✅ | ✅ | ✅ | ❌ 未做真实邮箱收发 |
| 06 | 云端工作空间 PoC（Supabase + RLS） | [06](06_CLOUD_WORKSPACE_POC.md) | ✅ | ✅ | ✅ | ❌ 未在真实项目部署/验收 |
| 07 | 邮件转任务候选（确认后写入） | [07](07_MAIL_TASK_CANDIDATES.md) | ✅ | ✅ | ✅ | ❌ |
| 08 | 本地知识库 + FTS5 检索 + 离线复习 | [08](08_LOCAL_KNOWLEDGE_REVIEW.md) | ✅ | ✅ | ✅ | ❌ |
| 09 | 离线规则规划 + 选择性应用 + 批次撤销 | [09](09_OFFLINE_PLANNING_REVIEW.md) | ✅ | ✅ | ✅ | ❌ |
| 10 | OpenAI Provider 安全接入（两阶段确认、用量上限） | [10](10_AI_PROVIDER_SECURITY.md) | ✅ | ✅ | ✅ | ❌ 无真实 Key |
| 11 | AI 结构化规划人工审核闭环 | [11](11_AI_PLANNING_REVIEW.md) | ✅ | ✅ | ✅ | ❌ |
| 12 | PDF 逐页解析与页码引用 | [12](12_PDF_KNOWLEDGE_CITATIONS.md) | ✅ | ✅ | ✅ | ❌ |
| 13 | 本地知识图谱（人工节点/关系 + 证据） | [13](13_KNOWLEDGE_GRAPH.md) | ✅ | ✅ | ✅ | ❌ |
| 14 | 固定课程 + ICS 导入导出（时区/重复规则白名单） | [14](14_ICS_FIXED_CALENDAR.md) | ✅ | ✅ | ✅ | ❌ |
| 15 | Canvas 日历事项自动同步 | [15](15_CANVAS_CALENDAR_AUTO_SYNC.md) | ✅ | ✅ | ✅ | ❌ |
| 17 | CAL-002 日/周视图、真实时间线与冲突提示 | [17](17_CALENDAR_DAY_WEEK.md) | ✅ | ✅ | ✅ [Windows/macOS run](https://github.com/yanpr1332/Agent-to-Entrepreneurship/actions/runs/43017575714) | ❌ 未做真实 GUI 验收 |
| 18 | APP-004 主进程结构化脱敏诊断与统一 IPC 错误边界 | [18](18_APP_004_SAFE_DIAGNOSTICS.md) | ✅ | ✅ | ✅ [Windows/macOS run](https://github.com/yanpr1332/Agent-to-Entrepreneurship/actions/runs/43022221335) | ❌ 未做真实故障注入 GUI 验收 |

「真机」一栏的含义是**实际运行过**。目前只有 01、02 拿到「⚠️ 自动化」——由 CDP 脚本真实点击
DOM 验证，不是人手工走查；其余切片仍为 ❌。在补齐之前，本仓库不得对外表述任何切片"已验收通过"。

### 2026-11-19 Windows Alpha 用户反馈

已记录实际用户提出的日期选中、任务编辑、课程编辑入口、专注自定义、主题、知识库渲染/模糊搜索、积分排名及专注进日历要求。详见 [19 Alpha 反馈路线图](19_ALPHA_UX_FEEDBACK_ROADMAP.md)。

ALPHA-UX-001 的 [PR #26](https://github.com/yanpr1332/Agent-to-Entrepreneurship/pull/26) 已有 [Windows/macOS 双平台 CI 成功证据](https://github.com/yanpr1332/Agent-to-Entrepreneurship/actions/runs/44446851977)（提交 92e8e710）；**后续提交仍需看 PR 最新 Checks**，用户真实 GUI 回归未执行。其余需求为未来轮次。此记录不改变上表真机验收结论。

### ALPHA-TIME-002 专注时间模型（2026-11-19）

- **代码**：PR #27 新增专注标题、更名、实时时段、SQLite v5 迁移及独立日历回显。
- **测试**：增加旧版数据迁移、幂等与更名、日期拆分等测试，最终结果以 PR #27 最新 CI 为准。
- **GUI**：尚未真实点击；用户计划在本轮完成后集中 Windows 验收，macOS GUI 仍待安排。
- **未实现**：任务计划/截止时刻、课程系列编辑等仍不能标为完成。详细验收见 [20](20_ALPHA_TIME_002_FOCUS_CALENDAR.md)。

### ALPHA-TIME-003 任务执行时间编辑（2026-11-19）

- PR #28 已提交“手动安排可见任务执行时间”“修改/删除单个已确认时间块”及规划库 v2 迁移相关代码。
- 新增单段冲突校验、校验器和数据库迁移/备份测试；**最终自动化结论以 PR 最新 Checks 为准**。
- 真机 Windows、macOS GUI 以及旧版数据库恢复演练：**尚未执行，集中验收时核对**。
- 不在本轮范围：任务具体截止时刻、重复课程批量编辑、MD/HTML/LaTeX 渲染、团队积分榜。
- 详细测试： [21 Alpha 任务时间安排](21_ALPHA_TIME_003_TASK_SCHEDULES.md)。

### ALPHA-TIME-004 手动重复课程修改（2026-11-19）

- PR #29 已开发手动重复课程的单次/未来/整组范围编辑及冲突保护。**不涉及数据库版本变更**。
- 新增 SQLite 原子回滚、日期偏移、ICS 权限隔离与输入校验测试；**以 PR 最新提交的 CI 结果为准**。
- Windows/macOS 真机 GUI 尚未验收，用户计划集中验收。操作与预期见 [22](22_ALPHA_TIME_004_COURSE_SERIES_EDIT.md)。
- 不在范围：Canvas/ICS 批量编辑、任务具体截止时刻、知识库安全渲染/模糊搜索、团队积分榜。

### ALPHA-TIME-005 手动重复课程指定闭区间修改（2026-11-19）

- 新增「指定区间：第 N 次至第 M 次（含）」；只影响区间内成员。以区间起点为日期偏移基准。
- 新增输入校验、范围外保持原样、跨系列与逆序拒绝、时间冲突原子回滚测试。
- 最新 CI 结论以相应 PR 的 Checks 为准；**Windows/macOS GUI 尚未集中验收**。
- 详细手工步骤：[23](23_ALPHA_TIME_005_COURSE_CUSTOM_RANGE.md)。

### ALPHA-KB-003 知识库安全预览与容错检索（2026-11-19）

- PR #31 已提交 HTML/TeX UTF-8 导入、受限 HTML/Markdown/LaTeX 阅读器、基础 MathML、源码切换、有限离线编辑距离检索及来源标记。
- 自动化测试和构建状态以 **PR 最新 Checks** 为准；不等于安全审计或用户真实 GUI 通过。
- Windows/macOS GUI 尚未执行；按 [24](24_ALPHA_KB_003_SAFE_PREVIEW_SEARCH.md) 集中验收。全文排版、AI 语义搜索等未实现，不可误标。

### ALPHA-KB-004 精确+容错混合搜索与授权 AI 单段解释（2026-11-19）

- PR #32（已合并）在本地知识库混合输出精确和容错命中，同时防重复；单段 AI 解释需要用户先预览**实际外发文本**再明确确认，复用已有每日限额与个人加密 Key。
- 仅在用户确认时向 OpenAI API 发送当前片段（最多 1150 字符）与问题；不发送文件路径、其他文件或 Canvas/邮箱资料。未连接时仍可离线搜索。
- 模型回答作为参考，不是已验证引用，不自动存知识库、复习卡或日历。此功能**不等于**已开发全库 AI 语义搜索。
- 单测与 CI 结果以 PR #32 的**最新提交检查**为准。真人 Windows/macOS GUI 与自愿的真 API 计费验收**尚未执行**。
- 详细本机测试用例见 [25](25_ALPHA_KB_004_AI_SOURCE_EXPLANATION.md)。

### ALPHA-KB-005 本地三路检索（005C 索引覆盖率和可重复评测开发中）

- 用户希望继续演进为**精确搜索 + 模糊搜索 + 本地向量语义搜索**，已记录在 Backlog 与 [26 选型及工程难度评估](26_ALPHA_KB_005_LOCAL_SEMANTIC_SEARCH_FEASIBILITY.md)。
- **005A 已完成**：SQLite v4 向量索引、模型版本和严格源证据失效、RRF 融合及引用；[43](43_ALPHA_KB_005A_VECTOR_FOUNDATION.md)。**005B PR #52 已合并**：本机用户手动确认的小型静态词向量 .vec、独立 Worker CPU 编码、可取消增量索引、卸载/重启恢复和打包 Worker smoke；详见 [44](44_ALPHA_KB_005B_OFFLINE_WORD_VECTORS.md)。**并非 E5/BGE 神经模型，不保证真实双语质量，仍待 Windows/macOS GUI**。
- **005C：当前开发，未做真实模型质量或双平台 GUI 验收**。SQLite v5 的模型词表外跳过/跨重启继续、覆盖率、本机分页人工标注/独占文件保存与用户亲自判定证据的 P@5/Recall@10/MRR@10/延迟比较，见 [45](45_ALPHA_KB_005C_INDEX_COVERAGE_EVALUATION.md)。没有真实 E5/BGE Transformer/ONNX 推理，也没有任何私有资料外传。
- 不把 PR #32 的可选 OpenAI 单段解释误称为全库本地语义检索。

### ALPHA-FOC-003/004 + KB-005D 同轮双主线（2026-11-25）

- **安全专注**：用户明确选择监测/全屏模式，Main 绑定安全快捷键 `Ctrl/Cmd+Shift+F12`、按钮/暂停/取消/超时/关闭窗口释放；Windows/macOS 前台应用检测若不可用须如实提示，绝不杀进程或阻断任务管理器。这里实现的是可逆辅助保护，**未完成真正第三方应用强制限制**。
- **本地神经 ONNX**：受限原生目录选择、逐文件 SHA 与模型版本固定、E5/BGE Python ONNX Runtime CPU 预检、池化与 L2、既有语义索引/质量评测/静态词向量降级；第三方 Python 依赖及模型权重须用户手动准备，未随安装包分发。CI 中的假权重只能验证接口和资产保护，不能证明真实神经推理成功。
- **验收待做**：真实 Windows/macOS 权限与紧急退出、模型文件和 Python 发行安全、真实离线推理、精度/内存/速度以及打包后的 Python 文件位置，参见 [50](50_ALPHA_FOCUS_SAFETY_NEURAL_EMBEDDING.md)。独立 Review 和真机验收不能由 CI 取代。

### ALPHA-FOC-006 自定义奖励及虚拟积分兑换账本（2026-11-25）

- **本轮开发 PR，不能将代码提交代替 CI/真实 GUI**：用户可以创建、编辑、停用虚拟奖励，按本机已完成专注获得的总积分减去历史兑换计算可用余额，显式确认后消耗余额。等级/徽章仅是基于累计已赚积分的非货币称号。
- 主 SQLite v11 采用事务防双花，兑付请求 UUID 幂等、重复 ID 不能用于不同奖励；历史凭据快照保存原名称及花费，后续编辑不改历史。Electron Main 的备份为未加密 WAL-aware v10→11 迁移前备份，需用户保护。
- **不包含**：现实奖励购买/发放、反作弊、不受用户控制的积分凭证、网站/程序限制或安全退出。参见 [49](49_ALPHA_FOC_006_VIRTUAL_REWARDS.md)，Windows/macOS GUI 与旧库恢复待手工验收。

### ALPHA-FOC-005 本机专注分析趋势（2026-11-25）

- **代码开发，验收独立记录**：按本机 IANA 时区归属结束日期，聚合最近 7 / 之前 7 / 最近 30 天的专注有效分钟、完成场次与积分，连续完成天数及窗口内最佳连续天数，显示可读条形与逐日表。
- Main 只读查询完整的有限 SQLite 时间窗口，而非渲染层最近 500 条；输入只有严格校验的时区名；跨午夜、夏令时、估算旧数据与大于 500 条记录有专门回归。见 [48](48_ALPHA_FOC_005_FOCUS_INSIGHTS.md)。
- **不包括**：真实限制程序、强制停用系统资源、防作弊认证或积分兑换。Windows/macOS GUI 可读性、真实时区切换和连续天数需人工验收。

### ALPHA-KB-007 批量导入、已授权来源检查与确认刷新（2026-11-25）

- **代码状态：本轮开发 PR，CI 和 GUI 结果独立记录**。保留旧单文件导入，新增原生多选上限 20 的逐文件安全导入/失败隔离；只读审计仅接受用户已授权导入的 1–20 个 UUID；刷新必须明确确认并复查 SHA-256、SQLite 修订号、来源格式/规范化路径，不接受 Renderer 任意磁盘路径。
- 按新原文更新时旧卡片/图谱引用标记待核对，FTS 与本地向量失效重建采用现有机制。丢失、异常或检查后再次变化的来源保留旧快照，不静默覆盖/删除。详见 [47](47_ALPHA_KB_007_SOURCE_LIFECYCLE.md)。
- **待真实验收**：Windows/macOS 原生多选、中文文件名、PDF 提取、安全权限、批量失败/刷新竞争与旧文档重建；不以 CI 代替。

### ALPHA-KB-006 复习卡编辑与人工引用核对（2026-11-25）

- **代码：开发 PR，自动化/真机结果不能预判**。本地知识库 SQLite v6 新增证据历史表；卡片问答 CAS 编辑不影响历史评分及下次复习；重新导入后的旧证据必须由用户阅览新片段并明确确认才能解除需核对标记；Main 同时阻止未核对旧证据继续评分。
- UI 在今日与以后复习列表都可编辑、核对、查看旧版本摘录；独立类型化 IPC 不允许任意文件路径或无确认的改写。详见 [46](46_ALPHA_KB_006_CARD_REVIEW.md)。
- **待真实验收**：Windows/macOS GUI 对比旧、新原文/PDF 页码，旧用户 v5 WAL 在线备份与升级、数据保护、源资料被删及复习跨重启。单测/CI 不能替代用户手动确认。

### ALPHA-SYNC-001/002/003 同步优先队列（2026-11-24，持续实施）

- **001：已有代码，真实验收未做**。个人同步协议/字段来源白名单、显式授权投影、五账号 RLS 手动验收脚本及离线 mock 已合并；独立测试项目部署、五账号与服务端 RLS 正反向真实验收仍未完成，不把 Mock 结果填成联机通过。详细见 [28](28_ALPHA_SYNC_001_PROTOCOL_AND_RLS.md)。
- **002 第一阶段：已合并 PR #35，尚未联机**。个人任务与手动日历逐条显式授权、事务性 Outbox、pending 合并、版本基线及删除墓碑已落地。详见 [29](29_ALPHA_SYNC_002_LOCAL_OUTBOX.md)。
- **002B：已合并 PR #36，未部署**。owner-scoped 个人同步表/RLS、设备注册与撤销、幂等 apply、版本检查、按 owner 串行 cursor pull RPC，以及本机 per-owner deviceId/cursor 持久化已合并；没有真实 Supabase 项目/多设备验收。详见 [30](30_ALPHA_SYNC_002_SERVER_PROTOCOL.md)。
- **002C：已合并 PR #37**。任务库 schema v8、手动日历库 schema v5；owner-scoped enrollment/outbox、按 owner ack、跨账号独立删除墓碑；旧 ownerless 数据保留在隔离表，只有明确确认才重新授权存活的个人任务/手动事件。详见 [31](31_ALPHA_SYNC_002C_OWNER_SCOPED_OUTBOX.md)。
- **002D：已合并 PR #38，未进行真实云端验收**。Main-process 手动 push/ack + pull/SQLite 应用、逐条授权 UI、冲突记录与展示；任务库 schema v9 新增 owner-scoped conflict 表。每轮 push 最多读取 100 个任务和 100 个手动日历操作；pull 每页 200、最多 10 页。普通编辑轮换 operationId，ack 与并发 rebase 分离，上传前再次核验 pending 意图；pull 只有在本地数据和冲突记录完成后才推进 cursor。退出应用时等待/停止在途同步，未确认操作保留供重试。**不自动后台同步；002D 尚无冲突解决 UI、legacy 认领 UI、真实 Supabase 部署或双设备验收**。详见 [32](32_ALPHA_SYNC_002D_PUSH_PULL.md)。
- **002E 第一部分：已合并 PR #39，真实云端验收未做**。对个人任务/手动日历的本地 pending 与远端变更冲突提供版本 CAS + 二次确认、“保留本机”操作重基/“采用云端”本地更新；未解决冲突继续阻断上传和覆写，新远端变更仅更新冲突快照。来源不合格、日历容量、已确认学习计划占用仍保持阻塞。**Cursor 恢复、设备重新注册/撤销、远端 RLS/双设备测试均未完成**。详见 [33](33_ALPHA_SYNC_002E_CONFLICT_RESOLUTION.md)。
- **002E 续篇：PR #40 已合并，但真实验收未做**。旧 ownerless enrollment/outbox 的只读分页上限审查、逐条选择当前账号并二次确认、Main 根据认证 ownerId 新建快照/operationId，历史 payload/serverVersion 不复用。旧 delete tombstones、来源不符、实体缺失持续隔离；只浏览和重新授权不会自动上传。**未处理旧墓碑彻底归档/删除，未实现设备/游标恢复，也未做真实项目验收**。详见 [34](34_ALPHA_SYNC_002E_LEGACY_REVIEW.md)。
- **002E 续篇：PR #40 已合并，真实云端验收未做**。旧同步数据隔离区支持只读审查和明确授权，不会复用旧 payload / serverVersion / operationId；旧删除墓碑仍隔离。详见 [34](34_ALPHA_SYNC_002E_LEGACY_REVIEW.md)。
- **002F 第一部分：PR #41 已合并，真实云端验收未做**。本地保存的 deviceId/cursor 必须先通过格式/边界检查；当非零 cursor 有 pending 时，先用同一 owner/device/cursor 只读 pull 预检；异常即禁止本轮上传，发现未读远端变化则先拉取并延后上传。**不能据此宣称修复设备撤销、损坏 Cursor 自动重建或跨库崩溃一致性**。详见 [35](35_ALPHA_SYNC_002F_CURSOR_PREFLIGHT.md)。
- **002F 续篇：PR #42 已合并，真实云端验收未做**。当前登录账号无任务/日历 pending 和未解决冲突时，二次确认后使用当前 JWT 撤销旧设备，Main 一次性令牌 + owner/device/cursor CAS 更换本机设备 ID，保留 Cursor/本地数据，不自动上传；零 Cursor 且有 pending 时也先只读预检。损坏 Cursor 重建、待发送操作跨设备迁移、跨库崩溃恢复及真实 RLS/双设备仍是阻塞。详见 [36](36_ALPHA_SYNC_002F_DEVICE_REPLACEMENT.md)。
- **002G：PR #43 已合并，真实云端/跨设备验收未做**。任务库 v10 持久拉取页检查点，在两库/冲突记录处理中断时下次手动同步先重放并原子推进 Cursor；数据损坏或账号/设备不符时失败关闭，恢复当轮先不上传本地 Outbox。仍无跨库全局事务或损坏 Cursor 自动重建。详见 [37](37_ALPHA_SYNC_002G_CRASH_SAFE_PULL.md)。
- **002H：PR #44 已合并，隔离项目 RPC 未部署，真实验收未做**。当前账号只读设备状态/Cursor 查询，损坏本地状态/待恢复 Pull 检查点先阻断；精确 operationId + 完整请求匹配的云端回执查验，仅已接受项目本地 ACK，未知/冲突/不匹配不清空；额外后端 SQL 需明确授权人工部署。无自动 Cursor 重建/数据回写。详见 [38](38_ALPHA_SYNC_002H_RECOVERY_DIAGNOSTICS.md)。
- **003A：PR #45 已合并（真实 Supabase 未验收）**。Main 用户 JWT WebSocket 仅推送消息/任务刷新提示；重新成员验证、REST/RLS 每 10/30 秒补拉最新 100 条、切换 workspace 防交叉、撤权时清空共享 UI；publication SQL 未部署，持久游标/历史窗口外补拉和五账号联机仍阻塞。详见 [39](39_ALPHA_SYNC_003A_REALTIME_HINTS.md)。
- **Embedding：005B 自备静态词向量模型链路开发中**。在 005A 的 SQLite/RRF 基础上新增本地 .vec 真实向量文件导入及 Worker CPU 聚合、索引启停、重启/卸载；**未实现 E5/BGE ONNX Transformer、自动下载、真实多语准确率基准**。不把 PR #32 的可选 AI 单段解释冒充本地模型。
- **003B：PR #46 已合并（真实 Supabase 未部署/未验收）**。新增事务提交顺序的 workspace 日志、历史既有行回填、消息/任务变更及删除墓碑、严格协议 Cursor 校验、独立 owner+project SQLite 原子补拉及本机历史分页。每轮最多 20×100 条；缺新 RPC（404）退回 003A 窗口。新增 SQLite **明文缓存敏感团队内容**，须评估磁盘留存与撤权清理；SQL 与 RLS 真机正反向尚无证据。详见 [40](40_ALPHA_SYNC_003B_DURABLE_HISTORY.md)。
- **003C：PR #49 已合并（未部署、未做真实五账号验收）**。Owner 显式检查点和服务端有限日志裁剪、成员鉴权分页 RPC、过期 Cursor 严格协议、本机 SQLite v2 暂存与全量原子替换、跨重启续传及撤权删除正式/暂存缓存；没有自动压缩或生产保留策略，明文本机文件不保证安全擦除。详见 [41](41_ALPHA_SYNC_003C_CHECKPOINT_RECOVERY.md)。
- **003D：独立开发 PR（经用户允许与 PR #48 分开并行；真实 OS Keychain/DPAPI 未验收）**。团队历史 SQLite v3 的正式 JSON/暂存 checkpoint 由 Electron safeStorage 加密；旧 v1/v2 原文事务升级；账号退出/切换与二次确认清理当前云账号的团队缓存并作最佳努力 WAL 截断。旧明文库、迁移备份、旧 WAL/磁盘页及文件系统快照仍可能保存原文，**不构成物理安全擦除**。详见 [42](42_ALPHA_SYNC_003D_LOCAL_HISTORY_PRIVACY.md)。
- 2026-11-25 内部 Alpha 以真实授权测试账号、RLS 反向测试、最小跨设备增量场景及已知风险记录为条件性目标；未验证项应明确阻塞，不能冒充完成。详见 [27 同步优先实施计划](27_ALPHA_SYNC_FIRST_IMPLEMENTATION_PLAN.md)。

## 4. 未验证项清单（按风险排序）

1. **双平台安装包**：从未执行 `npm run dist:win` / `dist:mac`，无签名、无公证、无安装包产物。
2. **Canvas 真实读取**：无真实 Personal Token 的本机集成记录；OAuth 多用户方案依赖学校 Developer Key，未申请或未获批。
3. **交大邮箱真实收发**：IMAP 登录、收件、SMTP 发送均无真实账号证据。
4. **Supabase 真实部署**：迁移 SQL 未在真实项目执行；RLS 隔离未用独立账号做正反向验证；Realtime 提示代码已提交但 SQL publication 未部署且尚无真实 RLS/联机证据，轮询作为回退。
5. **OpenAI 真实调用**：无真实 Key 的调用记录；成本与限流仅由单元测试的假 client 覆盖。
6. **GUI 交互**：已用 CDP 自动化点击 9 个页面、建任务、重启持久化并通过；但专注计时、知识库导入、规划应用、ICS 导入等具体交互尚未人工走查。
7. **备份恢复**：只能生成备份，无恢复 UI、无自动清理；备份未加密。

## 5. 本机复现步骤

```powershell
npm ci
# npm 11.19 的 allowScripts 会拦下 Electron 安装脚本；若 node_modules\electron\dist 缺失：
#   $env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
#   node node_modules\electron\install.js
npm run typecheck
npm test                      # CI 环境用默认池；受限环境改用下面一行
node node_modules\vitest\vitest.mjs run --pool=threads
npm run build
npm run dev                   # 默认：Chromium 沙箱开启
npm run dev:compat            # 本机无法创建 Chromium 沙箱子进程时使用；见 16_LOCAL_RUNTIME_TROUBLESHOOTING.md
```

GUI 冒烟清单（逐项记录 通过 / 失败 / 未验证）：

1. 左侧 9 个导航项逐个点击，无白屏、无红色错误横幅。
2. 工作台显示版本号与「SQLite 已连接」。
3. 日历页创建任务 → 月历出现圆点 → 编辑 → 勾选完成。
4. 关闭应用重新 `npm run dev` → 任务仍在（持久化）。
5. 专注页 1 分钟：开始 → 暂停 → 继续 → 记录完成 → 积分 +1。
6. 知识库导入 `.md` → 搜索命中 → 建复习卡 → 评分。
7. 学习规划生成建议 → 选择性应用 → 日历显示时间块 → 撤销。
8. 数据接入 / 邮件 / 协作页在未连接时给出可理解提示，不崩溃。
9. 明暗主题切换 → 重启后保持。

## 6. 维护规则

- 每次合并影响上表任一格子的 PR，必须同步更新该格并附证据（截图、命令输出或 CI 链接）。
- 「真机」一栏只能由实际执行者在真实设备上填写，禁止由 CI 结果推导。
- 新增切片必须同时在 [W5 工程说明](README.md) 与 [W4 Backlog](../w4/02_DEV_BACKLOG.md) 登记。


## V0.2-05 AI 项目知识库来源与可核验引用（2026-11-30）

- **代码实现**：AI project ACL schema v3 扩展 knowledge-document 来源和 knowledge.answer 动作，并修复早期 v2 动作约束；Main-only scoped exact/fuzzy/semantic retrieval；每轮 1–5 份显式授权文档、最多 6 个片段、每段 ≤500 字符；实际 Prompt 二次确认；严格 JSON 回答和证据 ID 回填本机文档版本/页码/摘录。审批与取消新增 project-knowledge 独立 scope；删除文档自动撤销项目来源授权。详见 [64](64_V02_05_AI_PROJECT_KNOWLEDGE.md)。
- **自动化验收**：需通过 schema v1→v2 迁移、来源双重授权、动作授权、选中范围过滤、引用 ID 校验、文档更新/删除/撤权竞态和 Windows/macOS CI。
- **真机验收未完成**：真实 Provider 请求/计费、Windows/macOS GUI、项目授权重启持久化、删除/更新/撤权期间的网络竞态，以及确认无云端上传，仍需用户分别验证。

## V0.2-04 本机 AI 项目空间与细粒度授权（2026-11-26）

- **代码实现**：独立本机 AI project registry、个人项目生命周期、任务级 local-read 与 configured-model 发送独立许可、过期/撤销/归档、planning.propose action grant、Main 请求前后授权复核、审计元数据限额。AI 规划路径已接入 Main coordinator，Renderer 不再自己构造并发送无项目授权的结构化规划提示词；审批令牌与取消操作按 chat/mail/project-plan 隔离，取消中的请求在真正结束前继续占用请求槽，且项目只接受无外部来源的个人任务。详见 [63](63_V02_04_AI_PROJECT_PERMISSIONS.md)。
- **范围限制**：目前只接入个人任务摘要和学习计划草稿；不包含知识库/邮件/Canvas/本地文件 ACL、团队 AI 项目、工具执行、AI 任务写入、发信或日历写入。项目数据库只在本机，不进云同步。
- **外部验收未完成**：真实服务商请求/费用、双平台 GUI/重启、权限撤销竞态、账户隔离及本机审计数据检查仍需用户在真实设备验证。


## V0.2-06 项目跨来源联合分析（V02-06）

逐条授权当前账号的本机 Canvas 作业与邮件头，结合选定个人任务，独立 context.analyze 许可和一次性审批，受限摘要与本机引用校验；ACL v4 事务迁移与预迁移备份。只读建议，不读取邮件正文/附件、不自动创建任务、不自动发信。Windows/macOS CI 已通过；真实 Canvas/邮箱/Provider 与 GUI 验收仍待用户完成。详见 [65](65_V02_06_AI_PROJECT_CONTEXT.md)。


## V0.2-07 AI 项目统一上下文（2026-11-30，双平台 CI 已通过；人工验收待完成）

- **代码实现**：新增 mail-body 独立来源 ACL、按需只读 IMAP 正文、knowledge-document 本机限定检索，Main 统一证据组装/引用校验，ACL schema v5 与迁移前备份。每轮最多 6 来源/证据、2 封正文、3 份文档、3 个片段、Prompt ≤9000 字符及约 5000 tokens 估算上限。邮件头授权不自动授权正文；不读附件、不自动写任务/发邮件、不持久化聊天历史。详见 [66](66_V02_07_AI_PROJECT_UNIFIED_CONTEXT.md)。
- **自动化验收**：新增正文独立许可、当前账号/UIDVALIDITY 隔离、文档 revision/引用、输入预算和 v1/v2/v3/v4→v5 迁移测试；PR #74 当前 head 的 Windows/macOS CI、typecheck、112 个测试文件/722 项测试和 production build 均已通过；人工验收仍待完成。
- **真机验收未完成**：真实 IMAP 正文读取、真实 Provider 请求/费用、完整 Prompt 人工核对、Windows/macOS GUI、升级前备份与恢复仍需用户分别验证。CI 不可代替这些验收。

## V02-POLISH-01 三条使用流程收尾

用同一个 PR 提供以下验收入口。桌面测试固定使用同一候选 SHA，记录系统、操作和实际结果；使用合成数据，不在日志或截图中记录私人内容。

| 流程 | 桌面验收路径 | 预期结果 |
| --- | --- | --- |
| AI 项目到个人任务 | 以已授权的合成来源运行联合分析，分别试不请求候选、请求候选后取消、编辑其中一项后确认；再试先撤销一项来源权限再提交 | 仅明确确认时写入一项本机个人任务；撤权或丢失已授权来源时不得使用陈旧候选，且不发邮件、不自动套用日历 |
| 个人文件冲突恢复 | 在隔离 Supabase 项目中用同一测试账号的两台设备模拟断网及远端版本变更；核对刷新后暂存与远端的状态，再以其他测试账号核对隔离 | 不因刷新、恢复联网或重开应用自动上传；确认前不改远端文件，冲突或重试不丢本机待处理数据 |
| 知识库从导入到检索 | 在没有 ONNX 的新用户目录导入合成 Markdown 并搜索；再测试有运行环境但无可用索引、以及用户自行配置的有效索引 | 不依赖运行时也可以本地检索；准确标注本次是否采用语义检索或回退；不后台安装、不下载、不上传资料 |

本节的 Windows/macOS 桌面手工验证、真实服务接入和真实模型的质量/性能验证需单独记录。没有证据的项目保持未验收。

## DASH-06 工作台全局搜索（正式 P0）

- **实现**：跨应用顶栏、Ctrl+K／⌘K；聚合本机任务、日程、已导入知识和当前授权邮箱的邮件头。来源不可用、可见性、过期结果和目标定位规则见 [68](68_P0_GLOBAL_SEARCH.md)。
- **证据分层**：纯本机数据测试、应用壳/日视图渲染测试和双平台 CI 与真机、真实邮箱/Canvas 账号切换分别核对。本条不代表通知中心、托盘或正式版整体已验收。

## DASH-05 快速新建（正式 P0）

- **实现**：应用内顶栏和快捷键创建本机任务、单次固定日程、纯文本笔记；选择打开后定位原记录。详情见 [69](69_P0_QUICK_CAPTURE.md)。
- **证据分层**：现有真实 SQLite 存储、重启后笔记可读可搜、未授权路径及日程冲突等自动化检查，与双平台真机快捷键、焦点和交互分别核对。

## DASH-07 应用内通知中心（正式 P0）

- **实现**：本机截止、缓存邮件头、既有授权的小组活动提示和同步异常，支持已读、免打扰和定位来源。见 [70](70_P0_NOTIFICATION_CENTER.md)。
- **证据分层**：授权范围、日期/数量边界、只读快照、源失败隔离、已读持久化与应用面板有自动化测试；两平台桌面、真实连接器与真实小组事件仍需独立验收。

## DASH-08 桌面快捷面板（正式 P0）

侧栏提供今日个人待办计数及四个操作入口；可选系统托盘、菜单栏和全局快捷键。双平台真机验收待执行，见[测试步骤](71_P0_DESKTOP_TRAY.md)。

## DASH-02 工作台排序与尺寸（正式 P0）

- **实现**：设置中支持拖放、按钮排序、显隐、预设和标准/全宽卡片。旧布局保留顺序与显隐并迁移为本机 v2 偏好。见 [72](72_P0_WORKBENCH_LAYOUT.md)。
- **证据分层**：布局规则、存储升级和渲染有自动测试；窄窗、暗色、原生拖放和键盘动线另做双平台真机验收。

## DASH-03 桌面主题与工作台背景（正式 P0）

- **实现**：保留浅色、深色与跟随系统，新增全局配色与工作台纯色、渐变、本机图片背景。不透明度和模糊只作用于背景，工作台文字保留不透明底色。见 [73](73_P0_WORKBENCH_APPEARANCE.md)。
- **证据分层**：持久化、文件格式/尺寸边界、颜色对比与应用壳渲染有自动化测试；系统自动切换、文件选择器、屏幕阅读器及两平台真实窗口待验收。

## DASH-04 工作台布局预设（正式 P0）

- **实现**：学习、工作、简洁及原均衡预设；先预览再应用。简洁只显示日程与待办，应用后可按需恢复卡片和改排序/尺寸，也可重置为默认均衡。见 [74](74_P0_WORKBENCH_PRESETS.md)。
- **证据分层**：旧版兼容、简洁持久化、显示和预览渲染有自动化测试；双平台实际窗口与键盘操作待验收。

## CAL-01 学期日历视图（正式 P0）

- **实现**：按周汇总固定事项、Canvas、已确认计划、实际专注及截止任务，支持学期范围、自定义起始周与周数，以及从单日或整周进入既有时间线。见 [75](75_P0_SEMESTER_CALENDAR.md)。
- **证据分层**：跨年、闰日、周序、跨午夜专注、来源过滤和渲染有自动测试；双平台日期选择器和真实日历数据另行验收。此项不替代课程复发规则或任意跨日 Canvas/ICS 事件的验收。

## CAL-01 / CAL-02 手动固定课程复发（正式 P0）

- **实现**：指定学期起始周及覆盖范围，选择每周／单周／双周；核对候选日期、排除停课日，明确创建后逐次入库。现有系列编辑继续只操作已生成的日期。见 [76](76_P0_FIXED_RECURRENCE.md)。
- **证据分层**：周次／跨年、日期例外、学习计划冲突整批拒绝、SQLite 重开、系列修改与兼容行为已有自动化测试；双平台实际表单、真实校历和原有 ICS 复杂规则单独验收。

## CAL-02 固定事项地点与备注（正式 P0）

- **实现**：本机手动事项可创建、逐次编辑及清空地点和备注；地点可在日/周视图查看，备注只在固定事项详情展开。字段不进入同步、ICS 导出或恢复清单；用户主动生成的本地数据库备份会包含这些字段。见 [77](77_P0_FIXED_EVENT_DETAILS.md)。
- **证据分层**：v5 迁移和备份、重开、逐次编辑、最长系列、同步与导出隔离有自动化测试；双平台实际窗口另验。删除恢复路径不在本轮范围内。

## CAL-02 手动固定事项误删恢复（正式 P0）

- **实现**：删除前明确单次／整组范围。最近 20 次手动删除可在「固定课程与 ICS 日历 → 最近删除」恢复或移除；恢复保留日期、课程分组、地点和备注，以新本机 ID 保存，不重新开启个人同步。已确认学习时段冲突、重复或容量不足时整批不写。见 [78](78_P0_FIXED_EVENT_RECOVERY.md)。
- **证据分层**：SQLite v6 → v7、备份及恢复、重启、整组原子性、同步隔离和 ICS 排除已有自动化覆盖。双平台 CI 和真实桌面 GUI 验收另记。

## FOC-07 按任务和结束情况查看专注统计（正式 P0）

- **实现**：专注前可选本机任务，近 7／30 天按任务和结束原因汇总；保留旧记录但不猜测原因，不更改任务或奖励。见 [79](79_P0_FOCUS_TASK_OUTCOMES.md)。
- **证据分层**：SQLite v11 → v12、备份版本、重开、重复保存、删除任务、同名任务和结束原因分类有自动化测试；双平台原生保护退出与窗口另行验收。

## CAL-07 手动固定事项提前提醒（正式 P0）

- **实现**：每次手动事项最多 3 个提前提醒，显示等待、到期、过期或不可用状态；通知中心可回到来源日，免打扰隐藏角标。见 [80](80_P0_FIXED_EVENT_REMINDERS.md)。
- **证据分层**：时间边界、隔离、SQLite v7 → v8 和备份自动验证；双平台窗口另验。应用关闭后的提醒、原生系统通知和权限诊断不在本轮范围。

## CAL-06 周视图移动已确认学习时间（正式 P0）

- **实现**：拖动或用按钮选择本周日期，确认后单块写入；可撤销上次移动，冲突与过时操作拒绝，不修改其他安排。见 [81](81_P0_WEEKLY_STUDY_BLOCK_MOVES.md)。
- **证据分层**：预览和 SQLite 单块事务、冲突与撤销有自动化验证；Windows/macOS 实际桌面操作待验。

## CAL-05 / CAL-03 本机子任务清单（正式 P0）

- **实现**：既有个人与 Canvas 任务可维护本机子任务，自动保存清单，Canvas 更新不覆盖，不改变父任务状态。见 [82](82_P0_LOCAL_TASK_SUBTASKS.md)。
- **证据分层**：真实 SQLite、备份恢复、旧库迁移和模拟 Canvas 边界有自动化测试；双平台真实窗口与真实 Canvas 账号独立验收。

## CAL-05 本机任务预计耗时（正式 P0）

- **实现**：已有个人或 Canvas 任务可设置与清除预计耗时；新离线规划候选优先采用任务估值，未设置时使用默认时长。不会重排既有记录，不同步或交给 AI。见 [83](83_P0_LOCAL_TASK_ESTIMATES.md)。
- **证据分层**：真实 SQLite、备份恢复、刷新保留、过时修改与规划避让有自动化覆盖。双平台真实窗口及真实账号另验；附件和完整状态流转不在本轮范围。

## CAL-05 本机任务附件（正式 P0）

- **实现**：已有个人与 Canvas 任务可添加附件副本、另存和移除；资料库备份包含副本，不参与同步、AI 或 Canvas 提交。见 [84](84_P0_LOCAL_TASK_ATTACHMENTS.md)。
- **证据分层**：真实 SQLite 迁移、备份恢复、按任务隔离、文件边界与 Canvas 刷新保留有自动化覆盖；系统文件选择器和真实账号另验。

## CAL-05 个人及 Canvas 任务状态（正式 P0）

- **实现**：任务可维护待办、进行中、已完成、延期、已取消；延期或取消时新规划跳过，不会更改截止日期或已确认学习时间。见 [85](85_P0_LOCAL_TASK_STATUS.md)。
- **证据分层**：状态边界、旧库升级、恢复、Canvas 与个人同步的兼容和旧候选拦截已有自动化验证。团队任务的专有流转、真实窗口与账号独立验收。

## CAL-05 / CAL-06 本机前置任务（正式 P0）

- **实现**：任务编辑器支持添加和移除前置任务；拒绝自依赖、重复和环。未就绪任务不安排新学习时间，保留已确认安排，删除前置任务不会静默解锁。见 [86](86_P0_LOCAL_TASK_DEPENDENCIES.md)。
- **证据分层**：自动化验证规划复核、真实 SQLite 迁移和恢复、隐私隔离；真实窗口和账号另验。

## CAL-04 审核邮件任务候选与同源去重（正式 P0）

- **实现**：规则候选确认前可编辑名称及截止日；规则和 AI 邮件共用同源确认，邮箱 UID 变更时有合法且匹配的 Message-ID 才做跨 UID 去重。见 [87](87_P0_REVIEW_MAIL_CANDIDATES.md)。
- **证据分层**：主进程校验、SQLite 事务、去重与重启有自动化验证；真实邮箱和原生窗口另验。固定日程候选及冲突处理不在本轮范围。

## CAL-04 邮件会议候选加入日历（正式 P0）

- **实现**：审核会议类邮件候选、手动确认真实日期和时间后写入；冲突或无授权不写入，同一候选不重复建任务或固定事件。见 [88](88_P0_MAIL_CALENDAR_CANDIDATES.md)。
- **证据分层**：固定事项库迁移、幂等、时间冲突与缓存边界自动化验证；真实窗口、真实邮箱、AI 推断会议时间另验。

## CAL-06 离线分段排程（正式 P0）

- **实现**：优先生成单段；无连续空档时，允许将整项任务拆到多个可用空档。总时长不缩水；同一任务分段一起确认，按批撤销。
- **证据分层**：SQLite 主进程验证连排优先、跨日拆分、不完整安排跳过、确认时冲突和截止日复核、批次撤销与段数上限，见 [89](89_P0_OFFLINE_SPLIT_PLANNING.md)。原生桌面与 AI 分段另验。

## CAL-06 AI 草稿分段（正式 P0）

- **实现**：明确批准每项总时长后，模型可建议同一任务多段；整项时长、截止日、授权任务和本机冲突校验通过后，才能作为候选草稿。确认与撤销复用离线分段流程。见 [90](90_P0_AI_SPLIT_PLANNING.md)。
- **证据分层**：模拟服务商与真实 SQLite 的自动化覆盖；未发出真实模型请求，未发送课表；原生窗口与真实账号独立验收。

## CAL-07 可选固定事项系统提醒状态（正式 P0）

- **实现**：默认关闭，只在本次运行尝试投递。显示平台支持及可观察的投递结果，不将未知状态当作授权，保留应用内提醒，见 [91](91_P0_DESKTOP_REMINDER_STATUS.md)。
- **证据分层**：模拟平台回调、SQLite 兜底及界面状态已自动化验证。Windows 安装版、macOS 签名与系统权限的交叉验收另做。

## CAL-03 / CAL-05 Canvas 官方截止时刻（正式 P0）

- **实现**：在任务与日历界面单独显示来源截止时刻；同日变更也刷新，保留用户个人日期，不为旧记录猜测时刻。见 [92](92_P0_CANVAS_DEADLINE_TIMESTAMPS.md)。
- **证据分层**：SQLite 导入、刷新、迁移、重启及设备本地时间格式自动化验证。真实账号和原生窗口另验。

## AI-04 到期知识复习项加入个人待办（正式 P0）

- **实现**：到期卡片可审核名称和个人日期，确认后加入普通待办，可参与学习规划。来源变化即拦截；关闭预览或取消不写入。见 [93](93_P0_REVIEW_TASK_CANDIDATES.md)。
- **证据分层**：SQLite 知识库、任务与规划端到端自动化；真实窗口和模型个性化安排独立验收。

## AI-02 长期目标拆分和里程碑（正式 P0）

- **实现**：用户明确输入目标、期限和每周可用时间，预览外发请求；收到的跨周里程碑可编辑和勾选，确认后写入普通待办，再独立安排日历时间。见 [94](94_P0_AI_GOAL_MILESTONES.md)。
- **证据分层**：授权、模型输出、部分应用及 SQLite 写入自动化验证；原生双平台和真实模型另验。

## AI-03 用户指定的休息时段（正式 P0）

- **实现**：离线和 AI 日／周规划支持显式每日休息，生成与确认均避开；按最新状态重新生成不动已确认日程。见 [95](95_P0_PLANNING_REST_WINDOW.md)。
- **证据分层**：SQLite、边界、模拟 AI 验证与预览覆盖；原生窗口和真实模型另验。

## CAL-05 / CAL-06 个人任务具体截止时刻（正式 P0）

- **实现**：可选本机时刻，日程、任务和通知显示；离线与 AI 同日安排及确认不会越过时刻。旧任务不猜测时刻，已确认安排不改。见 [96](96_P0_PERSONAL_DEADLINE_MINUTES.md)。
- **证据分层**：SQLite、规划、通知及同步隔离自动化；双平台原生窗口与真实服务商另验。


## CAL-03 / DASH-07 通知中心的 Canvas 官方截止

- 通知中心在当前授权的课程范围内，从本机上次同步缓存显示 Canvas 官方截止，按本机时间显示并按实际瞬间判断是否已过；不推断提交状态，也不向 Canvas 写入。
- 个人截止保持独立；同日且无个人时刻的日期提示不重复显示。Canvas 同日更新时间会替换旧提示，但不会重置单独的个人提示的已读标记。
- SQLite 刷新、时区与状态边界可在自动化中验收。真实 Canvas 账号、双平台通知中心窗口另验；此改动不增加系统弹窗。


## CAL-07 个人任务提前提醒（正式 P0）

- 具备具体截止时刻的个人任务可选择最多三档提前提醒，与任务编辑同批保存，仅留本机；不修改 Canvas，也不上云。
- 已到提醒时刻且任务尚未截止时在应用内通知中心显示；完成、延期或取消的任务不发提前提醒，删除截止时刻或更改日期而未重设规则会清除旧配置。
- 无具体时刻不猜测；时区跳时不存在的本机时刻不能保存提醒。此批不增加系统弹窗，也不把自动化通过当作双平台原生窗口证据。


## CAL-07 可选个人截止系统提醒（正式 P0）

- 通知中心另设个人任务系统提醒开关，与固定事项分别授权；两项都在重启后关闭。只为已设置提前提醒的活跃个人任务投递通用提示，不把任务名称、备注或标识交给系统。
- 免打扰暂停两个通道；退出、恢复运行或跳过提醒时间不会补发旧弹窗。应用内通知不依赖系统权限。
- 测试覆盖授权隔离、深夜时刻、免打扰与 SQLite 查询边界。真实 Windows/macOS 安装版显示与系统权限另验。


## INT-07 个人任务 CSV 可迁移往返（正式 P0）

- 导出个人任务名称、备注、截止日期／时刻、优先级和状态，不包含 Canvas、附件、子任务、提前提醒或云同步授权。同名目标文件不覆盖。
- 打开或粘贴固定表头的 UTF-8 CSV 预览，明确确认后才写入 SQLite；最多 200 条、1 MiB。格式或任一记录无效则整批不写入；重复记录不更新原状态。
- 自动化覆盖中英文、带引号／换行备注、午夜、状态、CSV 公式文本保护、重复导入和错误回滚。Windows/macOS 安装版文件对话框验收独立。


## INT-07 固定日历 ICS 的地点和备注往返（正式 P0）

- ICS 预览和导入保留标准 LOCATION、DESCRIPTION 纯文本，不读取替代链接或供应商 HTML。重复与跨日切片保留同一份事项详情，重复导入不改旧记录；新字段不上云。
- 导出默认仍只含标题与时间。只有明确勾选「包含地点和备注」后才写入这两个字段；不导出提醒、Canvas 或个人任务。
- 自动化覆盖文本转义、折行、跨日重复、导入后 SQLite 读取与默认隐私边界；原生窗口与外部日历兼容另验。
