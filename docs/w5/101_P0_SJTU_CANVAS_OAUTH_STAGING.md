# PRD V1.0 P0：交大 Canvas OAuth 服务端准备

对应 INT-01。目前实现了托管模式下的服务端授权、只读接口与 Electron 接入；**未部署，默认关闭，未读真实账号**。原个人 Token 路径仍是独立的开发验证，不能当作正式授权。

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

`server/canvas/sjtu-http.ts` 提供可挂载的标准 Request → Response 接口，固定部署路径和 HTTPS 来源，不自带监听、认证或部署。浏览器同源表单 POST `/integrations/canvas/begin`，由宿主的认证浏览器会话完成 GET `/integrations/canvas/callback`；结果跳到没有查询参数的 `complete` 或 `incomplete` 页面。桌面主进程只访问该宿主的 `status`、`courses`、`assignments?courseId=…`、`events?courseId=…&start=…&end=…` 和 POST `disconnect`。状态查询以外的桌面操作附带已验证的 `canvasUserId`，服务端用当前授权再次检查身份，不一致时不读数据也不撤销其他账号。宿主需验证桌面会话与浏览器会话属于同一应用账号，拒绝伪造用户标识，限制请求体大小和速率，不记录回调查询、凭据或授权标头。浏览器端需使用适合 OAuth 顶层 GET 回调的安全会话 Cookie。桌面不接收 Canvas 密钥、令牌或回调代码。

正式启用仍须学校批准、实际宿主和真实验收。假数据测试不代表真实授权已通过。分页约束基于 [Canvas 官方分页协议](https://developerdocs.instructure.com/services/canvas/basics/file.pagination)。

## Electron 托管模式

- 只有部署方同时给 Electron 主进程提供 `STUDY_ANCHOR_CANVAS_GATEWAY_ORIGIN`（精确的 HTTPS 来源，不带路径）和 `STUDY_ANCHOR_CANVAS_GATEWAY_BEARER`（宿主为当前账号签发且只限 Canvas 网关的短时凭据）才显示学校授权入口。**不要把 Canvas Token、Supabase JWT、校方 Developer Key 或普通团队令牌放在此处。** 构建不自带配置或凭据，环境变量中的凭据被读取后立即删除；不会传给网页、渲染进程、网址或同步数据。
- 桌面打开固定的 `/integrations/canvas/connect` 浏览器页面。宿主负责浏览器登录以及可信的浏览器/桌面账号映射。用户在浏览器确认，再回到桌面点“已授权，验证并同步”，读取该桌面凭据对应的账号和课程，通过后才开启当次应用会话的同步。重启要重新点验证；学校 OAuth 授权仍存在服务器，不需要每次重复授权。托管凭据的签发与续期由宿主负责，这不是通用客户端登录。
- 已连个人开发 Token 时先主动断开，两个来源不会混用；托管连接失败时也不会降级到个人 Token。断开先撤销当前授权才清除本机连接状态，不会删除本地任务或退出学校网页会话。
- 合成测试绑定真实的 HTTP 契约与本地同步，涵盖固定浏览器入口、课程身份、任务重复同步、跨账号变化、撤销及不可信数据拒收。真实浏览器、凭据宿主、校方审批以及 Windows/macOS 跨端验收仍待统一执行。

## 单实例宿主与加密凭据库

`server/canvas/sjtu-host.ts` 将账号服务、HTTP 接口和专用 SQLite 凭据库接在一起。仅允许宿主 HTTPS 同源下的精确 Canvas 回调路径，不创建监听器，不部署，也不自带登录或桌面凭据签发。部署时由获准的宿主提供受限数据库文件、密钥、真实账号认证与速率限制。

`server/canvas/sjtu-vault.ts` 使用独立密钥为本地账号建立不可直接枚举身份的索引，并用 AES-256-GCM 单独加密授权记录，校验账号和密钥版本绑定。数据库只保存盲索引、密钥版本与密文。用稳定的索引密钥，保留仍被旧记录引用的加密密钥；轮换后下一次写入使用新密钥。丢失索引密钥、缺少仍在用的旧密钥、密文损坏都不会当作“已断开”。与数据库备份分开保管密钥，限制数据库及日志访问。撤销成功后的删除不保证旧备份或 WAL 历史消失，宿主仍要执行自己的保留和删除制度。参考 [Node.js 加密文档](https://nodejs.org/docs/latest-v24.x/api/crypto.html) 和 [SQLite secure_delete 说明](https://sqlite.org/pragma.html#pragma_secure_delete)。

合成测试覆盖重开数据库、不同账号、认证失败、密文损坏、密钥轮换与撤销重试。真实授权、密钥管理、宿主账号登录和线上验收仍按发布清单执行。

## 短时浏览器与桌面凭据

`createSjtuManagedCanvasHost` 新增可直接挂载的会话签发和校验。部署方必须先用获准的登录系统验证用户，取得稳定、不含邮箱或姓名的 **应用账号 ID**，再在服务端分别调用 `issueBrowser` 和 `issueDesktop`。这两个方法不是 HTTP 接口。不得把表单中的账号、浏览器会话 ID 或桌面界面输入直接当成已验证的身份。

- 浏览器凭据 15 分钟有效，设置为同源 `__Host-`、`Secure`、`HttpOnly`、`SameSite=Lax` Cookie，为顶层 OAuth GET 回调保留原会话。它只能进入授权页面和回调，不读桌面数据 API。浏览器退出后撤销会话并清除 Cookie。
- 桌面专用 Bearer 30 分钟有效，只能调用同一 HTTPS 主机的 Canvas 数据接口，不能发起浏览器 OAuth。重新核实应用身份后可用 `rotateDesktop` 以事务替换同一账号尚有效的桌面凭据；到期后可重新签发。当前部署仍需经受控的启动流程把专用 Bearer 注入桌面；没有自动续期或通用登录界面。不要在 URL、浏览器或日志中传递该 Bearer。
- 会话仓库使用独立数据库文件和 32 字节随机密钥。持久化内容是带密钥的凭据摘要、应用账号 ID、通道和有效期，不保存原始 Cookie 或 Bearer。应用账号登出可按会话撤销，管理员可按账号撤销全部；撤销宿主会话不等于撤销 Canvas Developer Key 授权。恢复旧会话库后须更换索引密钥并重新签发，避免恢复仍未过期的旧会话。部署方仍负责应用身份登录、出口与代理日志控制、可靠限速和正规凭据交付。
- 合成端到端测试使用同一账号两种凭据走浏览器回调和实际桌面网关客户端，验证不混用、跨账号隔离、撤销和限速。未使用任何校方账号、密钥或部署实例。

## 托管桌面配对交付

只配置获准的 `STUDY_ANCHOR_CANVAS_GATEWAY_ORIGIN` 即可使用新版配对；已配置独立 Bearer 的发布环境仍走原受控注入方式。浏览器必须已通过宿主登录，由宿主签发浏览器会话。桌面显示五分钟有效的配对码，打开固定浏览器地址；用户看着手边设备输入配对码并点击确认。之后在桌面主动领取，只把短时 Bearer 交给原发起的主进程，不保存到磁盘或浏览器。没有未过期且已确认的配对就不能领取。随后还需完成学校 Canvas 授权（若尚未完成），验证后才会同步。桌面授权到期可重新配对，不自动降级或展宽权限。

配对码不在 URL 中；会话撤销或过期后未领取的批准失效。请求体、活动配对数量和频率受限，记录只留在单实例内存，代理仍需限速并且不得记录请求体或凭据。设计参考 [RFC 8628 的安全考虑](https://www.rfc-editor.org/rfc/rfc8628.html#section-5)，不是对外通用 OAuth Device Grant。宿主的正式主登录、生产证书、真实校方授权与真机验证仍待统一验收。
