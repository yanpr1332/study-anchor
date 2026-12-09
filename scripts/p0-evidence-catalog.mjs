// Each independently attested slot requires a separate sanitized record.
// Codes describe the source of evidence, not the capabilities of a connected account.
const scenarios = [
  ["E2E-01", "交大 Canvas 与课表授权", [
    ["canvas", "sjtu-canvas-live", "用批准的交大测试账号完成正式 OAuth，核对课程、作业、来源和同步状态"],
    ["timetable", "sjtu-jaccount-live", "用校方批准的最小权限读取授权用户课表并核对课程数据"],
  ]],
  ["E2E-02", "Canvas 截止时间变更", [
    ["assignment-update", "sjtu-canvas-live", "用测试课程变更作业截止，核对同步更新及个人备注和进度未丢失"],
  ]],
  ["E2E-03", "来信形成日历候选", [
    ["mail-calendar", "sjtu-mail-live", "使用合成会议邮件，核对候选可改、确认前无日历写入、确认后仅一条"],
  ]],
  ["E2E-04", "AI 草稿、人工审核和实发", [
    ["draft", "ai-provider-live", "批准一次模型外发选段；尝试拒绝，确认无调用；批准后结果只进入可编辑草稿"],
    ["delivery", "sjtu-mail-live", "经本人确认向测试地址发送，核对 To/Cc/Bcc、正文、附件 SHA-256 及实际收件和取消行为"],
  ]],
  ["E2E-05", "PDF 与录音知识工作流", [
    ["windows", "windows-device", "用可共享的 PDF 与课程风格合成录音验证转写、检索、构图、跨文档关系及原文定位"],
    ["macos", "macos-device", "复跑同一素材并记录模型/资源占用和原文定位"],
  ]],
  ["E2E-06", "复习闭环", [
    ["review", "desktop-device", "完成复习，重启后核对熟练度、下一次复习和日历"],
  ]],
  ["E2E-07", "三周复习规划", [
    ["plan", "desktop-device", "输入三周目标，核对阶段可解释、时间可调整、未确认不创建，批准后持久化"],
  ]],
  ["E2E-08", "应用限制的故障恢复", [
    ["windows", "windows-device", "实际验证黑/白名单限制、紧急退出、休眠、权限撤销和渲染崩溃后恢复；仅全屏不算 OS 封锁"],
    ["macos", "macos-device", "实际验证黑/白名单限制、冲突快捷键、撤权、睡眠和崩溃恢复；仅提醒不算限制"],
  ]],
  ["E2E-09", "积分和自定义奖励", [
    ["rewards", "desktop-device", "完成记录后重启并重复尝试兑换，核对账本、余额和防重复"],
  ]],
  ["E2E-10", "团队任务闭环", [
    ["team-workflow", "supabase-staging-live", "隔离测试环境用不同角色创建、认领、验收任务，并核对文件、消息及个人待办"],
  ]],
  ["E2E-11", "知识库按权限共享", [
    ["team-access", "supabase-staging-live", "同一合成文档验证授权成员访问、无权限及撤销成员拒绝"],
  ]],
  ["E2E-12", "项目文件夹隔离", [
    ["folder", "desktop-device", "以合成相邻目录核对出界拒绝、单次选段和撤权后拒绝"],
  ]],
  ["E2E-13", "Windows 离线到 Mac 同步", [
    ["conflict", "windows-macos-staging", "两台实际设备和隔离云环境，制造离线冲突，核对不静默覆盖、可解决及可恢复"],
  ]],
  ["E2E-14", "按文件选择云同步", [
    ["file-selection", "windows-macos-staging", "只选合成 PDF A，另一台可下载并核对哈希；未选录音 B 的对象/记录均不存在"],
  ]],
  ["E2E-15", "撤权及断网恢复", [
    ["offline-revoke", "desktop-device", "本地隔离资料下断网与撤权，核对清晰的降级提示、原资料完整并能重连"],
    ["cloud-revoke", "supabase-staging-live", "验证撤权后在途写入停止以及数据、权限和重连行为"],
  ]],
];

const dependencies=[
  ["CI", "候选提交的 CI（不是实机）", [
    ["windows", "windows-ci", "核对该候选提交上的 Windows 工作流检查及运行记录"],
    ["macos", "macos-ci", "核对该候选提交上的 macOS 工作流检查及运行记录"],
  ]],
  ["INT", "正式第三方接入", [
    ["google-calendar", "google-live", "真实测试账号完成授权、增量或回退、断开，核对只读范围"],
    ["outlook-calendar", "microsoft-live", "真实测试账号完成日历最小权限授权、读取及撤销"],
    ["notion", "notion-live", "仅授权指定只读来源，人工确认后导入并验证撤权"],
  ]],
  ["RELEASE", "发布前额外证据", [
    ["windows-install", "windows-device", "在干净实际设备验证候选安装包哈希、签名、启动和升级/恢复"],
    ["macos-install", "macos-device", "在干净实际设备验证候选安装包哈希、签名/公证、启动和升级/恢复"],
    ["ux", "windows-macos-ux", "双平台复核 W2 的 24 个场景，留存通过或缺口记录"],
    ["privacy", "independent-review", "审查隐私政策、数据保留、许可/课程录音边界、脱敏和无未解决发布阻断项"],
  ]],
];

export const P0_E2E_IDS=Object.freeze(scenarios.map(([id])=>id));
export const P0_SLOTS=Object.freeze([...scenarios,...dependencies].flatMap(([group,title,checks])=>
  checks.map(([key,kind,action])=>Object.freeze({id:`${group}/${key}`,group,title,kind,action}))));

const personalScenarios = [
  ["SELF-01", "个人任务与日历", "在隔离本机档案新建、编辑和完成任务，重启核对保留；导入合成 ICS/CSV，确认预览与去重"],
  ["SELF-02", "知识库和复习", "导入获准的本机示例，确认原文可寻、搜索有结果；复习后重启核对进度"],
  ["SELF-03", "本机专注与紧急退出", "核对计时、暂停、重启恢复和紧急退出；只验实际提供的本机模式，不把提醒当作系统级封锁"],
  ["SELF-04", "安装、升级和本机恢复", "在目标平台用隔离档案验证安装或启动候选包、备份恢复及升级；记录是否签名，不使用唯一真实档案"],
  ["SELF-05", "断网与外部操作边界", "不连接校园账号也能使用基础功能；断网后本地数据仍完整；未授权的同步、AI 外发和发送邮件不能发生"],
  ["SELF-06", "个人工作台与数据出口", "核对工作台显示真实本机状态；用隔离档案验证现有导出能力，不把导出当作云同步"],
];

export const FORMAL_EVIDENCE_PROFILE=Object.freeze({
  id:"formal", target:"PRD V1.0 P0", scenarioIds:P0_E2E_IDS, slots:P0_SLOTS, deferred:Object.freeze([]),
});

function personalProfile(platform,label){
  const slots=personalScenarios.map(([id,title,action])=>
    Object.freeze({id:`${id}/local`,group:id,title,kind:`${platform}-device`,action}));
  slots.push(Object.freeze({id:`CI/${platform}`,group:"CI",title:"候选提交的平台 CI",
    kind:`${platform}-ci`,action:`核对该候选提交上的 ${label} CI；不替代上面的实机项`}));
  return Object.freeze({
    id:`personal-${platform}`,target:`Study Anchor 个人桌面 (${label})`,
    scenarioIds:Object.freeze(personalScenarios.map(([id])=>id)),slots:Object.freeze(slots),
    deferred:Object.freeze([
      Object.freeze({id:"institutional-identity",status:"deferred",title:"校方统一授权和正式校园接入"}),
      Object.freeze({id:"broader-p0",status:"outside_personal_baseline",title:"跨平台正式发布、团队和外部连接验收仍按原 P0"}),
      Object.freeze({id:"large-originals",status:"decision_pending",title:"大文件原件是否纳入个人版，仍待定"}),
    ]),
  });
}

const profiles=Object.freeze({
  formal:FORMAL_EVIDENCE_PROFILE,
  "personal-windows":personalProfile("windows","Windows"),
  "personal-macos":personalProfile("macos","macOS"),
});

export function evidenceProfile(id){
  if(typeof id!=="string"||!Object.hasOwn(profiles,id))throw Error("未知验收口径。");
  return profiles[id];
}
