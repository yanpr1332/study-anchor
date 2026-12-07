import {afterEach,describe,expect,it} from "vitest";
import {mkdtemp,readFile,rename,rm,writeFile} from "node:fs/promises";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readSelectedKnowledgeFile} from "./knowledge-import";
import {KnowledgeStore} from "./knowledge-store";
import {auditKnowledgeSources,importPickedKnowledgeFiles,refreshAuditedKnowledgeSources,
  relinkPickedKnowledgeSource} from "./knowledge-source-lifecycle";

const dirs:string[]=[],stores:KnowledgeStore[]=[];
async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-word-"));
  const store=new KnowledgeStore(":memory:");
  dirs.push(dir);stores.push(store);
  const path=join(dir,"课程.docx");
  return {path,store,write:(data:string)=>writeFile(path,Buffer.from(data,"base64"))};
}
afterEach(async()=>{
  while(stores.length)stores.pop()!.close();
  while(dirs.length)await rm(dirs.pop()!,{recursive:true,force:true});
});
// Minimal OOXML packages generated using standard ZIP deflate.
const FIRST="UEsDBBQAAAAIAF0qhV2sbhJangAAANwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2PsQ7CMBBDf6XKitqrGBhQ24UdGPiBU3JtI5pLlBwF/p4EpA6Mlu1nubu9A6Xq5RZOvZpFwhEg6ZkcpsYH4uyMPjqULOMEAfUdJ4J92x5AexZiqaUw1NBdVorRGqquGOWMjnoFTx8NGK8fLiebTFPV6Vcry73CEBarUaxnWNn8bdZ+HK2mrV9oIXpNKVme3NJsjkPLu4KHoYPvqeEDUEsDBBQAAAAIAF0qhV2F+cvX1AAAAGUBAAARAAAAd29yZC9kb2N1bWVudC54bWxtkL1twzAQhVchVKT0GSlSKIqarJAFKPFiGTj+gDxZ8gABnC5FygzgJbyNBa8RUrJlO0jz3hGP7+NP0eXK1q1Gw6LXZELevWQNs8sBQt2glmFhHZqYvVuvJcelX0FnvXLe1hjC2qw0weNy+QRark1WFl1eWbVN7pL4JFy+NmS9LSDNSf1N5potkXiQ2j2L4eNz+NodDz+n7/3dbjjzuKLRpm799xyWFaHYSGrxnzpMFZj6MNNGgkKaQXF+w57L6MioRIiXo5F4Sa7csTfzp8fD9WPLX1BLAwQUAAAACABdKoVdMTqGaRkAAAAkAAAAEQAAAHdvcmQvY29tbWVudHMueG1ss0nOz81NzSsptisoyixLLElVgArY6MNlAFBLAwQUAAAACABdKoVdjt6rCFgAAAByAAAAHAAAAHdvcmQvX3JlbHMvZG9jdW1lbnQueG1sLnJlbHNVzTEOgCAMQNGrGHbtboDN0cV4gSZUIalAoEGO7+Kg43/L1xsxSkix+pCr1d8cdiwnyZocGbV0oRKR1atGeZFcZwDqeGWmKcSGHBxEalTGIzGnW4HV8F88UEsBAhQDFAAAAAgAXSqFXaxuElqeAAAA3AAAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAACABdKoVdhfnL19QAAABlAQAAEQAAAAAAAAAAAAAAgAHPAAAAd29yZC9kb2N1bWVudC54bWxQSwECFAMUAAAACABdKoVdMTqGaRkAAAAkAAAAEQAAAAAAAAAAAAAAgAHSAQAAd29yZC9jb21tZW50cy54bWxQSwECFAMUAAAACABdKoVdjt6rCFgAAAByAAAAHAAAAAAAAAAAAAAAgAEaAgAAd29yZC9fcmVscy9kb2N1bWVudC54bWwucmVsc1BLBQYAAAAABAAEAAkBAACsAgAAAAA=";
const CHANGED="UEsDBBQAAAAIAF0qhV2sbhJangAAANwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2PsQ7CMBBDf6XKitqrGBhQ24UdGPiBU3JtI5pLlBwF/p4EpA6Mlu1nubu9A6Xq5RZOvZpFwhEg6ZkcpsYH4uyMPjqULOMEAfUdJ4J92x5AexZiqaUw1NBdVorRGqquGOWMjnoFTx8NGK8fLiebTFPV6Vcry73CEBarUaxnWNn8bdZ+HK2mrV9oIXpNKVme3NJsjkPLu4KHoYPvqeEDUEsDBBQAAAAIAF0qhV2hRRGygQAAAK0AAAARAAAAd29yZC9kb2N1bWVudC54bWxFzsENwyAMBdBVogwQRz30gChbdAAKNCDFNjKuaLdvSA+9vC/L1pdtN5HDCxPp9Madmum3OatWA9BCTujbwjXRsXuyoNdjlA06S6zCIbVWaMMdLut6BfSFZme7eXD8jKwDGai71+g1xQmLcshMUYqfiDW1xcI4GMppPf2VwP9B9wVQSwMEFAAAAAgAXSqFXTE6hmkZAAAAJAAAABEAAAB3b3JkL2NvbW1lbnRzLnhtbLNJzs/NTc0rKbYrKMosSyxJVYAK2OjDZQBQSwMEFAAAAAgAXSqFXY7eqwhYAAAAcgAAABwAAAB3b3JkL19yZWxzL2RvY3VtZW50LnhtbC5yZWxzVc0xDoAgDEDRqxh27W6AzdHFeIEmVCGpQKBBju/ioON/y9cbMUpIsfqQq9XfHHYsJ8maHBm1dKESkdWrRnmRXGcA6nhlpinEhhwcRGpUxiMxp1uB1fBfPFBLAQIUAxQAAAAIAF0qhV2sbhJangAAANwAAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAXSqFXaFFEbKBAAAArQAAABEAAAAAAAAAAAAAAIABzwAAAHdvcmQvZG9jdW1lbnQueG1sUEsBAhQDFAAAAAgAXSqFXTE6hmkZAAAAJAAAABEAAAAAAAAAAAAAAIABfwEAAHdvcmQvY29tbWVudHMueG1sUEsBAhQDFAAAAAgAXSqFXY7eqwhYAAAAcgAAABwAAAAAAAAAAAAAAIABxwEAAHdvcmQvX3JlbHMvZG9jdW1lbnQueG1sLnJlbHNQSwUGAAAAAAQABAAJAQAAWQIAAAAA";
const EMPTY="UEsDBBQAAAAIAF0qhV2sbhJangAAANwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2PsQ7CMBBDf6XKitqrGBhQ24UdGPiBU3JtI5pLlBwF/p4EpA6Mlu1nubu9A6Xq5RZOvZpFwhEg6ZkcpsYH4uyMPjqULOMEAfUdJ4J92x5AexZiqaUw1NBdVorRGqquGOWMjnoFTx8NGK8fLiebTFPV6Vcry73CEBarUaxnWNn8bdZ+HK2mrV9oIXpNKVme3NJsjkPLu4KHoYPvqeEDUEsDBBQAAAAIAF0qhV05qW7iYAAAAHcAAAARAAAAd29yZC9kb2N1bWVudC54bWxFjTEOgCAMAL9ifIA1Dg4E+QsCooltCcWgv1cH43S53HC6Ks/uwEClOXEnUXVq11KSAhC3BrTScQr0tIUz2vJojlA5+5TZBZGNIu4w9P0IaDdqja5qZn+9TGA0fAr/ytxQSwMEFAAAAAgAXSqFXTE6hmkZAAAAJAAAABEAAAB3b3JkL2NvbW1lbnRzLnhtbLNJzs/NTc0rKbYrKMosSyxJVYAK2OjDZQBQSwMEFAAAAAgAXSqFXY7eqwhYAAAAcgAAABwAAAB3b3JkL19yZWxzL2RvY3VtZW50LnhtbC5yZWxzVc0xDoAgDEDRqxh27W6AzdHFeIEmVCGpQKBBju/ioON/y9cbMUpIsfqQq9XfHHYsJ8maHBm1dKESkdWrRnmRXGcA6nhlpinEhhwcRGpUxiMxp1uB1fBfPFBLAQIUAxQAAAAIAF0qhV2sbhJangAAANwAAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAXSqFXTmpbuJgAAAAdwAAABEAAAAAAAAAAAAAAIABzwAAAHdvcmQvZG9jdW1lbnQueG1sUEsBAhQDFAAAAAgAXSqFXTE6hmkZAAAAJAAAABEAAAAAAAAAAAAAAIABXgEAAHdvcmQvY29tbWVudHMueG1sUEsBAhQDFAAAAAgAXSqFXY7eqwhYAAAAcgAAABwAAAAAAAAAAAAAAIABpgEAAHdvcmQvX3JlbHMvZG9jdW1lbnQueG1sLnJlbHNQSwUGAAAAAAQABAAJAQAAOAIAAAAA";
const WRONG="UEsDBBQAAAAIAF0qhV2sbhJangAAANwAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbF2PsQ7CMBBDf6XKitqrGBhQ24UdGPiBU3JtI5pLlBwF/p4EpA6Mlu1nubu9A6Xq5RZOvZpFwhEg6ZkcpsYH4uyMPjqULOMEAfUdJ4J92x5AexZiqaUw1NBdVorRGqquGOWMjnoFTx8NGK8fLiebTFPV6Vcry73CEBarUaxnWNn8bdZ+HK2mrV9oIXpNKVme3NJsjkPLu4KHoYPvqeEDUEsDBBQAAAAIAF0qhV2A5DdnHwAAACAAAAARAAAAd29yZC9kb2N1bWVudC54bWyzScrPz7bzyy9RSFQIzy9KUUjJTy7NTc0rsdEHywAAUEsDBBQAAAAIAF0qhV0xOoZpGQAAACQAAAARAAAAd29yZC9jb21tZW50cy54bWyzSc7PzU3NKym2KyjKLEssSVWACtjow2UAUEsDBBQAAAAIAF0qhV2O3qsIWAAAAHIAAAAcAAAAd29yZC9fcmVscy9kb2N1bWVudC54bWwucmVsc1XNMQ6AIAxA0asYdu1ugM3RxXiBJlQhqUCgQY7v4qDjf8vXGzFKSLH6kKvV3xx2LCfJmhwZtXShEpHVq0Z5kVxnAOp4ZaYpxIYcHERqVMYjMadbgdXwXzxQSwECFAMUAAAACABdKoVdrG4SWp4AAADcAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAF0qhV2A5DdnHwAAACAAAAARAAAAAAAAAAAAAACAAc8AAAB3b3JkL2RvY3VtZW50LnhtbFBLAQIUAxQAAAAIAF0qhV0xOoZpGQAAACQAAAARAAAAAAAAAAAAAACAAR0BAAB3b3JkL2NvbW1lbnRzLnhtbFBLAQIUAxQAAAAIAF0qhV2O3qsIWAAAAHIAAAAcAAAAAAAAAAAAAACAAWUBAAB3b3JkL19yZWxzL2RvY3VtZW50LnhtbC5yZWxzUEsFBgAAAAAEAAQACQEAAPcBAAAAAA==";

describe("Word DOCX knowledge import",()=>{
  it("extracts only readable body text, preserves run order and indexes Unicode",async()=>{
    const {path,write,store}=await fixture();
    await write(FIRST);
    const selected=await readSelectedKnowledgeFile(path);
    expect(selected).toMatchObject({format:"docx",text:"Chlorophyll & 光合作用\ntable value"});
    const result=await importPickedKnowledgeFiles(store,[path]);
    expect(result.items[0]).toMatchObject({status:"added",title:"课程.docx"});
    const id=result.items[0].documentId!;
    expect(store.getDocument(id)).toMatchObject({format:"docx",revision:1});
    expect(store.search("光合作用")[0]).toMatchObject({documentId:id,documentRevision:1});
    expect((await auditKnowledgeSources(store,[id]))[0]).toMatchObject({status:"unchanged"});
    expect((await auditKnowledgeSources(store,[id]))[0].relinkUnsupported).toBeUndefined();
    expect(await relinkPickedKnowledgeSource(store,{documentId:id,expectedRevision:1},async()=>path)).toBe("unchanged");
  });

  it("relinks only byte-identical archives and preserves cards and source version",async()=>{
    const {path,write,store}=await fixture();
    await write(FIRST);
    const id=(await importPickedKnowledgeFiles(store,[path])).items[0].documentId!;
    const original=store.getDocument(id);
    const card=store.createCard({documentId:id,sourceOrdinal:0,question:"What pigment?",answer:"Chlorophyll"});
    const moved=path.replace(/\.docx$/,"-moved.docx"),changed=path.replace(/\.docx$/,"-different.docx");
    const prefix=Buffer.from(FIRST,"base64");
    // A real distinct ZIP with the exact same Word body and a ZIP comment.
    const comment=Buffer.from("different archive");
    prefix.writeUInt16LE(comment.length,prefix.length-2);
    await writeFile(changed,Buffer.concat([prefix,comment]));
    expect(await readSelectedKnowledgeFile(changed)).toMatchObject({format:"docx",text:original.text});
    const expected={documentId:id,expectedRevision:1};
    await rename(path,moved);
    expect((await auditKnowledgeSources(store,[id]))[0]).toMatchObject({status:"missing"});
    await expect(relinkPickedKnowledgeSource(store,expected,async()=>changed)).rejects.toThrow("不一致");
    const duplicate=moved.replace(/\.docx$/,"-already-imported.docx");
    await writeFile(duplicate,await readFile(moved));
    await importPickedKnowledgeFiles(store,[duplicate]);
    await expect(relinkPickedKnowledgeSource(store,expected,async()=>duplicate)).rejects.toThrow("已被知识库");
    expect(await relinkPickedKnowledgeSource(store,expected,async()=>moved)).toBe("relinked");
    expect(store.getDocument(id)).toMatchObject({revision:1,contentHash:original.contentHash});
    expect(store.getDocument(id).sourcePath).toContain("-moved.docx");
    expect(store.listCards().find(c=>c.id===card.id)).toMatchObject({needsReview:false});
    expect(store.search("Chlorophyll").some(hit=>hit.documentId===id)).toBe(true);
  },20_000);

  it("migrates legacy DOCX rows without pretending their original bytes are known",async()=>{
    const {path,write}=await fixture();
    await write(FIRST);
    const database=path.replace(/\.docx$/,".sqlite");
    const before=new KnowledgeStore(database);
    const source=await readSelectedKnowledgeFile(path);
    if(source.format!=="docx")throw Error("expected docx fixture");
    const id=before.importText({sourcePath:source.sourcePath,format:"docx",title:source.title,text:source.text}).document.id;
    before.close();
    const raw=new DatabaseSync(database);
    try{raw.exec("ALTER TABLE knowledge_documents DROP COLUMN original_file_hash; PRAGMA user_version=11;");}
    finally{raw.close();}
    const store=new KnowledgeStore(database);stores.push(store);
    expect(store.docxOriginalFileHash(id)).toBeNull();
    expect((await auditKnowledgeSources(store,[id]))[0]).toMatchObject({status:"unchanged",relinkUnsupported:true});
    await expect(relinkPickedKnowledgeSource(store,{documentId:id,expectedRevision:1},async()=>path))
      .rejects.toThrow("没有原件指纹");
    expect((await importPickedKnowledgeFiles(store,[path])).items[0]).toMatchObject({documentId:id,status:"unchanged"});
    expect(store.getDocument(id).revision).toBe(1);
    expect(store.docxOriginalFileHash(id)).toBe(source.originalFileHash);
  },20_000);

  it("refreshes changed Word text in place and preserves old evidence for review",async()=>{
    const {path,write,store}=await fixture();
    await write(FIRST);
    const id=(await importPickedKnowledgeFiles(store,[path])).items[0].documentId!;
    const card=store.createCard({documentId:id,sourceOrdinal:0,question:"Pigment?",answer:"Chlorophyll"});
    await write(CHANGED);
    const [audit]=await auditKnowledgeSources(store,[id]);
    expect(audit.status).toBe("changed");
    const result=await refreshAuditedKnowledgeSources(store,[
      {documentId:id,expectedRevision:audit.revision,observedHash:audit.observedHash}]);
    expect(result.items[0]).toMatchObject({documentId:id,status:"updated"});
    expect(store.getDocument(id)).toMatchObject({format:"docx",revision:2,text:"Updated mitochondria notes."});
    expect(store.listCards()[0]).toMatchObject({id:card.id,evidence:card.evidence,needsReview:true});
    expect(store.search("chlorophyll")).toEqual([]);
  });

  it("rejects unreadable or empty packages without replacing an existing import",async()=>{
    const {path,write,store}=await fixture();
    await write(FIRST);
    const id=(await importPickedKnowledgeFiles(store,[path])).items[0].documentId!;
    const previous=store.getDocument(id);
    for(const fixture of [EMPTY,WRONG,Buffer.from("not a zip").toString("base64")]){
      await write(fixture);
      await expect(readSelectedKnowledgeFile(path)).rejects.toThrow("无法提取 Word 正文");
      expect((await importPickedKnowledgeFiles(store,[path])).items[0].status).toBe("failed");
      expect(store.getDocument(id)).toEqual(previous);
    }
  });
});
