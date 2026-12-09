# PRD V1.0 P0 正式验收：清单与证据

这是对 [PRD 第 11 节](../PRD.md#11-首版-p0-跨模块端到端验收)的可执行索引，覆盖 E2E-01 至 15；另列候选提交的 CI、P0 第三方账号、双平台安装包、W2 体验和隐私审查。它不替代 [V0.1 Alpha 验收](58_ALPHA_RC_01_INTEGRATION_RELEASE_GATE.md)，也不能用 Alpha 历史记录替代当前 PRD 候选版本。

> 当前优先做[桌面个人版验收](../PERSONAL_DESKTOP_ACCEPTANCE.md)。此页保留完整正式 P0，不用个人版证据跳过正式校方授权。

## 先跑可并行的三组

1. **校内授权**：交大 Canvas 的正式 OAuth Developer Key 与 jAccount 课表是两项独立授权。前者向 [校方 Canvas 团队](https://etc.sjtu.edu.cn/opennews817.html)确认只读试点与回调，后者请交大教职工通过[校内接口流程](https://net.sjtu.edu.cn/info/1227/3007.htm)确认本人课表最小权限。无校方审批不得使用别人的个人 Token、非官方页面或模拟结果冒充。校邮从经批准的测试账户只读同步开始，实发需本人批准，使用合成正文/附件、测试收件地址。
2. **双平台**：实际 Windows 与 macOS 安装候选包、复跑专注故障恢复、离线跨机冲突及按文件同步。现有专注全屏/提醒不是 OS 级拦截，E2E-08 不因这些模拟测试变绿。模型、课程音频和本地资源的真实验证只用获准的合成或可共享素材。
3. **隔离第三方**：使用测试数据、独立角色与有权账号，验证 Supabase 测试环境、Google/Outlook 日历和 Notion。仅有文档、个人开发授权、一次 HTTP 响应或 CI 均不是正式第三方授权验收。开始实测前确认账号和允许操作范围，不使用线上生产项目。

## 记录方法

```text
node scripts/p0-readiness.mjs init /本机验收目录/p0.json <40位候选提交SHA>
node scripts/p0-readiness.mjs check /本机验收目录/p0.json <同一个SHA> /本机验收目录/脱敏证据
```

在清单中逐项填入 `blocked`、`fail` 或经人工观察后的 `pass`。初始化不会标记任何通过。阻塞原因代码：`not_run`、`needs_school_approval`、`needs_test_account`、`needs_device`、`implementation_missing`、`evidence_missing`；失败原因：`expected_behavior_not_observed`、`regression`、`permission_failure`。工具输出所有未解决检查和具体下一步。

通过记录必须保留清单规定的 `kind`，另填 `commit`（完整候选 SHA）、`reviewer`（匿名短代号）、`observedAt`（UTC ISO，含毫秒）、`artifact`（本机脱敏证据目录中的简短文件名）与 `sha256`（文件小写 SHA-256）。一个检查用一个独立记录。如果两个场景观察了同一次会话，给各自写一份独立记录，说明验证步骤与观察结果，而不是复制粘贴同一证据。切换候选提交后不得直接搬用既有记录。

记录放在仓库外。本工具不连接 GitHub 或第三方、不更新服务器、不发布安装包；仅在本机校验 JSON 字段及证据文件哈希，不读取其内容作判断。请勿保存或上传密码、授权码、token、原始收件箱、双平台账号信息或真实课程资料。证据完整仍需人核查记录是否真实、结论是否适用、是否存在新阻断项；`readyForHumanReview` **不是**批准上线。

## 此轮结果

这是验收工具与依赖清单，不是验收实测报告。校方授权、真机、真实账号及正式签名/公证均没有在这轮被标记通过。
