import {afterEach,describe,expect,it} from "vitest";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {KnowledgeStore} from "./knowledge-store";
import {backupBeforeMigration} from "./local-backup";
import {KNOWLEDGE_DB_SCHEMA_VERSION,parseChoiceDistractors,REVIEW_CHOICES_INVALID,
  REVIEW_CHOICES_CONFLICT,REVIEW_CARD_EDIT_CHANGED} from "../shared/knowledge-model";

const now=new Date("2026-11-10T08:00:00Z");
const later=new Date("2026-11-10T09:00:00Z");
const others=["上海","鹤岗","伦敦"];
const stores=new Set<KnowledgeStore>();
const directories=new Set<string>();
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),"sa-choice-review-"));directories.add(dir);
  const path=join(dir,"study-anchor-knowledge.sqlite"),store=new KnowledgeStore(path);stores.add(store);
  const imported=store.importText({sourcePath:"/docs/sample.txt",title:"资料",format:"text",
    text:"东京是日本的首都。"}).document;
  const input={documentId:imported.id,sourceOrdinal:0,question:"日本的首都？",answer:"东京"};
  return {dir,path,store,imported,input};
}
function close(store:KnowledgeStore):void{stores.delete(store);store.close();}
afterEach(()=>{
  for(const store of stores)close(store);
  for(const dir of directories){rmSync(dir,{recursive:true,force:true});directories.delete(dir);}
});
describe("KB-08 manual single-choice review cards",()=>{
  it("accepts only three distinct, bounded options, excluding the answer",()=>{
    expect(parseChoiceDistractors([" 上海 ","鹤岗","伦敦"],"东京")).toEqual(others);
    for(const invalid of [
      ["TOKYO","上海","伦敦"],["上海","　上海","伦敦"],["上海","鹤岗"],
      ["上海","鹤岗","伦\n敦"],["上海","鹤岗","字".repeat(301)],
      ["上海",null,"伦敦"],Array(3),{0:"上海",1:"鹤岗",2:"伦敦"},
    ])expect(()=>parseChoiceDistractors(invalid,"ＴＯＫＹＯ")).toThrow(REVIEW_CHOICES_INVALID);
  });

  it("round-trips choices and preserves author editing, mastery history and citation",()=>{
    const {path,store,input}=fixture();
    const card=store.createCard({...input,distractors:others},now);
    expect(card).toMatchObject({distractors:others,evidence:"东京是日本的首都。"});
    expect(store.createCard({...input,distractors:others},now).id).toBe(card.id);
    expect(()=>store.createCard(input,now)).toThrow(REVIEW_CHOICES_CONFLICT);
    expect(()=>store.createCard({...input,distractors:["上海","北京","伦敦"]},now)).toThrow(REVIEW_CHOICES_CONFLICT);
    const rated=store.reviewCard(card.id,"hard",now,card.updatedAt);
    close(store);
    const reopened=new KnowledgeStore(path);stores.add(reopened);
    expect(reopened.listCards()[0]).toMatchObject({distractors:others,reviewCount:1});
    const details={id:card.id,expectedUpdatedAt:rated.updatedAt,question:"更新题目",answer:"东京"};
    const edited=reopened.editCard({...details,distractors:["北京","京都","伦敦"]},later);
    expect(edited).toMatchObject({question:"更新题目",distractors:["北京","京都","伦敦"],
      nextDue:rated.nextDue,reviewCount:1,evidence:card.evidence,sourceHash:card.sourceHash});
    expect(()=>reopened.editCard(details,later)).toThrow(REVIEW_CARD_EDIT_CHANGED);
    expect(()=>reopened.editCard({...details,expectedUpdatedAt:edited.updatedAt,answer:"京都"},later))
      .toThrow(REVIEW_CHOICES_INVALID);
    expect(reopened.editCard({...details,expectedUpdatedAt:edited.updatedAt,distractors:null},later)
      .distractors).toBeUndefined();
  });

  it("backs up v6 before adding optional choices without changing legacy review data",async()=>{
    const {dir,path,store,input}=fixture();
    const card=store.createCard(input,now);
    const rated=store.reviewCard(card.id,"good",now);
    close(store);
    const raw=new DatabaseSync(path);raw.exec("DROP TABLE knowledge_graph_ai_edge_sources; DROP TABLE knowledge_graph_ai_edges; DROP TABLE knowledge_graph_ai_origins; DROP TABLE knowledge_graph_merged_sources; DROP TABLE knowledge_review_mistakes; ALTER TABLE knowledge_cards DROP COLUMN distractors_json; PRAGMA user_version=6");raw.close();
    const backup=await backupBeforeMigration(dir,"study-anchor-knowledge.sqlite",KNOWLEDGE_DB_SCHEMA_VERSION);
    expect(backup).toBeTruthy();
    const prior=new DatabaseSync(join(backup!,"study-anchor-knowledge.sqlite"),{readOnly:true});
    try{expect(prior.prepare("PRAGMA user_version").get()?.user_version).toBe(6);}
    finally{prior.close();}
    const upgraded=new KnowledgeStore(path);stores.add(upgraded);
    expect(upgraded.listCards()).toEqual([rated]);
    expect(upgraded.progress(now).reviewedToday).toBe(1);
  });
});
