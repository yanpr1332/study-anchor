import {afterEach,describe,expect,it} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {KnowledgeStore} from "./knowledge-store";
import {LocalStore} from "./local-store";
import {PlanningStore} from "./planning-store";
import {confirmReviewTask} from "./review-task";
import {DEFAULT_REVIEW_TASK_TITLE} from "../shared/review-task-model";

const now=new Date("2026-11-10T10:00:00Z"), dueDate="2026-11-11";
const source={sourcePath:"/tmp/review-task.md",title:"Private source",
  format:"markdown" as const,text:"Private citations about a course."};
const opened=new Set<KnowledgeStore|LocalStore|PlanningStore>();
function setup(path=":memory:"){
  const knowledge=new KnowledgeStore(":memory:"),tasks=new LocalStore(path);
  opened.add(knowledge);opened.add(tasks);
  const {document}=knowledge.importText(source,now);
  const card=knowledge.createCard({documentId:document.id,sourceOrdinal:0,
    question:"Private question",answer:"Private answer"},now);
  const req={cardId:card.id,expectedUpdatedAt:card.updatedAt,title:DEFAULT_REVIEW_TASK_TITLE,dueDate};
  return {knowledge,tasks,document,card,req};
}
function close(db:KnowledgeStore|LocalStore|PlanningStore){opened.delete(db);db.close();}
afterEach(()=>{for(const db of opened)close(db);});

describe("local confirmation of due review tasks",()=>{
  it("creates only an edited task, not a rating or a scheduled block",()=>{
    const f=setup(),planner=new PlanningStore(":memory:");opened.add(planner);
    expect(f.tasks.listTasks()).toEqual([]);
    const result=confirmReviewTask({...f.req,title:"复习第三讲"},f.knowledge,f.tasks,now);
    expect(result.created).toBe(true);
    const all=f.tasks.listTasks();
    expect(all).toMatchObject([{id:result.taskId,title:"复习第三讲",dueDate,completed:false,description:"",source:null}]);
    expect(JSON.stringify(all)).not.toMatch(/Private|citations/);
    expect(f.knowledge.listCards()).toEqual([f.card]);
    expect(planner.listCommitted()).toEqual([]);
    expect(planner.propose({startDate:dueDate,days:1,dailyStart:"18:00",dailyEnd:"21:00",minutesPerTask:30},all,now)
      .blocks.map(b=>b.taskId)).toEqual([result.taskId]);
    expect(planner.listCommitted()).toEqual([]);
  });

  it("does not duplicate a cycle after reopen and allows the next graded cycle",()=>{
    const dir=mkdtempSync(join(tmpdir(),"sa-review-tasks-")),path=join(dir,"tasks.sqlite");
    const f=setup(path);
    try {
      const first=confirmReviewTask(f.req,f.knowledge,f.tasks,now);
      close(f.tasks);
      const reopened=new LocalStore(path);opened.add(reopened);
      expect(confirmReviewTask({...f.req,title:"不会覆盖"},f.knowledge,reopened,now))
        .toEqual({taskId:first.taskId,created:false});
      expect(reopened.listTasks()[0].title).toBe(DEFAULT_REVIEW_TASK_TITLE);
      const reviewed=f.knowledge.reviewCard(f.card.id,"again",now);
      const next=new Date("2026-11-11T10:00:00Z");
      const second=confirmReviewTask({...f.req,expectedUpdatedAt:reviewed.updatedAt,dueDate:"2026-11-12"},
        f.knowledge,reopened,next);
      expect(second.created).toBe(true);expect(second.taskId).not.toBe(first.taskId);
      close(reopened);
    }finally{for(const db of [...opened])close(db);rmSync(dir,{recursive:true,force:true});}
  });

  it("rejects forged fields, invalid or stale previews and cards not due",()=>{
    const f=setup();
    for(const extra of [{answer:"forged"},{dueDate:"2026-02-30"},{dueDate:"2026-11-08"},{expectedUpdatedAt:"2026-01-01T00:00:00.000Z"}]){
      expect(()=>confirmReviewTask({...f.req,...extra},f.knowledge,f.tasks,now)).toThrow();
    }
    const graded=f.knowledge.reviewCard(f.card.id,"good",now);
    expect(()=>confirmReviewTask({...f.req,expectedUpdatedAt:graded.updatedAt},f.knowledge,f.tasks,now))
      .toThrow("不再到期");
    expect(f.tasks.listTasks()).toEqual([]);
  });

  it("requires refreshed citations and rolls back when the receipt cannot be written",()=>{
    const dir=mkdtempSync(join(tmpdir(),"sa-review-rollback-")),path=join(dir,"tasks.sqlite");
    const f=setup(path);
    try{
      const sqlite=new DatabaseSync(path);
      sqlite.exec("CREATE TRIGGER reject_review_task BEFORE INSERT ON review_task_receipts BEGIN SELECT RAISE(ABORT,'receipt failed'); END");
      sqlite.close();
      expect(()=>confirmReviewTask(f.req,f.knowledge,f.tasks,now)).toThrow("receipt failed");
      expect(f.tasks.listTasks()).toEqual([]);
      f.knowledge.importText({...source,text:"New version of private citations."},new Date("2026-11-10T11:00:00Z"));
      const updated=f.knowledge.listCards()[0];
      expect(updated.needsReview).toBe(true);
      expect(()=>confirmReviewTask({...f.req,expectedUpdatedAt:updated.updatedAt},f.knowledge,f.tasks,now))
        .toThrow("原文证据");
    }finally{close(f.tasks);rmSync(dir,{recursive:true,force:true});}
  });
});
