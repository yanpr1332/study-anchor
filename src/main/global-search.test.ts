import {describe,expect,it,vi} from "vitest";
import {globalSearch,type GlobalSearchSources} from "./global-search";
import {GLOBAL_SEARCH_LIMIT,globalSearchHitKey,parseGlobalSearchQuery} from "../shared/global-search-model";
import type {LocalTask} from "../shared/local-model";
import type {MailRecord} from "../shared/mail-model";
import type {CalendarDisplayEvent,CanvasCalendarFixedEvent} from "../shared/canvas-calendar-model";
import type {KnowledgeDocument,KnowledgeSearchHit} from "../shared/knowledge-model";
import type {PlanBlock} from "../shared/planning-model";

const day="2026-12-03", date=day+"T08:00:00.000Z",origin="https://canvas.example.test";
const account="authorized@example.test",other="other@example.test";
const task=(id:string,patch:Partial<LocalTask>={}):LocalTask=>({
  id,title:"复习细胞",description:"",dueDate:day,priority:"normal",completed:false,
  visible:true,hiddenAt:null,retentionExpiresAt:null,source:null,createdAt:date,updatedAt:date,...patch,
});
const canvas=(accountId=10):NonNullable<LocalTask["source"]>=>({
  provider:"canvas",instanceUrl:origin,accountId,courseId:4,assignmentId:8,sourceUrl:null,lastSyncedAt:date,
});
const event=(id:string):Extract<CalendarDisplayEvent,{source:"manual"|"ics"}>=>({
  id,sourceUid:null,seriesId:null,title:"复习细胞",day,startMinute:480,
  durationMinutes:60,source:"manual",createdAt:date,
});
const canvasEvent=(id:string,patch:Partial<CanvasCalendarFixedEvent>={}):CanvasCalendarFixedEvent=>({
  ...event(id),source:"canvas",instanceOrigin:origin,accountId:10,courseId:4,remoteId:8,visible:true,
  missing:false,lastSyncedAt:date,retentionExpiresAt:null,...patch,
});
const plan=(id:string,taskId:string):PlanBlock=>({
  id,taskId,taskTitle:"stale snapshot",taskUpdatedAt:date,taskDueDate:day,day,
  startMinute:550,durationMinutes:45,rationale:"do not expose planning rationale",state:"applied",batchId:null,
});
const mail=(value=account):MailRecord=>({
  account:value,uid:4,uidValidity:5,from:"发件人",subject:"复习细胞",
  date,messageId:"do-not-expose@example.test",receivedAt:date,
});
const doc=(id:string,title:string):KnowledgeDocument=>({
  id,title,format:"markdown",contentHash:"not-exposed",byteLength:200,chunkCount:3,
  importedAt:date,updatedAt:date,revision:2,pageCount:null,
});
const passage=(id:string,revision=2,ordinal=1):KnowledgeSearchHit=>({
  documentId:id,documentTitle:"not-authoritative",documentRevision:revision,ordinal,
  excerpt:"复习细胞，段落",pageNumber:null,
});
const defaults:GlobalSearchSources={
  tasks:()=>[task("task")],events:()=>[event("fixed")],plans:()=>[],
  documents:()=>[doc("doc","复习笔记")],passages:()=>[passage("doc")],
  mail:()=>[mail()],canvasScope:{origin,accountId:10,courseIds:new Set([4])},mailAccount:account,
};

describe("local global search",()=>{
  it("uses all four approved modules with source-specific navigation and no raw records",()=>{
    const result=globalSearch("复习细胞",defaults);
    expect(result.sections.map(section=>section.hits[0]?.kind)).toEqual(["tasks","calendar","knowledge","mail"]);
    expect(result.sections[2].hits[0]).toMatchObject({kind:"knowledge",id:"doc",ordinal:1,revision:2});
    expect(result.sections[3].hits[0]).toMatchObject({kind:"mail",account,uidValidity:5,uid:4});
    const json=JSON.stringify(result);
    for(const field of ["not-authoritative","messageId","do-not-expose","contentHash","sourcePath","receivedAt","description"])
      expect(json).not.toContain(field);
  });
  it("fails closed for hidden tasks or events, unmatched Canvas account and inherited plan titles",()=>{
    const inputs={...defaults,tasks:()=>[
      task("personal"),task("hidden",{visible:false}),task("ourCanvas",{source:canvas()}),
      task("otherCanvas",{source:canvas(999)}),task("removedCourse",{source:{...canvas(),courseId:77}}),task("otherHost",{source:{...canvas(),instanceUrl:"https://other.example"}}),
    ],events:()=>[
      event("ordinary"),canvasEvent("ourCanvasEvent"),
      canvasEvent("otherCanvasEvent",{accountId:999}),canvasEvent("removedCourseEvent",{courseId:77}),canvasEvent("hiddenEvent",{visible:false}),
      canvasEvent("missingEvent",{missing:true}),
    ],plans:()=>[plan("ownedPlan","personal"),plan("hiddenPlan","hidden"),plan("otherPlan","otherCanvas")]};
    const r=globalSearch("复习细胞",inputs);
    expect(r.sections[0].hits.map(h=>"id" in h&&h.id)).toEqual(["personal","ourCanvas"]);
    expect(r.sections[1].hits.map(h=>"id" in h&&h.id)).toEqual(["ordinary","ourCanvasEvent","ownedPlan"]);
    const offline=globalSearch("复习细胞",{...inputs,canvasScope:null});
    expect(offline.sections[0].hits.map(h=>"id" in h&&h.id)).toEqual(["personal"]);
    expect(offline.sections[1].hits.map(h=>"id" in h&&h.id)).toEqual(["ordinary","ownedPlan"]);
  });
  it("does not read unauthorized mail and refuses mismatched cached envelopes",()=>{
    const read=vi.fn(()=>[mail(other),mail()]);
    const disconnected=globalSearch("复习细胞",{...defaults,mail:read,mailAccount:null});
    expect(read).not.toHaveBeenCalled();
    expect(disconnected.sections[3]).toMatchObject({status:"not-connected",hits:[]});
    const available=globalSearch("复习细胞",{...defaults,mail:read});
    expect(read).toHaveBeenCalledWith(account);
    expect(available.sections[3].hits).toHaveLength(1);
    expect(JSON.stringify(available)).not.toContain(other);
  });
  it("isolates per-source errors, drops stale evidence, and deduplicates one hit per document",()=>{
    const result=globalSearch("复习细胞",{...defaults,
      mail:()=>{throw Error("PRIVATE_NETWORK_LOG");},
      documents:()=>[doc("doc","复习笔记"),doc("title-only","复习细胞")],
      passages:()=>[passage("doc",1,9),passage("doc",2,1),passage("doc",2,2),passage("unknown")],
    });
    expect(result.sections[3]).toMatchObject({status:"unavailable",hits:[]});
    expect(result.sections[0].hits).toHaveLength(1);
    expect(result.sections[2].hits).toMatchObject([
      {kind:"knowledge",id:"title-only",ordinal:null},{kind:"knowledge",id:"doc",ordinal:1},
    ]);
    expect(JSON.stringify(result)).not.toContain("PRIVATE_NETWORK_LOG");
  });
  it("uses title first, normalizes width/case, finds notes without exposing them and bounds results",()=>{
    const result=globalSearch(" ＢＩＯ　essay ",{...defaults,
      tasks:()=>[task("note",{title:"Other",description:"bio essay SECRET"}),task("exact",{title:"Bio essay"}),
        ...Array.from({length:12},(_,i)=>task("more"+i,{title:"bio essay "+i}))],
    });
    expect(result.sections[0].hits[0]).toMatchObject({id:"exact"});
    expect(result.sections[0].hits).toHaveLength(GLOBAL_SEARCH_LIMIT);
    expect(result.sections[0].hasMore).toBe(true);
    const matchedNotes=globalSearch("secret",{...defaults,tasks:()=>[
      task("note",{title:"Other",description:"bio essay SECRET"}),
    ]});
    expect(matchedNotes.sections[0].hits[0]).toMatchObject({id:"note"});
    expect(JSON.stringify(matchedNotes)).not.toContain("SECRET");
  });
  it("rejects invalid inputs before reading cached data",()=>{
    const read=vi.fn(()=>[]);
    for(const invalid of [null,{}, "    ","abc\u0000def","词".repeat(121),Array(13).fill("x").join(" ")]){
      expect(()=>globalSearch(invalid,{...defaults,tasks:read})).toThrow();
    }
    expect(read).not.toHaveBeenCalled();
    expect(parseGlobalSearchQuery("　ＢＩＯ　")).toBe("bio");
  });
  it("cannot identify stale entries as current after permissions, revision or target day changes",()=>{
    const report=globalSearch("复习细胞",defaults);
    const [m]=report.sections[3].hits,[p]=report.sections[2].hits;
    if(m.kind!=="mail"||p.kind!=="knowledge")throw Error("missing fixture");
    expect(globalSearchHitKey(m)).not.toBe(globalSearchHitKey({...m,account:other}));
    expect(globalSearchHitKey(m)).not.toBe(globalSearchHitKey({...m,uidValidity:999}));
    expect(globalSearchHitKey(p)).not.toBe(globalSearchHitKey({...p,revision:999}));
  });
});
