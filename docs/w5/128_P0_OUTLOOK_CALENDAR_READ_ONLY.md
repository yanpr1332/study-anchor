# P0 INT-05：Outlook 主日历只读接入

「连接器」新增 Outlook 日历，可主动授权、同步、取消及断开。「日历与任务」中按选中日期展示，以独立只读列表与 Google 日历、本机任务、协作和 AI 隔离。不接入 Outlook 邮件，不修改 Microsoft 数据。

## 使用非生产应用配置

1. 在 Microsoft Entra 注册 **移动和桌面应用程序**的公共客户端，选择适用的个人/工作或学校账号范围。登记 `http://localhost/outlook/callback`，保留同一路径；程序在启动授权时分配环回端口。参见 [OAuth 授权码流程](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)及[环回重定向规则](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url)。
2. 只配置 Microsoft Graph 委托权限 `Calendars.ReadBasic`，不选应用权限、不需要客户端密钥。通过启动 Study Anchor 的环境设置 `STUDY_ANCHOR_OUTLOOK_CLIENT_ID`；`STUDY_ANCHOR_OUTLOOK_TENANT` 可选 `common`（默认）、`organizations`、`consumers`，或经批准的租户 UUID。不把凭据或日历内容放进仓库、日志、聊天或构建配置。
3. 进入「连接器」选择 Outlook，使用系统浏览器授权。组织拒绝时检查账号范围、公共客户端和组织同意要求，不转用权限更宽的方式。使用结束时可清除本机副本；服务端授权可在 Microsoft 账户或组织管理入口另行撤销。

## 范围与边界

- 使用 [Microsoft Graph v1.0 calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0)，手动完整读取约过去 30 天与未来 90 天的默认日历，只请求标题、时间、取消状态和日期转换所需字段。接受固定 Graph 站点的同一只读主日历分页路径；不传令牌给其他站点或接受重定向。
- 日程和刷新令牌均加密留在本机独立快照；翻页全部成功才替换，失败不显示半份结果。断开仅清除 Outlook 本机副本；不影响 Google、本地事项或云上日程。
- 全天事项保留其原来的日期区间；支持 IANA 和常用 Windows 时区映射。无法安全转换的时区会提示并保留旧快照，不猜日期。
- 此轮没有启用 [calendarView delta](https://learn.microsoft.com/en-us/graph/api/event-delta?view=graph-rest-1.0)；保持最小权限与显式字段投影。微软真实个人/组织账号、审批及双平台安装版验收仍独立进行。

## 验证

自动化使用本机环回及合成 Microsoft 响应：PKCE、状态校验、范围限制、分页来源、全天跨时区、组织拒绝、分页失败回滚、快照隔离与断开。真实验收请用已获许可的测试账号与合成事件，分别走个人和组织授权；若组织拒绝，须按失败而非模拟成功记录。
