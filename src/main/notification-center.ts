import {personalDeadlineInstant} from "../shared/task-reminder-model";
import {createHash,randomUUID} from "node:crypto";
import {isActiveTask,type LocalTask} from "../shared/local-model";
import type {MailRecord} from "../shared/mail-model";
import type {LocalNotice,NoticeFeed,NoticeKind} from "../shared/notification-center-model";
import {fixedReminderStart,fixedReminderState,reminderLabel,type FixedReminderCandidate} from "../shared/fixed-reminder-model";
import {dayOffset,minuteString,validCivilDay} from "../shared/planning-model";
import {taskVisible,type CanvasSearchScope} from "./global-search";

type MailError={account:string;at:string|null};
type CanvasError={at:string|null;scope:string|null};
type Activity={scope:string;stamp:number;id:string;workspace?:string};
export interface NoticeSources {
  tasks:()=>readonly LocalTask[];
  reminders?:(firstDay:string,lastDay:string)=>readonly FixedReminderCandidate[];
  canvasScope:CanvasSearchScope|null;
  mailAccount:string|null;
  mail:(account:string)=>readonly MailRecord[];
  mailError:MailError|null;
  canvasError:CanvasError|null;
  cloudScope:string|null;
}
const MAX_PER_KIND=10, WINDOW_MS=24*60*60*1000, MAIL_DAYS=7, MAIL_MS=WINDOW_MS*MAIL_DAYS;
const id=(...parts:unknown[])=>createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0,32);
const text=(x:string)=>x.replace(/[\x00-\x1f\x7f]/gu," ").slice(0,160);
const localDay=(date:Date)=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),
  String(date.getDate()).padStart(2,"0")].join("-");
const recent=(now:number,stamp:string,window:number)=>{const time=Date.parse(stamp);
  return Number.isFinite(time)&&time<=now&&now-time<=window;};

/** Only ephemeral, generic hints. No provider request, arbitrary data or team/SMTP content. */
export class NotificationCenter {
  private team:Activity|null=null;
  private sync:Activity|null=null;

  teamHint(scope:string,workspace:string,now=Date.now()):void{
    // Deduplicate retries until a new wave. Most importantly, retain no row text.
    if(this.team?.scope===scope&&this.team.workspace===workspace&&now-this.team.stamp<30_000)return;
    this.team={scope,workspace,stamp:now,id:randomUUID()};
  }
  revokeTeam(workspace:string):void{
    if(this.team?.workspace===workspace)this.team=null;
  }
  syncResult(scope:string,problem:boolean,now=Date.now()):void{
    if(!problem){if(this.sync?.scope===scope)this.sync=null;return;}
    if(this.sync?.scope===scope&&now-this.sync.stamp<30_000)return;
    this.sync={scope,stamp:now,id:randomUUID()};
  }
  clearCloud():void{this.team=null;this.sync=null;}

  snapshot(source:NoticeSources,now=new Date()):NoticeFeed{
    const unavailable:NoticeKind[]=[],items:LocalNotice[]=[];
    const today=localDay(now), first=dayOffset(today,-7), last=dayOffset(today,3);
    const timestamp=now.getTime();
    let capped=false;
    const add=(kind:NoticeKind,collect:()=>LocalNotice[])=>{
      try{
        const rows=collect();
        capped ||= rows.length>MAX_PER_KIND;
        items.push(...rows.slice(0,MAX_PER_KIND));
      }catch{unavailable.push(kind);}
    };
    add("deadline",()=>source.tasks()
      .filter(t=>taskVisible(t,source.canvasScope)&&!t.completed&&t.localProgress!=="cancelled")
      .flatMap(t=>{
        const rows:{day:string;minute:number;instant:number;fire?:number;notice:LocalNotice}[]=[];
        const title=text(t.title);
        const inWindow=(day:string)=>validCivilDay(day)&&day>=first&&day<=last;
        const push=(day:string,minute:number,instant:number,key:string,detail:string,fire?:number)=>{
          rows.push({day,minute,instant,fire,notice:{id:key,kind:"deadline",title,detail,
            target:{kind:"record",hit:{kind:"tasks",id:t.id,day,title,detail}}}});
        };

        // Keep the last observed official instant separate from the personal
        // deadline. No network, submission-state inference, or fallback time.
        const remote=t.source?.officialDueAt;
        let officialDay:string|null=null;
        if(remote&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(remote)){
          const instant=Date.parse(remote);
          if(Number.isFinite(instant)&&new Date(instant).toISOString()===remote){
            const official=new Date(instant), day=localDay(official);
            officialDay=day;
            if(inWindow(day)){
              const minute=official.getHours()*60+official.getMinutes();
              const second=official.getSeconds();
              const label=timestamp>=instant?"已过官方截止":day===today?"今天官方截止":"即将官方截止";
              const clock=minuteString(minute)+(second||official.getMilliseconds()?":"+String(second).padStart(2,"0"):"")+
                (official.getMilliseconds()?"."+String(official.getMilliseconds()).padStart(3,"0"):"");
              push(day,minute,instant,id("canvas-deadline",t.id,remote),
                label+" · "+day+" "+clock+" · Canvas（上次同步，本机时间）");
            }
          }
        }
        const day=t.dueDate, minute=t.dueMinute;
        // A matching date-only personal reminder adds no information. A
        // different personal day or explicit personal minute remains visible.
        if(day!==null&&inWindow(day)&&(day!==officialDay||minute!==undefined)){
          const clock=now.getHours()*60+now.getMinutes();
          const personal=!t.source&&minute!==undefined?personalDeadlineInstant(day,minute):null;
          const overdue=personal!==null?timestamp>=personal:day<today||(day===today&&minute!==undefined&&clock>=minute);
          const detail=(overdue?"已逾期":day===today?"今天截止":"即将截止")+" · "+day+
            (minute!==undefined?" "+minuteString(minute):"")+(officialDay!==null?" · 个人":"");
          push(day,minute??1440,0,minute!==undefined?id("task",t.id,day,minute):id("task",t.id,day),detail);
          if(personal!==null&&minute!==undefined&&isActiveTask(t)&&timestamp<personal){
            for(const offset of t.reminderMinutes??[]){
              const fire=personal-offset*60_000;
              if(timestamp>=fire)push(day,minute,personal,id("personal-deadline-reminder",t.id,day,minute,personal,offset),
                reminderLabel(offset)+" · 个人截止 "+day+" "+minuteString(minute),fire);
            }
          }
        }
        return rows;
      }).sort((a,b)=>(b.fire??Number.MIN_SAFE_INTEGER)-(a.fire??Number.MIN_SAFE_INTEGER)||a.day.localeCompare(b.day)||a.minute-b.minute||a.instant-b.instant).map(row=>row.notice));
    add("calendar",()=>Array.from(source.reminders?.(today,dayOffset(today,2))??[])
      .flatMap(rule=>{
        const start=fixedReminderStart(rule.day,rule.startMinute);
        if(start===null||fixedReminderState(start,rule.minutes,timestamp)!=="due")return [];
        const title=text(rule.title),detail=reminderLabel(rule.minutes)+" · "+rule.day+" "+minuteString(rule.startMinute);
        return [{due:start-rule.minutes*60_000,notice:{
          id:id("calendar-reminder",rule.id,rule.day,rule.startMinute,start,rule.minutes),kind:"calendar" as const,
          title,detail,target:{kind:"record" as const,hit:{
            kind:"calendar" as const,eventKind:"fixed" as const,id:rule.id,title,detail,day:rule.day,
          }},
        }}];
      }).sort((a,b)=>b.due-a.due).map(row=>row.notice));
    add("mail",()=>source.mailAccount?source.mail(source.mailAccount).filter(m=>m.account===source.mailAccount&&
      recent(timestamp,m.receivedAt,MAIL_MS)).sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt)).map(m=>{
        const title=text(m.subject),detail=text(m.from);
        return {id:id("mail",m.account,m.uidValidity,m.uid),kind:"mail",title,detail,
          target:{kind:"record",hit:{kind:"mail",account:m.account,uidValidity:m.uidValidity,uid:m.uid,title,detail}}};
      }):[]);
    const team=this.team;
    if(team&&team.scope===source.cloudScope&&team.stamp<=timestamp&&timestamp-team.stamp<=WINDOW_MS)
      items.push({id:id("team",team.id),kind:"team",title:"小组有活动",detail:"只显示更新提示；请到小组页核对最新内容。",
        target:{kind:"page",page:"team"}});
    const personal=this.sync;
    if(personal&&personal.scope===source.cloudScope&&personal.stamp<=timestamp&&timestamp-personal.stamp<=WINDOW_MS)
      items.push({id:id("sync",personal.id),kind:"sync",title:"个人同步需要检查",detail:"最近一轮同步未完整成功，请到小组协作页查看。",
        target:{kind:"page",page:"team"}});
    const mail=source.mailError;
    if(mail?.at&&recent(timestamp,mail.at,WINDOW_MS))
      items.push({id:id("mail-sync",mail.account,mail.at),kind:"sync",title:"邮箱同步需要检查",
        detail:"最近一次同步未成功。",target:{kind:"page",page:"mail"}});
    const canvas=source.canvasError;
    if(canvas?.scope&&canvas.at&&recent(timestamp,canvas.at,WINDOW_MS))
      items.push({id:id("canvas-sync",canvas.scope,canvas.at),kind:"sync",title:"Canvas 同步需要检查",
        detail:"最近一次同步未成功。",target:{kind:"page",page:"connectors"}});
    return {items,unavailable,capped};
  }
}
