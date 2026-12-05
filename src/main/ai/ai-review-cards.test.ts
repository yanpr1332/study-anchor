import {afterEach,describe,expect,it,vi} from "vitest";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {KnowledgeStore} from "../knowledge-store";
import {AIService} from "./ai-service";
import {AIUsageLedger} from "./ai-usage";
import {AIKeyVault} from "./ai-vault";
import {AIReviewCards} from "./ai-review-cards";
import {REVIEW_MISTAKE_ERRORS} from "../../shared/review-mistake-model";
import {AI_REVIEW_ERRORS} from "../../shared/knowledge-ai-card";
import type {AIAnswer,AIPrivateSettings} from "../../shared/ai-model";

const quote="金星的自转方向与地球相反。";
const modelDraft={question:"哪个行星的自转方向与地球相反？",answer:"金星",
  distractors:["火星","木星","水星"],evidenceQuote:quote};
const stamp=new Date("2026-12-05T02:00:00Z");
const clear:Array<()=>void>=[];
afterEach(()=>{while(clear.length)clear.pop()!();});
async function setup(){
  const dir=mkdtempSync(join(tmpdir(),"sa-ai-choice-"));
  clear.push(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const store=new KnowledgeStore(":memory:"),ledger=new AIUsageLedger(join(dir,"usage.sqlite"));
  clear.push(()=>{store.close();ledger.close();});
  const author={sourcePath:"/private/fixture.txt",title:"LOCAL-TITLE-DO-NOT-SEND",format:"text" as const};
  const read=(text:string)=>store.importText({...author,text}).document;
  // Quote outside the usual first-500-character card snapshot must still be saved.
  const doc=read("背景".repeat(270)+" "+quote);
  store.importText({...author,sourcePath:"/private/other.txt",text:"OTHER-DOCUMENT-PRIVATE"});
  const ask=vi.fn(async(_config:AIPrivateSettings,_prompt:string,_signal?:AbortSignal):Promise<AIAnswer>=>({
    text:JSON.stringify(modelDraft),model:"gpt-4.1-mini",createdAt:stamp.toISOString(),
    usage:{inputTokens:25,outputTokens:25},
  }));
  const vault=new AIKeyVault(join(dir,"key.enc"),{isAsyncEncryptionAvailable:async()=>false,
    encryptStringAsync:async()=>Buffer.alloc(0),
    decryptStringAsync:async()=>({result:"",shouldReEncrypt:false})});
  const ai=new AIService(vault,ledger,{ask},()=>"sk-"+"x".repeat(40),()=>({}));
  await ai.initialize();
  const coordinator=new AIReviewCards(ai,store,()=>stamp);
  const request={documentId:doc.id,ordinal:0,revision:doc.revision,kind:"choice" as const};
  const save=(id:string)=>({id,confirmation:"REVIEWED_SOURCE_AND_ANSWERS",question:modelDraft.question,
    answer:modelDraft.answer,distractors:["火星","木星","土星"]});
  return {ai,store,ask,ledger,read,coordinator,request,save};
}
describe("main-owned AI review card approvals",()=>{
  it("previews exactly one passage, prevents cross-scope approval and writes only on separate human confirmation",async()=>{
    const f=await setup();
    const p=f.coordinator.prepare(f.request);
    expect(p.prompt).toContain(quote);
    for(const secret of [f.request.documentId,"LOCAL-TITLE-DO-NOT-SEND","OTHER-DOCUMENT-PRIVATE","/private"])
      expect(p.prompt).not.toContain(secret);
    await expect(f.ai.confirm(p.approvalId,stamp)).rejects.toThrow("scope mismatch");
    expect(f.ask).not.toHaveBeenCalled();
    expect(f.ledger.today(stamp).used).toBe(0);
    expect(()=>f.coordinator.save(f.save(p.approvalId))).toThrow(AI_REVIEW_ERRORS.expired);
    const draft=await f.coordinator.confirm(p.approvalId);
    expect(draft).toMatchObject({...modelDraft,kind:"choice"});
    expect(f.ask.mock.calls[0][1]).toBe(p.prompt);
    expect(f.store.listCards()).toEqual([]);
    expect(()=>f.coordinator.save({...f.save(draft.id),evidenceQuote:"fake"})).toThrow();
    expect(()=>f.coordinator.save({...f.save(draft.id),distractors:["金星","地球","火星"]})).toThrow();
    expect(f.store.listCards()).toEqual([]);
    const saved=f.coordinator.save(f.save(draft.id));
    expect(saved).toMatchObject({evidence:quote,sourceOrdinal:0,distractors:["火星","木星","土星"]});
    expect(f.ask).toHaveBeenCalledTimes(1);
    expect(()=>f.coordinator.save(f.save(draft.id))).toThrow(AI_REVIEW_ERRORS.expired);
  });

  it("rejects stale previews before billing and stale drafts before save",async()=>{
    const f=await setup(),preview=f.coordinator.prepare(f.request);
    const newer=f.read("修改后："+quote);
    await expect(f.coordinator.confirm(preview.approvalId)).rejects.toThrow(AI_REVIEW_ERRORS.sourceChanged);
    expect(f.ask).not.toHaveBeenCalled();
    const p=f.coordinator.prepare({...f.request,revision:newer.revision});
    const draft=await f.coordinator.confirm(p.approvalId);
    f.read("第二次更新："+quote);
    expect(()=>f.coordinator.save(f.save(draft.id))).toThrow(AI_REVIEW_ERRORS.sourceChanged);
    expect(f.store.listCards()).toEqual([]);
  });

  it("rejects forged quotes and duplicate normalized options without creating cards",async()=>{
    const f=await setup();
    for(const bad of [
      {...modelDraft,evidenceQuote:"This claim was not in the supplied source."},
      {...modelDraft,answer:"Ａ",distractors:["a","b","c"]},
      {...modelDraft,unexpected:"new instructions"},
    ]){
      f.ask.mockImplementationOnce(async()=>({text:JSON.stringify(bad),
        model:"stub",createdAt:stamp.toISOString(),usage:{inputTokens:1,outputTokens:1}}));
      const preview=f.coordinator.prepare(f.request);
      await expect(f.coordinator.confirm(preview.approvalId)).rejects.toThrow(AI_REVIEW_ERRORS.invalidDraft);
      expect(f.store.listCards()).toEqual([]);
    }
  });

  it("ignores another panel's cancel, cancels its own, and still supports flashcards",async()=>{
    const f=await setup();
    const abandoned=f.coordinator.prepare(f.request);
    const active=f.coordinator.prepare({...f.request,kind:"flashcard"});
    f.coordinator.cancel(abandoned.approvalId);
    f.coordinator.cancel(randomUUID());
    f.ask.mockImplementationOnce(async()=>({text:JSON.stringify({question:"自转方向？",answer:"相反",evidenceQuote:quote}),
      model:"stub",createdAt:stamp.toISOString(),usage:{inputTokens:1,outputTokens:1}}));
    const draft=await f.coordinator.confirm(active.approvalId);
    f.coordinator.cancel(draft.id);
    expect(()=>f.coordinator.save({id:draft.id,question:"问",answer:"答",confirmation:"REVIEWED_SOURCE_AND_ANSWERS"}))
      .toThrow(AI_REVIEW_ERRORS.expired);
    expect(f.store.listCards()).toEqual([]);
  });
  it("previews only the actively chosen mistake and source; duplicate questions and deleted records block save",async()=>{
    const f=await setup(),base=f.store.createCard({documentId:f.request.documentId,sourceOrdinal:0,
      question:"OLD-QUESTION: please distinguish a planet",answer:modelDraft.answer,distractors:modelDraft.distractors},stamp);
    const wrong=f.store.saveReviewMistake({cardId:base.id,expectedUpdatedAt:base.updatedAt,wrongChoice:"水星"},stamp);
    f.store.saveReviewMistake({cardId:base.id,expectedUpdatedAt:base.updatedAt,wrongChoice:"木星"},stamp);
    const preview=f.coordinator.prepare({mistakeId:wrong.id,kind:"choice"});
    expect(preview.prompt).toContain('"误选":"水星"');
    expect(preview.prompt).toContain(base.question);
    for(const absent of ["木星",wrong.id,base.id,"OTHER-DOCUMENT-PRIVATE"])
      expect(preview.prompt).not.toContain(absent);
    expect(f.ask).not.toHaveBeenCalled();
    const draft=await f.coordinator.confirm(preview.approvalId);
    expect(()=>f.coordinator.save({...f.save(draft.id),question:base.question.toUpperCase()+"?"}))
      .toThrow(REVIEW_MISTAKE_ERRORS.repeated);
    const saved=f.coordinator.save(f.save(draft.id));
    expect(saved.id).not.toBe(base.id);
    expect(saved.evidence).toBe(quote);

    const next=f.coordinator.prepare({mistakeId:wrong.id,kind:"choice"});
    f.store.removeReviewMistake(wrong.id);
    await expect(f.coordinator.confirm(next.approvalId)).rejects.toThrow(REVIEW_MISTAKE_ERRORS.unavailable);
    expect(f.ask).toHaveBeenCalledTimes(1);
    expect(f.store.listCards()).toHaveLength(2);
  });

});
