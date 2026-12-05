import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {expect,it} from "vitest";
import {LocalStore} from "./local-store";
import {PlanningStore} from "./planning-store";
import {LOCAL_DB_SCHEMA_VERSION} from "../shared/local-model";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";

const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";

it("sets and clears estimates with stale-write and input checks, without modifying synced tasks",()=>{
  const db=new LocalStore(":memory:");
  try{
    const task=db.createTask({title:"Revision"});
    db.setTaskSyncEnabled(task.id,true,owner);
    const outbox=db.listPersonalSyncOutbox(owner);
    const set={taskId:task.id,minutes:90,expectedMinutes:null};
    expect(db.readTaskEstimate(task.id)).toBeNull();
    expect(db.updateTaskEstimate(set)).toBe(90);
    expect(db.updateTaskEstimate({...set,expectedMinutes:90,minutes:480})).toBe(480);
    expect(()=>db.updateTaskEstimate(set)).toThrow("已改变");
    for(const minutes of [0,16,495,NaN,Infinity,"45",undefined]){
      expect(()=>db.updateTaskEstimate({...set,expectedMinutes:480,minutes})).toThrow();
    }
    expect(()=>db.updateTaskEstimate({...set,id:owner})).toThrow();
    expect(()=>db.updateTaskEstimate({...set,expectedMinutes:"480"})).toThrow();
    expect(()=>db.readTaskEstimate("bad id")).toThrow();
    expect(db.readTaskEstimate(task.id)).toBe(480);
    expect(db.updateTaskEstimate({...set,expectedMinutes:480,minutes:null})).toBeNull();
    expect(db.listPersonalSyncOutbox(owner)).toEqual(outbox);
    expect(db.listTasks()).toEqual([task]);
  }finally{db.close();}
});

it("keeps Canvas estimates private across refresh, hide, and restore",()=>{
  const db=new LocalStore(":memory:");
  const origin="https://canvas.example.test";
  const item={id:1,courseId:2,name:"Assignment",dueAt:null,htmlUrl:null,pointsPossible:100};
  try{
    const {taskId}=db.importCanvasAssignment(origin,3,item);
    const edit={taskId,minutes:45,expectedMinutes:null};
    db.updateTaskEstimate(edit);
    db.syncImportedCanvasAssignments(origin,3,2,[{...item,name:"Updated assignment"}]);
    expect(db.listTasks()[0]).toMatchObject({title:"Updated assignment",completed:false});
    expect(db.listTasks()[0]).not.toHaveProperty("estimate");
    expect(db.readTaskEstimate(taskId)).toBe(45);
    db.removeTask(taskId);
    expect(()=>db.readTaskEstimate(taskId)).toThrow("隐藏");
    expect(()=>db.updateTaskEstimate({...edit,expectedMinutes:45,minutes:60})).toThrow("隐藏");
    db.setCanvasTaskVisibility(taskId,true);
    expect(db.readTaskEstimate(taskId)).toBe(45);
  }finally{db.close();}
});

it("uses task estimates only in new offline candidates, preserving capacity, defaults and confirmed slots",()=>{
  const db=new LocalStore(":memory:");
  const prefs={startDate:"2026-12-05",days:1,dailyStart:"18:00",dailyEnd:"21:00",minutesPerTask:45};
  const now=new Date("2026-12-04T12:00:00Z");
  const p=new PlanningStore(":memory:",()=>[{day:prefs.startDate,startMinute:1080,durationMinutes:15}],
    id=>db.readTaskEstimate(id));
  try{
    const known=db.createTask({title:"A",dueDate:prefs.startDate,priority:"high"});
    const oversized=db.createTask({title:"B",dueDate:prefs.startDate});
    const fallback=db.createTask({title:"C"});
    db.updateTaskEstimate({taskId:known.id,minutes:90,expectedMinutes:null});
    db.updateTaskEstimate({taskId:oversized.id,minutes:195,expectedMinutes:null});
    const tasks=db.listTasks();
    const ai=p.proposeFromAI(prefs,[known],[{taskId:known.id,day:prefs.startDate,startMinute:1095}],now);
    expect(ai.blocks[0].durationMinutes).toBe(45);
    const preview=p.propose(prefs,tasks,now);
    expect(preview.blocks.map(b=>[b.taskId,b.startMinute,b.durationMinutes])).toEqual([
      [known.id,1095,90],[fallback.id,1185,45],
    ]);
    expect(preview.skipped).toEqual([{taskId:oversized.id,reason:expect.stringContaining("可用时间不足")}]);
    const first=preview.blocks[0];
    expect(p.apply({proposalId:preview.id,blockIds:[first.id],edits:[]},tasks,now).blocks[0].durationMinutes).toBe(90);
    db.updateTaskEstimate({taskId:known.id,minutes:null,expectedMinutes:90});
    expect(p.listCommitted()[0].durationMinutes).toBe(90);
    expect(p.propose(prefs,[known],now).blocks).toHaveLength(0);
    p.undo(p.batches()[0].id);
    expect(p.propose(prefs,[known],now).blocks[0].durationMinutes).toBe(45);
  }finally{p.close();db.close();}
});

it("migrates v13 without losing subtasks, backs up and restores estimates, cascades on deletion",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-estimates-")),dest=root+"-recovered";
  const file=join(root,"study-anchor-tasks.sqlite");
  try{
    let db=new LocalStore(file);
    const task=db.createTask({title:"Homework"});
    const children=db.mutateSubtask({taskId:task.id,action:"create",title:"Find notes"});
    db.close();
    const old=new DatabaseSync(file);
    old.exec("DROP TABLE task_estimates; PRAGMA user_version=13");
    old.close();
    expect(await backupBeforeMigration(root,"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION)).toBeTruthy();
    db=new LocalStore(file);
    try{
      expect(db.listSubtasks(task.id)).toEqual(children);
      expect(db.readTaskEstimate(task.id)).toBeNull();
      db.updateTaskEstimate({taskId:task.id,minutes:60,expectedMinutes:null});
      const backup=await createLocalBackup(root,[{name:"tasks",store:db}]);
      const scanned=await inspectRecoveryFolder(backup.folder);
      expect(scanned.databases).toMatchObject([{userVersion:LOCAL_DB_SCHEMA_VERSION,sha256Verified:true}]);
      await recoverToNewProfile({folder:backup.folder,destination:dest,activeUserData:root,
        expectedFingerprint:scanned.fingerprint});
      db.removeTask(task.id);
      const query=new DatabaseSync(file,{readOnly:true});
      try{expect(query.prepare("SELECT COUNT(*) AS n FROM task_estimates").get()).toMatchObject({n:0});}
      finally{query.close();}
    }finally{db.close();}
    const restored=new LocalStore(join(dest,"study-anchor-tasks.sqlite"));
    try{expect(restored.readTaskEstimate(task.id)).toBe(60);}
    finally{restored.close();}
  }finally{
    rmSync(root,{recursive:true,force:true});
    rmSync(dest,{recursive:true,force:true});
  }
},15_000);
