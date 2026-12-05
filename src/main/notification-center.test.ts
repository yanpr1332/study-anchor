import {describe,expect,it,vi} from "vitest";
import {NotificationCenter,type NoticeSources} from "./notification-center";
import type {LocalTask} from "../shared/local-model";
import type {MailRecord} from "../shared/mail-model";
import {markNoticeRead,NOTICE_READ_LIMIT,parseNoticePrefs} from "../shared/notification-center-model";

const clock=new Date(2026,11,3,12);
const stamp=clock.toISOString(), account="valid@example.test", origin="https://canvas.example.test";
const source:LocalTask["source"]={provider:"canvas",instanceUrl:origin,accountId:7,courseId:3,
  assignmentId:22,sourceUrl:null,lastSyncedAt:stamp};
const task=(id:string,patch:Partial<LocalTask>={}):LocalTask=>({
  id,title:id,description:"private task notes",dueDate:"2026-12-03",priority:"normal",
  completed:false,createdAt:stamp,updatedAt:stamp,source:null,visible:true,
  hiddenAt:null,retentionExpiresAt:null,...patch,
});
const mail=(uid:number,owner=account,receivedAt=stamp):MailRecord=>({
  account:owner,uid,uidValidity:4,from:"First Sender",subject:"Review",date:null,
  messageId:"private-message-id",receivedAt,
});
const inputs=(patch:Partial<NoticeSources>={}):NoticeSources=>({
  tasks:()=>[],canvasScope:null,mailAccount:null,mail:()=>[],mailError:null,canvasError:null,
  cloudScope:null,...patch,
});
describe("DASH-07 local notification snapshot",()=>{
  it("uses civil dates, active Canvas scope and course permissions; omits checked and hidden tasks",()=>{
    const n=new NotificationCenter();
    const data=inputs({
      tasks:()=>[task("today"),task("future",{dueDate:"2026-12-06"}),task("overdue",{dueDate:"2026-11-26"}),
        task("past",{dueDate:"2026-11-25"}),task("later",{dueDate:"2026-12-07"}),
        task("done",{completed:true}),task("hidden",{visible:false}),task("no-date",{dueDate:null}),
        task("ok-canvas",{source}),task("foreign",{source:{...source,accountId:8}}),
        task("revoked-course",{source:{...source,courseId:9}})],
      canvasScope:{origin,accountId:7,courseIds:new Set([3])},
    });
    const feed=n.snapshot(data,clock);
    expect(feed.items.map(x=>x.title)).toEqual(["overdue","today","ok-canvas","future"]);
    expect(feed.items[0].detail).toContain("已逾期");
    expect(feed.items[1].target).toMatchObject({kind:"record",hit:{kind:"tasks",id:"today"}});
    expect(JSON.stringify(feed)).not.toContain("private task notes");
    expect(n.snapshot({...data,canvasScope:null},clock).items.map(x=>x.title)).not.toContain("ok-canvas");
  });
  it("shows a precise personal deadline as overdue after the local minute on the same day",()=>{
    const n=new NotificationCenter();
    const data=inputs({tasks:()=>[task("precise",{dueMinute:720}),task("date only")]});
    expect(n.snapshot(data,new Date(2026,11,3,11,59)).items.map(x=>x.detail))
      .toEqual(["今天截止 · 2026-12-03 12:00","今天截止 · 2026-12-03"]);
    expect(n.snapshot(data,clock).items.map(x=>x.detail))
      .toEqual(["已逾期 · 2026-12-03 12:00","今天截止 · 2026-12-03"]);
  });
  it("uses a verified official instant and coalesces the matching date-only deadline",()=>{
    const center=new NotificationCenter();
    const official=new Date(2026,11,3,12,0,30,250);
    const canvas={...source,officialDueAt:official.toISOString()};
    const data=inputs({
      tasks:()=>[task("assignment",{source:canvas}),task("cancelled",{source:canvas,localProgress:"cancelled"})],
      canvasScope:{origin,accountId:7,courseIds:new Set([3])},
    });
    const before=center.snapshot(data,new Date(official.getTime()-1)).items;
    expect(before.map(x=>x.detail)).toEqual(["今天官方截止 · 2026-12-03 12:00:30.250 · Canvas（上次同步，本机时间）"]);
    const after=center.snapshot(data,official).items;
    expect(after.map(x=>x.detail)).toEqual(["已过官方截止 · 2026-12-03 12:00:30.250 · Canvas（上次同步，本机时间）"]);
    expect(after[0].id).toBe(before[0].id);
    expect(after[0].target).toMatchObject({kind:"record",hit:{kind:"tasks",id:"assignment"}});
    expect(center.snapshot({...data,canvasScope:null},official).items).toEqual([]);
    expect(center.snapshot({...data,canvasScope:{origin,accountId:7,courseIds:new Set()}},official).items).toEqual([]);
  });

  it("does not invent an official time and keeps explicit same-day personal times distinct",()=>{
    const center=new NotificationCenter();
    const data=inputs({
      tasks:()=>[
        task("both",{source:{...source,officialDueAt:new Date(2026,11,3,10).toISOString()},dueMinute:780}),
        task("legacy",{source:{...source,officialDueAt:"2026-12-03"}}),
        task("invalid",{source:{...source,officialDueAt:"2026-11-31T17:00:00.000Z"}}),
      ],
      canvasScope:{origin,accountId:7,courseIds:new Set([3])},
    });
    const list=center.snapshot(data,clock).items;
    expect(list.map(x=>x.detail)).toEqual([
      "已过官方截止 · 2026-12-03 10:00 · Canvas（上次同步，本机时间）",
      "今天截止 · 2026-12-03 13:00 · 个人","今天截止 · 2026-12-03","今天截止 · 2026-12-03",
    ]);
    expect(new Set(list.map(x=>x.id)).size).toBe(4);
  });
  it("exposes each selected personal reminder only after its lead time and before the deadline",()=>{
    const center=new NotificationCenter();
    const lead=task("personal lead",{dueMinute:720,reminderMinutes:[15,60,1440]});
    const data=inputs({tasks:()=>[lead,task("default",{dueMinute:720}),
      task("deferred",{...lead,id:"deferred",title:"deferred",localProgress:"deferred"}),
      task("done",{...lead,id:"done",title:"done",completed:true}),
      task("hidden",{...lead,id:"hidden",title:"hidden",visible:false})]});
    const active=(at:Date)=>center.snapshot(data,at).items.filter(x=>x.detail.startsWith("提前"));
    expect(active(new Date(2026,11,2,11,59))).toHaveLength(0);
    expect(active(new Date(2026,11,2,12)).map(x=>x.detail)).toEqual(["提前 24 小时 · 个人截止 2026-12-03 12:00"]);
    const two=active(new Date(2026,11,3,11));
    expect(two.map(x=>x.detail)).toEqual(["提前 1 小时 · 个人截止 2026-12-03 12:00","提前 24 小时 · 个人截止 2026-12-03 12:00"]);
    const three=active(new Date(2026,11,3,11,45));
    expect(three.map(x=>x.id).slice(1)).toEqual(two.map(x=>x.id));
    expect(three.every(x=>x.target.kind==="record"&&x.target.hit.kind==="tasks"&&x.target.hit.id==="personal lead")).toBe(true);
    expect(active(clock)).toEqual([]);
  });

  it("never reads mail without an active account, filters foreign/old/future records and returns no message ID",()=>{
    const n=new NotificationCenter(), read=vi.fn(()=>[
      mail(1),mail(2,"other@example.test"),mail(3,account,"2020-03-01T00:00:00Z"),
      mail(4,account,"2099-03-01T00:00:00Z"),
    ]);
    expect(n.snapshot(inputs({mail:read}),clock).items).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    const list=n.snapshot(inputs({mail:read,mailAccount:account}),clock).items;
    expect(list).toHaveLength(1);
    expect(list[0].target).toMatchObject({kind:"record",hit:{kind:"mail",uid:1,uidValidity:4}});
    expect(JSON.stringify(list)).not.toContain("private-message-id");
  });
  it("scope-fences collaboration and personal sync hints, and forgets revoked workspaces and successful syncs",()=>{
    const n=new NotificationCenter();
    n.teamHint("owner-A","private-group",clock.getTime());
    n.syncResult("owner-A",true,clock.getTime());
    const a=n.snapshot(inputs({cloudScope:"owner-A"}),clock).items;
    expect(a.map(x=>x.kind)).toEqual(["team","sync"]);
    expect(a.every(x=>x.target.kind==="page"&&x.target.page==="team")).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/private-group|owner-A/);
    const b=n.snapshot(inputs({cloudScope:"owner-B"}),clock);
    expect(b.items).toEqual([]);
    n.teamHint("owner-A","private-group",clock.getTime()+2000);
    expect(n.snapshot(inputs({cloudScope:"owner-A"}),clock).items[0].id).toBe(a[0].id);
    n.revokeTeam("private-group");
    n.syncResult("owner-A",false);
    expect(n.snapshot(inputs({cloudScope:"owner-A"}),clock).items).toEqual([]);
  });
  it("bounds results and reports source failures without carrying raw errors",()=>{
    const n=new NotificationCenter();
    const data=inputs({
      tasks:()=>Array.from({length:15},(_,k)=>task("due"+k)),
      mailAccount:account,mail:()=>{throw Error("SECRET RAW LOG");},
      mailError:{account,at:stamp},canvasError:{scope:"private-scope",at:stamp},
    });
    const feed=n.snapshot(data,clock);
    expect(feed.items.filter(x=>x.kind==="deadline")).toHaveLength(10);
    expect(feed.capped).toBe(true);
    expect(feed.unavailable).toEqual(["mail"]);
    expect(feed.items.filter(x=>x.kind==="sync")).toHaveLength(2);
    expect(JSON.stringify(feed)).not.toMatch(/SECRET RAW LOG|private-scope/);
    expect(n.snapshot(data,new Date(clock.getTime()+49*3600000)).items
      .filter(x=>x.kind==="sync")).toEqual([]);
  });
});
describe("quiet mode and read preferences",()=>{
  it("persist only bounded safe IDs and the quiet flag without accepting arbitrary metadata",()=>{
    const ids=Array.from({length:NOTICE_READ_LIMIT+8},(_,i)=>i.toString(16).padStart(32,"0"));
    const next=markNoticeRead({quiet:true,read:[]},["INVALID",...ids,ids.at(-1)!]);
    expect(next.read).toHaveLength(NOTICE_READ_LIMIT);
    expect(next.read[0]).toBe(ids[8]);
    expect(parseNoticePrefs(JSON.stringify({...next,mail:"do not retain"}))).toEqual(next);
    expect(parseNoticePrefs("x".repeat(12001))).toEqual({quiet:false,read:[]});
    expect(parseNoticePrefs('{"quiet":"true","read":["\u003cimg\u003e"]}')).toEqual({quiet:false,read:[]});
  });
});
