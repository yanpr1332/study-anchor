# W4-02 原型开发任务总表（Backlog）

> 本表是任务唯一索引。正式产品优先级仍以 PRD 为准。“Alpha 门槛”表示 2026-11-25 内部原型交付要求，不等于把其他正式 P0 降为 P1。初始状态均为“待开始”；只有代码/配置、测试结果和验收证据齐全后才能标记“已通过”。

## 2026-11-30：V0.2 正式开发轨道（Alpha 汇报之后）

- **V02-STABILITY-01（已实现，PR #68）**：Electron 二进制缺失在 dev 之前诊断，用户显式按锁定版本补装；Supabase Auth epoch 阻止旧登录/刷新/REST 结果污染新账号，刷新返回不同身份时失败关闭；Realtime 离线恢复与状态提示。见 [60](../w5/60_V02_01_ELECTRON_CLOUD_STABILITY.md)。
- **V02-SYNC-02（代码已实现，PR #69；真实云端验收仍阻塞）**：个人数据逐文件授权的跨设备同步、远端文件版本/占位、断网恢复、删除云端副本与停止同步的分离；不得自动上传任何 Canvas/邮件/知识原件。见 [61](../w5/61_V02_02_CONSENTED_FILE_SYNC.md)。
- **V02-KB-03（运行时诊断/安装已实现，PR #70；真实模型质量仍阻塞）**：本机 E5/BGE/ONNX CPU 运行时选择、只读诊断和用户主动安装；真实权重下的准确率、资源占用、全依赖 hash-lock/SBOM 与可安装包自包含仍未完成。见 [62](../w5/62_V02_03_NEURAL_RUNTIME.md)。
- **V02-AI-05（已实现，PR #72；真实 Provider/GUI 验收待做）**：AI 项目逐份授权本机知识库文档，使用严格受限的本地混合检索；回答引用绑定本机文档版本/页码，撤权/更新竞态失败关闭。见 [64](../w5/64_V02_05_AI_PROJECT_KNOWLEDGE.md)。
- **V02-AI-06（已实现，PR #73；真实 Canvas/邮箱验收待做）**：项目联合分析增加当前 Canvas 作业与邮件头来源，逐来源双重授权、独立 context.analyze 动作与一次性审批。见 [65](../w5/65_V02_06_AI_PROJECT_CONTEXT.md)。
- **V02-AI-07（已合并 PR #74；双平台 CI 已通过，人工验收待做）**：统一个人任务、Canvas、邮件头、独立授权的按需邮件正文与知识库检索；ACL v5 兼容 v1–v4，严格限制证据/输入预算，引用绑定本机来源版本。见 [66](../w5/66_V02_07_AI_PROJECT_UNIFIED_CONTEXT.md)。
- **V02-POLISH-01（单 PR）**：打通跨来源 AI 分析的人工任务确认，完善个人文件手动同步的恢复体验，降低本地知识检索的上手门槛。各项结果和真实环境待验项见 [验收矩阵](../w5/00_ACCEPTANCE_MATRIX.md#v02-polish-01-三条使用流程收尾)。不以这轮变更代替真实账号/设备或安装恢复验收。
## V0.2-02 个人文件选择性云同步（2026-11-25）

- 新增独立的个人小文件协议，而非扩展个人任务/日历 JSON 白名单。**文件不自动上传**：原生文件选择器→私有本机独立 staged bytes/SQLite→用户确认→owner-only Supabase bytea RPC→版本 CAS，客户端 SHA256 校验；远端按需下载与明确删除，离线/冲突保留本机待发送内容。 [61](../w5/61_V02_02_CONSENTED_FILE_SYNC.md)
- 限制：1 MiB/文件、20 有效文件/账户、允许的固定文档扩展名；无文件夹递归、无后台同步、无团队共享、无端到端加密或云端备份物理擦除保证。
- 新增第八个独立 SQL 必须由管理员审核并在授权隔离项目部署。真实两设备与跨账号 RLS、Windows/macOS GUI、系统备份和云端计费未验收，不把 mock/CI 当作通过。

## 2026-11-26：V0.2-03 可操作的本地神经运行时（单 PR）

- 新增可单独运行的 Python/ONNX CPU 依赖预检（Main-only IPC 与知识库 UI），同一个 Python 选择规则供推理与诊断复用：显式绝对路径 > 用户可选独立虚拟环境 > 系统 PATH。见 [62](../w5/62_V02_03_NEURAL_RUNTIME.md)。
- 用户可主动选择 Python 直接依赖固定版本在线 PyPI 安装或从经过审核的本机 wheelhouse 离线安装；程序启动、CI、模型导入绝不自动下载。推理拒绝未知 ONNX inputs，限制最多 4 CPU 线程和输出 batch/维度，并延续准确优先/模糊/语义混合检索与证据引用。
- **仍 Blocked**：真正 E5/BGE 权重下两平台 CPU/内存/时延、≥30 条中英文相关性评价、Python wheels 的全传递依赖 hash-lock/SBOM/签名与系统安装包自包含 runtime。不能把无模型 CI 当成真实神经运行验收。

## 2026-11-30：V0.2-05 AI 项目知识库来源与可核验引用（已实现，PR #72；真实验收待做）

- 将 AI 项目 source grants 从 task 扩展为 `task` / `knowledge-document`，项目数据库 schema v1→v3 与早期 v2→v3 事务迁移保留已有权限、动作和审计；新增默认关闭的 `knowledge.answer` 动作。
- 每次问答仅允许 1–5 份显式授权文档进入 Main-only scoped hybrid retrieval；精确、容错、语义检索都按文档 ID 限定，最多 6 个片段、每个最多 500 字符。
- Prompt 必须完整预览并二次确认。模型返回严格 JSON；引用 ID 必须来自本轮证据集，再由 Main 回填本机文档版本、页码和摘录。来源删除/更新、授权撤销、项目归档和响应期间的竞态均失败关闭。
- chat/mail/project-plan/project-knowledge 审批与取消 scope 隔离；请求被取消但服务商仍未结束时不释放唯一请求槽。
- **不包含** Canvas、邮箱、其他本地文件、团队 AI 项目、AI 自动写入、工具执行。真实 Provider、Windows/macOS GUI、重启持久化和撤权竞态仍需用户真机验收。

## 状态定义
- 待开始：尚未动工。
- 进行中：已有临时 Driver 并正在实施。
- 待验收：实现完成，等待独立复核。
- 已通过：符合验收标准且证据已归档。
- 阻塞：依赖、授权、设备或技术问题阻止继续。
- 不纳入本轮：仅用于明确不属于 11 月 25 日 Alpha 的工作；不得用于暗中降低正式 P0。

## 当前实现状态（基础盘点 2026-11-11；Alpha 增量更新至 2026-11-19）

> 本节回答「代码到底有没有」，与 WP 表中的「优先级」是两个维度。逐项证据、环境差异与未验证项见
> [W5 验收矩阵](../w5/00_ACCEPTANCE_MATRIX.md)。**没有任何一条可以标记为「已通过」——真机验收全部待做。**

| Task ID | 代码状态 | 验收状态 |
|---|---|---|
| APP-001 / APP-002 | 已完成（Electron 骨架、9 个导航入口、IPC 白名单） | 待真机 |
| APP-003 | 已完成（6 个 SQLite 库、WAL、user_version 迁移、迁移前快照） | 单测通过，待真机 |
| APP-004 | 主进程结构化诊断与安全 IPC 错误边界已实现；Renderer 内部错误分类待扩展 | 已提交测试，待 CI 和真机诊断验收 |
| APP-005 / APP-006 | 部分（safeStorage 凭据、明暗主题） | 待真机 |
| CAL-001 / CAL-003 / CAL-004 / CAL-005 | 已完成（任务 CRUD、ICS 导入导出、Canvas 任务映射与去重） | 单测通过，待真机 |
| CAL-002 | 月/周/日视图及统一日程已实现；新增学期汇总（[75](../w5/75_P0_SEMESTER_CALENDAR.md)）、手动课程规则（[76](../w5/76_P0_FIXED_RECURRENCE.md)）、本机地点与备注（[77](../w5/77_P0_FIXED_EVENT_DETAILS.md)）及手动事项误删恢复（[78](../w5/78_P0_FIXED_EVENT_RECOVERY.md)） | 本轮自动化通过；双平台 CI 和真实 GUI 待验证 |
| PRD CAL-05 / CAL-03 | 个人及已导入 Canvas 任务可维护本机子任务，Canvas 刷新不覆盖（[82](../w5/82_P0_LOCAL_TASK_SUBTASKS.md)） | 自动化验证；真实窗口和账号另验 |
| PRD CAL-05 | 已有个人与 Canvas 任务可设置本机预计耗时，供新离线规划候选使用（[83](../w5/83_P0_LOCAL_TASK_ESTIMATES.md)） | 自动化验证；真实窗口和账号另验 |
| PRD CAL-05 | 个人及已导入 Canvas 任务可添加、另存及移除本机附件（[84](../w5/84_P0_LOCAL_TASK_ATTACHMENTS.md)） | 自动化验证；真实文件选择器和账号另验 |
| PRD CAL-05 | 个人及 Canvas 任务五状态，延期/取消不进入新规划（[85](../w5/85_P0_LOCAL_TASK_STATUS.md)） | 自动化验证；真实窗口及账号另验 |
| PRD CAL-05 / CAL-06 | 个人及 Canvas 任务的本机前置条件，避免为未就绪任务安排新时间（[86](../w5/86_P0_LOCAL_TASK_DEPENDENCIES.md)） | 自动化验证；真实窗口与账号另验 |
| PRD CAL-04 | 规则邮件候选可确认前编辑，规则与 AI 同源邮件去重（[87](../w5/87_P0_REVIEW_MAIL_CANDIDATES.md)） | 自动化验证；真实窗口和邮箱另验 |
| PRD CAL-04 | 会议类规则邮件候选可核对并确认进入本机日历，检查已有日程冲突（[88](../w5/88_P0_MAIL_CALENDAR_CANDIDATES.md)） | 自动化验证；真实窗口与邮箱另验 |
| PRD CAL-06 | 已确认的学习时间可在周视图拖动换日、人工确认和撤销；见 [81](../w5/81_P0_WEEKLY_STUDY_BLOCK_MOVES.md) | 自动化验证；双平台窗口及拖拽待验 |
| PRD CAL-06 | 离线规则优先连续，必要时用多个空档凑足整项耗时；按任务确认、按批撤销（[89](../w5/89_P0_OFFLINE_SPLIT_PLANNING.md)） | 自动化验证；原生窗口与 AI 分段独立 |
| PRD CAL-06 / AI-01 | 接受有明确总时长的 AI 分段草稿，先过授权与本机校验再人工确认（[90](../w5/90_P0_AI_SPLIT_PLANNING.md)） | 模拟端点自动化；真实模型与原生窗口另验 |
| PRD CAL-07 | 新增手动固定事项多次提前提醒及本机状态（[80](../w5/80_P0_FIXED_EVENT_REMINDERS.md)）；现有冲突提示保留 | 自动化验证；双平台 GUI、原生通知与权限诊断尚未验收 |
| PRD CAL-07 | 固定事项可选系统提醒及实际投递状态，独立保留应用内提醒（[91](../w5/91_P0_DESKTOP_REMINDER_STATUS.md)） | 模拟系统交付验证；安装后原生系统通知另验 |
| CAN-001 / CAN-002 / CAN-004 / CAN-006 / CAN-007 | 已完成（开发者本机 Personal Token 模式） | 无真实 Token 验收 |
| PRD CAL-03 / CAL-05 | 本机单独保留及显示 Canvas 官方截止时刻（[92](../w5/92_P0_CANVAS_DEADLINE_TIMESTAMPS.md)），同日变化也刷新并保留个人日期 | 自动化验证；真实账号和原生窗口另验 |
| PRD CAL-05 / CAL-06 | 个人任务可选本机截止时刻，同日候选及确认校验这一约束（[96](../w5/96_P0_PERSONAL_DEADLINE_MINUTES.md)） | SQLite、规划与通知自动化；原生窗口和真实模型另验 |
| CAN-003 / CAN-008 | **未实现**（OAuth 多用户、Developer Key 申请） | 阻塞：外部审批 |
| MAIL-001 ~ MAIL-007 | 已完成（IMAP 邮件头只读、纯文本 SMTP、逐次确认） | 无真实邮箱验收 |
| MAIL-008 / MAIL-009 / MAIL-010 | 已有一次性确认/关键词规则；ALPHA-CLOSE-01 增加单次用户选定邮件头→真实 AI 请求两步确认→严格 JSON 候选→人工校对后事务性建任务（见 [52](../w5/52_ALPHA_CLOSE_01_MAIL_AI_REVIEW.md)） | 双平台 CI/真实邮箱与 API Key 待分别验收 |
| KB-001 / KB-002 / KB-003 / KB-004 / KB-005 | 已完成（PDF/MD/TXT、FTS5、节点、人工关系、只读图谱） | 单测通过，待真机 |
| KB-006 / KB-007 | 扩展开发：人工问答编辑、旧证据核对及历史、离线评分已落地；仍无 AI 自动生成 | 单测/CI 与真实 GUI 验收分别核查 |
| FOC-001 / FOC-002 | 已完成（计时、历史、积分账本） | 单测通过，待真机 |
| FOC-005 | 7/30 天本机专注趋势、IANA 时区日期归属、连续完成天数及历史 >500 条校验，见 [48](../w5/48_ALPHA_FOC_005_FOCUS_INSIGHTS.md) | 代码开发，双平台 CI 与真实 UI 分别验收 |
| FOC-006 | 自定义虚拟奖励、余额核算、幂等兑换与追溯（SQLite v11） | CI/真机独立验收，非真实自动兑换 |
| FOC-003 / FOC-004 | 代码新增显式前台黑/白名单提醒、全屏保护与独立紧急退出；未具备强制系统级程序/网站阻断 | 真实 Windows/macOS OS 权限、崩溃恢复与安全验证待做，见 [50](../w5/50_ALPHA_FOCUS_SAFETY_NEURAL_EMBEDDING.md) |
| FOC-007 | 本机任务关联、近 7/30 天任务与结束原因明细，见 [79](../w5/79_P0_FOCUS_TASK_OUTCOMES.md) | 自动化验证；双平台真实窗口另验 |
| AI-001 ~ AI-004 | 已完成（自带 Key、两阶段确认、用量上限、结构化规划审核） | 无真实 Key 验收 |
| PRD AI-04 | 到期卡片审核后去重加入普通待办，可由学习规划另行排程（[93](../w5/93_P0_REVIEW_TASK_CANDIDATES.md)） | SQLite 与规划自动化；原生窗口和真实模型另验 |
| PRD AI-02 / E2E-07 | 目标、期限及每周可用时间生成跨周里程碑，编辑和选择后写入普通待办（[94](../w5/94_P0_AI_GOAL_MILESTONES.md)） | 模拟服务商和 SQLite 自动化；原生窗口和真实模型另验 |
| PRD AI-03 | 生成与确认都避开显式每日休息；重新生成只更新候选，不覆盖已确认日程（[95](../w5/95_P0_PLANNING_REST_WINDOW.md)） | SQLite 和模拟 AI 自动化；原生窗口与真实模型另验 |
| TEAM-001 ~ TEAM-007 | 代码完成（Supabase Auth/Workspace/任务/消息/RLS） | 未在真实项目部署验收 |
| DASH-001 | 已具备本机任务/专注与八模块摘要状态；工作台布局另见 [53](../w5/53_ALPHA_CLOSE_02_EIGHT_MODULE_WORKBENCH.md) | 双平台代码 CI 和 GUI 验收独立执行 |
| DASH-002 ~ DASH-008 | ALPHA-CLOSE-02 增加组件显隐、上下排序、三套布局预设与本机持久化；DASH-05 已实现快速新建任务／日程／笔记（见 [69](../w5/69_P0_QUICK_CAPTURE.md)）；DASH-06 已实现本机跨模块全局搜索（见 [68](../w5/68_P0_GLOBAL_SEARCH.md)）；DASH-07 已实现应用内通知中心（见 [70](../w5/70_P0_NOTIFICATION_CENTER.md)）；DASH-08 已实现可选托盘／菜单栏快捷面板（见 [71](../w5/71_P0_DESKTOP_TRAY.md)）；DASH-02 补齐拖拽与卡片尺寸（见 [72](../w5/72_P0_WORKBENCH_LAYOUT.md)）；DASH-03 已实现本机配色、背景与持久化（见 [73](../w5/73_P0_WORKBENCH_APPEARANCE.md)）；DASH-04 补齐学习／工作／简洁预设、预览和重置（见 [74](../w5/74_P0_WORKBENCH_PRESETS.md)）；其余 P0 补项见正式 PRD | 布局和主题背景真机验收待做；未实现项持续纳入后续 P0 |
| QA-001 ~ QA-007、REL-001 ~ REL-003 | ALPHA-CLOSE-03 增加手动 Windows NSIS/macOS DMG+ZIP 构建、SHA-256 产物凭证、五库 SQLite v2 备份检查和独立新配置恢复（[54](../w5/54_ALPHA_CLOSE_03_INSTALLER_AND_RECOVERY.md)）；五人联机/实际安装及签名尚未完成 | 代码 CI 及真实安装、RLS、恢复需分别验收 |


## V0.1 五人内部 Alpha 收尾执行基线（2026-11-25）

用户确认按照 **4–7 轮大开发/集成** 推进八模块真实闭环、五账号 Supabase 联机、Canvas/交大邮箱真实接入和双平台安装验收。总控表：[51 V0.1 Alpha 收尾计划](../w5/51_V01_FIVE_PERSON_ALPHA_CLOSEOUT.md)；#60 邮件 AI、#61 工作台、#48 视觉整合已合并；本轮 ALPHA-CLOSE-03 进入内部安装和离线 SQLite 数据恢复（[54](../w5/54_ALPHA_CLOSE_03_INSTALLER_AND_RECOVERY.md)）。外部账号/审批/真机证据缺失不得以 CI 代替。

## Alpha 本地验收反馈（2026-11-19）

| Task ID | 实现与排期 | 状态 |
| --- | --- | --- |
| ALPHA-UX-001 | 日期选中提示、完成按钮、任务面板、专注时长、外观入口、课程编辑可发现性 | 独立 PR #26 已开发；Windows/macOS CI 已通过，待真机验收 |
| ALPHA-TIME-002 | 专注标题、真实时段、v5 迁移及日历联动见 PR #27；任务具体截止/计划时间、课程系列编辑后续开发 | 专注子范围已提交；CI/真机待确认 |
| ALPHA-TIME-003 | 手动任务时间块、逐段编辑与删除、规划库 v2 升级见 PR #28 | 代码已提交；待 CI 与 GUI 集中验收 |
| ALPHA-TIME-004 | 本机重复课程「仅本次/从本次起/整个系列」批量修改、冲突原子回滚，见 PR #29 | 已提交；待 CI 与 GUI 验收 |
| ALPHA-KB-003 | 本地 HTML/LaTeX 导入、Markdown/HTML/TeX 受限安全预览、离线容错检索见 PR #31；完整 TeX 与 AI 语义检索未实现 | PR 已合并，GUI 待验收 |
| ALPHA-KB-004 | 精确/容错混合结果、用户明确授权的 AI 单段原文解释，见 PR #32；全库 embedding/多文档语义检索未实现 | PR #32 已合并；仍待核对最新 CI 与 GUI 验收 |
| ALPHA-FOC-003/004 + KB-005D | 同一开发 PR：可逆全屏/前台程序提醒、主进程紧急释放 + 真正离线 E5/BGE ONNX CPU 推理适配器（需用户外部 Python 环境和自备权重），详见 [50](../w5/50_ALPHA_FOCUS_SAFETY_NEURAL_EMBEDDING.md) | CI、实际 OS 权限和真实模型质量分别验收，不等于强制阻断或运行时供应链完成 |
| ALPHA-FOC-006 | 本地可自定义虚拟奖励，已赚-历史消费余额、双窗口事务防双花、重复兑换幂等、奖励快照、SQLite v11 迁移前备份；详见 [49](../w5/49_ALPHA_FOC_006_VIRTUAL_REWARDS.md) | 自动测试、独立 Review 和真实 GUI/升级恢复分别验收；不负责现实奖励 |
| ALPHA-FOC-005 | Focus 近 7/30 天离线趋势、连续完成天数与真实 SQLite 全窗口聚合，不改变积分规则；详见 [48](../w5/48_ALPHA_FOC_005_FOCUS_INSIGHTS.md) | 自动验证需附最终 Windows/macOS CI；真机趋势面板待用户验收 |
| ALPHA-KB-007 | 本机资料最多 20 份批量导入、已导入来源只读变更检查与用户选择确认刷新；过期引用回流 KB-006；详见 [47](../w5/47_ALPHA_KB_007_SOURCE_LIFECYCLE.md) | 双平台 CI 与用户原生文件对话框验收分开记录；不等于后台目录监控或 ONNX/E5/BGE |
| ALPHA-KB-006 | 个人复习卡的人工问答修改、来源版本核对、旧证据历史；SQLite v6 带迁移前备份、过期证据拒绝评分；详见 [46](../w5/46_ALPHA_KB_006_CARD_REVIEW.md) | 一次 PR 集成 Main、Renderer、IPC 及测试；不等于自动 AI 生成、真实双平台 GUI 或迁移恢复演练已通过 |
| ALPHA-KB-005A/B/C | **后续**精确 + 模糊 + 本地向量语义检索：小型中英 embedding 模型 PoC → 离线增量索引 → 三路融合/跨平台验收；[可行性评估](../w5/26_ALPHA_KB_005_LOCAL_SEMANTIC_SEARCH_FEASIBILITY.md) | 005A PR #51 和 005B PR #52 已合并；当前 005C（[45](../w5/45_ALPHA_KB_005C_INDEX_COVERAGE_EVALUATION.md)）实现 SQLite v5 的词表外原文块可恢复跳过、覆盖率计数、离线人工标注集的本机分页创建/保存，以及实际标签质量/延迟评测。**真正 E5/BGE/ONNX 神经推理与真实多语言基准仍未交付，下一阶段单独验收运行时和模型安全** |
| ALPHA-SYNC-001/002/003 | **近期优先**：协议/RLS → 个人任务/手动日历增量同步 MVP → 团队 Realtime/多账号联机；见 [27](../w5/27_ALPHA_SYNC_FIRST_IMPLEMENTATION_PLAN.md)、[28](../w5/28_ALPHA_SYNC_001_PROTOCOL_AND_RLS.md)、[29](../w5/29_ALPHA_SYNC_002_LOCAL_OUTBOX.md)、[30](../w5/30_ALPHA_SYNC_002_SERVER_PROTOCOL.md)、[31](../w5/31_ALPHA_SYNC_002C_OWNER_SCOPED_OUTBOX.md)、[32](../w5/32_ALPHA_SYNC_002D_PUSH_PULL.md)、[33](../w5/33_ALPHA_SYNC_002E_CONFLICT_RESOLUTION.md)、[34](../w5/34_ALPHA_SYNC_002E_LEGACY_REVIEW.md) | **001、002A PR #35、002B PR #36、002C PR #37、002D PR #38、002E 冲突裁决 PR #39 已合并；002E 续篇 PR #40 已合并；002F 第一部分 PR #41 已合并；002F 续篇 PR #42 已合并；002G PR #43 已合并；002H PR #44 已合并；003A PR #45 与 003B PR #46 已合并；003C PR #49 已合并；当前 003D（[42](../w5/42_ALPHA_SYNC_003D_LOCAL_HISTORY_PRIVACY.md)）开发团队历史 SQLite v3 OS 加密、旧版明文记录/恢复暂存事务升级、切换账号和退出时清理、用户二次确认本机缓存清理；同时保留旧版加密前备份审查要求。此前 003C 实现 Owner 显式历史检查点与受控裁剪、服务端明确的过期 Cursor、SQLite v2 原子快照暂存/续传和成员复核；三阶段迁移均需隔离项目人工审查，真实五账号/两平台 RLS、敏感缓存加密、安全擦除、自动保留策略仍未完成** |
| ALPHA-TEAM-004 | 自愿加入的小组积分排名、隐私及反刷分 | 未开发 |
| ALPHA-APP-005 | libpng 警告来源、安装/备份恢复/安全验收 | 待排查 |

完整用户反馈、边界条件和后续验收标准：[Alpha 反馈路线图](../w5/19_ALPHA_UX_FEEDBACK_ROADMAP.md)。不得将未完成项写成已修复。

## 2026-11-19：下一阶段唯一开发队列（不修改原 PRD P0）

| 顺序 | Task ID | 本轮交付/不得误报 | 验收依赖 |
| --- | --- | --- | --- |
| 1 | ALPHA-SYNC-001 | 数据权威和同步协议边界、RLS/五账号独立测试验收脚本；不自动创建云端资源 | W4-004、W4-005、TEAM-001～003；真实测试项目和授权 |
| 2 | ALPHA-SYNC-002 | 个人任务/手动日历的本地 Outbox、幂等、游标、断网重连和冲突；不称为六库同步 | 001、安全迁移/备份、显式同步授权 |
| 3 | ALPHA-SYNC-003 | 团队消息/任务增量补拉与 Realtime、多账号撤权测试；不以轮询代替真实联机 | 001、W4-006、TEAM-004～007 |
| 4 | ALPHA-KB-005A/B/C | 本地 embedding PoC → 可选向量索引 → 三路合流；默认离线 | 同步核心门槛稳定，模型许可与本机性能验证 |

**高风险原计划验收并行但不重复开开发 PR**：Canvas/交大邮箱合法真实接入、Windows/macOS GUI、安装包、RLS 及备份恢复继续跟踪。2026-11-25 的内部 Alpha 目标不是完整跨设备数据同步的强制完工期限；外部资源未就绪则记 Blocked/未验证。单 PR 串行规则与详细验收门槛见 [27](../w5/27_ALPHA_SYNC_FIRST_IMPLEMENTATION_PLAN.md)。

## WP-00 技术验证与外部准备

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| W4-001 | Alpha 门槛 | 锁定 Node、包管理器、Electron、React/TS 兼容版本并记录安装步骤 | 无 | 新环境按文档可复现安装；版本和 lockfile 策略明确 |
| W4-002 | Alpha 门槛 | Windows 最小 Electron 启动 Spike | W4-001 | Windows 测试设备启动窗口；记录 OS、架构、日志 |
| W4-003 | Alpha 门槛 | macOS 最小 Electron 启动 Spike | W4-001 | Mac 测试设备启动窗口；记录 macOS 版本与芯片 |
| W4-004 | Alpha 门槛 | Supabase 最小验证：五个独立账号 | 无 | 五人独立登录并加入同一测试 Workspace |
| W4-005 | Alpha 门槛 | Supabase RLS 与成员隔离验证 | W4-004 | 非成员无法读取/写入 Workspace 数据；提供正反向测试 |
| W4-006 | Alpha 门槛 | Supabase Realtime 任务/消息验证 | W4-004、W4-005 | A 创建/更新任务或消息，另一账号收到更新；断网重连可核对状态 |
| W4-007 | 最高优先级并行 | 联系老师/Canvas 管理员，申请 Developer Key 和只读所需 Scope | 无 | 申请对象、日期、申请材料、回复/审批状态有记录；不得上传 Secret 到仓库 |
| W4-008 | Alpha 门槛 | 开发者本人 Canvas Token 本地验证 | 开发者本人合法账户、实例地址 | 仅本机安全存储 Token，成功读取真实课程或作业；记录脱敏响应/截图 |
| W4-009 | Alpha 门槛 | Canvas OAuth 技术设计与 Redirect URI/Scope 核对 | W4-007 | 与学校 Canvas 管理员确认授权方式、Developer Key、Scope、回调和 Token 生命周期 |
| W4-010 | Alpha 门槛 | 交大邮箱 IMAP 认证 Spike | 测试邮箱及服务商允许的凭据 | 使用配置的 IMAP 主机/端口/加密方式真实登录并读取测试邮件 |
| W4-011 | Alpha 门槛 | 交大邮箱 SMTP 认证与测试发送 Spike | 测试邮箱及服务商允许的凭据 | 用户确认后向指定测试邮箱真实发送并在收件端核验 |
| W4-012 | Alpha 门槛 | Windows Credential Manager / macOS Keychain 存取 Spike | W4-002、W4-003 | Token/邮箱凭据写入、读取、删除；普通日志/数据库中无明文 |
| W4-013 | Alpha 门槛 | AI Provider 最小调用和成本/限额验证 | 用户授权的测试 Key | 真实模型调用成功；Key 不进仓库/日志；费用告知和错误处理可用 |

## WP-01 桌面应用与本地底座

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| APP-001 | Alpha 门槛 | Electron + React + TypeScript 桌面应用骨架 | W4-001～003 | Windows/macOS 均可启动；主/Preload/Renderer 边界符合 W3 安全约束 |
| APP-002 | Alpha 门槛 | 八大模块导航与路由骨架 | APP-001 | 八个模块入口可访问，不出现死链接 |
| APP-003 | Alpha 门槛 | SQLite 数据层与迁移机制 | APP-001 | 本地任务/设置可保存；重启后仍存在；迁移失败不破坏原数据 |
| APP-004 | Alpha 门槛 | 统一日志、错误提示和敏感字段脱敏 | APP-001 | 连接错误可诊断；Token、密码、邮件正文和 API Key 不进入普通日志 |
| APP-005 | Alpha 门槛 | 系统凭据存储适配层 | W4-012 | Windows/macOS 均可安全存取凭据；断开连接可删除/失效 |
| APP-006 | Alpha 门槛 | 基础设置、主题与用户偏好 | APP-001 | 浅色/深色切换并持久化；不影响系统安全设置 |

## WP-02 云端工作空间与团队协作（M4）

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| TEAM-001 | Alpha 门槛 | 云端 Auth 接入 | W4-004～006 | 五个独立账号可登录/退出；会话不共享 |
| TEAM-002 | Alpha 门槛 | Workspace 与成员模型 | TEAM-001 | 五人可加入同一 Workspace；成员身份可识别 |
| TEAM-003 | Alpha 门槛 | 服务端 RLS/角色权限 | TEAM-002 | 非成员无法读取/修改团队数据；不能只靠 UI 隐藏 |
| TEAM-004 | Alpha 门槛 | 团队任务创建/编辑/指派/状态更新 | TEAM-003、APP-002 | 一名成员创建，另一名更新，第三个账号看到一致状态 |
| TEAM-005 | Alpha 门槛 | 团队消息最小实时功能 | TEAM-003 | 不同设备发送/接收消息；显示发送状态 |
| TEAM-006 | Alpha 门槛 | 成员退出/撤权/错误状态 | TEAM-003 | 移除成员后服务端拒绝其新请求；界面提示权限变化 |
| TEAM-007 | Alpha 门槛 | 网络断开与重连后的状态核对 | TEAM-004、TEAM-005 | 不静默丢失/重复；重连后能显示冲突或最终状态 |

## WP-03 日历与任务（M1）

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| CAL-001 | Alpha 门槛 | 个人任务 CRUD、优先级、截止日期、状态 | APP-003 | 新建/编辑/完成/删除及重启持久化通过 |
| CAL-002 | Alpha 门槛 | 日历和任务列表视图 | CAL-001、APP-002 | 日期、时区、截止日期展示正确 |
| CAL-003 | Alpha 门槛 | ICS 导入/导出 | CAL-002 | 导入事件可见；导出文件能由其他日历客户端读取 |
| CAL-004 | Alpha 门槛 | 外部任务映射与来源信息 | CAN-004 | Canvas 作业能生成带 provider/account/externalId/sourceUrl 的任务 |
| CAL-005 | Alpha 门槛 | 去重、远端更新与个人字段保护 | CAL-004 | 重复同步不重复创建；远端变更不覆盖用户备注和完成状态 |

## WP-04 Canvas 连接器（M6）

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| CAN-001 | Alpha 门槛 | 用户配置 Canvas 实例 URL 与 HTTPS 校验 | APP-005 | 能配置学校 Canvas 域名；拒绝危险/非预期 URL |
| CAN-002 | Alpha 门槛 | Personal Token Provider，仅供开发者本人本地验证 | W4-008、CAN-001 | Token 仅保存在开发者本机系统凭据存储，不进入团队云端/Git/AI |
| CAN-003 | Alpha 目标/外部依赖 | OAuth Provider 与授权回调 | W4-007、W4-009、CAN-001 | Developer Key 获批后，成员各自授权；Token 刷新/撤权状态可追踪 |
| CAN-004 | Alpha 门槛 | 读取课程、作业、截止时间 | CAN-002；OAuth 可用后用 CAN-003 | 真实 API 返回课程/作业；处理分页、错误和时区 |
| CAN-005 | Alpha 目标 | 读取授权范围内 Canvas 日历事件 | CAN-002/003 | 真实事件可读取，来源与时区保留 |
| CAN-006 | Alpha 门槛 | 增量同步、去重、更新处理 | CAN-004 | 同一外部对象不重复；变更可识别；删除/失效有明确状态 |
| CAN-007 | Alpha 门槛 | 断开连接与撤权处理 | CAN-002/003 | 撤权后停止请求并清理/失效本地 Token 句柄 |
| CAN-008 | 正式 P0 | 管理员/学校 OAuth 发布和多用户政策核验 | W4-007 | 有可追溯学校授权/Developer Key 结果；个人 Token 不作为多用户方案 |

## WP-05 邮件中心与邮件连接器（M7）

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| MAIL-001 | Alpha 门槛 | IMAP/SMTP 账户配置界面 | APP-005 | 可配置主机、端口、加密、用户名和认证方式；支持交大邮箱配置 |
| MAIL-002 | Alpha 门槛 | IMAP 真实连接、收件箱分页/增量读取 | W4-010、MAIL-001 | 真实测试账户读取邮件；断网/认证错误有明确状态 |
| MAIL-003 | Alpha 门槛 | 邮件列表、正文和附件元数据显示 | MAIL-002 | 真实邮件头/正文正确展示；附件不自动执行或上传 |
| MAIL-004 | Alpha 门槛 | 草稿新建、编辑、保存 | APP-003 | 草稿重启后仍在；未发送状态清楚 |
| MAIL-005 | Alpha 门槛 | 回复/回复全部草稿 | MAIL-003、MAIL-004 | 线程和收件人正确；不自动发送 |
| MAIL-006 | Alpha 门槛 | 发送前完整快照确认 | MAIL-005 | From/To/Cc/Bcc/主题/正文/附件/回复对象展示；内容变化后需重新确认 |
| MAIL-007 | Alpha 门槛 | SMTP 真实发送 | W4-011、MAIL-006 | 用户逐次确认后向测试邮箱发送；接收端核验成功 |
| MAIL-008 | Alpha 门槛 | unknown 发送状态处理 | MAIL-007 | 超时不自动重发；先核验远端结果并向用户说明 |
| MAIL-009 | Alpha 门槛 | AI 邮件事项提取 | AI-001、MAIL-003 | 用户授权后生成带邮件来源的任务/会议候选，不直接写正式任务 |
| MAIL-010 | Alpha 门槛 | 候选事项确认并写入 M1 | MAIL-009、CAL-001 | 用户可编辑/接受/忽略；未确认不写入 |
| MAIL-011 | Alpha 门槛 | 邮件数据范围和撤销 | MAIL-002、AI-001 | 邮件默认不进入团队空间；AI 读取和云端外传分开授权 |

## WP-06 知识库与自动复习（M2）

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| KB-001 | Alpha 门槛 | PDF/Markdown/TXT 导入 | APP-003 | 各导入至少一个真实测试文件并记录来源 |
| KB-002 | Alpha 门槛 | 文本提取和本地索引 | KB-001 | 可按关键词检索并定位来源文档 |
| KB-003 | Alpha 门槛 | 知识节点与文档来源 | KB-002 | 节点可创建/编辑并追溯源文件 |
| KB-004 | Alpha 门槛 | 跨文档关系及证据 | KB-003 | 两份以上文档间可建立关系；关系有来源片段或人工确认记录 |
| KB-005 | Alpha 门槛 | 知识图谱可视化 | KB-003、KB-004 | 节点/关系可查看；待核验 AI 边与已确认边区分 |
| KB-006 | Alpha 门槛 | 闪卡生成和编辑 | KB-002、AI-001 | 可从选定知识内容生成并由用户修改 |
| KB-007 | Alpha 门槛 | 复习记录和下一次复习调度 | KB-006 | 完成一次复习后根据用户评价生成下一次日期；重启后保留 |

## WP-07 专注、AI 与工作台（M3/M5/M8）

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| FOC-001 | Alpha 门槛 | 专注计时器 | CAL-001 | 开始/暂停/完成流程正确 |
| FOC-002 | Alpha 门槛 | 专注历史与积分账本 | FOC-001 | 完成一次专注只记一次积分；数据持久化 |
| AI-001 | Alpha 门槛 | AI Provider 配置与安全调用 | W4-013 | 真实模型响应；Key 不进入 Git、普通 DB、日志或其他用户数据 |
| AI-002 | Alpha 门槛 | AI 对话界面 | AI-001、APP-002 | 用户可以发问并收到模型响应 |
| AI-003 | Alpha 门槛 | 结构化任务/日程候选生成 | AI-002、CAL-001 | 输出可解析候选，保留理由/来源 |
| AI-004 | Alpha 门槛 | 上下文授权与确认写入 | AI-003 | 未授权文件不读取；未确认不写入 M1 |
| DASH-001 | Alpha 门槛 | 工作台组件和基础主题 | CAL-001、KB-007、FOC-002、TEAM-004 | 今日任务/复习/专注/团队摘要可显示；邮件中心仍独立 |

## WP-08 集成、跨平台与交付

| ID | 优先级 | 任务与范围 | 依赖 | 验收标准/证据 |
|---|---|---|---|---|
| QA-001 | Alpha 门槛 | Windows 构建和核心 E2E | 各核心任务 | Windows 测试机完成启动、任务、知识、AI、Canvas、邮件、团队流程 |
| QA-002 | Alpha 门槛 | macOS 构建和核心 E2E | 各核心任务 | Mac 测试机完成相同核心流程；记录 OS/芯片 |
| QA-003 | Alpha 门槛 | 五人互联网协作验收 | TEAM-001～007 | 五个独立账号跨设备完成共享任务和消息 |
| QA-004 | Alpha 门槛 | Canvas 真实接入验收 | CAN-002/004；OAuth 目标见 CAN-003 | 至少一组真实课程/作业数据；OAuth 状态单独记录 |
| QA-005 | Alpha 门槛 | 交大邮箱真实收发验收 | MAIL-002～008 | 真实收件与用户确认后的测试邮件发送证据 |
| QA-006 | Alpha 门槛 | 本地持久化与重启恢复 | APP-003、CAL/KB/FOC | 关闭重启后个人数据保留 |
| QA-007 | Alpha 门槛 | 安全与权限回归 | 全部 | Token/Key 不泄露、RLS 有效、邮件逐次确认、AI 权限有效 |
| REL-001 | Alpha 门槛 | Windows 内部测试包与说明 | QA-001 | 团队成员可按说明安装/启动；无需应用商店发布 |
| REL-002 | Alpha 门槛 | macOS 内部测试包与说明 | QA-002 | 团队成员可按说明安装/启动；说明签名/公证限制 |
| REL-003 | Alpha 门槛 | 11 月 25 日演示脚本与已知问题清单 | QA-001～007 | 每项演示对应真实环境、测试账号和验收证据 |

## 2026-11-25 V0.1 集中开发增量登记

- **MAIL-005/006/008 加强（当前 PR #64）**：校级邮箱逐封授权正文、回复草稿、OS 加密草稿跨重启恢复、单次 SMTP 二次确认，见 [56](../w5/56_ALPHA_CLOSE_05_06_MAIL_AI_CARDS.md)。代码待 CI/GUI，真实交大邮箱收发仍 Blocked/未验证。
- **KB-006/007 + AI-004（当前 PR #64）**：从单个用户选定本机原文请求个人 AI 模型产生严格引用的候选复习卡，手工修改并复核版本后才写入 SQLite；无真实自选 Key API 证据，见 [56](../w5/56_ALPHA_CLOSE_05_06_MAIL_AI_CARDS.md)。
- **QA-003/004/005/007 与 REL-001/002**：仍须合法五账号、独立 Supabase 测试项目、学校 Canvas/交大邮箱账号、真实 OS 安装和 Keychain/DPAPI；独立 Review + 真机/外部服务的证据必须齐全才能标「已通过」。

## ALPHA-CLOSE-07 集中开发记录（2026-11-25）

- **TEAM-006 / QA-003/007：** 新增仅 owner 可撤销普通成员、任务指派解除、全部旧邀请码失效，并扩展五账号旧 JWT/旧邀请码真实 RLS 测试脚本；SQL 需人工在隔离项目部署，真实五人/跨设备/撤权仍 Blocked。[57](../w5/57_ALPHA_CLOSE_07_TEAM_CANVAS_RELEASE.md)
- **CAN-002 / CAN-007：** 新 Token 同时验证课程读取和当前账号；遇 401 暂停重复请求、用户主动重新授权、保留本机任务并防旧请求竞态；OAuth 仍需学校审批，真实 Token 未验收。[57](../w5/57_ALPHA_CLOSE_07_TEAM_CANVAS_RELEASE.md)
- **REL-001/002：** 新增下载后 EXE/DMG/ZIP、哈希与独立 Git SHA 的只读复检和篡改测试；与数字签名、真实安装及 GUI/数据恢复验收有严格区别。[57](../w5/57_ALPHA_CLOSE_07_TEAM_CANVAS_RELEASE.md)

## ALPHA-RC-01（2026-11-25）集成冻结补充

- **QA-001/002/006/007 + CAL/KB/FOC/AI/MAIL/CAN/TEAM/DASH：** 增加八模块本地真实 SQLite/受控服务综合回归（合成课程/邮件/团队数据，人工批准语义，五库备份 SHA/quick_check/隔离恢复、重启读取、敏感库排除）；待最新 Windows/macOS CI，外部真实账号仍按 W5 [58](../w5/58_ALPHA_RC_01_INTEGRATION_RELEASE_GATE.md) 验收。
- **REL-001/002/003 + QA-003/004/005：** 新增 20 项 Alpha 手工验收的不可自动勾选证据门禁。全部 20 项默认 Blocked、Blocker/Critical 未核查且 Windows/macOS CI 未填写；只有独立 Review 后的真实证据才可作为发布判断。严禁以 CI 或 Mock 覆盖真实联机和系统安装门槛。
- **状态**：代码已提交不代表已实测。Windows/macOS GUI、隔离云端五账号、真实 Canvas、IMAP/SMTP 和个人付费 AI 请求均尚未提供真实验收，仍待用户授权。

## 任务领取与冲突控制
- 本表不把任务永久分配给具体成员。团队按当周时间、能力和兴趣动态认领。
- 每项进入“进行中”的任务必须记录一名临时 Driver、一名 Reviewer、关联 Issue/PR、负责文件/目录、依赖和验收人；这不是永久岗位。
- 同一时间，同一高冲突文件/目录只允许一个 Driver 修改。需要并行时先拆分接口或文件边界。
- 公共合同、数据库 Schema、权限模型、连接器核心接口的改动必须先提交设计说明并经相关模块复核。
- 任何任务都不得直接修改另一模块的数据库表；通过模块 Port/事件契约协作。
- 具体执行状态、负责人和证据链接应在 GitHub Issue/PR 中维护；本文件只保留任务定义和唯一 ID。


## 2026-11-26：V0.2-04 本机 AI 项目与细粒度授权（单 PR）

- 新增独立本机 AI 项目 SQLite：项目创建/重命名/归档；个人任务来源级本地读取与模型端点发送双许可；1/7/30 天或手动撤销；planning.propose 单独动作许可；默认拒绝 task/calendar/mail/file/tool 高影响动作；审计仅保留元数据且每项目最多 500 条。
- AI 规划从 Renderer 直发通用 Prompt 改为 Main AIPlanningCoordinator 项目授权路径：先授权再读任务，预览后、AI Key 异步解析后和网络请求前复核授权，模型响应后再复核来源/动作/任务版本，只有通过现有 PlanningStore 验证才生成待审查草稿；不自动写入日历/任务。审批令牌与取消操作分 chat/mail/project-plan scope，避免通用 AI confirm/cancel IPC 绕过专用协调器；取消中的服务商请求结束前继续占用请求槽；只允许 source=null 的个人任务进入项目上下文。详见 [63](../w5/63_V02_04_AI_PROJECT_PERMISSIONS.md)。
- **仍 Blocked/未覆盖**：知识库、邮件、Canvas、本地文件 ACL 的统一接入；团队/云端 AI 项目与 RLS；Agent/外部工具执行器；真实 Windows/macOS UI、重启和撤权竞态验收；真实第三方 API 费用和数据处理验收。CI 不代表以上验收完成。


## V0.2-06 项目跨来源联合分析（V02-06）

逐条授权当前账号的本机 Canvas 作业与邮件头，结合选定个人任务，独立 context.analyze 许可和一次性审批，受限摘要与本机引用校验；ACL v4 事务迁移与预迁移备份。只读建议，不读取邮件正文/附件、不自动创建任务、不自动发信。Windows/macOS CI 已通过；真实 Canvas/邮箱/Provider 与 GUI 验收仍待用户完成。详见 [65](../w5/65_V02_06_AI_PROJECT_CONTEXT.md)。


## V0.2-07（单 PR）：AI 项目统一上下文与独立邮件正文许可

- 将个人任务、Canvas 作业、邮件头、按需 IMAP 纯文本正文和本机知识库片段接入同一项目联合分析路径；邮件正文必须单独授权，不能从 mail-header grant 推导。
- 每轮限制 6 个来源/证据、2 封正文、3 份知识文档；知识片段绑定 revision/page/ordinal；完整 Prompt 审核；输入预算估算；来源变化/撤权/连接切换时审批失效。
- ACL schema v5 兼容 v1–v4 并在迁移前备份。只读建议；项目历史、结构化任务候选与显式任务写入仍作为后续独立切片，不在本 PR 越权实现。
- **人工验收未完成**：真实 IMAP/Provider、费用、Windows/macOS GUI、迁移恢复和正文隐私检查必须由用户在隔离环境完成。详细范围：[66](../w5/66_V02_07_AI_PROJECT_UNIFIED_CONTEXT.md)。

## DASH-08 桌面快捷面板（正式 P0）

侧栏提供今日个人待办计数及四个操作入口；可选系统托盘、菜单栏和全局快捷键。双平台真机验收待执行，见[测试步骤](../w5/71_P0_DESKTOP_TRAY.md)。

- **KB-09（正式 P0 复习日期控制）**：知识库今日和未来卡片可单独改期；到期卡可跳至次日。沿用 UTC 日界，不代用户评分或修改待办。见 [97](../w5/97_P0_REVIEW_DATE_OVERRIDE.md)。

- **KB-05（正式 P0 人工关系编辑）**：可编辑图谱中既有的人工关系类型和说明；不自动合并关系或更新原文证据。见 [98](../w5/98_P0_GRAPH_RELATION_EDIT.md)。

- **KB-05（正式 P0 人工节点合并）**：证据与关联边先预览再合并，保留来源、原文件、复习卡；不自动解决重复或自连。见 [99](../w5/99_P0_GRAPH_NODE_MERGE.md)。

- **KB-06（正式 P0 跨资料关联建议）**：在已有本机图谱节点间按同名或共同词组提出候选，经审核和修正后才能写入；不调用模型。见 [100](../w5/100_P0_CROSS_DOCUMENT_LINK_SUGGESTIONS.md)。

- **KB-05（正式 P0 AI 概念草稿）**：单段原文授权与独立人工保存，精确引文、版本、来源标记可追溯。AI 关系草稿需另行验收。见 [101](../w5/101_P0_AI_GRAPH_DRAFT.md)。

- **KB-05（正式 P0 AI 关系草稿）**：明确选择双节点和确认外发，校验两侧原文并人工核对后才写入；保留 AI 来源标记。见 [102](../w5/102_P0_AI_GRAPH_RELATION_DRAFT.md)。

- **COL-06（正式 P0 共享任务认领）**：按当前账号认领未分配且未完成的共享任务；原子条件更新和权限检查，无新云端迁移。真实多账号验收另做。见 [103](../w5/103_P0_TEAM_TASK_CLAIM.md)。

- **COL-08（正式 P0 小组进度与截止日历）**：当前小组已加载的共享任务可按周浏览、按本人筛选并查看完成计数；不会读取个人日历。团队里程碑、可用时间与个人联动仍待独立处理，详见 [104](../w5/104_P0_TEAM_DEADLINE_CALENDAR.md)。

- **COL-07（正式 P0 验收）**：可选小组所有者单人验收；执行者提交成果，所有者有意见地通过或退回，服务端控制权限和版本，留存过程。部署、真机及个人看板引用另验，见 [105](../w5/105_P0_TEAM_TASK_ACCEPTANCE.md)。

- **COL-06/07/08（本人共享任务引用）**：工作台预览本人负责的真实小组任务，含截止和验收状态，可返回原小组，不复制本地任务。见 [106](../w5/106_P0_MY_SHARED_TASK_REFERENCES.md)。

- **COL-06（正式 P0 任务评论）**：单任务评论可发布、按页读取及同编号重试，和群聊分开。已加入成员才可使用；迁移与真机仍待单独验收。见 [107](../w5/107_P0_SHARED_TASK_COMMENTS.md)。

- **COL-06（正式 P0 共享子任务）**：小组任务可新增、勾选和移除子任务、查看分项进度；主任务审批独立。见 [108](../w5/108_P0_SHARED_TASK_CHECKLIST.md)。

- **COL-08（正式 P0 团队里程碑）**：团队按周共享里程碑和完成进度，所有者维护；不读取或写入私人日历。见 [109](../w5/109_P0_TEAM_MILESTONES.md)。
