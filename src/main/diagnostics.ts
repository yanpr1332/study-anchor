import {REVIEW_MISTAKE_ERRORS} from "../shared/review-mistake-model";
import {AI_REVIEW_ERRORS} from "../shared/knowledge-ai-card";
import {REVIEW_CARD_CHANGED,REVIEW_CARD_EDIT_CHANGED,REVIEW_CHOICES_CONFLICT,REVIEW_CHOICES_INVALID} from "../shared/knowledge-model";
import {MAIL_CALENDAR_ERRORS} from "../shared/mail-calendar-candidate";
import {TASK_DEPENDENCY_ERRORS} from "../shared/task-dependency-model";
import {TASK_STATUS_CHANGED} from "../shared/local-model";
import {TASK_ATTACHMENT_ERRORS} from "../shared/task-attachment-model";
import { constants } from "node:fs";
import { lstat,open,rename,rm,writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { IPC_CHANNELS, type IpcChannel } from "../shared/ipc-channels";

/**
 * No Error objects, request arguments, stack traces, paths, URLs, credentials,
 * mailbox subjects or document contents are accepted by the log interface.
 */
export const DIAGNOSTIC_CODES = [
  "APP_START",
  "APP_READY",
  "SANDBOX_DISABLED",
  "STORAGE_OPEN_FAILED",
  "TEAM_HISTORY_CACHE_PURGE_FAILED",
  "AI_INIT_DEGRADED",
  "MAIL_INIT_DEGRADED",
  "CANVAS_SYNC_FAILED",
  "MAIL_SYNC_FAILED",
  "IPC_FAILED",
] as const;
export type DiagnosticCode=(typeof DIAGNOSTIC_CODES)[number];

const allowedCodes=new Set<string>(DIAGNOSTIC_CODES);
const allowedOperations=new Set<string>([
  ...Object.values(IPC_CHANNELS),
  "app","storage","canvas","mail","ai",
]);

export type DiagnosticEntry={
  time:string;
  level:"info"|"warning"|"error";
  code:DiagnosticCode;
  operation:string;
};

export const DIAGNOSTIC_FILE="study-anchor-diagnostics.jsonl";
export const MAX_DIAGNOSTIC_BYTES=128*1024;

function safeOperation(operation:unknown):string{
  // A hostile or accidental free-form string cannot be serialized as metadata.
  return typeof operation==="string"&&allowedOperations.has(operation)?
    operation:"app";
}
function severity(code:DiagnosticCode):DiagnosticEntry["level"]{
  return code==="APP_START"||code==="APP_READY"?"info":
    code==="SANDBOX_DISABLED"||code==="AI_INIT_DEGRADED"||
    code==="MAIL_INIT_DEGRADED"?"warning":"error";
}

/** Persist only a small, bounded, private on-device diagnostic event stream. */
export class DiagnosticLogger{
  private pending:Promise<void>=Promise.resolve();
  private readonly path:string;
  constructor(
    userDataDirectory:string,
    private readonly output:(line:string)=>void=(line)=>console.info(line),
    private readonly clock:()=>Date=()=>new Date(),
  ){
    this.path=join(userDataDirectory,DIAGNOSTIC_FILE);
  }
  record(code:DiagnosticCode,operation?:string):void{
    if(!allowedCodes.has(code))throw new Error("Unknown diagnostic event code");
    const line=JSON.stringify({
      time:this.clock().toISOString(),
      level:severity(code),
      code,
      operation:safeOperation(operation),
    } satisfies DiagnosticEntry)+"\n";
    // Console receives the same sanitized entry, never a raw exception.
    try{this.output(line.trimEnd());}catch{/* Diagnostics cannot break application work. */}
    this.pending=this.pending.then(async()=>{
      // Windows does not reliably truncate a descriptor opened in append mode.
      // Perform cap rollover through a closed-handle atomic file replacement.
      try{
        const previous=await lstat(this.path);
        if(!previous.isFile()||previous.isSymbolicLink())return;
      }catch(error){
        if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;
      }
      const flags=constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|
        (process.platform==="win32"?0:constants.O_NOFOLLOW);
      let rollover=false;
      const file=await open(this.path,flags,0o600);
      try{
        const stat=await file.stat();
        if(!stat.isFile())return;
        if(process.platform!=="win32")await file.chmod(0o600);
        rollover=stat.size+Buffer.byteLength(line,"utf8")>MAX_DIAGNOSTIC_BYTES;
        if(!rollover)await file.writeFile(line,"utf8");
      }finally{await file.close();}
      if(rollover){
        const temporary=this.path+"."+randomUUID()+".tmp";
        try{
          await writeFile(temporary,line,{flag:"wx",mode:0o600});
          await rename(temporary,this.path);
        }finally{
          await rm(temporary,{force:true}).catch(()=>{});
        }
      }
    }).catch(()=>{
      // Read-only directories or unsupported filesystem flags must never
      // prevent the actual operation from succeeding; no path is printed.
    });
  }
  async flush():Promise<void>{await this.pending;}
}

const genericMessages:Record<string,string>={
  app:"操作未完成，请重新尝试。",
  tasks:"任务操作失败，请检查数据或重新尝试。",
  calendar:"日历操作失败，请检查时间和日程冲突。",
  planning:"学习规划操作失败，请检查时间、任务状态和冲突。",
  knowledge:"知识库操作失败，请检查本地数据与权限。",
  canvas:"Canvas 操作失败，请检查连接、授权和网络。",
  mail:"邮箱操作失败，请检查邮箱连接、授权和网络。",
  ai:"AI 操作失败，请检查个人授权、预算或网络。",
  cloud:"团队服务操作失败，请检查连接和成员权限。",
  focus:"专注记录未能保存，请重试。",
  "google-calendar":"Google 日历操作失败，未改动本地任务或日程。",
  "notion-import":"Notion 导入未完成，本机数据未更改。",
  "outlook-calendar":"Outlook 日历操作失败，未改动本地任务或日程。",
  backup:"备份失败，请检查本机磁盘空间和权限。",
};

/** Never return arbitrary library/network Error.message to a renderer. */
export function publicIpcErrorMessage(channel:IpcChannel,error:unknown):string{
  const message=error instanceof Error?error.message:"";
  // Exact comparisons only: source messages with user content are NEVER copied.
  if(channel.startsWith("google-calendar:")&&new Set([
    "Google 日历连接暂不可用。","请先连接 Google 日历。","尚未配置 Google 桌面 OAuth 客户端。",
    "Google 日历授权已失效，请重新连接。","未授予 Google 日历读取权限。","本机系统加密不可用，不会保存 Google 日历资料。",
    "Google 日历授权超时，请重试。","无法打开系统浏览器。","无法启动本机日历授权回调。",
    "已有 Google 日历操作正在进行。","Google 日历请求受到限流，请稍后手动重试。",
    "Google 未允许读取日历。请检查 Calendar API 和应用授权。",
    "Google 未接受授权请求，请检查桌面 OAuth 客户端配置或重新授权。",
    "Google 日历没有返回所需的只读权限。","未获得 Google 日历的持续读取授权，请重新连接。",
    "无法读取 Google 日历，请检查网络后手动重试。","Google 日历分页超过本机同步上限，已保留旧快照。",
    "Google 日历超过本机同步上限，已保留旧快照。",
    "Google 日历未返回新的增量游标，已保留旧快照。",
    "无法解密 Google 日历快照，可以断开本机连接后重试。","无法读取加密的 Google 日历快照。",
  ]).has(message))return message;
  if(channel.startsWith("outlook-calendar:")&&new Set([
    "Outlook 日历连接暂不可用。","尚未配置 Outlook 桌面 OAuth 客户端。","请先连接 Outlook 日历。",
    "Outlook 日历授权已失效，请重新连接。","未授予 Outlook 日历读取权限。","无法启动本机日历授权回调。",
    "Outlook 日历授权超时，请重试。","无法打开系统浏览器。","无法连接 Microsoft 授权服务，请检查网络后重试。",
    "Microsoft 未接受 Outlook 日历授权，请检查配置或组织审批。",
    "Microsoft 拒绝读取 Outlook 日历，请核对权限或组织审批。",
    "Microsoft 没有返回所需的 Outlook 日历只读权限。","没有获得 Outlook 日历的持续只读授权。",
    "本机系统加密不可用，不会保存 Outlook 日历资料。","无法解密 Outlook 日历快照，可以断开本机连接后重试。",
    "无法读取 Outlook 日历，请检查网络后重试。","Outlook 日历受到限流，请稍后重试。",
    "Outlook 日历暂不可用，未覆盖旧快照。","Outlook 日程时间或时区无法安全转换，未覆盖旧快照。",
    "Outlook 日历超过本次读取上限，未覆盖旧快照。","Outlook 日历返回了不受信任的分页链接。",
  ]).has(message))return message;
  if(channel.startsWith("notion-import:")&&new Set([
    "Notion 导入暂不可用。","Notion 令牌无效或已撤销。","请输入 Notion 集成令牌。","请使用工作区内部集成令牌。",
    "请输入精确的 Notion 页面或数据源 ID。","本机系统加密不可用，不会保存 Notion 令牌。","无法读取本机 Notion 连接。",
    "Notion 未授予该来源读取权限，或该 ID 不存在。","Notion 读取受到限流，请稍后重试。",
    "无法连接 Notion，请检查网络后重试。","Notion 数据源字段缺失或类型已变化，请重新映射。",
    "Notion 来源超出单次读取上限，未保存任何内容。","Notion 页面没有可导入文本，或超过本机笔记长度限制。",
    "Notion 预览已失效，请重新读取。","Notion 内容或访问范围已变化，未写入本机。请重新预览。",
    "请选择 1–20 条已预览的 Notion 任务。","请先取消正在进行的 Notion 操作。",
  ]).has(message))return message;
  if(channel.startsWith("ai:project-folder-")&&new Set([
    "本机文件夹权限已撤销、过期或不属于此项目。","已授权的文件夹已变化，请重新选择。",
    "文件已变化或不在有效授权范围内，请重新选择文件夹。","请选择一个未归档的 AI 项目。",
    "请选择普通本机文件夹。","请选择普通本机文件夹，不能选择链接。",
    "请选择具体文件夹，不要选择驱动器或系统根目录。","文件夹项目过多，请选择更小的文件夹。",
    "文件夹中可预览的文件过多，请选择更小的文件夹。","已打开文件夹选择器。",
    "本机文件夹授权已达上限，请先撤销不用的授权。","此项目已有文件预览正在读取。","请在主窗口选择本机文件夹。",
  ]).has(message))return message;
  if(channel.startsWith("ai:project-folder-question-")&&new Set([
    "文件选段请求已撤销、过期或与当前项目不符。","文件选段已变化，未按旧预览发送，请重新选择。",
    "请选中一段文字、填写问题，并单独允许本次外发。","选段不在已预览的文本范围内。",
    "已有文件选段问答正在处理。","请在主窗口确认文件选段外发。",
    "选段已发送给服务商，但文件或权限随后变化，未返回答案。请核对用量。",
    "选段已发送，但服务商返回的格式或引用无效。请核对用量。",
  ]).has(message))return message;
  if(message==="Untrusted IPC sender")return "请求已被拒绝：调用来源未通过安全验证。";
  if(message==="SMTP send acknowledgement was lost; delivery status is uncertain. Check Sent Mail before sending again")
    return "邮件发送状态不确定：请先检查已发送邮件，避免重复发送。";
  if(message==="Canvas token is invalid or expired")
    return "Canvas 授权已失效，请重新连接个人账户。";
  if(message==="Canvas rate limit reached; try again later")
    return "Canvas 请求频率受限，请稍后重新同步。";
  if(message==="Canvas access denied. Check account permissions and rate limits")
    return "Canvas 拒绝访问，请检查课程权限。";
  if(channel==="app:quick-capture")
    return "没有确认保存。请核对输入、日程冲突或本机存储状态，到对应模块确认后再试。";
  if(channel==="app:search")
    return "搜索未完成。请输入不超过 120 字、12 个词的本机搜索内容后重试。";
  if(channel==="ai:project-context-create-task"){
    if(message==="This task candidate expired, already created a task, or belongs to another analysis")
      return "此候选已过期、已保存或不属于当前项目。请重新分析后审核。";
    if(message==="Finish reviewing the open task confirmation first")
      return "请先处理已经打开的任务确认窗口。";
    return "本机任务未创建。请核对标题、截止日期和来源授权后重试。";
  }
  if(channel==="mail:calendar-confirm"||channel==="mail:review-candidate"||channel==="mail:ai-apply"){
    const safe=Object.values(MAIL_CALENDAR_ERRORS).find(known=>known===message);
    if(safe)return safe;
  }
  if((channel==="knowledge:create-card"||channel==="knowledge:card-edit")&&
    [REVIEW_CARD_EDIT_CHANGED,REVIEW_CHOICES_CONFLICT,REVIEW_CHOICES_INVALID].includes(message))return message;
  if(channel.startsWith("knowledge:mistake")||channel.startsWith("ai:review-card-")){
    const known=[...Object.values(AI_REVIEW_ERRORS),...Object.values(REVIEW_MISTAKE_ERRORS),REVIEW_CHOICES_CONFLICT,REVIEW_CHOICES_INVALID]
      .find(value=>value===message);
    if(known)return known;
  }
  if(channel==="knowledge:review-card"&&message===REVIEW_CARD_CHANGED)return REVIEW_CARD_CHANGED;
  if(channel==="tasks:status"&&message===TASK_STATUS_CHANGED)return TASK_STATUS_CHANGED;
  if(channel.startsWith("tasks:dependency-")){
    return Object.values(TASK_DEPENDENCY_ERRORS).find(known=>known===message)??"未能维护前置任务，请重试。";
  }
  if(channel.startsWith("tasks:attachment-")){
    return Object.values(TASK_ATTACHMENT_ERRORS).find(known=>known===message)??
      "附件操作失败。请检查文件类型、大小、磁盘空间或访问权限。";
  }
  return genericMessages[channel.split(":")[0]]??genericMessages.app;
}

/** Thin IPC error boundary: generic UI errors + fixed-code private diagnostics. */
export async function protectIpc<T>(
  channel:IpcChannel,
  action:()=>T|Promise<T>,
  logger:Pick<DiagnosticLogger,"record">,
):Promise<T>{
  try{return await action();}
  catch(error){
    logger.record("IPC_FAILED",channel);
    throw new Error(publicIpcErrorMessage(channel,error));
  }
}
