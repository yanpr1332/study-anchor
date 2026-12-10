import {afterEach,expect,it} from "vitest";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {auditKnowledgeSources,relinkPickedKnowledgeSource} from "./knowledge-source-lifecycle";
import {KnowledgeStore} from "./knowledge-store";
import {createLocalBackup} from "./local-backup";
import {inspectRecoveryFolder,recoverToNewProfile} from "./profile-recovery";
import {ORIGINALS_DIRECTORY,parseOriginalInventory} from "./backup-originals";

const roots:string[]=[];
afterEach(()=>{for(const root of roots.splice(0))rmSync(root,{recursive:true,force:true});});
async function fixture(){
  const root=await realpath(mkdtempSync(join(tmpdir(),"study-originals-")));
  roots.push(root);
  const live=join(root,"live"),a=join(root,"植物复习.md"),b=join(root,"second.md"),notImported=join(root,"private.md");
  mkdirSync(live);
  writeFileSync(a,"# A\nThis is the first original for verification.\n");
  writeFileSync(b,"# B\nThis unselected original must stay out of the archive.\n");
  writeFileSync(notImported,"# Unrelated document\n");
  const kb=new KnowledgeStore(join(live,"study-anchor-knowledge.sqlite"));
  const canonicalA=await realpath(a),canonicalB=await realpath(b);
  for(const sourcePath of [canonicalA,canonicalB])kb.importText({sourcePath,title:"Fixture",format:"markdown",text:readFileSync(sourcePath,"utf8")});
  return {root,live,a:canonicalA,b:canonicalB,notImported,kb};
}
it("keeps normal backups database-only and restores only selected original bytes in a new folder",async()=>{
  const {root,live,a,b,kb}=await fixture();
  try{
    const source=[{name:"knowledge" as const,store:kb}];
    const defaults=await createLocalBackup(live,source);
    expect(existsSync(join(defaults.folder,ORIGINALS_DIRECTORY))).toBe(false);
    const first=await createLocalBackup(live,source,[a]);
    const checked=await inspectRecoveryFolder(first.folder);
    expect(first.originals).toBe(1);
    expect(checked.originals).toHaveLength(1);
    expect(checked.originals[0]!.name).toBe("01-植物复习.md");
    const destination=join(root,"recovered");
    const result=await recoverToNewProfile({folder:first.folder,activeUserData:live,destination,expectedFingerprint:checked.fingerprint});
    const extracted=join(destination,ORIGINALS_DIRECTORY);
    expect(result.originals).toBe(1);
    expect(readdirSync(extracted)).toEqual(["01-植物复习.md"]);
    expect(readFileSync(join(extracted,"01-植物复习.md"))).toEqual(readFileSync(a));
    expect(existsSync(b)).toBe(true);
    expect(existsSync(join(live,ORIGINALS_DIRECTORY))).toBe(false);
  }finally{kb.close();}
});
it("refuses unrelated selections and removes the incomplete backup",async()=>{
  const {live,a,notImported,kb}=await fixture();
  try{
    await expect(createLocalBackup(live,[{name:"knowledge",store:kb}],[a,notImported])).rejects.toThrow("已导入");
    expect(readdirSync(join(live,"backups"))).toEqual([]);
  }finally{kb.close();}
});
it("checks originals again when restoring and leaves no destination after tampering",async()=>{
  const {root,live,a,kb}=await fixture();
  try{
    const saved=await createLocalBackup(live,[{name:"knowledge",store:kb}],[a]);
    const checked=await inspectRecoveryFolder(saved.folder);
    const leaf=checked.originals[0]!.name;
    const bytes=readFileSync(a);
    bytes[0]=65;
    writeFileSync(join(saved.folder,ORIGINALS_DIRECTORY,leaf),bytes);
    const destination=join(root,"restore");
    await expect(recoverToNewProfile({folder:saved.folder,activeUserData:live,destination,expectedFingerprint:checked.fingerprint})).rejects.toThrow("校验失败");
    expect(existsSync(destination)).toBe(false);
  }finally{kb.close();}
});
it("rejects path names, duplicates, non-documents, and oversized inventories",()=>{
  const row={name:"01-note.pdf",bytes:32*1024*1024,sha256:"a".repeat(64)};
  for(const name of ["01-../escape.pdf","01-jump\\secret.pdf","01-local.exe","01-x:stream.pdf"])
    expect(()=>parseOriginalInventory([{...row,name}])).toThrow();
  expect(()=>parseOriginalInventory([row,row])).toThrow();
  expect(()=>parseOriginalInventory(Array.from({length:5},(_,index)=>({...row,name:"0"+(index+1)+"-note.pdf"})))).toThrow("总大小");
});
it("relinks a restored snapshot to its own verified copy while the old source still exists",async()=>{
  const {root,live,a,b,kb}=await fixture();
  try{
    const bundle=await createLocalBackup(live,[{name:"knowledge",store:kb}],[a]);
    const checked=await inspectRecoveryFolder(bundle.folder);
    const destination=join(root,"recovered");
    await recoverToNewProfile({folder:bundle.folder,activeUserData:live,destination,expectedFingerprint:checked.fingerprint});
    const restored=new KnowledgeStore(join(destination,"study-anchor-knowledge.sqlite"));
    try{
      const original=restored.listDocuments().map(x=>restored.getDocument(x.id)).find(x=>x.sourcePath===a)!;
      expect(original).toBeDefined();
      expect((await auditKnowledgeSources(restored,[original.id]))[0]?.status).toBe("unchanged");
      const request={documentId:original.id,expectedRevision:original.revision};
      await expect(relinkPickedKnowledgeSource(restored,request,async()=>b)).rejects.toThrow("内容");
      expect(restored.getDocument(original.id).sourcePath).toBe(a);
      const copy=join(destination,ORIGINALS_DIRECTORY,checked.originals[0]!.name);
      await expect(relinkPickedKnowledgeSource(restored,request,async()=>copy)).resolves.toBe("relinked");
      expect(restored.getDocument(original.id)).toMatchObject({
        id:original.id,revision:original.revision,contentHash:original.contentHash,sourcePath:expect.stringContaining(ORIGINALS_DIRECTORY),
      });
      expect(kb.getDocument(original.id).sourcePath).toBe(a);
      expect(existsSync(a)).toBe(true);
    }finally{restored.close();}
  }finally{kb.close();}
});
