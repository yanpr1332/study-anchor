import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {afterEach,describe,expect,it,vi} from "vitest";
import {CALENDAR_DB_SCHEMA_VERSION} from "../shared/fixed-calendar-model";
import {fixedReminderStart,fixedReminderState,parseFixedReminderSettings} from "../shared/fixed-reminder-model";
import {exportICS} from "../shared/ics-calendar";
import {DesktopReminderController} from "./desktop-reminder-controller";
import {FixedCalendarStore} from "./fixed-calendar-store";
import {NotificationCenter,type NoticeSources} from "./notification-center";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder} from "./profile-recovery";

const stores=new Set<FixedCalendarStore>(),dirs:string[]=[];
function open(path=":memory:"){const db=new FixedCalendarStore(path);stores.add(db);return db;}
function close(db:FixedCalendarStore){stores.delete(db);db.close();}
afterEach(()=>{for(const db of stores)close(db);for(const dir of dirs.splice(0))rmSync(dir,{force:true,recursive:true});});
const sample={title:"Physics workshop",day:"2026-12-05",startMinute:30,durationMinutes:60,weeks:1,
  details:{location:"Room 203",notes:"Private agenda"}};
const scope="aae9ac05-b37d-4898-aee4-5848fa28e01b";
function feed(db:FixedCalendarStore,now:Date){
  const sources:NoticeSources={tasks:()=>[],reminders:(first,last)=>db.listReminderCandidates(first,last),
    canvasScope:null,mailAccount:null,mail:()=>[],mailError:null,canvasError:null,cloudScope:null};
  return new NotificationCenter().snapshot(sources,now);
}
describe("explicit local fixed-calendar reminders",()=>{
  it("validates allowed whole intervals, distinct selection, capacity and IPC shape",()=>{
    const id=randomUUID();
    expect(parseFixedReminderSettings({id,minutes:[1440,15]})).toEqual({id,minutes:[15,1440]});
    for(const minutes of [[5,5],[5,10,15,30],[0],[1],["30"],[1.5],null])
      expect(()=>parseFixedReminderSettings({id,minutes})).toThrow();
    expect(()=>parseFixedReminderSettings({id,minutes:[],source:"renderer"})).toThrow();
    expect(()=>parseFixedReminderSettings({id:"invalid",minutes:[]})).toThrow();
  });
  it("handles a cross-midnight reminder and exact boundaries, with stable distinct notice identities",()=>{
    const db=open(),[event]=db.create(sample);
    db.setManualReminders({id:event.id,minutes:[5,30,1440]});
    const start=new Date(2026,11,5,0,30).getTime();
    const at=(delta:number)=>feed(db,new Date(start+delta)).items;
    expect(at(-86_400_001)).toEqual([]);
    expect(at(-86_400_000).map(n=>n.detail)).toEqual(["提前 24 小时 · 2026-12-05 00:30"]);
    expect(at(-30*60_000-1)).toHaveLength(1);
    const due=at(-5*60_000);
    expect(due).toHaveLength(3);
    expect(new Set(due.map(n=>n.id)).size).toBe(3);
    expect(at(-1)).toEqual(due);
    expect(at(0)).toEqual([]);
    expect(due[0].target).toMatchObject({kind:"record",hit:{kind:"calendar",eventKind:"fixed",id:event.id,day:event.day}});
    expect(JSON.stringify(due)).not.toMatch(/Private agenda|Room 203/);
    db.edit({id:event.id,title:event.title,day:event.day,startMinute:60,durationMinutes:60});
    expect(at(0).some(n=>due.some(old=>old.id===n.id))).toBe(false);
    expect(at(0)).toHaveLength(2);
    db.setManualReminders({id:event.id,minutes:[]});
    expect(at(0)).toEqual([]);
  });
  it("keeps the SQLite-backed in-app reminder when the desktop request fails",()=>{
    const db=open(),[event]=db.create(sample);
    db.setManualReminders({id:event.id,minutes:[5,30]});
    const start=new Date(2026,11,5,0,30).getTime();
    let now=new Date(start-30*60_000-5_000);
    const showGeneric=vi.fn((report:(outcome:"failed"|"shown")=>void)=>{
      report("failed");return ()=>{};
    });
    const desktop=new DesktopReminderController({
      isSupported:()=>true,candidates:(first,last)=>db.listReminderCandidates(first,last),showGeneric,
    },()=>now);
    desktop.setEnabled(true);
    now=new Date(start-30*60_000);desktop.tick();
    expect(desktop.status().phase).toBe("failed");
    expect(feed(db,now).items[0]).toMatchObject({title:sample.title,kind:"calendar"});
    expect(showGeneric).toHaveBeenCalledWith(expect.any(Function));
    desktop.close();
    expect(feed(db,now).items).toHaveLength(1);
  });
  it("rejects DST gaps rather than moving the reminder to a different time",()=>{
    const previous=process.env.TZ;
    try{
      process.env.TZ="America/Los_Angeles";
      expect(fixedReminderStart("2026-03-08",150)).toBeNull();
      expect(fixedReminderStart("2026-11-01",90)).toBe(Date.parse("2026-11-01T08:30:00Z"));
      expect(fixedReminderState(null,30,0)).toBe("unavailable");
      expect(fixedReminderState(60*60_000,30,0)).toBe("upcoming");
      expect(fixedReminderState(60*60_000,30,30*60_000)).toBe("due");
      expect(fixedReminderState(60*60_000,30,60*60_000)).toBe("expired");
    }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
  });
  it("upgrades an existing v7 calendar, persists settings, and stays out of ICS and sync",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"sa-reminders-"));dirs.push(dir);
    const file=join(dir,"study-anchor-calendar.sqlite");
    let db=open(file);
    const [first,second]=db.create({...sample,weeks:2});close(db);
    const previous=new DatabaseSync(file);
    previous.exec("DROP TABLE fixed_event_reminders; PRAGMA user_version=7");previous.close();
    expect(await backupBeforeMigration(dir,"study-anchor-calendar.sqlite",CALENDAR_DB_SCHEMA_VERSION)).toBeTruthy();
    db=open(file);
    expect(db.list()).toEqual([first,second]);
    db.setManualEventSyncEnabled(first.id,true,scope);
    const queued=db.listManualCalendarSyncOutbox(scope);
    db.setManualReminders({id:first.id,minutes:[15,1440]});
    expect(db.listManualCalendarSyncOutbox(scope)).toEqual(queued);
    expect(exportICS(db.listForDisplay().filter(item=>item.source!=="canvas"))).not.toMatch(/VALARM|TRIGGER/);
    expect(db.listForDisplay()[1]).not.toHaveProperty("reminderMinutes");
    close(db);db=open(file);
    expect(db.listForDisplay()[0]).toMatchObject({id:first.id,reminderMinutes:[15,1440]});
    expect((await inspectRecoveryFolder((await createLocalBackup(dir,[{name:"calendar",store:db}])).folder))
      .databases).toMatchObject([{userVersion:CALENDAR_DB_SCHEMA_VERSION,sha256Verified:true}]);
    db.delete(first.id);
    expect(db.listReminderCandidates("2026-12-01","2026-12-31")).toEqual([]);
    db.restoreDeletedManualEvents(db.listDeletedManualEvents()[0].id);
    expect(db.listForDisplay()[0]).not.toHaveProperty("reminderMinutes");
    db.import([{title:"ICS import",sourceUid:"test-ics",day:sample.day,startMinute:120,durationMinutes:30}]);
    const imported=db.list().find(item=>item.source==="ics")!;
    expect(()=>db.setManualReminders({id:imported.id,minutes:[5]})).toThrow("手动事项");
  },15_000);
});
