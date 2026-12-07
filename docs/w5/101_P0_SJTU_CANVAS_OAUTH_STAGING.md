# PRD V1.0 P0：交大 Canvas OAuth 服务端准备

对应 INT-01。目前实现并验证了服务端授权与只读接口；**没有部署、没有启用 Electron OAuth，也没有读真实账号**。原个人 Token 路径仍是独立的开发验证，不能当作正式授权。

## 权限与凭据

- 仅使用交大官方 Canvas 实例 `https://oc.sjtu.edu.cn`，由浏览器进入官方授权页面，服务端向同一实例换取或刷新令牌。服务端请求不接受重定向。
- 请管理员启用 Developer Key 的 Enforce Scopes，仅授予以下三个权限；代码中的配置声明不等于管理员批准，也不是运行时探测校方配置。
  - `url:GET|/api/v1/courses`：列出当前用户可访问的课程。
  - `url:GET|/api/v1/courses/:course_id/assignments`：列出课程作业。
  - `url:GET|/api/v1/calendar_events`：列出当前用户可访问的日历事件。
- 换取令牌的响应已包含 Canvas 用户 ID。此方案不请求通用用户详情权限，也不保留响应中的姓名。刷新后必须仍为同一用户 ID。
- Developer Key 密钥、访问与刷新令牌只留在获准的服务器端；不放入 Electron、浏览器、日志、仓库或团队同步。撤销只针对应用令牌，不主动关闭 Canvas 网页会话。

## 主机上线前的交接

`server/canvas/sjtu-oauth.ts` 需要调用方明确提供已获批的配置与传输；不创建监听器，不自动发请求，不提供默认传输。单进程暂存的随机 state 与服务端会话绑定，五分钟有效，单次消费；重启会让用户重新发起授权。

上线前还需要：校方批准的 Developer Key、活动实例、精确 HTTPS 回调和宿主；宿主提供受保护的发起与回调、可信的 Cookie 会话与频率限制、服务端加密凭据库、独立账号绑定。多实例部署要改用共享的短期状态存储，并原子消费 state。回调不得把代码或状态留在访问日志、历史跳转或返回给桌面端；向桌面端仅提供经授权、最小化的业务数据。还需验证正式回调、真账号最小权限、分页、去重及令牌失效和撤权，记录真实验收证据。

参考：[交大 Canvas 官方入口说明](https://etc.sjtu.edu.cn/ccenter.html)、[Canvas Developer Keys](https://developerdocs.instructure.com/services/canvas/oauth2/file.developer_keys)、[OAuth 端点](https://developerdocs.instructure.com/services/canvas/oauth2/file.oauth_endpoints)、[课程](https://developerdocs.instructure.com/services/canvas/resources/courses)、[作业](https://developerdocs.instructure.com/services/canvas/resources/assignments)、[日历](https://developerdocs.instructure.com/services/canvas/resources/calendar_events)。

## 服务端只读接口

`server/canvas/sjtu-account.ts` 将授权绑定到已认证的 Study Anchor 账号及发起授权的浏览器会话，通过宿主提供的加密凭据库持久化 Canvas 授权。同一账号的操作在单进程内串行；读请求即将过期时刷新，或在首次收到 401 后刷新并重试一次。授权账号 ID 来自 Canvas 的换令牌响应，不需额外访问用户资料 API。课程、作业和日历只按原端点分页；返回经过筛选的业务数据。撤权成功才清除授权，撤权暂时失败时可重试。

`server/canvas/sjtu-http.ts` 提供可挂载的标准 Request → Response 接口，固定部署路径和 HTTPS 来源，不自带监听、认证或部署。浏览器同源表单 POST `/integrations/canvas/begin`，由宿主的认证浏览器会话完成 GET `/integrations/canvas/callback`；结果跳到没有查询参数的 `complete` 或 `incomplete` 页面（由宿主提供）。桌面主进程只访问该宿主的 `status`、`courses`、`assignments?courseId=…`、`events?courseId=…&start=…&end=…` 和 POST `disconnect`。宿主需验证桌面会话与浏览器会话属于同一应用账号，拒绝伪造用户标识，限制请求体大小和速率，不记录回调查询、凭据或授权标头。浏览器端需使用适合 OAuth 顶层 GET 回调的安全会话 Cookie。桌面不接收 Canvas 密钥、令牌或回调代码。

下一步接入 Electron 主进程、浏览器发起页面和本地同步；正式启用仍须学校批准、实际宿主和真实验收。假数据测试不代表真实授权已通过。分页约束基于 [Canvas 官方分页协议](https://developerdocs.instructure.com/services/canvas/basics/file.pagination)。
