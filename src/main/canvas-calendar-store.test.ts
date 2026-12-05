import {CALENDAR_DB_SCHEMA_VERSION} from "../shared/fixed-calendar-model";
import {afterEach,describe,expect,it} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {FixedCalendarStore} from "./fixed-calendar-store";
import {backupBeforeMigration} from "./local-backup";
import type {CanvasCalendarEvent} from "../shared/canvas-calendar-model";
import {toLocalCanvasSlot} from "../shared/canvas-calendar-model";

const origin="https://canvas.example.edu";
const remote:CanvasCalendarEvent={
  id:72,courseId:9,title:"Calculus lecture",
  startAt:"2026-11-12T09:00:00Z",endAt:"2026-11-12T10:00:00Z",allDayDate:null,
};
const folders:string[]=[];
const stores:FixedCalendarStore[]=[];
let active:{origin:string;accountId:number}|null={origin,accountId:44};
function db(){
  const store=new FixedCalendarStore(":memory:",()=>[],()=>active);
  stores.push(store);return store;
}
afterEach(()=>{
  while(stores.length)stores.pop()!.close();
  for(const folder of folders.splice(0))rmSync(folder,{recursive:true,force:true});
  active={origin,accountId:44};
});
describe("Canvas calendar cache is private, durable and user-controlled",()=>{
  it("deduplicates and updates only the matching account/course without touching personal events",()=>{
    const store=db();
    const manual=store.create({title:"Personal class",day:"2026-11-12",
      startMinute:600,durationMinutes:60,weeks:1})[0];
    expect(store.reconcileCanvasCourse(origin,44,9,[remote])).toMatchObject({created:1,changed:0});
    expect(store.reconcileCanvasCourse(origin,44,9,[remote]).created).toBe(0);
    const original=store.listCanvasEvents(origin,44)[0];
    const revised={...remote,title:"Updated lecture"};
    expect(store.reconcileCanvasCourse(origin,44,9,[revised]).changed).toBe(1);
    expect(store.listCanvasEvents(origin,44)[0]).toMatchObject({id:original.id,title:revised.title});
    expect(store.reconcileCanvasCourse(origin,45,9,[remote]).created).toBe(1);
    expect(store.listCanvasEvents(origin,45)).toHaveLength(1);
    expect(store.listCanvasEvents(origin,44)).toHaveLength(1);
    expect(store.list()).toMatchObject([{id:manual.id,title:"Personal class"}]);
    active={origin,accountId:45};
    expect(store.listForDisplay().filter(x=>x.source==="canvas")).toHaveLength(1);
    active=null;
    expect(store.listForDisplay()).toHaveLength(1);
    expect(store.busySlots()).toHaveLength(1);
  });
  it("keeps hidden events hidden during sync and removes them only after six months",()=>{
    const store=db();
    store.reconcileCanvasCourse(origin,44,9,[remote]);
    const item=store.listCanvasEvents(origin,44)[0];
    const hiddenAt=new Date("2026-11-11T10:00:00Z");
    expect(store.setCanvasEventVisibility(item.id,false,hiddenAt)).toBe(true);
    store.reconcileCanvasCourse(origin,44,9,[{...remote,title:"Renamed"}]);
    const hidden=store.listCanvasEvents(origin,44)[0];
    expect(hidden).toMatchObject({id:item.id,title:"Calculus lecture",visible:false,
      retentionExpiresAt:"2027-05-11T10:00:00.000Z"});
    expect(store.busySlots()).toEqual([]);
    active={origin,accountId:45};
    expect(()=>store.setCanvasEventVisibility(item.id,true)).toThrow("active account");
    active={origin,accountId:44};
    expect(store.purgeExpiredHiddenCanvasEvents(new Date("2027-05-10T10:00:00Z"))).toBe(0);
    expect(store.setCanvasEventVisibility(item.id,true)).toBe(true);
    expect(store.listCanvasEvents(origin,44)[0].visible).toBe(true);
    store.setCanvasEventVisibility(item.id,false,hiddenAt);
    expect(store.purgeExpiredHiddenCanvasEvents(new Date("2027-05-12T10:00:00Z"))).toBe(1);
  });
  it("marks remote removals for review instead of deleting and unblocks study time",()=>{
    const store=db();
    store.reconcileCanvasCourse(origin,44,9,[remote]);
    expect(store.busySlots()).toHaveLength(1);
    expect(store.reconcileCanvasCourse(origin,44,9,[]).missing).toBe(1);
    expect(store.listCanvasEvents(origin,44)[0].missing).toBe(true);
    expect(store.busySlots()).toHaveLength(0);
    store.reconcileCanvasCourse(origin,44,9,[remote]);
    expect(store.listCanvasEvents(origin,44)[0].missing).toBe(false);
  });
  it("rejects unrepresentable local slots without corrupting other events",()=>{
    const store=db();
    const bad={...remote,endAt:"2026-11-14T09:00:00Z"};
    expect(()=>store.reconcileCanvasCourse(origin,44,9,[remote,bad])).toThrow("Invalid Canvas calendar reconciliation");
    expect(store.reconcileCanvasCourse(origin,44,9,[{...bad,id:73}]).skipped).toBe(1);
    expect(store.listCanvasEvents(origin,44)).toHaveLength(0);
    expect(toLocalCanvasSlot({...remote,allDayDate:"2026-11-12"})).toMatchObject({
      day:"2026-11-12",startMinute:0,durationMinutes:1440});
    expect(toLocalCanvasSlot({...remote,startAt:null})).toBeNull();
  });
  const at=(day:number,hour:number,minute:number)=>new Date(2026,10,day,hour,minute).toISOString();
  const overnight={...remote,startAt:at(11,23,55),endAt:at(12,0,20)};
  it("projects one remote overnight interval into both calendar days and planner slots",()=>{
    const store=db();
    expect(store.reconcileCanvasCourse(origin,44,9,[overnight])).toMatchObject({created:1,skipped:0});
    const [cached]=store.listCanvasEvents(origin,44);
    expect(cached).toMatchObject({day:"2026-11-11",startMinute:1435,durationMinutes:25});
    expect(store.listForDisplay()).toMatchObject([
      {id:cached.id,day:"2026-11-11",startMinute:1435,durationMinutes:5},
      {visibilityId:cached.id,day:"2026-11-12",startMinute:0,durationMinutes:20},
    ]);
    expect(new Set(store.listForDisplay().map(row=>row.id)).size).toBe(2);
    expect(store.busySlots()).toEqual([
      {day:"2026-11-11",startMinute:1435,durationMinutes:5},
      {day:"2026-11-12",startMinute:0,durationMinutes:20},
    ]);
    expect(store.reconcileCanvasCourse(origin,44,9,[overnight])).toMatchObject({created:0,changed:0});
    const sameDay={...overnight,startAt:at(11,23,30),endAt:at(12,0,0)};
    expect(store.reconcileCanvasCourse(origin,44,9,[sameDay])).toMatchObject({created:0,changed:1});
    expect(store.listForDisplay()).toMatchObject([
      {id:cached.id,day:"2026-11-11",startMinute:1410,durationMinutes:30},
    ]);
  });
  it("hides or restores both slices together, and excludes both when the source is missing",()=>{
    const store=db();
    store.reconcileCanvasCourse(origin,44,9,[overnight]);
    const rows=store.listForDisplay();
    const continuation=rows[1];
    if(continuation.source!=="canvas")throw Error("Expected Canvas segment");
    const visibilityId=continuation.visibilityId!;
    expect(store.setCanvasEventVisibility(visibilityId,false)).toBe(true);
    expect(store.busySlots()).toEqual([]);
    store.reconcileCanvasCourse(origin,44,9,[{...overnight,title:"Updated"}]);
    expect(store.listForDisplay()).toMatchObject([{visible:false},{visible:false}]);
    active={origin,accountId:9};
    expect(store.listForDisplay()).toEqual([]);
    expect(()=>store.setCanvasEventVisibility(visibilityId,true)).toThrow("active account");
    active={origin,accountId:44};
    expect(store.setCanvasEventVisibility(visibilityId,true)).toBe(true);
    expect(store.busySlots()).toHaveLength(2);
    expect(store.reconcileCanvasCourse(origin,44,9,[])).toMatchObject({missing:1});
    expect(store.listForDisplay()).toMatchObject([{missing:true},{missing:true}]);
    expect(store.busySlots()).toEqual([]);
  });
  it("rejects spans longer than 24 hours and silently unrepresentable sub-minute endpoints",()=>{
    expect(toLocalCanvasSlot({...overnight,endAt:at(12,23,56)})).toBeNull();
    expect(toLocalCanvasSlot({...overnight,startAt:overnight.startAt.replace(".000Z",".500Z"),
      endAt:overnight.endAt.replace(".000Z",".500Z")})).toBeNull();
  });
  it("preserves v2 data with a verified pre-v3 backup",async()=>{
    const folder=mkdtempSync(join(tmpdir(),"ate-calendar-canvas-"));folders.push(folder);
    const path=join(folder,"ate-fixed-calendar.sqlite");
    const first=new FixedCalendarStore(path);
    const saved=first.create({title:"Legacy",day:"2026-11-12",
      startMinute:700,durationMinutes:60,weeks:1})[0];
    first.close();
    const old=new DatabaseSync(path);
    old.exec("DROP TABLE fixed_deleted_events; DROP TABLE fixed_delete_batches; DROP TABLE manual_calendar_sync_outbox; DROP TABLE manual_calendar_sync_enrollment; "+
      "DROP TABLE manual_calendar_sync_legacy_outbox; DROP TABLE manual_calendar_sync_legacy_enrollment; "+
      "DROP INDEX canvas_calendar_scope; DROP TABLE canvas_calendar_events; ALTER TABLE fixed_events DROP COLUMN local_location; ALTER TABLE fixed_events DROP COLUMN local_notes; PRAGMA user_version=2;");
    old.close();
    const backupFolder=await backupBeforeMigration(folder,"ate-fixed-calendar.sqlite",CALENDAR_DB_SCHEMA_VERSION);
    expect(backupFolder).toBeTruthy();
    const preserved=new DatabaseSync(join(backupFolder!,"ate-fixed-calendar.sqlite"),{readOnly:true});
    expect((preserved.prepare("PRAGMA user_version").get() as {user_version:number}).user_version).toBe(2);
    preserved.close();
    const restored=new FixedCalendarStore(path,()=>[],()=>active);
    expect(restored.list()).toMatchObject([{id:saved.id}]);
    expect(restored.reconcileCanvasCourse(origin,44,9,[remote]).created).toBe(1);
    restored.close();
  }, 15_000);
});
