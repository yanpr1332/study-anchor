import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe,expect,it,vi} from "vitest";
import {inspectOcrImage,ocrConfig,ocrDraft,parseOcrLanguage,readOcrImage,recognizeOcrImage} from "./local-ocr";
import {KnowledgeStore} from "./knowledge-store";
import {auditKnowledgeSources,refreshAuditedKnowledgeSources,relinkPickedKnowledgeSource} from "./knowledge-source-lifecycle";

function pngHeader(width:number,height:number){
  const bytes=Buffer.alloc(33);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes,0);
  bytes.writeUInt32BE(13,8);bytes.write("IHDR",12);
  bytes.writeUInt32BE(width,16);bytes.writeUInt32BE(height,20);
  return bytes;
}
const jpegHeader=Buffer.from("ffd8 ffe0 0002 ffc2 000b 08 0064 00c8 01 01 11 00 ffd9 00".replace(/ /gu,""),"hex");

describe("local OCR image bounds and evidence lifecycle",()=>{
  it("checks file signature, dimensions, truncation, and pixel limits",()=>{
    expect(inspectOcrImage(pngHeader(2400,3100),".png")).toEqual({kind:"png",width:2400,height:3100});
    expect(inspectOcrImage(jpegHeader,".jpg")).toEqual({kind:"jpeg",width:200,height:100});
    expect(()=>inspectOcrImage(pngHeader(5000,5000),".png")).toThrow("2400 万");
    expect(()=>inspectOcrImage(pngHeader(0,10),".png")).toThrow();
    expect(()=>inspectOcrImage(pngHeader(900,240),".jpeg")).toThrow();
    const truncated=Buffer.from(jpegHeader);truncated.writeUInt16BE(0xffff,8);
    expect(()=>inspectOcrImage(truncated,".jpeg")).toThrow();
    expect(()=>inspectOcrImage(jpegHeader,".svg")).toThrow();
  });

  it("requires trusted absolute tools, finite language choices and valid UTF-8 text",()=>{
    const env={STUDY_ANCHOR_TESSERACT_EXE:join(tmpdir(),process.platform==="win32"?"tesseract.exe":"tesseract"),
      STUDY_ANCHOR_TESSERACT_EXE_SHA256:"a".repeat(64),STUDY_ANCHOR_TESSDATA_DIR:join(tmpdir(),"tessdata")};
    expect(ocrConfig(env)?.dataDir).toBe(env.STUDY_ANCHOR_TESSDATA_DIR);
    expect(ocrConfig({...env,STUDY_ANCHOR_TESSERACT_EXE:"tesseract"})).toBeNull();
    expect(ocrConfig({...env,STUDY_ANCHOR_TESSERACT_EXE_SHA256:""})).toBeNull();
    expect(parseOcrLanguage("chi_sim+eng")).toBe("chi_sim+eng");
    expect(()=>parseOcrLanguage("osd")).toThrow();
    expect(()=>parseOcrLanguage({language:"eng",path:"private.png"})).toThrow();
    expect(ocrDraft(Buffer.from("English 中文\r\n另一行\n\f"))).toBe("English 中文\n另一行");
    expect(()=>ocrDraft(Buffer.from(" \f\n"))).toThrow("未识别");
    expect(()=>ocrDraft(Buffer.from("bad\0text"))).toThrow("未识别");
    expect(()=>ocrDraft(Buffer.from([0xff]))).toThrow();
  });

  it("indexes the traceable image, permits new OCR revisions and never triggers OCR from routine audit",async()=>{
    const db=new KnowledgeStore(":memory:"),dir=await mkdtemp(join(tmpdir(),"sa-ocr-test-"));
    try{
      const path=join(dir,"源图片.png"),original=pngHeader(80,120);
      await writeFile(path,original);
      const image=await readOcrImage(path);
      const start=db.importPaged({...image,pages:["First illustration text"]}).document;
      expect(start).toMatchObject({format:"ocr-image",pageCount:1,contentHash:image.fileHash,revision:1});
      expect(db.getPassage(start.id,0)).toMatchObject({pageNumber:1,body:"First illustration text"});
      expect(db.importPaged({...image,pages:["First illustration text"]}).changed).toBe(false);
      const updated=db.importPaged({...image,pages:["Updated searchable text"]}).document;
      expect(updated).toMatchObject({id:start.id,revision:2,contentHash:start.contentHash});
      expect(db.getPassage(start.id,0).body).toBe("Updated searchable text");
      const reader=vi.fn(async()=>{throw Error("Must not run text or OCR import reader");});
      expect(await auditKnowledgeSources(db,[start.id],reader)).toMatchObject([{status:"unchanged",refreshUnsupported:true}]);
      expect(await readFile(path)).toEqual(original);
      await writeFile(path,pngHeader(81,120));
      expect(await auditKnowledgeSources(db,[start.id],reader)).toMatchObject([{status:"changed",refreshUnsupported:true}]);
      const newHash=(await readOcrImage(path)).fileHash;
      expect(await refreshAuditedKnowledgeSources(db,[{documentId:start.id,expectedRevision:2,observedHash:newHash}],reader))
        .toMatchObject({items:[{status:"failed"}]});
      await expect(relinkPickedKnowledgeSource(db,{documentId:start.id,expectedRevision:2},async()=>path,reader)).rejects.toThrow("不一致");
      expect(reader).not.toHaveBeenCalled();
      expect(db.getDocument(start.id)).toMatchObject({revision:2,contentHash:start.contentHash});
    }finally{db.close();await rm(dir,{recursive:true,force:true});}
  });

  it("never runs a mismatched external engine",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-ocr-exe-"));
    try{
      const scan=join(dir,"scan.png"),executable=join(dir,process.platform==="win32"?"tesseract.exe":"tesseract");
      await writeFile(scan,pngHeader(100,150));await writeFile(executable,"not an engine");
      await expect(recognizeOcrImage(scan,{executable,engineSha256:"a".repeat(64),dataDir:dir},"eng",new AbortController().signal))
        .rejects.toThrow("引擎的 SHA-256");
    }finally{await rm(dir,{recursive:true,force:true});}
  });
});
