import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe,expect,it,vi} from "vitest";
import {auditKnowledgeSources,refreshAuditedKnowledgeSources} from "./knowledge-source-lifecycle";
import {KnowledgeStore} from "./knowledge-store";
import {boundedPageScale,readOcrPdf,previewOcrPdfPage} from "./pdf-ocr";

describe("opt-in scan PDF index and original-page bounds",()=>{
  it("never allocates a large raster for a wide or unusually shaped page",()=>{
    expect(boundedPageScale(612,792)).toBe(2.75);
    for(const [width,height] of [[612,12000],[19000,17000],[3200,3200]]){
      const scale=boundedPageScale(width,height);
      const w=Math.ceil(width*scale),h=Math.ceil(height*scale);
      expect(w).toBeLessThanOrEqual(3200);
      expect(h).toBeLessThanOrEqual(3200);
      expect(w*h).toBeLessThanOrEqual(5_000_000);
    }
    for(const [w,h] of [[0,50],[50,Infinity],[21_000,100],[3,NaN]])
      expect(()=>boundedPageScale(w,h)).toThrow("页面尺寸");
  });

  it("keeps real sparse page numbering, and a normal import cannot discard OCR text",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-scan-pdf-")),db=new KnowledgeStore(":memory:");
    try{
      const path=join(dir,"scan.pdf");await writeFile(path,"%PDF-1.4\nheader-only for provenance test");
      const {bytes,...source}=await readOcrPdf(path);
      const first=db.importPaged({...source,format:"pdf",pages:["Existing selectable", "", ""]}).document;
      const ocr={...source,pages:["Existing selectable", "", "Indexed text of scanned third page"]};
      const second=db.importPaged(ocr).document;
      expect(second).toMatchObject({id:first.id,revision:2,format:"ocr-pdf",pageCount:3});
      expect(db.getPassage(second.id,1)).toMatchObject({pageNumber:3,body:"Indexed text of scanned third page"});
      expect(db.importPaged(ocr).changed).toBe(false);
      expect(db.importPaged({...source,format:"pdf",pages:["Existing selectable","",""]}).changed).toBe(false);
      const noReader=vi.fn(async()=>{throw Error("No parsing from an audit");});
      expect(await auditKnowledgeSources(db,[second.id],noReader)).toMatchObject([{status:"unchanged",refreshUnsupported:true}]);
      await writeFile(path,Buffer.concat([bytes,Buffer.from("changed")]));
      const {fileHash}=await readOcrPdf(path);
      expect(await auditKnowledgeSources(db,[second.id],noReader)).toMatchObject([{status:"changed",refreshUnsupported:true}]);
      expect(await refreshAuditedKnowledgeSources(db,[{documentId:second.id,expectedRevision:2,observedHash:fileHash}],noReader))
        .toMatchObject({items:[{status:"failed"}]});
      expect(()=>db.importPaged({...source,fileHash,format:"pdf",pages:["Normal import"]})).toThrow("离线识字");
      expect(db.getDocument(second.id)).toMatchObject({revision:2,contentHash:source.fileHash});
      expect(noReader).not.toHaveBeenCalled();
    }finally{db.close();await rm(dir,{recursive:true,force:true});}
  });

  it("never builds a raster from an already cancelled preview",async()=>{
    const controller=new AbortController();
    controller.abort();
    await expect(previewOcrPdfPage(Buffer.from("not-a-pdf"),1,controller.signal)).rejects.toMatchObject({name:"AbortError"});
  });
});
