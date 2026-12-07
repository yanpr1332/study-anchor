import {parseMailTriage,type MailTriage} from "./mail-ai";
import {normalizeAddress,type MailRecord} from "./mail-model";

export type MailTriageSource=Pick<MailRecord,"account"|"uidValidity"|"uid"|"from"|"subject"|"date"|"messageId"|"receivedAt">;
export type MailTriageNote={revision:string;triage:MailTriage|null};
export type MailTriageMutation={source:MailTriageSource;revision:string|null;triage:MailTriage|null};

export function mailTriageSource(record:MailRecord):MailTriageSource{
  const {account,uidValidity,uid,from,subject,date,messageId,receivedAt}=record;
  return {account,uidValidity,uid,from,subject,date,messageId,receivedAt};
}
function exact(raw:unknown,keys:string[]):Record<string,unknown>{
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||
    Object.keys(raw).length!==keys.length||!keys.every(key=>Object.hasOwn(raw,key)))
    throw Error("无效的本机邮件整理请求。");
  return raw as Record<string,unknown>;
}
function string(raw:unknown,max:number):string{
  if(typeof raw!=="string"||raw.length>max)throw Error("无效的邮件头快照。");
  return raw;
}
function id(raw:unknown):number{
  if(typeof raw!=="number"||!Number.isSafeInteger(raw)||raw<1||raw>0xffffffff)
    throw Error("无效的邮件标识。");
  return raw;
}
export function parseMailTriageSource(raw:unknown):MailTriageSource{
  const r=exact(raw,["account","uidValidity","uid","from","subject","date","messageId","receivedAt"]);
  const account=normalizeAddress(r.account);
  if(account!==r.account)throw Error("邮箱账户已变化。");
  return {account,uidValidity:id(r.uidValidity),uid:id(r.uid),
    from:string(r.from,8192),subject:string(r.subject,8192),date:r.date===null?null:string(r.date,100),
    messageId:r.messageId===null?null:string(r.messageId,8192),receivedAt:string(r.receivedAt,100)};
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function parseMailTriageMutation(raw:unknown):MailTriageMutation{
  const r=exact(raw,["source","revision","triage"]);
  if(r.revision!==null&&(typeof r.revision!=="string"||!uuid.test(r.revision)))
    throw Error("整理版本无效，请重新打开。");
  if(r.revision===null&&r.triage===null)throw Error("只能删除已经保存的整理结果。");
  return {source:parseMailTriageSource(r.source),revision:r.revision,triage:r.triage===null?null:parseMailTriage(r.triage)};
}
