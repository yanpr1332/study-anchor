import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import type { LocalTask } from "../shared/local-model";
import { isActionableTask,parseTaskId } from "../shared/local-model";
import { isAIPlanDuration, MAX_AI_PLAN_SLOTS, type AIPlanSlot } from "../shared/ai-plan-model";
import {timesOverlap,type BusySlot} from "../shared/fixed-calendar-model";
import {
  dayOffset, eligiblePlanningTasks, parsePlanApply, parsePlanningSettings, parseMinute, planningRestSlot,
  parseManualBlockInput, parseCommittedBlockEdit, minuteString,
  validCivilDay, MAX_PLAN_SELECTION,
  type PlanBlock, type PlanningSettings, type ScheduleSlot, type PlanProposal, type AppliedPlanBatch,
} from "../shared/planning-model";

const MAX_PROPOSALS=15;
const MAX_TASKS=100;
interface BlockRow {
  id:string;proposal_id:string;task_id:string;task_title:string;
  task_updated_at:string;task_due_date:string|null;day:string;
  start_minute:number;duration_minutes:number;rationale:string;
  state:"proposed"|"applied";batch_id:string|null;
}
function toBlock(row:BlockRow):PlanBlock {
  return {id:row.id,taskId:row.task_id,taskTitle:row.task_title,
    taskUpdatedAt:row.task_updated_at,taskDueDate:row.task_due_date,day:row.day,
    startMinute:row.start_minute,durationMinutes:row.duration_minutes,
    rationale:row.rationale,state:row.state,batchId:row.batch_id};
}
function overlaps(a:{day:string;startMinute:number;durationMinutes:number},
                  b:{day:string;startMinute:number;durationMinutes:number}):boolean {
  return a.day===b.day && a.startMinute < b.startMinute+b.durationMinutes &&
    b.startMinute < a.startMinute+a.durationMinutes;
}

const GRID_MINUTES=15;

function freePlanningSlots(day:string,start:number,end:number,busy:readonly BusySlot[]):ScheduleSlot[]{
  const gaps:ScheduleSlot[]=[];
  let freeStart=start;
  const addGap=(until:number)=>{
    const startMinute=Math.ceil(freeStart/GRID_MINUTES)*GRID_MINUTES;
    const durationMinutes=Math.floor((until-startMinute)/GRID_MINUTES)*GRID_MINUTES;
    if(durationMinutes>=GRID_MINUTES)gaps.push({day,startMinute,durationMinutes});
  };
  for(const slot of busy){
    if(slot.startMinute>=end)break;
    const busyEnd=slot.startMinute+slot.durationMinutes;
    if(busyEnd<=freeStart)continue;
    addGap(slot.startMinute);
    freeStart=busyEnd;
  }
  addGap(end);
  return gaps;
}

function beyondDeadline(day:string,due:string|null,windowStart:string):boolean {
  // Preserve the ability to make progress on tasks already overdue before the window.
  return due!==null && due>=windowStart && day>due;
}

/** Distinct local SQLite authority for candidate schedule, not task mutation. */
export class PlanningStore {
  private readonly db:DatabaseSync;
  constructor(path:string,private readonly fixedBusy:()=>BusySlot[]=()=>[],
    private readonly offlineEstimate:(taskId:string)=>number|null=()=>null){
    if(path!==":memory:")mkdirSync(dirname(path),{recursive:true});
    this.db=new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000");
    if(path!==":memory:")this.db.exec("PRAGMA journal_mode=WAL");
    const version=(this.db.prepare("PRAGMA user_version").get() as {user_version:number}).user_version;
    if(version>2)throw Error("A newer application created this planning database");
    if(version===0)this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE plan_proposals(
        id TEXT PRIMARY KEY,created_at TEXT NOT NULL,
        settings_json TEXT NOT NULL,skipped_json TEXT NOT NULL
      );
      CREATE TABLE plan_blocks(
        id TEXT PRIMARY KEY,proposal_id TEXT NOT NULL REFERENCES plan_proposals(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL,task_title TEXT NOT NULL,
        task_updated_at TEXT NOT NULL,task_due_date TEXT,
        day TEXT NOT NULL,start_minute INTEGER NOT NULL,
        duration_minutes INTEGER NOT NULL,rationale TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN('proposed','applied')),batch_id TEXT
      );
      CREATE INDEX plan_blocks_day ON plan_blocks(day,state);
      CREATE TABLE applied_batches(id TEXT PRIMARY KEY,applied_at TEXT NOT NULL);
      PRAGMA user_version=1;
      COMMIT;
    `);
    if(version<=1){
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec("ALTER TABLE plan_proposals ADD COLUMN source TEXT NOT NULL DEFAULT 'generated' " +
          "CHECK(source IN ('generated','manual'))");
        this.db.exec("PRAGMA user_version=2");
        this.db.exec("COMMIT");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
  }
  close():void{this.db.close();}
  async backupTo(path:string):Promise<number>{return backup(this.db,path);}
  private blocksFor(proposalId:string):PlanBlock[]{
    return (this.db.prepare("SELECT * FROM plan_blocks WHERE proposal_id=? ORDER BY day,start_minute")
      .all(proposalId) as unknown as BlockRow[]).map(toBlock);
  }
  listCommitted():PlanBlock[]{
    return (this.db.prepare("SELECT * FROM plan_blocks WHERE state='applied' ORDER BY day,start_minute")
      .all() as unknown as BlockRow[]).map(toBlock);
  }
  proposals():PlanProposal[]{
    const rows=this.db.prepare("SELECT * FROM plan_proposals WHERE source='generated' ORDER BY created_at DESC LIMIT 15")
      .all() as unknown as {id:string;created_at:string;settings_json:string;skipped_json:string}[];
    return rows.map(row=>({id:row.id,createdAt:row.created_at,
      settings:JSON.parse(row.settings_json) as PlanningSettings,
      skipped:JSON.parse(row.skipped_json) as PlanProposal["skipped"],
      blocks:this.blocksFor(row.id)}));
  }
  batches():AppliedPlanBatch[]{
    const rows=this.db.prepare("SELECT a.id,a.applied_at FROM applied_batches a WHERE EXISTS ("+
        "SELECT 1 FROM plan_blocks b JOIN plan_proposals p ON p.id=b.proposal_id "+
        "WHERE b.batch_id=a.id AND b.state='applied' AND p.source='generated') "+
        "ORDER BY a.applied_at DESC LIMIT 50")
      .all() as unknown as {id:string;applied_at:string}[];
    const all=this.listCommitted();
    return rows.map(row=>({id:row.id,appliedAt:row.applied_at,
      blocks:all.filter(block=>block.batchId===row.id)}));
  }

  /**
   * Deterministic and transparent preview; no writes to task/calendar authority.
   * Prefer a single block; split only if the whole duration fits within free slots.
   */
  propose(raw:unknown,tasks:LocalTask[],now=new Date()):PlanProposal {
    const settings=parsePlanningSettings(raw);
    const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),
      String(now.getDate()).padStart(2,"0")].join("-");
    if(settings.startDate<today)throw Error("The planning window must not begin in the past");
    const start=parseMinute(settings.dailyStart),end=parseMinute(settings.dailyEnd);
    const committed=this.listCommitted();
    const busyByDay=new Map<string,BusySlot[]>();
    for(const slot of [...committed,...this.fixedBusy()]){
      const day=busyByDay.get(slot.day)??[];
      day.push(slot);
      busyByDay.set(slot.day,day);
    }
    for(let i=0;i<settings.days&&settings.dailyRest;i++){
      const day=dayOffset(settings.startDate,i),rest=planningRestSlot(settings,day)!;
      const busy=busyByDay.get(day)??[];
      busy.push(rest);
      busyByDay.set(day,busy);
    }
    const planned:PlanBlock[]=[];
    const skipped:PlanProposal["skipped"]=[];
    const candidates=eligiblePlanningTasks(tasks).slice(0,MAX_TASKS);
    const id=randomUUID();
    for(const task of candidates){
      if(task.hasUnmetDependencies){
        skipped.push({taskId:task.id,reason:"前置任务尚未完成或不可用"});
        continue;
      }
      if(committed.some(b=>b.taskId===task.id)){
        skipped.push({taskId:task.id,reason:"该任务已经有确认的时间块"});
        continue;
      }
      const estimate=this.offlineEstimate(task.id);
      const durationMinutes=estimate??settings.minutesPerTask;
      const gaps:ScheduleSlot[]=[];
      for(let i=0;i<settings.days;i++){
        const day=dayOffset(settings.startDate,i);
        if(beyondDeadline(day,task.dueDate,settings.startDate)||
          (task.dueMinute!==undefined&&task.dueDate&&day>task.dueDate))break;
        const busy=(busyByDay.get(day)??[]).sort((a,b)=>a.startMinute-b.startMinute);
        const limit=day===task.dueDate&&task.dueMinute!==undefined?Math.min(end,task.dueMinute):end;
        gaps.push(...freePlanningSlots(day,start,limit,busy));
      }
      const contiguous=gaps.find(gap=>gap.durationMinutes>=durationMinutes);
      const slots:ScheduleSlot[]=[];
      let remaining=durationMinutes;
      for(const gap of contiguous?[contiguous]:gaps){
        const minutes=Math.min(remaining,gap.durationMinutes);
        slots.push({...gap,durationMinutes:minutes});
        remaining-=minutes;
        if(remaining===0)break;
      }
      if(remaining>0){
        skipped.push({taskId:task.id,reason:"截止日前（或规划窗口内）的可用时间不足，未安排部分耗时"});
        continue;
      }
      if(planned.length+slots.length>MAX_PLAN_SELECTION){
        skipped.push({taskId:task.id,reason:`本次候选最多 ${MAX_PLAN_SELECTION} 段，未安排此任务；应用后可再生成`});
        continue;
      }
      const rationale=(task.dueDate
        ? task.dueDate<settings.startDate
          ? `任务已超过截止日 ${task.dueDate}，在窗口内补安排`
          : `按任务截止 ${task.dueDate}${task.dueMinute!==undefined?" "+minuteString(task.dueMinute):""} 排序`
        : "任务没有截止日期；安排在窗口内的空闲时间")+
        (estimate===null?"；采用规划默认时长":"；采用本机任务预计耗时")+
        (slots.length>1?`；分 ${slots.length} 段，共 ${durationMinutes} 分钟`:"");
      for(const slot of slots){
        planned.push({id:randomUUID(),taskId:task.id,taskTitle:task.title,
          taskUpdatedAt:task.updatedAt,taskDueDate:task.dueDate,...slot,
          rationale,state:"proposed",batchId:null});
        const busy=busyByDay.get(slot.day)??[];
        busy.push(slot);
        busyByDay.set(slot.day,busy);
      }
    }
    const proposal:PlanProposal={id,createdAt:now.toISOString(),settings,blocks:planned,skipped};
    this.persistProposal(proposal);
    return proposal;
  }

  /**
   * The model can ONLY choose proposed time slots for pre-approved task IDs.
   * There is no pathway to edit local tasks or commit the schedule here.
   */
  proposeFromAI(
    rawSettings:unknown, selectedTasks:LocalTask[], slots:AIPlanSlot[],now=new Date(),
  ):PlanProposal{
    const settings=parsePlanningSettings(rawSettings);
    if(!Array.isArray(slots) || slots.length>MAX_AI_PLAN_SLOTS)
      throw Error("AI returned an invalid number of schedule blocks");
    const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),
      String(now.getDate()).padStart(2,"0")].join("-");
    if(settings.startDate<today)throw Error("Planning window is already in the past");
    const taskMap=new Map(selectedTasks.filter(isActionableTask).map(t=>[t.id,t]));
    const totals=new Map<string,number>();
    const already=this.listCommitted();
    const fixed=this.fixedBusy();
    const planned:PlanBlock[]=[];
    const lastDay=dayOffset(settings.startDate,settings.days-1);
    const start=parseMinute(settings.dailyStart),end=parseMinute(settings.dailyEnd);
    for(const item of slots){
      if(!item || typeof item.taskId!=="string" || !taskMap.has(item.taskId))
        throw Error("AI referenced an unknown or unavailable task");
      const durationMinutes=item.durationMinutes===undefined?settings.minutesPerTask:item.durationMinutes;
      if(!isAIPlanDuration(durationMinutes))throw Error("AI returned an invalid segment duration");
      const total=(totals.get(item.taskId)??0)+durationMinutes;
      if(total>settings.minutesPerTask)throw Error("AI returned duplicate or excessive time for a task");
      if(!validCivilDay(item.day) || item.day<settings.startDate || item.day>lastDay ||
         !Number.isSafeInteger(item.startMinute) || item.startMinute%15!==0 ||
         item.startMinute<start || item.startMinute+durationMinutes>end)
        throw Error("AI suggested a time outside the selected planning window");
      const task=taskMap.get(item.taskId)!;
      if(task.dueDate&&(item.day>task.dueDate||(item.day===task.dueDate&&task.dueMinute!==undefined&&
        item.startMinute+durationMinutes>task.dueMinute)))throw Error("AI suggested a slot after a task deadline");
      if(already.some(block=>block.taskId===task.id))
        throw Error("AI tried to schedule a task that was already planned");
      const proposed={day:item.day,startMinute:item.startMinute,durationMinutes};
      const rest=planningRestSlot(settings,item.day);
      if(rest&&overlaps(proposed,rest))throw Error("AI suggested a block inside the protected rest period");
      if([...already,...planned].some(block=>overlaps(proposed,block)) ||
         fixed.some(block=>timesOverlap(proposed,block)))
        throw Error("AI suggested overlapping schedule blocks or fixed classes");
      totals.set(task.id,total);
      planned.push({
        id:randomUUID(),taskId:task.id,taskTitle:task.title,
        taskUpdatedAt:task.updatedAt,taskDueDate:task.dueDate,
        ...proposed,
        rationale:`AI 建议：该任务本次共 ${settings.minutesPerTask} 分钟；仅使用你明确选择的任务及规划时间窗，请核对日程`,
        state:"proposed",batchId:null,
      });
    }
    if([...totals.values()].some(total=>total!==settings.minutesPerTask))
      throw Error("AI returned an incomplete duration for a task");
    const skipped=selectedTasks.filter(t=>!totals.has(t.id))
      .map(t=>({taskId:t.id,reason:"AI 未为此任务提供符合规则的安排"}));
    const proposal:PlanProposal={
      id:randomUUID(),createdAt:now.toISOString(),settings,blocks:planned,skipped,
    };
    this.persistProposal(proposal);
    return proposal;
  }

  private persistProposal(proposal:PlanProposal):void {
    const {id,createdAt,settings,skipped,blocks:planned}=proposal;
    this.db.exec("BEGIN IMMEDIATE");
    try{
      this.db.prepare("INSERT INTO plan_proposals(id,created_at,settings_json,skipped_json) VALUES(?,?,?,?)")
        .run(id,createdAt,JSON.stringify(settings),JSON.stringify(skipped));
      const insert=this.db.prepare(`INSERT INTO plan_blocks(
        id,proposal_id,task_id,task_title,task_updated_at,task_due_date,
        day,start_minute,duration_minutes,rationale,state,batch_id
      ) VALUES(?,?,?,?,?,?,?,?,?,?,'proposed',NULL)`);
      for(const b of planned)insert.run(b.id,id,b.taskId,b.taskTitle,b.taskUpdatedAt,
        b.taskDueDate,b.day,b.startMinute,b.durationMinutes,b.rationale);
      const stale=this.db.prepare(`SELECT id FROM plan_proposals ORDER BY created_at DESC
        LIMIT -1 OFFSET ?`).all(MAX_PROPOSALS) as {id:string}[];
      for(const row of stale){
        const exists=this.db.prepare("SELECT 1 FROM plan_blocks WHERE proposal_id=? AND state='applied' LIMIT 1")
          .get(row.id);
        if(!exists)this.db.prepare("DELETE FROM plan_proposals WHERE id=?").run(row.id);
      }
      this.db.exec("COMMIT");
    }catch(e){this.db.exec("ROLLBACK");throw e;}
  }

  /** Atomic selected application. Reject stale tasks, forged IDs and overlaps. */
  apply(raw:unknown,tasks:LocalTask[],now=new Date()):AppliedPlanBatch {
    const req=parsePlanApply(raw);
    const proposal=this.proposals().find(p=>p.id===req.proposalId);
    if(!proposal)throw Error("Planning proposal was not found");
    const options=new Map(proposal.blocks.map(b=>[b.id,b]));
    const edits=new Map(req.edits.map(edit=>[edit.blockId,edit]));
    const chosen=req.blockIds.map(id=>{
      const original=options.get(id);
      if(!original || original.state!=="proposed")throw Error("A selected block is missing or already applied");
      const edit=edits.get(id);
      const b={...original,day:edit?.day??original.day,
        startMinute:edit?.startMinute??original.startMinute};
      const endDay=dayOffset(proposal.settings.startDate,proposal.settings.days-1);
      const start=parseMinute(proposal.settings.dailyStart);
      const end=parseMinute(proposal.settings.dailyEnd);
      if(!validCivilDay(b.day) || b.day<proposal.settings.startDate ||
        b.day>endDay || b.startMinute<start ||
        b.startMinute+b.durationMinutes>end || b.startMinute%15!==0)
        throw Error("Edited time block falls outside the allowed planning window");
      const rest=planningRestSlot(proposal.settings,b.day);
      if(rest&&overlaps(b,rest))throw Error("候选时间与本份草稿的每日休息时段冲突。");
      return b;
    });
    const selectedTasks=new Set(chosen.map(b=>b.taskId));
    const selectedIds=new Set(req.blockIds);
    if(proposal.blocks.some(b=>b.state==="proposed" && selectedTasks.has(b.taskId) && !selectedIds.has(b.id)))
      throw Error("同一任务的分段必须一起应用。");
    const existing=this.listCommitted();
    const fixed=this.fixedBusy();
    const taskMap=new Map(tasks.map(t=>[t.id,t]));
    for(const b of chosen){
      const current=taskMap.get(b.taskId);
      if(!current || !isActionableTask(current) ||
        current.updatedAt!==b.taskUpdatedAt || current.dueDate!==b.taskDueDate)
        throw Error("A task changed since preview; regenerate the plan before applying");
      if(beyondDeadline(b.day,current.dueDate,proposal.settings.startDate)||
        (current.dueDate&&current.dueMinute!==undefined&&
        (b.day>current.dueDate||(b.day===current.dueDate&&b.startMinute+b.durationMinutes>current.dueMinute))))
        throw Error("不能把时间块移到任务截止日期或时刻之后。");
      if(existing.some(x=>x.taskId===b.taskId))
        throw Error("A task has already been scheduled");
      if([...existing,...chosen.filter(x=>x.id!==b.id)].some(x=>overlaps(x,b)) ||
         fixed.some(x=>timesOverlap(x,b)))
        throw Error("Proposed blocks overlap an existing, selected or fixed time block");
    }
    const batchId=randomUUID(),appliedAt=now.toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try{
      this.db.prepare("INSERT INTO applied_batches(id,applied_at) VALUES(?,?)").run(batchId,appliedAt);
      const update=this.db.prepare(`UPDATE plan_blocks SET state='applied',batch_id=?,
        day=?,start_minute=? WHERE id=? AND state='proposed'`);
      for(const b of chosen){
        const changed=Number(update.run(batchId,b.day,b.startMinute,b.id).changes);
        if(changed!==1)throw Error("Selected time block was already applied");
      }
      this.db.exec("COMMIT");
    }catch(e){this.db.exec("ROLLBACK");throw e;}
    return {id:batchId,appliedAt,blocks:chosen.map(b=>({...b,state:"applied" as const,batchId}))};
  }

  /** User-chosen schedule: immediate, reviewable and reversible, no task due-date mutation. */
  createManualBlock(raw:unknown,tasks:LocalTask[],now=new Date()):PlanBlock {
    const input=parseManualBlockInput(raw);
    const task=tasks.find(x=>x.id===input.taskId);
    if(!task||!isActionableTask(task))throw Error("Choose a visible, incomplete task without unmet dependencies");
    if(this.listCommitted().length>=500)throw Error("Too many committed study blocks");
    this.ensureFree(input);
    const id=randomUUID(),proposalId=randomUUID(),batchId=randomUUID();
    const stamp=now.toISOString();
    const rationale="手动安排的执行时间；不更改任务截止日期";
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`INSERT INTO plan_proposals
        (id,created_at,settings_json,skipped_json,source) VALUES(?,?,?,?,'manual')`)
        .run(proposalId,stamp,"{}","[]");
      this.db.prepare("INSERT INTO applied_batches(id,applied_at) VALUES(?,?)").run(batchId,stamp);
      this.db.prepare(`INSERT INTO plan_blocks(
        id,proposal_id,task_id,task_title,task_updated_at,task_due_date,
        day,start_minute,duration_minutes,rationale,state,batch_id
      ) VALUES(?,?,?,?,?,?,?,?,?,?,'applied',?)`)
        .run(id,proposalId,task.id,task.title,task.updatedAt,task.dueDate,
          input.day,input.startMinute,input.durationMinutes,rationale,batchId);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    const row=this.db.prepare("SELECT * FROM plan_blocks WHERE id=?")
      .get(id) as unknown as BlockRow;
    return toBlock(row);
  }

  /** Update one already-confirmed block; avoid both fixed classes and study plans. */
  updateCommittedBlock(raw:unknown):PlanBlock {
    const edit=parseCommittedBlockEdit(raw);
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const current=this.db.prepare("SELECT * FROM plan_blocks WHERE id=? AND state='applied'")
        .get(edit.blockId) as unknown as BlockRow|undefined;
      if(!current)throw Error("Confirmed study block not found");
      if(edit.expected&&(current.day!==edit.expected.day||
        current.start_minute!==edit.expected.startMinute||current.duration_minutes!==edit.expected.durationMinutes))
        throw Error("学习时间块已改变，未覆盖较新的安排。请重新选择。");
      this.ensureFree(edit,edit.blockId);
      const changed=this.db.prepare("UPDATE plan_blocks SET day=?,start_minute=?,duration_minutes=? " +
        "WHERE id=? AND state='applied'")
        .run(edit.day,edit.startMinute,edit.durationMinutes,edit.blockId);
      if(Number(changed.changes)!==1)throw Error("Confirmed study block not found");
      const updated=this.db.prepare("SELECT * FROM plan_blocks WHERE id=?")
        .get(edit.blockId) as unknown as BlockRow;
      this.db.exec("COMMIT");
      return toBlock(updated);
    }catch(error){this.db.exec("ROLLBACK");throw error;}
  }

  /** Delete only the selected calendar block, not its parent task or other batch entries. */
  removeCommittedBlock(raw:unknown):boolean {
    const id=parseTaskId(raw);
    const current=this.db.prepare("SELECT proposal_id,batch_id FROM plan_blocks " +
      "WHERE id=? AND state='applied'").get(id) as
      {proposal_id:string;batch_id:string|null}|undefined;
    if(!current)return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM plan_blocks WHERE id=? AND state='applied'").run(id);
      if(current.batch_id){
        const hasApplied=this.db.prepare("SELECT 1 FROM plan_blocks WHERE batch_id=? AND state='applied'")
          .get(current.batch_id);
        if(!hasApplied)this.db.prepare("DELETE FROM applied_batches WHERE id=?").run(current.batch_id);
      }
      const stillHasBlocks=this.db.prepare("SELECT 1 FROM plan_blocks WHERE proposal_id=? LIMIT 1")
        .get(current.proposal_id);
      if(!stillHasBlocks)this.db.prepare("DELETE FROM plan_proposals WHERE id=?")
        .run(current.proposal_id);
      this.db.exec("COMMIT");
    }catch(error){this.db.exec("ROLLBACK");throw error;}
    return true;
  }

  private ensureFree(slot:{day:string;startMinute:number;durationMinutes:number},
                     excludedId:string|null=null):void {
    if(this.listCommitted().some(b=>b.id!==excludedId&&overlaps(slot,b)) ||
       this.fixedBusy().some(b=>timesOverlap(slot,b)))
      throw Error("Study time overlaps an existing study block or fixed class");
  }

  /** Undo only this batch of generated blocks, never user tasks. */
  undo(value:unknown):boolean {
    if(typeof value!=="string" || !/^[0-9a-f-]{36}$/i.test(value))
      throw Error("Invalid applied plan identifier");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const removed=Number(this.db.prepare("DELETE FROM applied_batches WHERE id=?").run(value).changes);
      if(removed!==1){this.db.exec("ROLLBACK");return false;}
      this.db.prepare(`UPDATE plan_blocks SET state='proposed',batch_id=NULL
        WHERE batch_id=? AND state='applied'`).run(value);
      this.db.exec("COMMIT");
      return true;
    }catch(e){this.db.exec("ROLLBACK");throw e;}
  }
}
