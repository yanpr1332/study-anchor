import {afterEach,describe,expect,it,vi} from "vitest";
import {createHash,randomUUID} from "node:crypto";
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {PersonalFileSyncService} from "./personal-file-sync";
import type {SharedCloudClient} from "./cloud/supabase-client";
import type {RemotePersonalFile,PersonalFilePayload,PersonalFileApplyResult}
  from "../shared/personal-file-sync";

const A="aae9ac05-b37d-4898-aee4-5848fa28e01b";
const B="9db8a5cb-1d6c-4e93-807e-e18be4b482a1";
const dirs:string[]=[];
const stores:PersonalFileSyncService[]=[];
const hash=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
afterEach(()=>{
  while(stores.length){try{stores.pop()!.close();}catch{/* already closed */}}
  while(dirs.length)rmSync(dirs.pop()!,{recursive:true,force:true});
});

function fake(){
  let owner=A;
  let project="https://one.supabase.co";
  let offline=false;
  const rows=new Map<string,{item:RemotePersonalFile;bytes:Buffer}>();
  const cloud={
    currentUserId:vi.fn(()=>owner),
    currentProjectUrl:vi.fn(()=>project),
    listPersonalFiles:vi.fn(async()=>{
      if(offline)throw Error("Network offline");
      return [...rows.entries()].filter(([key])=>key.startsWith(owner+":")).map(([,v])=>v.item);
    }),
    applyPersonalFile:vi.fn(async(input:{
      fileId:string;baseVersion:number;filename:string;sha256:string;
      byteLength:number;base64:string;
    }):Promise<PersonalFileApplyResult>=>{
      if(offline)throw Error("Network offline");
      const key=owner+":"+input.fileId;
      const current=rows.get(key),bytes=Buffer.from(input.base64,"base64");
      if(hash(bytes)!==input.sha256||bytes.length!==input.byteLength)
        throw Error("Checksum mismatch");
      if(current?.item.sha256===input.sha256&&current.item.filename===input.filename)
        return {status:"duplicate",version:current.item.version};
      if((current?.item.version??0)!==input.baseVersion)
        return {status:"conflict",version:current?.item.version??null};
      const version=(current?.item.version??0)+1;
      rows.set(key,{bytes,item:{
        fileId:input.fileId,filename:input.filename,sha256:input.sha256,
        byteLength:input.byteLength,version,updatedAt:"2026-11-25T00:00:00.000Z",
      }});
      return {status:"accepted",version};
    }),
    readPersonalFile:vi.fn(async(id:string):Promise<PersonalFilePayload>=>{
      if(offline)throw Error("Network offline");
      const current=rows.get(owner+":"+id);
      if(!current)throw Error("Not found");
      return {...current.item,base64:current.bytes.toString("base64")};
    }),
    deletePersonalFile:vi.fn(async(id:string,version:number):Promise<PersonalFileApplyResult>=>{
      if(offline)throw Error("Network offline");
      const key=owner+":"+id,current=rows.get(key);
      if(!current||current.item.version!==version)
        return {status:"conflict",version:current?.item.version??null};
      rows.delete(key);
      return {status:"accepted",version:version+1};
    }),
  };
  return {cloud,rows,asUser:(id:string)=>{owner=id;},
    setOffline:(v:boolean)=>{offline=v;},setProject:(value:string)=>{project=value;}};
}
function root(){
  const dir=mkdtempSync(join(tmpdir(),"study-anchor-file-"));
  dirs.push(dir);return dir;
}
function service(cloud:ReturnType<typeof fake>["cloud"],dir:string){
  const instance=new PersonalFileSyncService(cloud as unknown as SharedCloudClient,dir);
  stores.push(instance);return instance;
}
function source(dir:string,name:string,body:string){
  const path=join(dir,name);
  writeFileSync(path,body);return path;
}

describe("V02-SYNC-02: opt-in durable small-file cross-device transfer",()=>{
  it("never uploads before the separate confirmation; persists staged bytes after restart",async()=>{
    const remote=fake(),dir=root(),path=source(dir,"sample.md","# Offline personal notes");
    let a=service(remote.cloud,dir);
    const staged=await a.stagePickedFile(path);
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
    expect(a.pending()).toMatchObject([{fileId:staged.fileId,baseVersion:0}]);
    a.close();stores.splice(stores.indexOf(a),1);
    a=service(remote.cloud,dir);
    expect(a.pending()).toHaveLength(1);
    remote.setOffline(true);
    await expect(a.upload(staged.fileId)).rejects.toThrow("Network offline");
    expect(a.pending()).toHaveLength(1);
    remote.setOffline(false);
    expect(await a.upload(staged.fileId)).toMatchObject({status:"uploaded",version:1});
    expect(a.pending()).toHaveLength(0);
    expect(remote.rows.size).toBe(1);
    const b=service(remote.cloud,root());
    expect((await b.overview()).remote).toHaveLength(1);
    const saved=await b.download(staged.fileId,1);
    expect(readFileSync(saved.path,"utf8")).toBe("# Offline personal notes");
    expect(await b.download(staged.fileId,1)).toEqual(saved);
  });

  it("never overwrites divergent local downloads or stale remote versions",async()=>{
    const remote=fake(),dir=root();
    const a=service(remote.cloud,dir);
    const staged=await a.stagePickedFile(source(dir,"one.txt","version-one"));
    await a.upload(staged.fileId);
    const b=service(remote.cloud,root());
    const old=await b.stagePickedFile(source(dir,"two.txt","local-change"),{
      fileId:staged.fileId,version:1,
    });
    // Another device wins v2 while this replacement is only staged locally.
    const updated=await a.stagePickedFile(source(dir,"three.txt","remote-version-two"),{
      fileId:staged.fileId,version:1,
    });
    expect(await a.upload(updated.fileId)).toEqual({status:"uploaded",version:2});
    expect(await b.upload(old.fileId)).toEqual({status:"conflict",version:2});
    expect(b.pending()).toHaveLength(1);
    const fresh=await b.download(staged.fileId,2);
    expect(readFileSync(fresh.path,"utf8")).toBe("remote-version-two");
    writeFileSync(fresh.path,"unrelated local changes");
    await expect(b.download(staged.fileId,2)).rejects.toThrow("refusing to overwrite");
    expect(readFileSync(fresh.path,"utf8")).toBe("unrelated local changes");
  });

  it("recovers a conflict using a verified new baseline without sending bytes",async()=>{
    const remote=fake(),a=service(remote.cloud,root()),b=service(remote.cloud,root()),files=root();
    const initial=await a.stagePickedFile(source(files,"initial.txt","initial"));
    await a.upload(initial.fileId);
    const previous={fileId:initial.fileId,version:1};
    await a.stagePickedFile(source(files,"their.txt","their version"),previous);
    const edited=await b.stagePickedFile(source(files,"mine.txt","my version"),previous);
    await a.upload(initial.fileId);
    expect(await b.upload(edited.fileId)).toEqual({status:"conflict",version:2});
    await expect(b.recoverLocal(edited.fileId,"rebase",3)).rejects.toThrow("changed again");
    expect(b.pending()).toMatchObject([{baseVersion:1}]);
    await b.recoverLocal(edited.fileId,"rebase",2);
    expect(b.pending()).toEqual([{...edited,baseVersion:2}]);
    expect(remote.cloud.applyPersonalFile).toHaveBeenCalledTimes(2);
    await a.stagePickedFile(source(files,"newer.txt","changed again"),{fileId:initial.fileId,version:2});
    await a.upload(initial.fileId);
    expect(await b.upload(edited.fileId)).toEqual({status:"conflict",version:3});
    expect(b.pending()).toEqual([{...edited,baseVersion:2}]);
    expect(remote.rows.get(A+":"+edited.fileId)?.bytes.toString()).toBe("changed again");
    await b.recoverLocal(edited.fileId,"rebase",3);
    expect(await b.upload(edited.fileId)).toEqual({status:"uploaded",version:4});
    expect(remote.rows.get(A+":"+edited.fileId)?.bytes.toString()).toBe("my version");
  });

  it("preserves staged bytes after remote deletion and can recover them offline as a new ID",async()=>{
    const remote=fake(),a=service(remote.cloud,root()),files=root();
    const first=await a.stagePickedFile(source(files,"original.md","old"));
    await a.upload(first.fileId);
    const edited=await a.stagePickedFile(source(files,"edited.md","retain it"),{fileId:first.fileId,version:1});
    await a.deleteRemote(first.fileId,1);
    expect(a.pending()).toEqual([edited]);
    remote.setOffline(true);
    await a.recoverLocal(first.fileId,"copy",undefined);
    expect(remote.cloud.applyPersonalFile).toHaveBeenCalledTimes(1);
    const [kept]=a.pending();
    expect(kept).toEqual({...edited,fileId:kept.fileId,baseVersion:0});
    expect(kept.fileId).not.toBe(first.fileId);
    remote.setOffline(false);
    expect(await a.upload(kept.fileId)).toEqual({status:"uploaded",version:1});
    expect(remote.rows.get(A+":"+kept.fileId)?.bytes.toString()).toBe("retain it");
  });

  it("only clears a lost-receipt snapshot after a fresh read proves an exact match",async()=>{
    const remote=fake(),a=service(remote.cloud,root()),files=root();
    const pending=await a.stagePickedFile(source(files,"local.md","unchanged"));
    await expect(a.recoverLocal(pending.fileId,"finish",1)).rejects.toThrow("changed again");
    expect(a.pending()).toEqual([pending]);
    await remote.cloud.applyPersonalFile({...pending,filename:"other.md",base64:Buffer.from("unchanged").toString("base64")});
    await expect(a.recoverLocal(pending.fileId,"finish",1)).rejects.toThrow("does not match");
    expect(a.pending()).toEqual([pending]);
    await remote.cloud.applyPersonalFile({...pending,baseVersion:1,base64:Buffer.from("unchanged").toString("base64")});
    await a.recoverLocal(pending.fileId,"finish",2);
    expect(a.pending()).toEqual([]);
    expect(remote.cloud.applyPersonalFile).toHaveBeenCalledTimes(2);
    expect(remote.rows.get(A+":"+pending.fileId)?.item.version).toBe(2);
  });

  it("does not move a local baseline if the project changes under the same owner",async()=>{
    const remote=fake(),a=service(remote.cloud,root()),files=root();
    const staged=await a.stagePickedFile(source(files,"same-account.txt","retained"));
    remote.cloud.listPersonalFiles.mockImplementationOnce(async()=>{
      remote.setProject("https://two.supabase.co");
      return [{...staged,version:1,updatedAt:"2026-11-25T00:00:00.000Z"}];
    });
    await expect(a.recoverLocal(staged.fileId,"rebase",1)).rejects.toThrow("project changed");
    expect(a.pending()).toEqual([staged]);
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
  });

  it("refuses a modified staged byte snapshot, invalid file, unsupported extension and oversized input",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    await expect(a.stagePickedFile(source(dir,"script.exe","malicious"))).rejects.toThrow("Only bounded");
    await expect(a.stagePickedFile(source(dir,"blank.txt",""))).rejects.toThrow("between 1 byte");
    const huge=join(dir,"oversized.pdf");
    writeFileSync(huge,Buffer.alloc(1_048_577));
    await expect(a.stagePickedFile(huge)).rejects.toThrow("between 1 byte");
    const staged=await a.stagePickedFile(source(dir,"safe.txt","original"));
    const internal=join(dir,"study-anchor-file-staging",A,staged.fileId+".bin");
    writeFileSync(internal,"tampered");
    await expect(a.upload(staged.fileId)).rejects.toThrow("checksum changed");
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
    expect(a.pending()).toHaveLength(1);
  });

  it("can stage new or replacement bytes offline, but cannot upload until network resumes",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    remote.setOffline(true);
    const first=await a.stagePickedFile(source(dir,"offline.md","# Offline work"));
    const status=await a.overview();
    expect(status).toMatchObject({cloudAvailable:false,pending:[{fileId:first.fileId}]});
    expect(status.remote).toEqual([]); // unknown, not proof of no remote records
    await expect(a.upload(first.fileId)).rejects.toThrow("Network offline");
    expect(a.pending()).toHaveLength(1);
    remote.setOffline(false);
    expect(await a.upload(first.fileId)).toEqual({status:"uploaded",version:1});
    remote.setOffline(true);
    const replacement=await a.stagePickedFile(source(dir,"offline2.md","# Followup"),{
      fileId:first.fileId,version:1,
    });
    expect(replacement.baseVersion).toBe(1);
    remote.setOffline(false);
    expect(await a.upload(first.fileId)).toEqual({status:"uploaded",version:2});
  });

  it("isolates staged owner accounts and keeps local stop different from remote deletion",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    const staged=await a.stagePickedFile(source(dir,"notes.txt","private-A"));
    remote.asUser(B);
    expect(a.pending()).toEqual([]);
    await expect(a.upload(staged.fileId)).rejects.toThrow("Staged file");
    remote.asUser(A);
    expect(a.stopLocal(staged.fileId)).toEqual({stopped:true});
    expect(remote.cloud.deletePersonalFile).not.toHaveBeenCalled();
    const newStaged=await a.stagePickedFile(source(dir,"notes.txt","private-A"));
    await a.upload(newStaged.fileId);
    expect((await a.overview()).remote).toHaveLength(1);
    const oldVersion=1;
    expect(await a.deleteRemote(newStaged.fileId,oldVersion))
      .toMatchObject({status:"deleted",version:2});
    expect((await a.overview()).remote).toHaveLength(0);
    expect(remote.cloud.deletePersonalFile).toHaveBeenCalledTimes(1);
  });

  it("fails closed on an account switch during staging and retains no pending record",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    remote.cloud.listPersonalFiles.mockImplementationOnce(async()=>{
      remote.asUser(B);return [];
    });
    await expect(a.stagePickedFile(source(dir,"note.md","hello"))).rejects.toThrow("Account changed");
    expect(a.pending()).toEqual([]);
    remote.asUser(A);
    expect(a.pending()).toEqual([]);
  });

  it("rejects corrupted remote content before creating a downloaded file",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    const staged=await a.stagePickedFile(source(dir,"notes.md","clean"));
    await a.upload(staged.fileId);
    remote.cloud.readPersonalFile.mockResolvedValueOnce({
      fileId:staged.fileId,filename:"notes.md",version:1,
      sha256:staged.sha256,byteLength:5,base64:Buffer.from("wrong").toString("base64"),
    });
    await expect(a.download(staged.fileId,1)).rejects.toThrow("checksum mismatch");
  });
});
describe("PRD §10: native multi-file staging",()=>{
  it("stages multiple files offline, allows individually dropping one, and never uploads",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    remote.setOffline(true);
    const first=source(dir,"one.md","first"),second=source(dir,"two.ics","second");
    const batch=await a.stagePickedFiles([first,second]);
    expect(batch.map(x=>[x.filename,x.sha256,x.baseVersion])).toEqual([
      ["one.md",hash(Buffer.from("first")),0],["two.ics",hash(Buffer.from("second")),0],
    ]);
    expect(remote.cloud.listPersonalFiles).toHaveBeenCalledTimes(1);
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
    expect(a.pending()).toEqual(expect.arrayContaining(batch));
    a.stopLocal(batch[0].fileId);
    expect(a.pending()).toEqual([batch[1]]);
    expect(readFileSync(first,"utf8")).toBe("first");
    expect(readFileSync(second,"utf8")).toBe("second");
  });

  it("refuses the whole invalid batch, including duplicate paths and excessive selection",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    const good=source(dir,"one.md","good"),bad=source(dir,"bad.txt","");
    await expect(a.stagePickedFiles([good,bad])).rejects.toThrow("between 1 byte");
    await expect(a.stagePickedFiles([good,good])).rejects.toThrow("Invalid selected file batch");
    const paths=Array.from({length:6},(_,i)=>source(dir,"large-selection-"+i+".txt","fixture"));
    await expect(a.stagePickedFiles(paths)).rejects.toThrow("Invalid selected file batch");
    expect(a.pending()).toEqual([]);
    expect(remote.cloud.listPersonalFiles).not.toHaveBeenCalled();
  });

  it("does not stage a subset when only one quota slot remains",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    remote.cloud.listPersonalFiles.mockResolvedValueOnce(Array.from({length:19},()=>({
      fileId:randomUUID(),filename:"mock.txt",sha256:hash(Buffer.from("x")),byteLength:1,
      version:1,updatedAt:"2026-11-25T00:00:00.000Z",
    })));
    const paths=[source(dir,"one.md","first"),source(dir,"two.md","second")];
    await expect(a.stagePickedFiles(paths)).rejects.toThrow("limit reached");
    expect(a.pending()).toEqual([]);
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
  });

  it("rolls back SQLite and discards staged copies after a later insert fails",async()=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    const before=await a.stagePickedFile(source(dir,"keep.md","existing"));
    const db=new DatabaseSync(join(dir,"study-anchor-file-sync.sqlite"));
    try{
      db.exec("CREATE TRIGGER reject_second BEFORE INSERT ON file_pending "+
        "WHEN NEW.filename='two.md' BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
    }finally{db.close();}
    const first=source(dir,"one.md","first"),second=source(dir,"two.md","second");
    await expect(a.stagePickedFiles([first,second])).rejects.toThrow("fixture failure");
    expect(a.pending()).toEqual([before]);
    expect(readdirSync(join(dir,"study-anchor-file-staging",A))).toEqual([before.fileId+".bin"]);
    expect(readFileSync(second,"utf8")).toBe("second");
  });

  it.each(["project","window"] as const)("drops the batch if the initiating %s changes during quota lookup",async(kind)=>{
    const remote=fake(),dir=root(),a=service(remote.cloud,dir);
    let isCurrent=true;
    remote.cloud.listPersonalFiles.mockImplementationOnce(async()=>{
      if(kind==="project")remote.setProject("https://two.supabase.co");
      else isCurrent=false;
      return [];
    });
    const paths=[source(dir,"one.md","first"),source(dir,"two.md","second")];
    await expect(a.stagePickedFiles(paths,()=>isCurrent)).rejects.toThrow("changed");
    expect(a.pending()).toEqual([]);
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
  });
});

describe("PRD §10: link an existing verified local copy",()=>{
  async function fixture(){
    const remote=fake(),dir=root(),device=service(remote.cloud,dir),sourceDevice=service(remote.cloud,root());
    const original=await sourceDevice.stagePickedFile(source(root(),"cloud.txt","trusted bytes"));
    await sourceDevice.upload(original.fileId);
    remote.cloud.applyPersonalFile.mockClear();
    return {remote,dir,device,fileId:original.fileId,path:source(dir,"renamed.txt","trusted bytes")};
  }

  it("reuses a renamed file without transferring data, survives restart and unlinks without deleting",async()=>{
    const {remote,dir,device,fileId,path}=await fixture();
    expect(await device.linkPickedCopy(fileId,1,path)).toEqual({linked:true});
    device.close();stores.splice(stores.indexOf(device),1);
    const reopened=service(remote.cloud,dir);
    const overview=await reopened.overview();
    expect(overview.localLinks).toEqual([{fileId,status:"linked"}]);
    expect(JSON.stringify(overview)).not.toContain("local_path");
    expect(JSON.stringify(overview)).not.toContain("renamed.txt");
    const reveal=vi.fn();
    expect(await reopened.revealLinkedCopy(fileId,1,reveal)).toEqual({revealed:true});
    expect(reveal).toHaveBeenCalledExactlyOnceWith(path);
    expect(reopened.unlinkLocalCopy(fileId)).toEqual({unlinked:true});
    expect((await reopened.overview()).localLinks).toEqual([]);
    expect(readFileSync(path,"utf8")).toBe("trusted bytes");
    expect(remote.cloud.readPersonalFile).not.toHaveBeenCalled();
    expect(remote.cloud.applyPersonalFile).not.toHaveBeenCalled();
    expect(remote.cloud.deletePersonalFile).not.toHaveBeenCalled();
  });

  it("leaves the previous binding intact when a wrong file is chosen and blocks changed or missing bytes",async()=>{
    const {dir,device,fileId,path}=await fixture();
    await device.linkPickedCopy(fileId,1,path);
    const reveal=vi.fn();
    await expect(device.linkPickedCopy(fileId,1,source(dir,"wrong.txt","altered bytes"))).rejects.toThrow("does not match");
    await device.revealLinkedCopy(fileId,1,reveal);
    expect(reveal).toHaveBeenCalledExactlyOnceWith(path);
    reveal.mockClear();
    writeFileSync(path,"altered bytes");
    await expect(device.revealLinkedCopy(fileId,1,reveal)).rejects.toThrow("does not match");
    rmSync(path);
    await expect(device.revealLinkedCopy(fileId,1,reveal)).rejects.toThrow("unavailable");
    expect(reveal).not.toHaveBeenCalled();
  });

  it("does not reuse a local link across projects or when another account cannot see the file",async()=>{
    const {remote,device,fileId,path}=await fixture();
    await device.linkPickedCopy(fileId,1,path);
    const reveal=vi.fn();
    remote.setProject("https://another.supabase.co");
    expect((await device.overview()).localLinks).toEqual([]);
    expect(device.unlinkLocalCopy(fileId)).toEqual({unlinked:false});
    await expect(device.revealLinkedCopy(fileId,1,reveal)).rejects.toThrow("Choose a local copy");
    remote.setProject("https://one.supabase.co");remote.asUser(B);
    await expect(device.revealLinkedCopy(fileId,1,reveal)).rejects.toThrow("access was lost");
    expect(reveal).not.toHaveBeenCalled();
    remote.asUser(A);
    expect((await device.overview()).localLinks).toEqual([{fileId,status:"linked"}]);
  });

  it("refuses stale versions and permissions, but allows rebinding the newly reviewed version",async()=>{
    const {remote,dir,device,fileId,path}=await fixture();
    await device.linkPickedCopy(fileId,1,path);
    const reveal=vi.fn();
    const record=remote.rows.get(A+":"+fileId)!;
    const newer=Buffer.from("new remote content");
    remote.rows.set(A+":"+fileId,{bytes:newer,item:{...record.item,version:2,sha256:hash(newer),byteLength:newer.length}});
    expect((await device.overview()).localLinks).toEqual([{fileId,status:"version-changed"}]);
    await expect(device.revealLinkedCopy(fileId,1,reveal)).rejects.toThrow("version changed");
    await expect(device.revealLinkedCopy(fileId,2,reveal)).rejects.toThrow("Choose a local copy");
    await device.linkPickedCopy(fileId,2,source(dir,"v2.txt",newer.toString()));
    remote.setOffline(true);
    await expect(device.revealLinkedCopy(fileId,2,reveal)).rejects.toThrow("offline");
    expect((await device.overview()).localLinks).toEqual([]);
    expect(reveal).not.toHaveBeenCalled();
  });

  it("discards in-flight lookups if the initiating window is no longer current",async()=>{
    const {remote,device,fileId,path}=await fixture();
    let live=true;
    const rows=await remote.cloud.listPersonalFiles();
    remote.cloud.listPersonalFiles.mockImplementationOnce(async()=>{live=false;return rows;});
    await expect(device.linkPickedCopy(fileId,1,path,()=>live)).rejects.toThrow("window changed");
    expect((await device.overview()).localLinks).toEqual([]);
  });
});
