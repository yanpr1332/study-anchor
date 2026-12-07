import {mkdtemp,readFile,realpath,rename,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {expect,it,vi} from "vitest";
import {KnowledgeStore} from "./knowledge-store";
import {auditKnowledgeSources,relinkPickedKnowledgeSource,refreshAuditedKnowledgeSources} from "./knowledge-source-lifecycle";
import {readOcrImage} from "./local-ocr";
import {readOcrPdf} from "./pdf-ocr";

const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAAAAABzHgM7AAAADElEQVQI12NgGLwAAACcAAHH4i1WAAAAAElFTkSuQmCC","base64");
const jpg=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAAMAAwBAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AJAP/9k=","base64");

// A valid single-page PDF with a one-pixel image and no selectable text.
function scannedPdf(pixel:string):Buffer{
  const draw="q 32 0 0 32 0 0 cm /Scan Do Q";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 3 >>\nstream\n"+pixel+">\nendstream",
    "<< /Length "+draw.length+" >>\nstream\n"+draw+"\nendstream",
  ];
  let pdf="%PDF-1.4\n";
  const offsets=objects.map((obj,i)=>{
    const offset=pdf.length;
    pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
    return offset;
  });
  const xref=pdf.length;
  pdf+="xref\n0 6\n0000000000 65535 f \n";
  for(const offset of offsets)pdf+=String(offset).padStart(10,"0")+" 00000 n \n";
  return Buffer.from(pdf+"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
}

it.each([
  {ext:"png",bytes:png,changed:Buffer.concat([png,Buffer.from("different")]),read:readOcrImage},
  {ext:"jpeg",bytes:jpg,changed:Buffer.concat([jpg,Buffer.from("different")]),read:readOcrImage},
  {ext:"pdf",bytes:scannedPdf("00"),changed:scannedPdf("ff"),read:readOcrPdf},
])("relinks a moved .$ext via raw SHA-256 without running OCR or reparsing the document",async({ext,bytes,changed,read})=>{
  const dir=await mkdtemp(join(tmpdir(),"sa-ocr-relink-")),store=new KnowledgeStore(":memory:");
  try{
    const original=join(dir,"Scan."+ext),moved=join(dir,"Moved."+ext);
    const other=join(dir,"Occupied."+ext),different=join(dir,"Different."+ext);
    await Promise.all([writeFile(original,bytes),writeFile(other,bytes),writeFile(different,changed)]);
    const source=await read(original),captured="Chlorophyll and light conversion";
    const doc=store.importPaged({...source,pages:[captured]}).document;
    const occupied=store.importPaged({...await read(other),pages:["Other indexed passage"]}).document;
    const request={documentId:doc.id,expectedRevision:doc.revision};
    const originalSnapshot=store.getDocument(doc.id),passage=store.getPassage(doc.id,0);
    const card=store.createCard({documentId:doc.id,sourceOrdinal:0,question:"Which pigment?",answer:"Chlorophyll"});
    const a=store.createGraphNode({...request,sourceOrdinal:0,title:"Chlorophyll",note:""});
    const b=store.createGraphNode({documentId:occupied.id,expectedRevision:occupied.revision,sourceOrdinal:0,title:"Other",note:""});
    store.createGraphEdge({sourceId:a.id,targetId:b.id,relation:"supports",note:"Keep manual link"});
    const graph=store.graph();
    const noReader=vi.fn(async()=>{throw Error("No text extraction or OCR during relocation");});
    await rename(original,moved);
    const [missing]=await auditKnowledgeSources(store,[doc.id],noReader);
    expect(missing).toMatchObject({status:"missing",refreshUnsupported:true});
    expect(missing.relinkUnsupported).toBeUndefined();
    const pick=vi.fn(async()=>moved);
    await expect(relinkPickedKnowledgeSource(store,{...request,expectedRevision:doc.revision+1},pick,noReader))
      .rejects.toThrow("新版本");
    expect(pick).not.toHaveBeenCalled();
    expect(await relinkPickedKnowledgeSource(store,request,async()=>null,noReader)).toBe("cancelled");
    await expect(relinkPickedKnowledgeSource(store,request,async()=>different,noReader)).rejects.toThrow("不一致");
    await expect(relinkPickedKnowledgeSource(store,request,async()=>other,noReader)).rejects.toThrow("已被知识库");
    expect(store.getDocument(doc.id)).toEqual(originalSnapshot);
    expect(await relinkPickedKnowledgeSource(store,request,pick,noReader)).toBe("relinked");
    expect(await relinkPickedKnowledgeSource(store,request,pick,noReader)).toBe("unchanged");
    const sourcePath=await realpath(moved);
    expect(store.getDocument(doc.id)).toEqual({...originalSnapshot,sourcePath});
    expect(store.getPassage(doc.id,0)).toEqual(passage);
    expect(store.listCards().find(c=>c.id===card.id)).toEqual(card);
    expect(store.graph()).toEqual(graph);
    expect(store.search("Chlorophyll")[0]).toMatchObject({documentId:doc.id,documentRevision:doc.revision,pageNumber:1});
    expect(await readFile(moved)).toEqual(bytes);
    expect(await auditKnowledgeSources(store,[doc.id],noReader)).toMatchObject([{status:"unchanged",refreshUnsupported:true}]);
    await writeFile(moved,changed);
    expect(await auditKnowledgeSources(store,[doc.id],noReader)).toMatchObject([{status:"changed",refreshUnsupported:true}]);
    expect(await refreshAuditedKnowledgeSources(store,[{...request,observedHash:(await read(moved)).fileHash}],noReader))
      .toMatchObject({items:[{status:"failed",reason:"扫描件需要通过本机识字入口重新识别。"}]});
    expect(store.getDocument(doc.id)).toEqual({...originalSnapshot,sourcePath});
    expect(noReader).not.toHaveBeenCalled();
  }finally{store.close();await rm(dir,{recursive:true,force:true});}
},20_000);
