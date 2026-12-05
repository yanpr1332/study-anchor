import type {GlobalSearchHit} from "./global-search-model";

export const NOTIFICATION_FILTERS=["deadline","calendar","mail","team","sync"] as const;
export type NoticeKind=typeof NOTIFICATION_FILTERS[number];
export type NoticeTarget=
  | {kind:"record";hit:Extract<GlobalSearchHit,{kind:"tasks"|"calendar"|"mail"}>}
  | {kind:"page";page:"connectors"|"mail"|"team"};
export interface LocalNotice {
  id:string;kind:NoticeKind;title:string;detail:string;target:NoticeTarget;
}
export type DesktopReminderPhase="unsupported"|"off"|"muted"|"ready"|"sending"|"shown"|"failed"|"unconfirmed"|"scan-failed";
export interface DesktopReminderStatus {enabled:boolean;phase:DesktopReminderPhase}
export type NoticeFeed={
  items:LocalNotice[];unavailable:NoticeKind[];capped:boolean;
  desktopReminder?:DesktopReminderStatus;
  personalDesktopReminder?:DesktopReminderStatus;
};

export const NOTICE_PREF_KEY="study-anchor.notification-center/1";
export const NOTICE_READ_LIMIT=300;
export type NoticePrefs={quiet:boolean;read:string[]};
export const DEFAULT_NOTICE_PREFS:NoticePrefs={quiet:false,read:[]};
const ID=/^[a-f0-9]{32}$/u;
export function parseNoticePrefs(raw:unknown):NoticePrefs{
  if(typeof raw!=="string"||raw.length>12000)return {quiet:false,read:[]};
  try{
    const x=JSON.parse(raw) as Partial<NoticePrefs>|null;
    if(!x||typeof x!=="object"||Array.isArray(x))return {quiet:false,read:[]};
    const ids=Array.isArray(x.read)?x.read.filter(id=>typeof id==="string"&&ID.test(id)):[];
    return {quiet:x.quiet===true,read:[...new Set(ids)].slice(-NOTICE_READ_LIMIT)};
  }catch{return {quiet:false,read:[]};}
}
export function markNoticeRead(prefs:NoticePrefs,ids:readonly string[]):NoticePrefs{
  const recent=ids.filter(id=>ID.test(id));
  const set=new Set(recent);
  return {...prefs,read:[...prefs.read.filter(id=>!set.has(id)),...set].slice(-NOTICE_READ_LIMIT)};
}
