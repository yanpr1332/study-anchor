# V0.2-02：个人小文件选择性跨设备同步（Beta）

> 2026-11-25 · Alpha 之后第二轮集中开发。代码及模拟测试通过不代表真实 Supabase RLS、双电脑和云端备份验收通过。只允许在你自己管理的隔离非生产 Supabase 项目测试。

## 本轮真正实现

1. 在「云端小组协作 → 个人文件」使用原生文件选择器一次选 1–5 个新文件。整批验证后只在本机暂存；任一文件无效、超限或暂存失败均不提交整批。替换已有云端版本仍限定选择一份。每个暂存项可独立放弃或另行确认上传，不支持整批跳过审核。仅接受 PDF、Markdown、TXT、HTML、TeX、LaTeX、CSV、JSON、ICS，按扩展名允许，不执行文件内容。每份最多 **1 MiB**，每个 Supabase Auth 账号最多 **20 份有效文件**。
2. 只有再次点击「确认上传」并在 Electron Main 的原生系统确认窗口明确同意后，才会把选中文件原始字节发送到当前测试项目。Renderer 直接伪造 IPC 也无法跳过此原生确认。不会扫描目录、监视文件修改、自动上传知识库、Canvas、邮箱或 AI 数据。
3. 本机 SQLite 保存独立账号的待上传版本、文件 SHA256、基线云端版本，私有 staging 目录保存快照字节。断网或重启后待上传副本保持原样，不会默认重发。原文件所在绝对路径不经 IPC、不传入 Renderer 或 Supabase。
4. 云端 PostgreSQL 新建私有 ate_personal_files 表与 ate_file_list / ate_file_get / ate_file_apply 三个 SECURITY DEFINER RPC。客户端只用 Publishable/Anon Key 加登录用户 JWT；SQL 从 auth.uid() 取得真实 owner ID，不授予任何桌面端直接的原始内容表权限。
5. 服务端使用逐文件事务锁 + version CAS + pgcrypto SHA256 复核，原子替换内容和版本；版本失配直接返回 conflict，不覆盖另一设备的新版本。成功返回 accepted，重复同字节同名返回 duplicate，便于不确定 HTTP 回执后的人工重试。失配时本机暂存不会删除。
6. 另一台电脑使用 **相同的 Auth 个人账号**登录测试项目，点击刷新，再明确选择一个文件「核验并下载」。验证云端元数据、版本、大小、SHA256；保存到独立下载目录，不覆盖已有但哈希不同的文件。
7. 丢弃本机暂存不会影响远端或原文件。单独通过 Main 原生系统对话框确认「删除云端内容」才提交 CAS 墓碑，数据库事务会将活跃内容 bytea 清成 NULL。其他设备刷新将看不到删除的文件，但已经下载的设备副本、数据库备份、旧 WAL/磁盘块不可能承诺彻底远程物理擦除。

## 文件面板：断网与版本冲突恢复

- 云端目录核对失败时，显示「云端数量未知」，仍显示可用的本机暂存；重新核对只读目录，不会触发上传。根据核对结果区分待上传、达到上限、云端版本冲突、远端记录缺失和已上传内容一致。
- 版本冲突时，可下载并核验指定的云端版本。确认核对后，可以将原暂存改用这一版本为基线（仅修改本机暂存元数据）；如果云端再次变化则拒绝更新。使用新基线上传仍需新的原生系统确认和服务器 CAS，不会覆盖后来提交的内容。
- 也可直接把冲突或对应云端记录已缺失的暂存保留为独立文件，使用新的文件 ID 和同一份校验过的内容。不会替换云端原记录，也不会自动上传；上传前仍受 20 份云端文件上限限制。
- 如果上一次上传的回执未送达，而云端已经存在同 ID、同文件名、同大小、同 SHA-256 的内容，「核对并结束暂存」会重新读目录确认对应版本，然后清理重复的本机暂存，不重发原文。核对失败仍保留暂存。
- 删除云端内容不会丢弃同一文件的本机待上传副本。上传／删除确认窗口打开后若账号或测试项目发生变化，须重新发起操作；上传确认还会核对暂存快照及基线未变化。

## PRD §10：在另一设备重新绑定已有本机副本

- 若本机已有同一文件，不必重复下载。选择云端版本下的「关联已有本机副本」，用原生选择器指定文件。App 重新读取当前账号及项目可访问的云端版本元数据，只在本机核验字节大小和 SHA-256；可用同内容不同文件名。
- 关联只存本机，按账号、项目和文件 ID 分开，不上传路径、不复制或覆盖原件。改名、移走、修改、权限失效或版本更新后，可重选匹配文件；失败保留既有关联。解除关联不会删除本机文件或云端记录。
- 「在文件管理器中定位」先复查云端版本和本机字节，再调用 [Electron 文件定位](https://www.electronjs.org/docs/latest/api/shell#shellshowiteminfolderfullpath)，由用户决定是否打开；应用本身不执行关联内容。离线时不使用未复核的远端记录。仍限现有小文件及类型，真实双设备验收另做。

## 必须明确告知用户的安全边界

**目前不是端到端加密。** 文件通过 HTTPS 发往用户选择的 Supabase 项目，项目管理员和云服务可能访问原始内容。切勿将真实个人隐私、机密或不获授权的课程资料放入公用项目。当前是小文件 Beta RPC 方案，不是无限容量 Storage；需在真实隔离项目评估 PostgreSQL 存储及使用费用。

新 SQLite 与 staging/下载区不属于现有五数据库备份，且不在退出登录时自动物理擦除。个人文件与团队共享任务互不相通；默认既不自动同步也不向任何团队成员分享。后续大文件、分块传输、端到端加密和自动磁盘文件监控属于独立方案，不能用本轮结果冒充完成。

## SQL 部署（项目管理员明确审批后）

旧 7 个迁移如果已经在全新隔离测试项目部署完毕，管理员审查第 8 个文件后，在 Supabase SQL Editor 中单独执行：

    supabase/migrations/20261125_ate_personal_file_sync.sql

新项目则先审核、顺序运行旧 7 个，再运行这个新文件。不要在生产数据库盲目重放旧 SQL，也不要通过 CI 自动部署。

首先在仓库根目录只读预检：

    npm run preflight:supabase
    node --test scripts/supabase-alpha-preflight.node.mjs

现在预检要求总共 **8 份** SQL，并拒绝意外未审查文件；这是启发式检查，不是 PostgreSQL 解析或真实授权证明。SQL Editor 的管理员角色可能绕过 RLS，必须另外用两个普通 Auth 用户 JWT 在隔离项目确认 A 无法读取、覆写和删除 B 的文件。

以下是结构只读查看语句：

~~~sql
select tablename,rowsecurity from pg_tables
where schemaname='public' and tablename='ate_personal_files';
select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and proname in ('ate_file_list','ate_file_get','ate_file_apply');
~~~

## 双设备操作验收

1. 两台电脑 checkout 相同提交，运行 npm ci 和 npm run dev，用两个不同的本机 userData 目录。在云端小组协作页配置同一隔离 Supabase 项目。**个人文件跨设备共享要求两端登录同一个 Auth 用户**；切换不同用户是隔离性负向测试，不是团队共享。
2. A 选择合成 intro.md，只暂存后立即检查云端没有记录；退出程序再启动并登录原账号，确认待上传快照仍存在。
3. A 单独确认上传；B 刷新远端文件列表，下载并核对内容、SHA256、版本。要区分自动断网恢复与手动文件下载：当前没有后台自动文件上传或下载。
4. A 与 B 同时以云端 v1 为基线，各自选择不同内容替换相同 fileId。B 先确认上传得到 v2；A 后确认应收到 conflict、保留本机待上传副本，不能覆盖 B。A 下载核对 v2 后更换基线，不应往云端传文件；在 A 确认上传前 B 若进一步写入 v3，A 应再次收到冲突。也可把 A 的暂存保留为独立文件，核对其 SHA-256 未变、文件 ID 已换。
5. 断开 B 网络、重新核对，确认云端数量显示未知且暂存未丢。恢复网络并核对后手动确认上传。模拟服务器已提交但客户端失去响应时，应可「核对并结束暂存」，不再提交云端写入。
6. 分别测试「丢弃本机暂存」和「删除云端内容」——前者不改变云端；后者需单独确认且只能以正确版本删除，其他设备刷新后记录消失，但旧下载副本仍在。
7. 切换不同登录用户，确认看不到上个用户的云端文件和本机待上传清单。生产部署前还必须独立审查系统权限和测试真实 Supabase Auth JWT 下的 RLS。

## 回归与交付

    npm run typecheck
    npx vitest run src/main/personal-file-sync.test.ts src/shared/personal-file-sync.test.ts
    npm run preflight:supabase
    npm test
    npm run build

自动化测试使用真实本地 Node SQLite 与模拟云 RPC，不对真实 Supabase 做任何修改。完整 Windows/macOS CI 通过后，仅能称代码候选；真实账号、安全隔离、安装包和双设备验收仍然 Blocked。

下一轮 V0.2-03 优先推进可打包的真正本地神经 Embedding 及质量评测。


## 单独的真实双账号 RLS 验收脚本（需要用户明确授权）

新增 scripts/file-sync-rls-acceptance.mjs，默认不能联网或写入；必须具备自己授权管理的**可销毁独立测试项目、已部署第八迁移以及 A/B 两个真实测试 Auth 账号**。它会只写入随机 UUID 对应的合成小文本，不读取、上传任何真实本机文档，也不会被 CI 调用。

先运行离线安全校验：

    npm run test:file-rls:offline

Windows PowerShell 示例（所有凭据只输入到可信本机，不放 GitHub 或聊天）：

~~~powershell
$env:ATE_FILE_URL = 'https://YOUR_PROJECT_REF.supabase.co'
$env:ATE_FILE_ANON_KEY = Read-Host 'Public publishable / legacy anon key'
foreach ($who in @('A','B')) {
  $email = Read-Host "Test Auth $who email"
  $secret = Read-Host "Test Auth $who password" -AsSecureString
  Set-Item ("Env:ATE_FILE_{0}_EMAIL" -f $who) -Value $email
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try {
    Set-Item ("Env:ATE_FILE_{0}_PASSWORD" -f $who) -Value (
      [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    )
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  }
}
# 明确确认是真实允许写入的可丢弃测试项目，才执行：
$env:ATE_FILE_CONFIRM_WRITES = 'CREATE_DISPOSABLE_PERSONAL_FILE_TEST'
npm run test:file-rls:live
# 测试结束清理当前终端临时变量：
Get-ChildItem Env: | Where-Object Name -like 'ATE_FILE_*' |
  ForEach-Object { Remove-Item ("Env:" + $_.Name) }
~~~

真实脚本逐项验证：
- A 登录后上传单个合成文件，同一账号读回一致；
- B 以独立 JWT 查询 A 文件的列表/内容应不可见，B 可创建**自己 owner 空间**中的同名 UUID 文件而不改动 A 内容；
- A/B 的内容交叉核对没有串号，过期 baseVersion 的编辑返回 conflict；
- A 删除自己的云端文件后不可再读，B 的文件未受影响；最后分别删除 B 的测试文件。

如果中途发生断网、SQL/RLS 错误或程序被杀，脚本**不会自动清理**可能已提交的合成文件，管理员必须核对后人工清理。请不要直接重复运行生产项目，也不要把 Token、JWT、邮箱密码和完整云端错误响应放入日志。RLS 由服务器真正执行，静态代码审核不能代替这个脚本；脚本成功也不能代替 Windows/macOS 真人 GUI 或项目生产安全审计。
