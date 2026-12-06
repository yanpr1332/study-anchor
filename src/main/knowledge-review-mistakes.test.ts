import {afterEach,describe,expect,it} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {KnowledgeStore} from "./knowledge-store";
import {backupBeforeMigration} from "./local-backup";
import {KNOWLEDGE_DB_SCHEMA_VERSION} from "../shared/knowledge-model";
import {REVIEW_MISTAKE_ERRORS} from "../shared/review-mistake-model";

const close:Array<()=>void>=[];
const now=new Date("2026-12-05T08:00:00.000Z");
const later=new Date("2026-12-06T08:00:00.000Z");
afterEach(()=>{while(close.length)close.pop()!();});
function setup(){
  const dir=mkdtempSync(join(tmpdir(),"sa-mistakes-"));
  close.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const path=join(dir,"study-anchor-knowledge.sqlite");
  const store=new KnowledgeStore(path);close.push(()=>store.close());
  const original={sourcePath:"/private/biology.txt",title:"Biology",format:"text" as const,
    text:"Chlorophyll is the principal green pigment."};
  const doc=store.importText(original).document;
  const card=store.createCard({documentId:doc.id,sourceOrdinal:0,
    question:"Which is the green pigment?",answer:"Chlorophyll",distractors:["Starch","Sucrose","Cellulose"]},now);
  const save={cardId:card.id,expectedUpdatedAt:card.updatedAt,wrongChoice:"Starch"};
  return {store,dir,path,doc,card,save,original};
}
describe("KB-08 local explicitly saved mistakes",()=>{
  it("records only selected wrong options, deduplicates and does not change mastery",()=>{
    const f=setup();
    expect(f.store.listReviewMistakes()).toEqual([]);
    for(const wrongChoice of [f.card.answer,"arbitrary answer",""])
      expect(()=>f.store.saveReviewMistake({...f.save,wrongChoice},now)).toThrow(REVIEW_MISTAKE_ERRORS.invalid);
    expect(()=>f.store.saveReviewMistake({...f.save,text:"free response"},now)).toThrow(REVIEW_MISTAKE_ERRORS.invalid);
    const saved=f.store.saveReviewMistake(f.save,now);
    expect(saved).toMatchObject({wrongChoice:"Starch",correctAnswer:f.card.answer,
      evidence:f.card.evidence,sourceOrdinal:0,sourcePage:null,canGenerate:true});
    expect(f.store.saveReviewMistake(f.save,later).id).toBe(saved.id);
    const rated=f.store.reviewCard(f.card.id,"good",later,f.card.updatedAt);
    expect(f.store.requireReviewMistakeSource(saved.id).record.canGenerate).toBe(true);
    expect(f.store.progress(later).reviewedToday).toBe(1);
    expect(f.store.removeReviewMistake(saved.id)).toBe(true);
    expect(f.store.listCards()).toEqual([rated]);
  });
  it("retains historical evidence after edits, blocks regeneration and cascades card deletion",()=>{
    const f=setup(),saved=f.store.saveReviewMistake(f.save,now);
    f.store.importText({...f.original,text:"The passage was rewritten."});
    expect(f.store.listReviewMistakes()[0]).toMatchObject({id:saved.id,canGenerate:false,evidence:f.card.evidence});
    expect(()=>f.store.requireReviewMistakeSource(saved.id)).toThrow(REVIEW_MISTAKE_ERRORS.unavailable);
    expect(()=>f.store.saveReviewMistake(f.save,later)).toThrow(REVIEW_MISTAKE_ERRORS.stale);
    f.store.deleteDocument(f.doc.id);
    expect(f.store.listReviewMistakes()).toEqual([]);
  });
  it("migrates v7 to v8 from a verified backup without altering choice cards",async()=>{
    const f=setup();close.pop()!();
    const old=new DatabaseSync(f.path);
    old.exec("DROP TABLE knowledge_graph_ai_edge_sources; DROP TABLE knowledge_graph_ai_edges; DROP TABLE knowledge_graph_ai_origins; DROP TABLE knowledge_graph_merged_sources; DROP TABLE knowledge_review_mistakes; PRAGMA user_version=7");old.close();
    const backup=await backupBeforeMigration(f.dir,"study-anchor-knowledge.sqlite",KNOWLEDGE_DB_SCHEMA_VERSION);
    const prior=new DatabaseSync(join(backup!,"study-anchor-knowledge.sqlite"),{readOnly:true});
    try{expect(prior.prepare("PRAGMA user_version").get()?.user_version).toBe(7);}
    finally{prior.close();}
    const migrated=new KnowledgeStore(f.path);close.push(()=>migrated.close());
    expect(migrated.listCards()).toEqual([f.card]);
    expect(migrated.listReviewMistakes()).toEqual([]);
    expect(migrated.saveReviewMistake(f.save,now).canGenerate).toBe(true);
  });
});
