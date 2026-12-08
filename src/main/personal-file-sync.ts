import {createHash,randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {basename,join} from "node:path";
import {localAbsolute} from "./local-media-io";
import {closeSync,constants,existsSync,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,readSync,rmSync,writeFileSync,type Stats} from "node:fs";
import {requireUuid} from "../shared/cloud-model";
import {
  MAX_SYNC_FILE_BYTES,MAX_SYNC_FILE_COUNT,MAX_SYNC_FILE_PICK,
  requireFileHash,requireFileSize,requireFileVersion,requirePersonalFileName,
  type StagedPersonalFile,type PersonalFilesOverview,type RemotePersonalFile,
} from "../shared/personal-file-sync";
import type {SharedCloudClient} from "./cloud/supabase-client";

type FileCloud=Pick<SharedCloudClient,
  "currentUserId"|"currentProjectUrl"|"listPersonalFiles"|"readPersonalFile"|"applyPersonalFile"|"deletePersonalFile">;
type PendingRow={
  owner_id:string;file_id:string;filename:string;sha256:string;
  byte_length:number;base_version:number;
};
type LocalLink={file_id:string;version:number;sha256:string;byte_length:number;local_path:string};
const sha=(data:Buffer)=>createHash("sha256").update(data).digest("hex");
const sameFile=(a:Stats,b:Stats)=>b.isFile()&&a.dev===b.dev&&a.ino===b.ino&&
  a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;

function readPickedFile(path:string):{filename:string;bytes:Buffer}{
  const filename=requirePersonalFileName(basename(path)),info=lstatSync(path);
  if(!info.isFile()||info.size<1||info.size>MAX_SYNC_FILE_BYTES)
    throw Error("Only regular files between 1 byte and 1 MiB may be selected");
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    if(!sameFile(info,fstatSync(fd)))throw Error("Selected file changed");
    // Probe a single byte beyond the reviewed size; never read unbounded growth.
    const data=Buffer.alloc(info.size+1);
    let length=0;
    while(length<data.length){
      const n=readSync(fd,data,length,data.length-length,length);
      if(!n)break;
      length+=n;
    }
    if(length!==info.size||!sameFile(info,fstatSync(fd))||!sameFile(info,lstatSync(path)))
      throw Error("Selected file changed");
    return {filename,bytes:data.subarray(0,length)};
  }finally{closeSync(fd);}
}


/**
 * Only files picked by a native Electron dialog are staged. The original path
 * never crosses IPC, and there is no folder scanning, background upload,
 * Canvas/mail/knowledge auto-import, or remote filesystem path syncing.
 */
export class PersonalFileSyncService {
  private readonly db:DatabaseSync;
  private readonly stageRoot:string;
  private readonly downloadRoot:string;
  private inFlight=false;
  constructor(private readonly cloud:FileCloud, private readonly userData:string){
    this.stageRoot=join(userData,"study-anchor-file-staging");
    this.downloadRoot=join(userData,"study-anchor-cloud-downloads");
    this.db=new DatabaseSync(join(userData,"study-anchor-file-sync.sqlite"));
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL");
    const v=(this.db.prepare("PRAGMA user_version").get() as {user_version:number}).user_version;
    if(v>2)throw Error("Personal file sync database requires a newer app");
    if(v===0){
      this.db.exec("CREATE TABLE file_pending("+
        "owner_id TEXT NOT NULL,file_id TEXT NOT NULL,filename TEXT NOT NULL,"+
        "sha256 TEXT NOT NULL,byte_length INTEGER NOT NULL,"+
        "base_version INTEGER NOT NULL,created_at TEXT NOT NULL,"+
        "PRIMARY KEY(owner_id,file_id),"+
        "CHECK(byte_length BETWEEN 1 AND 1048576),CHECK(base_version>=0));"+
        "PRAGMA user_version=1;");
    }
    if(v<2){
      this.db.exec("BEGIN IMMEDIATE");
      try{
        this.db.exec("CREATE TABLE file_local_link("+
          "owner_id TEXT NOT NULL,project_url TEXT NOT NULL,file_id TEXT NOT NULL,"+
          "version INTEGER NOT NULL,sha256 TEXT NOT NULL,byte_length INTEGER NOT NULL,local_path TEXT NOT NULL,"+
          "PRIMARY KEY(owner_id,project_url,file_id)); PRAGMA user_version=2; COMMIT;");
      }catch(error){this.db.exec("ROLLBACK");throw error;}
    }
  }
  close():void{this.db.close();}
  private owner():string{return requireUuid(this.cloud.currentUserId());}
  private stagePath(owner:string,id:string):string{
    return join(this.stageRoot,requireUuid(owner),requireUuid(id)+".bin");
  }
  private row(owner:string,id:string):PendingRow|undefined{
    return this.db.prepare("SELECT owner_id,file_id,filename,sha256,byte_length,base_version "+
      "FROM file_pending WHERE owner_id=? AND file_id=?").get(owner,id) as PendingRow|undefined;
  }
  pending():StagedPersonalFile[]{
    const owner=this.owner();
    return (this.db.prepare("SELECT owner_id,file_id,filename,sha256,byte_length,base_version "+
      "FROM file_pending WHERE owner_id=? ORDER BY created_at ASC")
      .all(owner) as unknown as PendingRow[]).map(row=>({
        fileId:requireUuid(row.file_id),filename:requirePersonalFileName(row.filename),
        sha256:requireFileHash(row.sha256),byteLength:requireFileSize(row.byte_length),
        baseVersion:requireFileVersion(row.base_version,true),
      }));
  }
  async overview():Promise<PersonalFilesOverview>{
    const owner=this.owner(),projectUrl=this.cloud.currentProjectUrl();
    let remote:PersonalFilesOverview["remote"]=[],cloudAvailable=true;
    try{remote=await this.cloud.listPersonalFiles();}
    catch{cloudAvailable=false;} // Never use a cached remote list after access may have been revoked.
    if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
      throw Error("File sync owner or project changed");
    const localLinks:PersonalFilesOverview["localLinks"]=projectUrl&&cloudAvailable?remote.flatMap(item=>{
      const link=this.localLink(owner,projectUrl,item.fileId);
      return !link?[]:[{fileId:item.fileId,status:this.linkMatches(link,item)?"linked" as const:"version-changed" as const}];
    }):[];
    return {pending:this.pending(),remote,cloudAvailable,localLinks};
  }

  private localLink(owner:string,project:string,fileId:string):LocalLink|undefined{
    return this.db.prepare("SELECT file_id,version,sha256,byte_length,local_path FROM file_local_link "+
      "WHERE owner_id=? AND project_url=? AND file_id=?").get(owner,project,fileId) as LocalLink|undefined;
  }

  private linkMatches(link:LocalLink,item:RemotePersonalFile):boolean{
    return link.version===item.version&&link.sha256===item.sha256&&link.byte_length===item.byteLength;
  }

  private async withCurrentRemote<Result>(rawId:unknown,rawVersion:unknown,isCurrent:()=>boolean,
    action:(owner:string,project:string,item:RemotePersonalFile)=>Result):Promise<Result>{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    this.inFlight=true;
    try{
      const owner=this.owner(),project=this.cloud.currentProjectUrl(),id=requireUuid(rawId);
      const version=requireFileVersion(rawVersion);
      if(!project||!isCurrent())throw Error("Cloud account, project or window changed");
      const rows=await this.cloud.listPersonalFiles();
      if(!isCurrent()||this.owner()!==owner||this.cloud.currentProjectUrl()!==project)
        throw Error("Cloud account, project or window changed");
      const current=rows.find(row=>row.fileId===id&&row.version===version);
      if(!current)throw Error("Cloud file version changed or access was lost; refresh the list");
      return action(owner,project,current);
    }finally{this.inFlight=false;}
  }

  private verifyLocalCopy(path:string,item:RemotePersonalFile):void{
    let bytes:Buffer;
    try{
      if(!localAbsolute(path)||path.startsWith("//"))throw Error("Invalid local file");
      bytes=readPickedFile(path).bytes;
    }catch{throw Error("Local copy unavailable; choose a matching file again");}
    if(bytes.length!==item.byteLength||sha(bytes)!==item.sha256)
      throw Error("Local copy does not match the cloud version; original file was not changed");
  }

  /** The path comes only from Main's native picker. No bytes or paths go to the cloud. */
  linkPickedCopy(rawId:unknown,rawVersion:unknown,path:string,isCurrent=()=>true):Promise<{linked:true}>{
    return this.withCurrentRemote(rawId,rawVersion,isCurrent,(owner,project,item)=>{
      this.verifyLocalCopy(path,item);
      this.db.prepare("INSERT INTO file_local_link(owner_id,project_url,file_id,version,sha256,byte_length,local_path) "+
        "VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner_id,project_url,file_id) DO UPDATE SET "+
        "version=excluded.version,sha256=excluded.sha256,byte_length=excluded.byte_length,local_path=excluded.local_path")
        .run(owner,project,item.fileId,item.version,item.sha256,item.byteLength,path);
      return {linked:true};
    });
  }

  revealLinkedCopy(rawId:unknown,rawVersion:unknown,reveal:(path:string)=>void,isCurrent=()=>true):
    Promise<{revealed:true}>{
    return this.withCurrentRemote(rawId,rawVersion,isCurrent,(owner,project,item)=>{
      const link=this.localLink(owner,project,item.fileId);
      if(!link||!this.linkMatches(link,item))throw Error("Choose a local copy that matches the current cloud version");
      this.verifyLocalCopy(link.local_path,item);
      reveal(link.local_path); // Native file manager, never execute the selected content.
      return {revealed:true};
    });
  }

  unlinkLocalCopy(rawId:unknown):{unlinked:boolean}{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    const owner=this.owner(),project=this.cloud.currentProjectUrl(),fileId=requireUuid(rawId);
    if(!project)throw Error("Cloud project is unavailable");
    const result=this.db.prepare("DELETE FROM file_local_link WHERE owner_id=? AND project_url=? AND file_id=?")
      .run(owner,project,fileId);
    return {unlinked:Number(result.changes)>0};
  }
  /** Called only by Main with native picker results; never accepts paths from IPC. */
  async stagePickedFile(sourcePath:string,replace?:{fileId:string;version:number},
    isCurrent=()=>true):Promise<StagedPersonalFile>{
    return (await this.stageSelection([sourcePath],replace,isCurrent))[0];
  }

  stagePickedFiles(sourcePaths:readonly string[],isCurrent=()=>true):Promise<StagedPersonalFile[]>{
    return this.stageSelection(sourcePaths,undefined,isCurrent);
  }

  private async stageSelection(sourcePaths:readonly string[],replace:{fileId:string;version:number}|undefined,
    isCurrent:()=>boolean):Promise<StagedPersonalFile[]>{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    this.inFlight=true;
    try{
      const owner=this.owner(),projectUrl=this.cloud.currentProjectUrl();
      if(!isCurrent())throw Error("Account changed or project changed while staging file");
      if(!Array.isArray(sourcePaths)||sourcePaths.length<1||sourcePaths.length>MAX_SYNC_FILE_PICK||
        sourcePaths.some(path=>typeof path!=="string")||new Set(sourcePaths).size!==sourcePaths.length||
        (replace&&sourcePaths.length!==1))throw Error("Invalid selected file batch");
      const picked=sourcePaths.map(readPickedFile);
      // This reads metadata only. If offline, quota and CAS are still enforced
      // at the later, separate per-file upload.
      let remote:PersonalFilesOverview["remote"]|null=null;
      try{remote=await this.cloud.listPersonalFiles();}catch{/* local staging remains allowed */}
      if(!isCurrent()||this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account changed or project changed while staging file");
      const replacement=replace?{
        fileId:requireUuid(replace.fileId),baseVersion:requireFileVersion(replace.version),
      }:null;
      if(replacement){
        const current=remote?.find(row=>row.fileId===replacement.fileId);
        if(remote&&(!current||current.version!==replacement.baseVersion))
          throw Error("Remote file changed; refresh before replacing");
        if(this.row(owner,replacement.fileId))throw Error("A local version is already staged; cancel it first");
      }else{
        const total=(remote?.length??0)+this.pending().filter(row=>row.baseVersion===0).length;
        if(total+picked.length>MAX_SYNC_FILE_COUNT)throw Error("Personal cloud file limit reached; nothing was staged");
      }
      const rows=picked.map(({filename,bytes})=>({
        bytes,item:{...(replacement??{fileId:randomUUID(),baseVersion:0}),
          filename,sha256:sha(bytes),byteLength:bytes.byteLength},
      }));
      mkdirSync(join(this.stageRoot,owner),{recursive:true,mode:0o700});
      const created:string[]=[];
      this.db.exec("BEGIN IMMEDIATE");
      try{
        const insert=this.db.prepare("INSERT INTO file_pending(owner_id,file_id,filename,sha256,"+
          "byte_length,base_version,created_at) VALUES(?,?,?,?,?,?,?)");
        const now=new Date().toISOString();
        for(const {bytes,item} of rows){
          const location=this.stagePath(owner,item.fileId);
          const fd=openSync(location,"wx",0o600);
          created.push(location);
          try{writeFileSync(fd,bytes);}finally{closeSync(fd);}
          insert.run(owner,item.fileId,item.filename,item.sha256,item.byteLength,item.baseVersion,now);
        }
        this.db.exec("COMMIT");
      }catch(error){
        try{this.db.exec("ROLLBACK");}finally{
          for(const location of created){
            try{rmSync(location,{force:true});}catch{/* No committed row refers to this staged copy. */}
          }
        }
        throw error;
      }
      return rows.map(row=>row.item);
    }finally{this.inFlight=false;}
  }
  private discard(owner:string,fileId:string):void{
    this.db.prepare("DELETE FROM file_pending WHERE owner_id=? AND file_id=?").run(owner,fileId);
    rmSync(this.stagePath(owner,fileId),{force:true});
  }
  stopLocal(rawId:unknown):{stopped:true}{
    if(this.inFlight)throw Error("Wait until file transfer finishes");
    const owner=this.owner(),fileId=requireUuid(rawId);
    if(!this.row(owner,fileId))throw Error("No staged local file");
    this.discard(owner,fileId);
    return {stopped:true};
  }
  /**
   * Recovers an existing local snapshot without selecting a new file or writing to
   * the cloud. Rebasing requires the exact remote version reviewed by the user;
   * it does not bypass the separate native confirmation and upload-time CAS.
   */
  async recoverLocal(rawId:unknown, mode:unknown, reviewedVersion:unknown):Promise<void>{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    this.inFlight=true;
    try{
      const owner=this.owner(),fileId=requireUuid(rawId);
      const item=this.pending().find(row=>row.fileId===fileId);
      if(!item)throw Error("No staged local file");
      const content=readFileSync(this.stagePath(owner,fileId));
      if(content.byteLength!==item.byteLength||sha(content)!==item.sha256)
        throw Error("Staged file checksum changed; recovery has been blocked");

      if(mode==="copy"&&reviewedVersion===undefined){
        if(item.baseVersion>0 && this.pending().filter(row=>row.baseVersion===0).length>=MAX_SYNC_FILE_COUNT)
          throw Error("Too many independent local files awaiting upload");
        // Allocate a new logical file, retaining the same local bytes and name.
        // As with normal offline staging, the cloud will enforce quota at upload.
        const freshId=randomUUID();
        const freshPath=this.stagePath(owner,freshId);
        writeFileSync(freshPath,content,{flag:"wx",mode:0o600});
        try{
          this.db.prepare("UPDATE file_pending SET file_id=?,base_version=0 "+
            "WHERE owner_id=? AND file_id=?").run(freshId,owner,fileId);
        }catch(error){rmSync(freshPath,{force:true});throw error;}
        try{rmSync(this.stagePath(owner,fileId),{force:true});}
        catch{/* The replacement row is already committed and points at the verified copy. */}
        return;
      }

      if(mode!=="rebase"&&mode!=="finish")throw Error("Invalid staged file recovery action");
      const version=requireFileVersion(reviewedVersion);
      if(mode==="rebase"&&version<=item.baseVersion)
        throw Error("Choose the newer cloud version before changing the local baseline");
      const projectUrl=this.cloud.currentProjectUrl();
      const remote=await this.cloud.listPersonalFiles();
      if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account or cloud project changed while reviewing the file");
      const current=remote.find(row=>row.fileId===fileId);
      if(!current||current.version!==version)
        throw Error("Remote file changed again; refresh and review before retrying");
      if(mode==="finish"){
        if(current.sha256!==item.sha256||current.filename!==item.filename||current.byteLength!==item.byteLength)
          throw Error("Cloud file does not match local staging; local copy retained");
        this.discard(owner,fileId);
        return;
      }
      this.db.prepare("UPDATE file_pending SET base_version=? WHERE owner_id=? AND file_id=?")
        .run(version,owner,fileId);
    }finally{this.inFlight=false;}
  }
  async upload(rawId:unknown):Promise<{status:"uploaded"|"conflict";version:number|null}>{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    this.inFlight=true;
    try{
      const owner=this.owner(),fileId=requireUuid(rawId);
      const projectUrl=this.cloud.currentProjectUrl();
      const staged=this.row(owner,fileId);
      if(!staged)throw Error("Staged file no longer exists");
      const content=readFileSync(this.stagePath(owner,fileId));
      if(content.byteLength!==staged.byte_length||sha(content)!==staged.sha256)
        throw Error("Staged file checksum changed; upload has been blocked");
      const remote=await this.cloud.listPersonalFiles();
      if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account or project changed during upload");
      const existing=remote.find(row=>row.fileId===fileId);
      if(staged.base_version===0 && existing &&
        (existing.sha256!==staged.sha256||existing.filename!==staged.filename))
        return {status:"conflict",version:existing.version};
      if(staged.base_version>0 && (!existing||
        (existing.version!==staged.base_version &&
          (existing.sha256!==staged.sha256||existing.filename!==staged.filename))))
        return {status:"conflict",version:existing?.version??null};
      const result=await this.cloud.applyPersonalFile({
        fileId,baseVersion:staged.base_version,
        filename:staged.filename,sha256:staged.sha256,
        byteLength:staged.byte_length,base64:content.toString("base64"),
      });
      if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account or project changed during upload");
      if(result.status==="conflict")return {status:"conflict",version:result.version};
      this.discard(owner,fileId);
      return {status:"uploaded",version:result.version};
    }finally{this.inFlight=false;}
  }
  async download(rawId:unknown,rawVersion:unknown):Promise<{path:string;bytes:number}>{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    this.inFlight=true;
    try{
      const owner=this.owner(),fileId=requireUuid(rawId),version=requireFileVersion(rawVersion);
      const projectUrl=this.cloud.currentProjectUrl();
      const list=await this.cloud.listPersonalFiles();
      if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account or project changed during download");
      const current=list.find(row=>row.fileId===fileId);
      if(!current||current.version!==version)
        throw Error("Remote file version changed; refresh before downloading");
      const payload=await this.cloud.readPersonalFile(fileId);
      if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account or project changed during download");
      if(payload.version!==current.version||payload.sha256!==current.sha256||
         payload.filename!==current.filename||payload.byteLength!==current.byteLength)
        throw Error("Remote file metadata changed during download");
      const bytes=Buffer.from(payload.base64,"base64");
      if(bytes.byteLength!==current.byteLength||sha(bytes)!==current.sha256)
        throw Error("Downloaded content checksum mismatch; file not saved");
      const folder=join(this.downloadRoot,owner);
      mkdirSync(folder,{recursive:true,mode:0o700});
      const location=join(folder,fileId+"-v"+version+"-"+current.filename);
      if(existsSync(location)){
        const existing=readFileSync(location);
        if(existing.byteLength!==bytes.byteLength||sha(existing)!==current.sha256)
          throw Error("Existing local download differs; refusing to overwrite");
      }else writeFileSync(location,bytes,{flag:"wx",mode:0o600});
      return {path:location,bytes:bytes.byteLength};
    }finally{this.inFlight=false;}
  }
  async deleteRemote(rawId:unknown,rawVersion:unknown):
    Promise<{status:"deleted"|"conflict";version:number|null}>{
    if(this.inFlight)throw Error("Another file transfer is in progress");
    this.inFlight=true;
    try{
      const owner=this.owner(),fileId=requireUuid(rawId),version=requireFileVersion(rawVersion);
      const projectUrl=this.cloud.currentProjectUrl();
      const result=await this.cloud.deletePersonalFile(fileId,version);
      if(this.owner()!==owner||this.cloud.currentProjectUrl()!==projectUrl)
        throw Error("Account or project changed during file deletion");
      if(result.status==="conflict")return {status:"conflict",version:result.version};
      // Remote deletion never discards a local pending replacement.
      return {status:"deleted",version:result.version};
    }finally{this.inFlight=false;}
  }
}
