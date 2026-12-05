import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {expect,it} from "vitest";
import {LOCAL_DB_SCHEMA_VERSION,TASK_STATUS_CHANGED,isActiveTask,taskStatus,type TaskStatus} from "../shared/local-model";
import {LocalStore} from "./local-store";
import {PlanningStore} from "./planning-store";
import {workbenchTaskSummary} from "../shared/workbench-data";
import type {PersonalSyncChange} from "../shared/personal-sync-contract";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";

const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";
function move(db:LocalStore,id:string,status:TaskStatus,expectedStatus:TaskStatus){
  return db.setTaskStatus({id,status,expectedStatus});
}

it("supports all five states, rejects stale or malformed updates, and syncs only the original completion flag",()=>{
  const db=new LocalStore(":memory:");
  try{
    const task=db.createTask({title:"Study"});
    db.setTaskSyncEnabled(task.id,true,owner);
    const outbox=db.listPersonalSyncOutbox(owner);
    expect(taskStatus(task)).toBe("todo");
    expect(move(db,task.id,"in_progress","todo")).toMatchObject({localProgress:"in_progress",completed:false});
    expect(()=>move(db,task.id,"cancelled","todo")).toThrow(TASK_STATUS_CHANGED);
    expect(()=>db.setTaskStatus({id:task.id,status:"completed",expectedStatus:"in_progress",completed:true})).toThrow();
    expect(()=>db.setTaskStatus({id:task.id,status:"constructor",expectedStatus:"in_progress"})).toThrow();
    expect(move(db,task.id,"deferred","in_progress")).toMatchObject({localProgress:"deferred",completed:false});
    expect(move(db,task.id,"cancelled","deferred")).toMatchObject({localProgress:"cancelled",completed:false,updatedAt:task.updatedAt});
    expect(db.listPersonalSyncOutbox(owner)).toEqual(outbox);
    expect(move(db,task.id,"completed","cancelled")).toMatchObject({completed:true});
    const serialized=JSON.parse(db.listPersonalSyncOutbox(owner)[0].payload!);
    expect(serialized).toMatchObject({completed:true});
    expect(serialized).not.toHaveProperty("localProgress");
    expect(taskStatus(move(db,task.id,"todo","completed"))).toBe("todo");
    expect(JSON.parse(db.listPersonalSyncOutbox(owner)[0].payload!)).toMatchObject({completed:false});
  }finally{db.close();}
});

it("keeps local progress for Canvas refresh/hide/restore and clears it on actual legacy completion changes",()=>{
  const db=new LocalStore(":memory:");
  const origin="https://canvas.example.test";
  const remote={id:1,courseId:2,name:"Assignment",dueAt:null,htmlUrl:null,pointsPossible:100};
  try{
    const {taskId}=db.importCanvasAssignment(origin,3,remote);
    move(db,taskId,"deferred","todo");
    db.syncImportedCanvasAssignments(origin,3,2,[{...remote,name:"Updated"}]);
    expect(db.listTasks()[0]).toMatchObject({title:"Updated",localProgress:"deferred"});
    db.removeTask(taskId);
    expect(()=>move(db,taskId,"todo","deferred")).toThrow("hidden");
    db.setCanvasTaskVisibility(taskId,true);
    expect(taskStatus(db.listTasks()[0])).toBe("deferred");
    expect(taskStatus(db.updateTask({id:taskId,completed:false}))).toBe("deferred");
    expect(taskStatus(db.updateTask({id:taskId,completed:true}))).toBe("completed");
    expect(taskStatus(db.updateTask({id:taskId,completed:false}))).toBe("todo");
  }finally{db.close();}
});

it("keeps deferred and cancelled out of new planning, rejects an ineligible old candidate, and preserves confirmed blocks",()=>{
  const db=new LocalStore(":memory:"),p=new PlanningStore(":memory:");
  const prefs={startDate:"2026-12-05",days:1,dailyStart:"18:00",dailyEnd:"21:00",minutesPerTask:45};
  const now=new Date("2026-12-04T12:00:00Z");
  try{
    const a=db.createTask({title:"First"}),b=db.createTask({title:"Second"});
    move(db,a.id,"in_progress","todo");
    const preview=p.propose(prefs,db.listTasks(),now);
    expect(preview.blocks).toHaveLength(2);
    const first=preview.blocks.find(x=>x.taskId===a.id)!;
    const second=preview.blocks.find(x=>x.taskId===b.id)!;
    const apply=(blockId:string)=>p.apply({proposalId:preview.id,blockIds:[blockId],edits:[]},db.listTasks(),now);
    const confirmed=apply(first.id).blocks[0];
    move(db,a.id,"cancelled","in_progress");
    move(db,b.id,"deferred","todo");
    expect(p.listCommitted()).toEqual([confirmed]);
    expect(p.propose(prefs,db.listTasks(),now).blocks).toEqual([]);
    expect(db.listTasks().filter(isActiveTask)).toEqual([]);
    expect(workbenchTaskSummary(db.listTasks(),prefs.startDate).preview).toEqual([]);
    expect(()=>apply(second.id)).toThrow("changed");
    expect(()=>p.createManualBlock({taskId:b.id,day:prefs.startDate,startMinute:1170,durationMinutes:45},db.listTasks(),now))
      .toThrow("incomplete task");
    expect(()=>p.proposeFromAI(prefs,db.listTasks(),[{taskId:b.id,day:prefs.startDate,startMinute:1170}],now))
      .toThrow("unknown or unavailable task");
    move(db,b.id,"todo","deferred");
    expect(p.propose(prefs,db.listTasks(),now).blocks[0]?.taskId).toBe(b.id);
  }finally{p.close();db.close();}
});


it("uses the same state after remote completion and reopen, while remote title changes keep the local state",()=>{
  const db=new LocalStore(":memory:");
  const id="9db8a5cb-1d6c-4e93-807e-e18be4b482a1";
  const patch=(version:number,completed:boolean):PersonalSyncChange=>({
    cursor:String(version),entityType:"personal-task",entityId:id,version,deleted:false,
    updatedAt:`2026-12-0${version}T08:00:00.000Z`,
    payload:{title:"Remote "+version,description:"",dueDate:null,priority:"normal",completed},
  });
  try{
    db.applyRemotePersonalTaskChanges(owner,[patch(1,false)]);
    move(db,id,"in_progress","todo");
    db.applyRemotePersonalTaskChanges(owner,[patch(2,false)]);
    expect(db.listTasks()[0]).toMatchObject({title:"Remote 2",localProgress:"in_progress"});
    db.applyRemotePersonalTaskChanges(owner,[patch(3,true)]);
    expect(taskStatus(db.listTasks()[0])).toBe("completed");
    db.applyRemotePersonalTaskChanges(owner,[patch(4,false)]);
    expect(taskStatus(db.listTasks()[0])).toBe("todo");
  }finally{db.close();}
});

it("migrates v15 without changing legacy task completion, and restores private status from backup",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-task-progress-")),dest=root+"-restored";
  const path=join(root,"study-anchor-tasks.sqlite");
  try{
    const start=new LocalStore(path);
    const a=start.createTask({title:"A"}),b=start.createTask({title:"B"});
    start.updateTask({id:b.id,completed:true});
    start.close();
    const old=new DatabaseSync(path);
    old.exec("DROP TRIGGER clear_progress_on_completion_change; DROP TABLE task_progress; PRAGMA user_version=15");
    old.close();
    expect(await backupBeforeMigration(root,"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION)).toBeTruthy();
    const db=new LocalStore(path);
    try{
      expect(db.listTasks().map(taskStatus)).toEqual(["todo","completed"]);
      move(db,a.id,"in_progress","todo");
      const backup=await createLocalBackup(root,[{name:"tasks",store:db}]);
      const checked=await inspectRecoveryFolder(backup.folder);
      expect(checked.databases).toMatchObject([{userVersion:LOCAL_DB_SCHEMA_VERSION,sha256Verified:true}]);
      await recoverToNewProfile({folder:backup.folder,destination:dest,activeUserData:root,expectedFingerprint:checked.fingerprint});
      expect(db.removeTask(a.id)).toBe(true);
      const sql=new DatabaseSync(path,{readOnly:true});
      try{expect(sql.prepare("SELECT COUNT(*) AS n FROM task_progress").get()).toMatchObject({n:0});}
      finally{sql.close();}
    }finally{db.close();}
    const restored=new LocalStore(join(dest,"study-anchor-tasks.sqlite"));
    try{expect(restored.listTasks().map(taskStatus)).toEqual(["in_progress","completed"]);}
    finally{restored.close();}
  }finally{rmSync(root,{recursive:true,force:true});rmSync(dest,{recursive:true,force:true});}
},15_000);
