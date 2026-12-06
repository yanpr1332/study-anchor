import {afterEach,describe,expect,it} from "vitest";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {KnowledgeStore} from "./knowledge-store";
import {
  REVIEW_SCHEDULE_ALREADY_RATED,REVIEW_SCHEDULE_CHANGED,REVIEW_SCHEDULE_INVALID_DATE,
} from "../shared/knowledge-model";

const cleanups:Array<()=>void>=[];
afterEach(()=>{while(cleanups.length)cleanups.pop()!();});
const now=new Date("2026-12-31T23:59:59.999Z");
const jan1=new Date("2027-01-01T00:00:00.000Z");

function setup(){
  const dir=mkdtempSync(join(tmpdir(),"sa-review-schedule-"));
  cleanups.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const path=join(dir,"knowledge.sqlite");
  const store=new KnowledgeStore(path);cleanups.push(()=>store.close());
  const source={sourcePath:"/local/sample.txt",title:"Example",text:"Study from this passage.",format:"text" as const};
  const doc=store.importText(source).document;
  const card=store.createCard({documentId:doc.id,sourceOrdinal:0,question:"What to study?",answer:"This passage"},now);
  return {path,source,store,card,ref:{id:card.id,expectedUpdatedAt:card.updatedAt}};
}

describe("KB-09 overrides in the real knowledge database",()=>{
  it("skips a due card across the UTC year boundary and persists without scoring",()=>{
    const {store,card,path,ref}=setup();
    const skipped=store.rescheduleCard({...ref,action:"tomorrow"},now);
    expect(skipped).toEqual({...card,nextDue:"2027-01-01",updatedAt:jan1.toISOString()});
    expect(store.progress(now)).toEqual({due:0,total:1,reviewedToday:0});
    expect(store.progress(jan1)).toEqual({due:1,total:1,reviewedToday:0});
    expect(()=>store.reviewCard(card.id,"good",now,skipped.updatedAt)).toThrow("not due yet");
    cleanups.pop()!();
    const reopened=new KnowledgeStore(path);cleanups.push(()=>reopened.close());
    expect(reopened.listCards()).toEqual([skipped]);
    expect(reopened.reviewCard(card.id,"good",jan1,skipped.updatedAt))
      .toMatchObject({nextDue:"2027-01-05",reviewCount:1,intervalDays:4});
  });

  it("repositions a rated card without changing interval, evidence or the recorded attempt",()=>{
    const {store,card}=setup();
    const rated=store.reviewCard(card.id,"good",now);
    const active={id:card.id,expectedUpdatedAt:rated.updatedAt};
    expect(()=>store.rescheduleCard({...active,action:"set",date:"2026-12-31"},now))
      .toThrow(REVIEW_SCHEDULE_ALREADY_RATED);
    const moved=store.rescheduleCard({...active,action:"set",date:"2027-02-10"},now);
    expect(moved).toEqual({...rated,nextDue:"2027-02-10",updatedAt:jan1.toISOString()});
    expect(store.reviewCard(card.id,"easy",now)).toEqual(moved);
    expect(store.progress(now)).toEqual({due:0,total:1,reviewedToday:1});
    expect(store.reviewCard(card.id,"hard",new Date("2027-02-10T00:00:00Z"),moved.updatedAt))
      .toMatchObject({reviewCount:2,intervalDays:6,nextDue:"2027-02-16"});
  });

  it("permits moving an unrated card back to today and treats the existing date as a no-op",()=>{
    const {store,ref}=setup();
    const future=store.rescheduleCard({...ref,action:"set",date:"2027-05-01"},now);
    const active={...ref,expectedUpdatedAt:future.updatedAt};
    expect(store.rescheduleCard({...active,action:"set",date:future.nextDue},jan1)).toEqual(future);
    const due=store.rescheduleCard({...active,action:"set",date:"2027-01-01"},jan1);
    expect(due.nextDue).toBe("2027-01-01");
    expect(store.progress(jan1)).toEqual({due:1,total:1,reviewedToday:0});
    expect(()=>store.rescheduleCard({...active,action:"tomorrow"},jan1)).toThrow(REVIEW_SCHEDULE_CHANGED);
  });

  it("rejects bad dates, unexpected fields and stale previews without writing anything",()=>{
    const {store,card,ref}=setup();
    for(const date of ["2026-12-30","2027-02-29","2027-02-30","2027-2-08","2027-02-15T00:00:00Z"," 2027-02-15"]){
      expect(()=>store.rescheduleCard({...ref,action:"set",date},now)).toThrow(REVIEW_SCHEDULE_INVALID_DATE);
    }
    expect(()=>store.rescheduleCard({...ref,action:"tomorrow",date:"2027-05-01"},now)).toThrow();
    expect(()=>store.rescheduleCard({...ref,action:"tomorrow",expectedUpdatedAt:null},now)).toThrow();
    expect(store.listCards()).toEqual([card]);
    const edited=store.editCard({...ref,question:"Already edited",answer:card.answer},jan1);
    expect(()=>store.rescheduleCard({...ref,action:"tomorrow"},jan1)).toThrow(REVIEW_SCHEDULE_CHANGED);
    expect(store.listCards()).toEqual([edited]);
    store.removeCard(card.id);
    expect(()=>store.rescheduleCard({...ref,expectedUpdatedAt:edited.updatedAt,action:"tomorrow"},jan1))
      .toThrow(REVIEW_SCHEDULE_CHANGED);
  });

  it("does not clear a stale evidence warning or bypass the rating gate",()=>{
    const {store,source}=setup();
    store.importText({...source,text:"New passage version."});
    const stale=store.listCards()[0];
    expect(stale.needsReview).toBe(true);
    const moved=store.rescheduleCard({id:stale.id,expectedUpdatedAt:stale.updatedAt,action:"set",date:"2027-02-01"},jan1);
    expect(moved).toMatchObject({needsReview:true,evidence:stale.evidence,sourceHash:stale.sourceHash,reviewCount:0});
    expect(()=>store.reviewCard(moved.id,"good",new Date("2027-02-01T00:00:00Z"),moved.updatedAt)).toThrow("reviewed");
  });
});
