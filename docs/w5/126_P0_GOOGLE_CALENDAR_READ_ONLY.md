# P0 INT-04：Google 主日历只读接入

这轮提供用户主动授权、手动读取、加密本机快照以及按天查看。连接入口位于「连接器」，本地「日历与任务」只单独显示选中日期的 Google 日程，不会修改固定事项、同步到团队、发给 AI，或自动占用规划时间。

## 配置和使用

1. 使用自己的 **非生产** Google Cloud 项目，启用 Calendar API，配置 OAuth 同意屏幕和测试账号，创建 **Desktop app** 类型客户端。以 [Google 桌面 OAuth 文档](https://developers.google.com/identity/protocols/oauth2/native-app) 为准。
2. 通过启动 Study Anchor 的环境配置 `STUDY_ANCHOR_GOOGLE_CLIENT_ID`；如果桌面客户端配置文件提供 secret，将其放在 `STUDY_ANCHOR_GOOGLE_CLIENT_SECRET`。不要把客户端配置、授权码或令牌放入 Git、日志、聊天、打包配置。配置改变需要重新启动应用。
3. 打开「连接器」→「Google 日历（只读）」→「在浏览器中授权并读取」。应用只在明确操作时通过系统浏览器向 Google 请求 [主日历所需的只读事件权限](https://developers.google.com/workspace/calendar/api/auth)，回调绑定本机环回地址、使用随机 state 与 PKCE。连接后去「日历与任务」选择日期查看，或回到连接器手动同步。
4. 如需停止，可点击「断开连接并清除本机副本」；这会清除本机令牌与派生快照，不修改 Google 服务或用户的本机事项。也可在 Google 账号的第三方访问管理页撤销服务端授权。应用在下一次手动请求发现失效授权才会清除缓存，不会后台探测。

## 此轮范围

- 只读取用户授权账号的主日历与最近 30 天、未来 90 天的事件。保留标题、开始/结束及全天语义；不请求访客、说明、地点、附件或邮件。
- 原子替换经过完整分页的快照，不展示一半结果。网络失败、部分页面失败、限流或超量时保留上一份成功快照。换 OAuth 客户端或确认授权失效后，不显示旧连接数据。
- 令牌与日程快照使用本机系统保护的加密存储；系统安全加密不可用时拒绝连接。该快照不进个人或团队同步，不进入内建备份。此版本不把 Google 事件写入本机日历数据库或 Google 服务。
- **INT-04 尚未完整验收**：这轮是有界完整刷新，不是 [Google sync token 增量同步](https://developers.google.com/workspace/calendar/api/guides/sync)。后续需要处理增量游标、历史/周期范围与全量回退。共享/次级日历、真实 Google 账号授权和安装版双平台验收也不在此轮。

## 验收

自动化使用真实本机环回监听和合成 Google 响应，测试错误 state、取消、权限范围、分页、全天排他结束日期、断开、密钥隔离与失败回滚。真机时，用授权的非敏感测试账号各走一次 OAuth → 读取 → 变更 Google 日程 → 手动刷新 → 断开，核对日程仍存在于 Google、本机数据未改动。自动化不请求真实 Google 账号。
