import {afterEach,describe,expect,it} from "vitest";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {parseTimedTranscript} from "../shared/timed-transcript";
import {KnowledgeStore} from "./knowledge-store";
import {auditKnowledgeSources,importPickedKnowledgeFiles,refreshAuditedKnowledgeSources} from "./knowledge-source-lifecycle";

const dirs:string[]=[],stores:KnowledgeStore[]=[];
async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-transcript-")),store=new KnowledgeStore(":memory:");
  dirs.push(dir);stores.push(store);
  return {dir,store};
}
afterEach(async()=>{
  while(stores.length)stores.pop()!.close();
  while(dirs.length)await rm(dirs.pop()!,{recursive:true,force:true});
});

describe("local timed transcript import",()=>{
  it("reads SRT with UTF-8 BOM, multiline cues and precise timestamps; indexing retains timing on a late excerpt",async()=>{
    const {dir,store}=await fixture(),path=join(dir,"课程.srt");
    await writeFile(path,"\uFEFF1\r\n00:01:02,300 --> 00:01:04,006\r\n<i>叶绿体</i>\r\n"+
      ("扩展正文".repeat(300))+" conclusion marker\r\n\r\n2\r\n00:01:04,200 --> 00:01:07,100\r\n另一个主题\r\n");
    const imported=await importPickedKnowledgeFiles(store,[path]);
    const id=imported.items[0].documentId!;
    expect(imported.items[0].status).toBe("added");
    expect(store.getDocument(id)).toMatchObject({format:"srt",revision:1});
    const [hit]=store.search("conclusion marker");
    expect(hit.excerpt).toContain("[00:01:02.300 --> 00:01:04.006]\n");
    expect(store.getPassage(id,hit.ordinal).body).toContain("conclusion marker");
    expect(store.createCard({documentId:id,sourceOrdinal:hit.ordinal,question:"When?",answer:"first cue"})
      .evidence).toContain("[00:01:02.300 --> 00:01:04.006]");
    expect(store.search("另一个主题")[0].excerpt).toContain("[00:01:04.200 --> 00:01:07.100]");
  });

  it("understands WebVTT short/long times, identifiers and cue settings without reading style or notes",()=>{
    const text="WEBVTT - class\n\nNOTE internal comment\nnot visible\n\nSTYLE\n::cue { color: blue }\n\n"+
      "part-a\n00:01.250 --> 00:04.700 align:start\n<v Speaker>DNA &amp; 光</v>\n\n"+
      "01:02:03.100 --> 01:02:04.900\nSecond line";
    expect(parseTimedTranscript(text,"vtt")).toEqual([
      {startMs:1250,endMs:4700,text:"DNA & 光"},
      {startMs:3723100,endMs:3724900,text:"Second line"},
    ]);
    for(const malformed of ["WEBVTT\n\n00:60.000 --> 00:02.000\nInvalid",
      "WEBVTT\n\n00:02.900 --> 00:02.000\nBackwards",
      "WEBVTT\n\n00:02.000 --> 00:03.000\n", "00:01.000 --> 00:02.000\nMissing signature"])
      expect(()=>parseTimedTranscript(malformed,"vtt")).toThrow();
  });

  it("keeps old contents if a subtitle breaks, then refreshes and marks old evidence for review",async()=>{
    const {dir,store}=await fixture(),path=join(dir,"notes.vtt");
    await writeFile(path,"WEBVTT\n\n00:00.000 --> 00:02.000\nOriginal evidence");
    const id=(await importPickedKnowledgeFiles(store,[path])).items[0].documentId!;
    const card=store.createCard({documentId:id,sourceOrdinal:0,question:"What?",answer:"Evidence"});
    const old=store.getDocument(id);
    await writeFile(path,"WEBVTT\n\n00:03.000 --> 00:01.000\nReversed cue");
    expect((await importPickedKnowledgeFiles(store,[path])).items[0].status).toBe("failed");
    expect(store.getDocument(id)).toEqual(old);
    await writeFile(path,"WEBVTT\n\n00:03.500 --> 00:06.000\nRevised evidence");
    const [audit]=await auditKnowledgeSources(store,[id]);
    expect(audit.status).toBe("changed");
    expect((await refreshAuditedKnowledgeSources(store,[{documentId:id,expectedRevision:audit.revision,
      observedHash:audit.observedHash}])).items[0].status).toBe("updated");
    expect(store.search("revised")[0]).toMatchObject({documentId:id,documentRevision:2});
    expect(store.listCards()[0]).toMatchObject({id:card.id,needsReview:true,evidence:card.evidence});
  });
});
