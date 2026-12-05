import {mkdirSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {expect,it} from "vitest";
import {FixedCalendarStore} from "./fixed-calendar-store";
import {LocalStore} from "./local-store";
import {confirmMailCalendarCandidate} from "./mail-calendar-review";
import {mailAccountKey,mailCalendarIdentity} from "./mail-candidate-identity";
import {CALENDAR_DB_SCHEMA_VERSION,type BusySlot} from "../shared/fixed-calendar-model";
import {MAIL_CALENDAR_ERRORS} from "../shared/mail-calendar-candidate";
import {backupBeforeMigration} from "./local-backup";

const record={account:"student@sjtu.edu.cn",uidValidity:4,uid:6,receivedAt:"2026-12-04T01:00:00Z",
  from:"Course office",subject:"课程讲座报名",date:"2026-12-04T00:00:00Z",messageId:"<seminar@sjtu.edu.cn>"};
const input={account:record.account,uid:record.uid,uidValidity:record.uidValidity,receivedAt:record.receivedAt,
  draft:{title:"生物技术讲座",day:"2026-12-05",startMinute:600,durationMinutes:45}};
function setup(){
  const blocks:BusySlot[]=[];
  const account={origin:"https://canvas.example.edu",accountId:5};
  const calendar=new FixedCalendarStore(":memory:",()=>blocks,()=>account),tasks=new LocalStore(":memory:");
  let messages=[record],currentAccount:string|null=record.account;
  const confirm=(request:unknown=input)=>confirmMailCalendarCandidate(request,{
    list:async()=>messages,account:()=>currentAccount,hasTaskDecision:row=>tasks.hasMailTaskDecision(row),
    alreadyAccepted:key=>calendar.mailCalendarReceipt(key),create:(source,draft)=>calendar.acceptMailCalendarCandidate(source,draft),
  });
  return {calendar,tasks,account,blocks,confirm,setMessages:(rows:typeof messages)=>{messages=rows;},
    setAccount:(next:string|null)=>{currentAccount=next;},close:()=>{calendar.close();tasks.close();}};
}

it("uses only current authorized meeting candidates and requires an explicit bounded slot",async()=>{
  const f=setup();
  try{
    expect(f.calendar.list()).toEqual([]);
    await expect(f.confirm({...input,draft:{...input.draft,startMinute:1420}})).rejects.toThrow("one valid local day");
    await expect(f.confirm({...input,receivedAt:"2026-12-04T02:00:00Z"})).rejects.toThrow(MAIL_CALENDAR_ERRORS.unavailable);
    f.setMessages([{...record,subject:"Homework"}]);
    await expect(f.confirm()).rejects.toThrow(MAIL_CALENDAR_ERRORS.unavailable);
    f.setMessages([record]);f.setAccount(null);
    await expect(f.confirm()).rejects.toThrow(MAIL_CALENDAR_ERRORS.unavailable);
    expect(f.calendar.list()).toEqual([]);
    f.setAccount(record.account);
    const saved=await f.confirm();
    expect(saved.created).toBe(true);
    expect(f.calendar.list()).toMatchObject([{...input.draft,id:saved.eventId,sourceUid:null,source:"manual"}]);
    expect(f.tasks.listTasks()).toEqual([]);
  }finally{f.close();}
});

it("refuses fixed, Canvas and study conflicts without consuming or moving anything",async()=>{
  const f=setup();
  try{
    const first=f.calendar.create({...input.draft,weeks:1})[0];
    await expect(f.confirm()).rejects.toThrow(MAIL_CALENDAR_ERRORS.fixed);
    expect(f.calendar.list()).toEqual([first]);
    f.calendar.reconcileCanvasCourse(f.account.origin,f.account.accountId,3,[{id:7,title:"Campus event",courseId:3,
      startAt:new Date(2026,11,5,10,50).toISOString(),endAt:new Date(2026,11,5,11,35).toISOString(),allDayDate:null}]);
    await expect(f.confirm({...input,draft:{...input.draft,startMinute:650}})).rejects.toThrow(MAIL_CALENDAR_ERRORS.fixed);
    f.calendar.import([{title:"Imported seminar",sourceUid:"test-ics",day:input.draft.day,startMinute:500,durationMinutes:30}]);
    await expect(f.confirm({...input,draft:{...input.draft,startMinute:510}})).rejects.toThrow(MAIL_CALENDAR_ERRORS.fixed);
    f.blocks.push({day:input.draft.day,startMinute:700,durationMinutes:60});
    await expect(f.confirm({...input,draft:{...input.draft,startMinute:730}})).rejects.toThrow(MAIL_CALENDAR_ERRORS.study);
    expect(f.calendar.mailCalendarReceipt(mailCalendarIdentity(record))).toBeNull();
    expect((await f.confirm({...input,draft:{...input.draft,startMinute:760}})).created).toBe(true);
    expect(f.calendar.list()).toHaveLength(3);
    expect(f.blocks).toEqual([{day:input.draft.day,startMinute:700,durationMinutes:60}]);
  }finally{f.close();}
});

it("is idempotent across UID changes and deletion, and respects prior task decisions",async()=>{
  const f=setup();
  try{
    f.tasks.reviewMailCandidate(record,"ignore");
    await expect(f.confirm()).rejects.toThrow(MAIL_CALENDAR_ERRORS.decided);
    f.tasks.reviewMailCandidate(record,"reopen");
    const first=await f.confirm();
    expect(await f.confirm({...input,draft:{...input.draft,startMinute:700}}))
      .toEqual({eventId:first.eventId,created:false});
    const replacement={...record,uidValidity:5,uid:4};
    f.setMessages([replacement]);
    expect(await f.confirm({...input,uidValidity:5,uid:4})).toEqual({eventId:first.eventId,created:false});
    f.calendar.delete(first.eventId);
    expect((await f.confirm({...input,uidValidity:5,uid:4})).created).toBe(false);
    expect(f.calendar.list()).toEqual([]);
    const alternate={...record,uid:7,messageId:"<different@sjtu.edu.cn>"};
    f.setMessages([alternate]);
    f.tasks.reviewMailCandidate(alternate,"accept");
    await expect(f.confirm({...input,uid:7})).rejects.toThrow(MAIL_CALENDAR_ERRORS.decided);
    f.calendar.clearMailCalendarReceipts(mailAccountKey(record.account));
    expect(f.calendar.mailCalendarReceipt(mailCalendarIdentity(record))).toBeNull();
  }finally{f.close();}
});

it("migrates v8 with backup and persists the new receipt across reopen",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-mail-calendar-")),path=join(root,"study-anchor-calendar.sqlite");
  try{
    mkdirSync(root,{recursive:true});
    const start=new FixedCalendarStore(path);
    const original=start.create({...input.draft,weeks:1})[0];start.close();
    const old=new DatabaseSync(path);old.exec("DROP TABLE mail_calendar_receipts; PRAGMA user_version=8");old.close();
    expect(await backupBeforeMigration(root,"study-anchor-calendar.sqlite",CALENDAR_DB_SCHEMA_VERSION)).toBeTruthy();
    const db=new FixedCalendarStore(path);
    const source=mailCalendarIdentity(record);let added:string;
    try{
      expect(db.list()).toEqual([original]);
      added=db.acceptMailCalendarCandidate(source,{...input.draft,startMinute:650}).eventId;
    }finally{db.close();}
    const reopened=new FixedCalendarStore(path);
    try{expect(reopened.mailCalendarReceipt(source)).toBe(added);expect(reopened.list()).toHaveLength(2);}
    finally{reopened.close();}
  }finally{rmSync(root,{recursive:true,force:true});}
},15_000);
