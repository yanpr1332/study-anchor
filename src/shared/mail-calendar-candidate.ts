import {validateFixedSlot,validateFixedTitle,type BusySlot} from "./fixed-calendar-model";
import {normalizeAddress} from "./mail-model";

export const MAIL_CALENDAR_ERRORS={
  unavailable:"此邮件候选已失效，请返回收件箱重新审核。",
  decided:"此候选已处理，请先返回收件箱核对。",
  fixed:"这个时段与现有固定日程冲突。未写入，请换一个时间。",
  study:"这个时段与已确认的学习时间冲突。未写入，请换一个时间。",
} as const;

export interface MailCalendarDraft extends BusySlot {title:string;}
export interface MailCalendarRequest {
  uid:number;uidValidity:number;account:string;receivedAt:string;draft:MailCalendarDraft;
}
export interface MailCalendarAcceptance {eventId:string;created:boolean;}

function exact(raw:unknown,keys:string):Record<string,unknown>{
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).sort().join(",")!==keys)
    throw Error("Invalid mail calendar candidate");
  return raw as Record<string,unknown>;
}

export function parseMailCalendarDraft(raw:unknown):MailCalendarDraft{
  const data=exact(raw,"day,durationMinutes,startMinute,title");
  return {title:validateFixedTitle(data.title),...validateFixedSlot(data.day,data.startMinute,data.durationMinutes)};
}

export function parseMailCalendarRequest(raw:unknown):MailCalendarRequest{
  const data=exact(raw,"account,draft,receivedAt,uid,uidValidity");
  const account=normalizeAddress(data.account);
  if(!account.endsWith("@sjtu.edu.cn")||typeof data.receivedAt!=="string"||
     data.receivedAt.length>40||!Number.isFinite(Date.parse(data.receivedAt))||
     !Number.isSafeInteger(data.uid)||(data.uid as number)<1||
     !Number.isSafeInteger(data.uidValidity)||(data.uidValidity as number)<1)
    throw Error("Invalid mail calendar source");
  return {account,receivedAt:data.receivedAt,uid:Number(data.uid),
    uidValidity:Number(data.uidValidity),draft:parseMailCalendarDraft(data.draft)};
}
