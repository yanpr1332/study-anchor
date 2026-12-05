import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe,expect,it,vi} from "vitest";
import {parseWebExcerpt,sanitizeExcerptUrl} from "../shared/web-excerpt";
import {KnowledgeStore} from "./knowledge-store";
import {auditKnowledgeSources,refreshAuditedKnowledgeSources,relinkPickedKnowledgeSource} from "./knowledge-source-lifecycle";
import {exportKnowledgeText} from "./knowledge-text-export";

const capture={title:"Biology notes",url:"https://Example.org/guide.html?token=private#section",
  text:"Chloroplast lineage and plant evolution.\r\n<img src='https://example.org/embedded.png'>"};
describe("inert local webpage excerpts",()=>{
  it("canonicalizes citation URLs without query, fragments or credentials",()=>{
    expect(sanitizeExcerptUrl(capture.url)).toBe("https://example.org/guide.html");
    for(const invalid of ["file:///tmp/test","javascript:alert(1)","https:example.com",
      "https://who:password@example.com","https://public.example\\@example.com"," https://ex ample.com "])
      expect(()=>sanitizeExcerptUrl(invalid)).toThrow();
    expect(()=>parseWebExcerpt({...capture,sourcePath:"/tmp/test"})).toThrow();
    expect(()=>parseWebExcerpt({...capture,text:""})).toThrow();
    expect(()=>parseWebExcerpt({...capture,text:"bad\0text"})).toThrow();
    expect(()=>parseWebExcerpt({...capture,title:"bad\nheader"})).toThrow();
    expect(()=>parseWebExcerpt({...capture,text:"x".repeat(80_001)})).toThrow();
  });

  it("deduplicates identically normalized captures, keeps distinct excerpts and indexes the original plain text",()=>{
    const db=new KnowledgeStore(":memory:");
    try{
      const {document:start}=db.importWebExcerpt(capture);
      expect(start).toMatchObject({format:"text",sourceKind:"web-excerpt",revision:1});
      expect(start).not.toHaveProperty("sourceUrl");
      expect(start).not.toHaveProperty("sourcePath");
      expect(db.getDocument(start.id)).toMatchObject({format:"text",sourceKind:"web-excerpt",
        sourceUrl:"https://example.org/guide.html",text:capture.text.replace(/\r\n/gu,"\n")});
      const duplicate=db.importWebExcerpt({...capture,url:"https://example.org/guide.html?another=token#else"});
      expect(duplicate).toMatchObject({changed:false,document:{id:start.id,revision:1}});
      const next=db.importWebExcerpt({...capture,text:"Different section of the article."});
      expect(next.document.id).not.toBe(start.id);
      expect(db.search("Chloroplast")[0]).toMatchObject({documentId:start.id});
      expect(db.getPassage(start.id,0).body).toContain("<img src=");
      expect(db.getPassage(start.id,0).body).not.toContain("token=private");
      expect(db.listDocuments()).toHaveLength(2);
    }finally{db.close();}
  });

  it("never sends a recorded website to a native-source reader or refresh, and exports clean attribution",async()=>{
    const db=new KnowledgeStore(":memory:"),dir=await mkdtemp(join(tmpdir(),"sa-web-excerpt-"));
    try{
      const {document:doc}=db.importWebExcerpt(capture);
      const reader=vi.fn(async()=>{throw Error("Source reader must never be invoked for web excerpts");});
      expect(await auditKnowledgeSources(db,[doc.id],reader)).toMatchObject([{status:"web-excerpt"}]);
      expect(await refreshAuditedKnowledgeSources(db,[{documentId:doc.id,expectedRevision:1,observedHash:doc.contentHash}],reader))
        .toMatchObject({items:[{status:"failed",reason:"网页摘录是本机快照，不访问原网页"}]});
      const pickBad=vi.fn(async()=>"/tmp/something.txt");
      await expect(relinkPickedKnowledgeSource(db,{documentId:doc.id,expectedRevision:1},pickBad,reader)).rejects.toThrow("没有外部文件");
      expect(reader).not.toHaveBeenCalled();
      expect(pickBad).not.toHaveBeenCalled();
      const path=join(dir,"excerpt.txt"),result=await exportKnowledgeText({id:doc.id,expectedRevision:1},
        {get:id=>db.getDocument(id),pick:async()=>path});
      expect(result).toEqual({saved:true});
      expect(await readFile(path,"utf8")).toBe("来源：https://example.org/guide.html\n\n"+capture.text.replace(/\r\n/gu,"\n"));
    }finally{db.close();await rm(dir,{recursive:true,force:true});}
  });
});
