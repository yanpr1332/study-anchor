import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {expect,it} from "vitest";
import {LocalStore} from "./local-store";
import {PlanningStore} from "./planning-store";
import {LOCAL_DB_SCHEMA_VERSION,isActionableTask} from "../shared/local-model";
import {MAX_TASK_DEPENDENCIES,TASK_DEPENDENCY_ERRORS} from "../shared/task-dependency-model";
import {backupBeforeMigration,createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";

const owner="aae9ac05-b37d-4898-aee4-5848fa28e01b";
const add=(db:LocalStore,taskId:string,prerequisiteId:string)=>db.mutateTaskDependency({action:"add",taskId,prerequisiteId});
const drop=(db:LocalStore,taskId:string,id:string)=>db.mutateTaskDependency({action:"remove",taskId,id});
const prefs={startDate:"2026-12-05",days:1,dailyStart:"18:00",dailyEnd:"21:00",minutesPerTask:45};
const now=new Date("2026-12-04T12:00:00Z");

it("handles subsets, direct/transitive cycles, stale or cross-task removal and private save",()=>{
  const db=new LocalStore(":memory:");
  try{
    const a=db.createTask({title:"A"}),b=db.createTask({title:"B"}),c=db.createTask({title:"C"});
    db.setTaskSyncEnabled(a.id,true,owner);
    const outbox=db.listPersonalSyncOutbox(owner);
    const [edge]=add(db,a.id,b.id);
    add(db,b.id,c.id);
    expect(()=>add(db,a.id,a.id)).toThrow(TASK_DEPENDENCY_ERRORS.cycle);
    expect(()=>add(db,c.id,a.id)).toThrow(TASK_DEPENDENCY_ERRORS.cycle);
    expect(()=>add(db,a.id,b.id)).toThrow(TASK_DEPENDENCY_ERRORS.duplicate);
    expect(()=>drop(db,b.id,edge.id)).toThrow(TASK_DEPENDENCY_ERRORS.missing);
    expect(()=>db.mutateTaskDependency({action:"add",taskId:a.id,prerequisiteId:c.id,hidden:true})).toThrow();
    expect(drop(db,a.id,edge.id)).toEqual([]);
    const [readded]=add(db,a.id,b.id);
    expect(readded.id).not.toBe(edge.id);
    expect(()=>drop(db,a.id,edge.id)).toThrow(TASK_DEPENDENCY_ERRORS.missing);
    expect(db.listTasks().find(t=>t.id===a.id)).toEqual({...a,hasUnmetDependencies:true});
    expect(db.listPersonalSyncOutbox(owner)).toEqual(outbox);
  }finally{db.close();}
});

it("blocks new plans and stale application until prerequisites complete, but does not move confirmed blocks",()=>{
  const db=new LocalStore(":memory:"),p=new PlanningStore(":memory:");
  try{
    const a=db.createTask({title:"Target",dueDate:prefs.startDate}),b=db.createTask({title:"Prerequisite"});
    const preview=p.propose(prefs,db.listTasks(),now);
    const first=preview.blocks.find(x=>x.taskId===a.id)!;
    const apply=()=>p.apply({proposalId:preview.id,blockIds:[first.id],edits:[]},db.listTasks(),now);
    add(db,a.id,b.id);
    expect(()=>apply()).toThrow("changed");
    const plan=p.propose(prefs,db.listTasks(),now);
    expect(plan.blocks.map(x=>x.taskId)).toEqual([b.id]);
    expect(plan.skipped).toEqual([{taskId:a.id,reason:"前置任务尚未完成或不可用"}]);
    expect(()=>p.createManualBlock({taskId:a.id,day:prefs.startDate,startMinute:1080,durationMinutes:45},db.listTasks(),now))
      .toThrow("unmet dependencies");
    expect(()=>p.proposeFromAI(prefs,db.listTasks(),[{taskId:a.id,day:prefs.startDate,startMinute:1080}],now))
      .toThrow("unknown or unavailable task");
    db.updateTask({id:b.id,completed:true});
    expect(db.listTaskDependencies(a.id)[0].state).toBe("ready");
    expect(db.listTasks().filter(isActionableTask).map(x=>x.id)).toEqual([a.id]);
    const result=apply();
    db.updateTask({id:b.id,completed:false});
    expect(db.listTaskDependencies(a.id)[0].state).toBe("unfinished");
    expect(p.listCommitted()).toEqual(result.blocks);
  }finally{p.close();db.close();}
});

it("blocks hidden or deleted prerequisites without exposing hidden task titles",()=>{
  const db=new LocalStore(":memory:");
  try{
    const a=db.createTask({title:"Personal"});
    const origin="https://canvas.example.test";
    const {taskId}=db.importCanvasAssignment(origin,3,{id:1,courseId:2,name:"Canvas prerequisite",
      dueAt:null,htmlUrl:null,pointsPossible:100});
    const [edge]=add(db,a.id,taskId);
    db.updateTask({id:taskId,completed:true});
    expect(db.listTaskDependencies(a.id)[0].state).toBe("ready");
    db.removeTask(taskId);
    expect(db.listTaskDependencies(a.id)[0]).toMatchObject({state:"hidden",title:null});
    expect(db.listTasks().find(t=>t.id===a.id)?.hasUnmetDependencies).toBe(true);
    db.setCanvasTaskVisibility(taskId,true);
    expect(db.listTaskDependencies(a.id)[0].state).toBe("ready");
    drop(db,a.id,edge.id);
    const other=db.createTask({title:"Other"});
    const [newEdge]=add(db,a.id,other.id);
    db.removeTask(other.id);
    expect(db.listTaskDependencies(a.id)[0]).toMatchObject({state:"missing",title:null});
    drop(db,a.id,newEdge.id);
    expect(db.listTasks().find(t=>t.id===a.id)?.hasUnmetDependencies).toBeUndefined();
  }finally{db.close();}
});

it("enforces the per-task bound",()=>{
  const db=new LocalStore(":memory:");
  try{
    const a=db.createTask({title:"Target"});
    for(let i=0;i<MAX_TASK_DEPENDENCIES;i++)
      add(db,a.id,db.createTask({title:String(i)}).id);
    expect(()=>add(db,a.id,db.createTask({title:"Extra"}).id)).toThrow(TASK_DEPENDENCY_ERRORS.full);
    expect(db.listTaskDependencies(a.id)).toHaveLength(MAX_TASK_DEPENDENCIES);
  }finally{db.close();}
});

it("migrates v16, restores dependencies and cleans them up when deleting their owner task",async()=>{
  const root=mkdtempSync(join(tmpdir(),"sa-dep-")),dest=root+"-restored";
  const path=join(root,"study-anchor-tasks.sqlite");
  try{
    const initial=new LocalStore(path);
    const a=initial.createTask({title:"A"}),b=initial.createTask({title:"B"});initial.close();
    const old=new DatabaseSync(path);old.exec("DROP TABLE task_dependencies; PRAGMA user_version=16");old.close();
    expect(await backupBeforeMigration(root,"study-anchor-tasks.sqlite",LOCAL_DB_SCHEMA_VERSION)).toBeTruthy();
    const db=new LocalStore(path);
    try{
      expect(db.listTaskDependencies(a.id)).toEqual([]);
      add(db,a.id,b.id);
      const backup=await createLocalBackup(root,[{name:"tasks",store:db}]);
      const inspected=await inspectRecoveryFolder(backup.folder);
      await recoverToNewProfile({folder:backup.folder,destination:dest,activeUserData:root,
        expectedFingerprint:inspected.fingerprint});
      expect(db.removeTask(a.id)).toBe(true);
      const sql=new DatabaseSync(path,{readOnly:true});
      try{expect(sql.prepare("SELECT COUNT(*) AS n FROM task_dependencies").get()).toMatchObject({n:0});}
      finally{sql.close();}
    }finally{db.close();}
    const restored=new LocalStore(join(dest,"study-anchor-tasks.sqlite"));
    try{expect(restored.listTaskDependencies(a.id)[0]).toMatchObject({prerequisiteId:b.id,state:"unfinished"});}
    finally{restored.close();}
  }finally{rmSync(root,{recursive:true,force:true});rmSync(dest,{recursive:true,force:true});}
},15_000);
