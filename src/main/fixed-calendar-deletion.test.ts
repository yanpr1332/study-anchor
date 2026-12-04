import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {afterEach,describe,expect,it} from "vitest";
import {CALENDAR_DB_SCHEMA_VERSION,MAX_FIXED_DELETE_BATCHES,type BusySlot} from "../shared/fixed-calendar-model";
import {exportICS} from "../shared/ics-calendar";
import {FixedCalendarStore} from "./fixed-calendar-store";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";

const events={title:"Lab",day:"2026-12-01",startMinute:540,durationMinutes:60,weeks:1,
  details:{location:"Room 8",notes:"Private memo\nsecond line"}};
const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";
const folders:string[]=[];
const opened=new Set<FixedCalendarStore>();
function open(path=":memory:",blocks?:()=>BusySlot[]){
  const db=new FixedCalendarStore(path,blocks);opened.add(db);return db;
}
function close(db:FixedCalendarStore){opened.delete(db);db.close();}
afterEach(()=>{
  for(const db of opened)close(db);
  for(const dir of folders.splice(0))rmSync(dir,{recursive:true,force:true});
});

function editTarget(event:ReturnType<FixedCalendarStore["create"]>[number]){
  const {id,title,day,startMinute,durationMinutes}=event;
  return {id,title,day,startMinute,durationMinutes};
}

describe("recently deleted manual calendar events",()=>{
  it("upgrades a real v6 database and retains location/notes after restart and verified offline backup restoration",async()=>{
    const dir=mkdtempSync(join(tmpdir(),"study-anchor-calendar-trash-"));folders.push(dir);
    const path=join(dir,"study-anchor-calendar.sqlite");
    let db=open(path);
    const [event]=db.create(events);
    close(db);
    const v6=new DatabaseSync(path);
    v6.exec("DROP TABLE fixed_deleted_events; DROP TABLE fixed_delete_batches; PRAGMA user_version=6");
    v6.close();
    expect(await backupBeforeMigration(dir,"study-anchor-calendar.sqlite",CALENDAR_DB_SCHEMA_VERSION)).toBeTruthy();
    db=open(path);
    expect(db.list()).toEqual([event]);
    expect(db.delete(event.id)).toBe(true);
    close(db);
    db=open(path);
    expect(db.list()).toEqual([]);
    expect(db.busySlots()).toEqual([]);
    expect(exportICS(db.list())).not.toContain("Lab");
    const [batch]=db.listDeletedManualEvents();
    expect(batch).toMatchObject({title:"Lab",count:1,firstDay:events.day,lastDay:events.day});
    expect(batch).not.toHaveProperty("details");
    const backup=await createLocalBackup(dir,[{name:"calendar",store:db}]);
    const manifest=readFileSync(join(backup.folder,"manifest.json"),"utf8");
    expect(manifest).not.toMatch(/Private memo|Room 8|Lab/);
    const inspection=await inspectRecoveryFolder(backup.folder);
    expect(inspection.databases).toMatchObject([{userVersion:CALENDAR_DB_SCHEMA_VERSION,sha256Verified:true}]);
    const destination=dir+"-restored";folders.push(destination);
    await recoverToNewProfile({folder:backup.folder,destination,activeUserData:dir,
      expectedFingerprint:inspection.fingerprint});
    const restored=open(join(destination,"study-anchor-calendar.sqlite"));
    expect(restored.listDeletedManualEvents()).toEqual([batch]);
    expect(restored.restoreDeletedManualEvents(batch.id)).toBe(1);
    expect(restored.listDeletedManualEvents()).toEqual([]);
    const [copy]=restored.list();
    expect(copy).toEqual({...event,id:copy.id});
    expect(copy.id).not.toBe(event.id);
    expect(db.list()).toEqual([]);
  },15_000);

  it("restores a single occurrence without replacing the rest of the series or re-enrolling sync",()=>{
    const db=open();
    const [first,second]=db.create({...events,weeks:2});
    db.setManualEventSyncEnabled(first.id,true,owner);
    const [intent]=db.listManualCalendarSyncOutbox(owner);
    db.acknowledgeManualCalendarSyncOperation(owner,intent.operationId,first.id,"upsert",1,null);
    db.delete(first.id);
    const tombstones=db.listManualCalendarSyncOutbox(owner);
    expect(tombstones).toMatchObject([{entityId:first.id,action:"delete",baseVersion:1,payload:null}]);
    expect(db.list()).toEqual([second]);
    const [batch]=db.listDeletedManualEvents();
    expect(db.restoreDeletedManualEvents(batch.id)).toBe(1);
    expect(()=>db.restoreDeletedManualEvents(batch.id)).toThrow("最近删除");
    expect(db.list()).toHaveLength(2);
    expect(db.list()[0]).toMatchObject({seriesId:second.seriesId,details:events.details});
    expect(db.list()[0].id).not.toBe(first.id);
    expect(db.list()[1]).toEqual(second);
    expect(db.listManualCalendarSyncOutbox(owner)).toEqual(tombstones);
    expect(db.listManualCalendarSyncEnrollments(owner)).toEqual([]);
  });

  it("restores the entire series or nothing when a study block or duplicate is present",()=>{
    const blocks:BusySlot[]=[];
    const db=open(":memory:",()=>blocks);
    const group=db.create({...events,weeks:3});
    db.edit({...editTarget(group[1]),details:{location:"Second room",notes:"Second memo"}});
    expect(db.deleteSeries(group[0].id)).toBe(3);
    const [batch]=db.listDeletedManualEvents();
    expect(batch).toMatchObject({count:3,firstDay:group[0].day,lastDay:group[2].day});
    blocks.push(group[1]);
    expect(()=>db.restoreDeletedManualEvents(batch.id)).toThrow("study block");
    expect(db.list()).toEqual([]);
    expect(db.listDeletedManualEvents()).toEqual([batch]);
    blocks.pop();
    const [duplicate]=db.create({...events,day:group[2].day});
    expect(()=>db.restoreDeletedManualEvents(batch.id)).toThrow("匹配事项");
    expect(db.list()).toEqual([duplicate]);
    expect(db.listDeletedManualEvents()).toEqual([batch]);
    db.edit({...editTarget(duplicate),title:"Another event"});
    expect(db.restoreDeletedManualEvents(batch.id)).toBe(3);
    expect(db.list().filter(row=>row.seriesId===group[0].seriesId).map(row=>row.details?.location))
      .toEqual(["Room 8","Second room","Room 8"]);
  });

  it("bounds history, supports explicit discard, and never archives ICS or nonexistent IDs",()=>{
    const db=open();
    for(let i=0;i<=MAX_FIXED_DELETE_BATCHES;i++)db.delete(db.create({...events,title:"Archived "+i})[0].id);
    const batches=db.listDeletedManualEvents();
    expect(batches).toHaveLength(MAX_FIXED_DELETE_BATCHES);
    expect(batches[0].title).toBe("Archived "+MAX_FIXED_DELETE_BATCHES);
    expect(batches.at(-1)?.title).toBe("Archived 1");
    expect(db.discardDeletedManualEvents(batches[0].id)).toBe(true);
    expect(db.discardDeletedManualEvents(batches[0].id)).toBe(false);
    expect(db.delete(batches[0].id)).toBe(false);
    db.import([1,2,3].map(i=>({title:"Imported "+i,day:events.day,startMinute:i*60,
      durationMinutes:30,sourceUid:"uid-"+i,seriesKey:"external"})));
    expect(db.delete(db.list()[0].id)).toBe(true);
    expect(db.deleteSeries(db.list()[0].id)).toBe(2);
    expect(db.listDeletedManualEvents()).toEqual(batches.slice(1));
    expect(()=>db.restoreDeletedManualEvents("invalid")).toThrow();
    expect(()=>db.discardDeletedManualEvents({id:batches[1].id})).toThrow();
  });
});
