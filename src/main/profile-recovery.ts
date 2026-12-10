import {randomUUID,createHash} from "node:crypto";
import {
  createReadStream,existsSync,lstatSync,mkdirSync,renameSync,rmSync,statSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import {copyFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {parseOriginalInventory,verifyOrCopyOriginals,type OriginalRecord} from "./backup-originals";
import {readBounded,mediaSha256} from "./local-media-io";
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {KNOWLEDGE_DB_SCHEMA_VERSION} from "../shared/knowledge-model";
import {LOCAL_DB_SCHEMA_VERSION,parseCreateTask,parseTaskId,TASK_STATUS_LABELS,type TaskStatus} from "../shared/local-model";
import {CALENDAR_DB_SCHEMA_VERSION} from "../shared/fixed-calendar-model";
import {MAX_RECOVERY_TASK_PREVIEW,type RecoveryDatabase,type RecoveryResult,type RecoveryTaskPreview} from "../shared/recovery-model";

/** Only these five SQLite files are in existing user-initiated snapshots.
 * Team history and local credentials are never copied. Source files are opt-in. */
export const RESTORABLE_DATABASES={
  tasks:{source:"tasks.sqlite",destination:"study-anchor-tasks.sqlite",maxVersion:LOCAL_DB_SCHEMA_VERSION},
  mail:{source:"mail.sqlite",destination:"study-anchor-mail.sqlite",maxVersion:0},
  knowledge:{source:"knowledge.sqlite",destination:"study-anchor-knowledge.sqlite",maxVersion:KNOWLEDGE_DB_SCHEMA_VERSION},
  planning:{source:"planning.sqlite",destination:"study-anchor-planning.sqlite",maxVersion:2},
  calendar:{source:"calendar.sqlite",destination:"study-anchor-calendar.sqlite",maxVersion:CALENDAR_DB_SCHEMA_VERSION},
} as const;
type Kind=keyof typeof RESTORABLE_DATABASES;
const kinds=Object.keys(RESTORABLE_DATABASES) as Kind[];
const MAX_MANIFEST=16_384;
const MAX_DB_BYTES=2*1024*1024*1024;
export interface InspectedRecovery {
  createdAt:string;
  databases:RecoveryDatabase[];
  missing:string[];
  legacyManifest:boolean;
  originals:OriginalRecord[];
  /** Internal manifest-selected file names, never Renderer-provided. */
  sourceFiles:Partial<Record<Kind,string>>;
  expectedHashes:Partial<Record<Kind,string>>;
  /** Exact raw inventory hash, bound to the short-lived Main-only approval. */
  fingerprint:string;
}
const aliases=new Map<string,Kind>([
  ...kinds.map(name=>[RESTORABLE_DATABASES[name].source,name] as const),
  ...kinds.map(name=>[RESTORABLE_DATABASES[name].destination,name] as const),
  // Legacy pre-rename migration backups are read-only imported into modern
  // names. Never copy the old vaults or arbitrary old profile contents.
  ["ate-local.sqlite","tasks"],["ate-mail.sqlite","mail"],
  ["ate-knowledge.sqlite","knowledge"],["ate-plans.sqlite","planning"],
  ["ate-fixed-calendar.sqlite","calendar"],
]);
function inside(root:string,child:string):boolean{
  const r=relative(root,child);
  return r===""||(!r.startsWith(".."+sep)&&r!==".."&&!isAbsolute(r));
}
function realDirectory(path:string):void{
  if(!existsSync(path))throw Error("Backup directory does not exist");
  const info=lstatSync(path);
  if(!info.isDirectory()||info.isSymbolicLink())
    throw Error("Recovery folder must be a real directory, not a symlink");
}
function safeItem(path:string):void{
  const st=lstatSync(path);
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)
    throw Error("Recovery files must be ordinary single-link files");
}
export async function sha256File(path:string):Promise<string>{
  const hash=createHash("sha256");
  for await(const chunk of createReadStream(path))hash.update(chunk);
  return hash.digest("hex");
}
function verifyDatabase(path:string,maxVersion:number):number{
  const db=new DatabaseSync(path,{readOnly:true});
  try{
    const ok=db.prepare("PRAGMA quick_check").get() as {quick_check:string}|undefined;
    if(ok?.quick_check!=="ok")throw Error("SQLite backup failed quick_check");
    const v=(db.prepare("PRAGMA user_version").get() as {user_version:number}).user_version;
    if(!Number.isInteger(v)||v<0||v>maxVersion)
      throw Error("Backup database schema is newer than this Study Anchor build");
    return v;
  }finally{db.close();}
}
type RecordV2={name:string;bytes:number;sha256:string;userVersion:number};
function parseManifest(raw:unknown):{createdAt:string;records:RecordV2[]|null;files:string[];originals:OriginalRecord[]}{
  if(!raw||typeof raw!=="object"||Array.isArray(raw))
    throw Error("Invalid backup manifest");
  const o=raw as Record<string,unknown>;
  if(o.schema!==1&&o.schema!==2&&o.schema!==3)throw Error("Unknown backup manifest schema");
  if(typeof o.createdAt!=="string"||!Number.isFinite(Date.parse(o.createdAt))||
     typeof o.encryption!=="string"||o.encryption!=="none")
    throw Error("Unsupported or invalid backup manifest");
  let files:unknown=o.databases;
  if(o.schema===1&&typeof o.source==="string"&&files===undefined)
    files=[o.source];
  if(!Array.isArray(files)||files.length===0||files.length>kinds.length||
     !files.every(s=>typeof s==="string"))
    throw Error("Invalid snapshot database inventory");
  if(new Set(files).size!==files.length)throw Error("Duplicate backup file");
  const names=files as string[];
  const recognized=names.map(n=>aliases.get(n));
  if(recognized.some(x=>!x)||new Set(recognized).size!==recognized.length)
    throw Error("Unsupported or duplicate backup database");
  if(o.schema===1)return {createdAt:o.createdAt,files:names,records:null,originals:[]};
  if(!Array.isArray(o.files)||o.files.length!==names.length)
    throw Error("Backup checksum manifest is incomplete");
  const records:RecordV2[]=o.files.map((item:unknown)=>{
    if(!item||typeof item!=="object"||Array.isArray(item))
      throw Error("Malformed backup checksum entry");
    const r=item as Record<string,unknown>;
    if(Object.keys(r).sort().join(",")!=="bytes,name,sha256,userVersion"||
       typeof r.name!=="string"||
       !Number.isSafeInteger(r.bytes)||Number(r.bytes)<1||Number(r.bytes)>MAX_DB_BYTES||
       typeof r.sha256!=="string"||!/^[a-f0-9]{64}$/.test(r.sha256)||
       !Number.isSafeInteger(r.userVersion)||Number(r.userVersion)<0)
      throw Error("Invalid backup checksum entry");
    return r as unknown as RecordV2;
  });
  if(records.some((r,i)=>r.name!==names[i]))
    throw Error("Backup checksum filenames do not match manifest");
  const originals=o.schema===3?parseOriginalInventory(o.originals):[];
  if(originals.length&&!recognized.includes("knowledge"))throw Error("含原件的备份缺少知识数据库。");
  return {createdAt:o.createdAt,files:names,records,originals};
}
/** Read-only verification. Supports pre-migration v1 snapshots and new v2
 * hashes. Never trusts names/paths in a manifest to escape its directory. */
export async function inspectRecoveryFolder(folder:string):Promise<InspectedRecovery>{
  const root=resolve(folder);realDirectory(root);
  const manifestPath=join(root,"manifest.json");safeItem(manifestPath);
  if(statSync(manifestPath).size>MAX_MANIFEST)throw Error("Backup manifest too large");
  let raw:unknown,manifestBytes:Buffer;
  try{manifestBytes=await readBounded(manifestPath,MAX_MANIFEST);raw=JSON.parse(manifestBytes.toString("utf8"));}
  catch{throw Error("Backup manifest cannot be parsed");}
  const parsed=parseManifest(raw);
  const result:RecoveryDatabase[]=[];
  const sourceFiles:Partial<Record<Kind,string>>={};
  const expectedHashes:Partial<Record<Kind,string>>={};
  const fingerprint=createHash("sha256").update(manifestBytes);
  for(const [i,filename] of parsed.files.entries()){
    if(basename(filename)!==filename||filename.includes("/")||filename.includes("\\"))
      throw Error("Invalid backup filename");
    const name=aliases.get(filename)!;
    const path=join(root,filename);safeItem(path);
    const size=statSync(path).size;
    if(!Number.isSafeInteger(size)||size<1||size>MAX_DB_BYTES)
      throw Error("Backup database size unsupported");
    const sha=await sha256File(path);
    const recorded=parsed.records?.[i];
    if(recorded&&(recorded.bytes!==size||recorded.sha256!==sha))
      throw Error("Backup checksum mismatch; recovery refused");
    const userVersion=verifyDatabase(path,RESTORABLE_DATABASES[name].maxVersion);
    if(recorded&&recorded.userVersion!==userVersion)
      throw Error("Backup schema version checksum mismatch");
    fingerprint.update(filename).update(sha);
    sourceFiles[name]=filename;
    expectedHashes[name]=sha;
    result.push({name,bytes:size,userVersion,sha256Verified:!!recorded});
  }
  await verifyOrCopyOriginals(root,parsed.originals);
  return {createdAt:parsed.createdAt,databases:result,originals:parsed.originals,
    missing:kinds.filter(x=>!result.some(r=>r.name===x)),
    legacyManifest:parsed.records===null,sourceFiles,expectedHashes,
    fingerprint:fingerprint.digest("hex")};
}
function realNewDestination(path:string):string{
  // macOS /var is often a symlink to /private/var. Rejecting *every*
  // ancestor symlink rejects valid native save dialogs. Resolve the existing
  // parent, and compare the canonical destination to canonical live roots.
  const parent=realpathSync(dirname(path));
  if(!statSync(parent).isDirectory())throw Error("Recovery parent is not a directory");
  return join(parent,basename(path));
}
/** Creates an isolated, unopened new userData tree. No active profile files,
 * passwords, AI keys, team history, WAL, or symlink targets are overwritten. */
export async function recoverToNewProfile(input:{
  folder:string;destination:string;activeUserData:string;expectedFingerprint:string;
}):Promise<RecoveryResult>{
  const folder=resolve(input.folder),destination=resolve(input.destination),
    active=resolve(input.activeUserData);
  const canonicalTarget=realNewDestination(destination),
    canonicalActive=realpathSync(active),canonicalFolder=realpathSync(folder);
  if(destination===dirname(destination)||inside(canonicalActive,canonicalTarget)||
    inside(canonicalTarget,canonicalActive)||
    inside(canonicalFolder,canonicalTarget)||inside(canonicalTarget,canonicalFolder)||
    basename(destination)==="backups"||existsSync(destination))
    throw Error("Choose a nonexistent new profile outside live userData and its backups");
  const inspected=await inspectRecoveryFolder(folder);
  if(inspected.fingerprint!==input.expectedFingerprint)
    throw Error("Backup changed since review; inspect it again");
  const stage=join(dirname(destination),".study-anchor-restore-"+randomUUID());
  mkdirSync(stage,{recursive:false,mode:0o700});
  try{
    for(const record of inspected.databases){
      const source=inspected.sourceFiles[record.name];
      if(!source)throw Error("Backup file missing");
      const to=join(stage,RESTORABLE_DATABASES[record.name].destination);
      await copyFile(join(folder,source),to);
      if((await sha256File(to))!==inspected.expectedHashes[record.name])
        throw Error("Recovered copy failed checksum comparison");
      verifyDatabase(to,RESTORABLE_DATABASES[record.name].maxVersion);
    }
    await verifyOrCopyOriginals(folder,inspected.originals,stage);
    writeFileSync(join(stage,"study-anchor-recovery.json"),JSON.stringify({
      schema:1,product:"Study Anchor",createdAt:new Date().toISOString(),
      sourceBackupAt:inspected.createdAt,isolated:true,
      databases:inspected.databases.map(r=>r.name),
      missing:inspected.missing,
      ...(inspected.originals.length?{originals:inspected.originals.length}:{}),
      excludes:["credentials","cloud-team-history","ai-usage","ai-project-spaces-and-permissions","offline-model-assets",
        ...(inspected.originals.length?["unselected-source-files"]:["original-source-files"]),"renderer-localStorage"],
    },null,2),{flag:"wx",mode:0o600});
    if(existsSync(destination))throw Error("Recovery destination appeared during import");
    renameSync(stage,destination);
    return {directory:destination,databases:inspected.databases.map(x=>x.name),isolated:true,
      ...(inspected.originals.length?{originals:inspected.originals.length}:{})};
  }catch(error){
    rmSync(stage,{recursive:true,force:true});
    throw error;
  }
}

const MAX_TASK_SNAPSHOT_BYTES=64*1024*1024;
/** Read only bounded personal task fields from a verified copy. Never open
 * the backup with a writable LocalStore or reuse its sync/attachment state. */
export async function previewRecoveryTasks(folder:string,expectedFingerprint:string):Promise<RecoveryTaskPreview>{
  const inspected=await inspectRecoveryFolder(folder);
  if(inspected.fingerprint!==expectedFingerprint)throw Error("备份已变化，请重新核验。");
  const record=inspected.databases.find(x=>x.name==="tasks"),name=inspected.sourceFiles.tasks;
  if(!record||!name||record.userVersion!==LOCAL_DB_SCHEMA_VERSION||record.bytes>MAX_TASK_SNAPSHOT_BYTES)
    throw Error("仅当前版本、64 MiB 以内的任务库可选条恢复；其他备份可选择独立恢复。");
  const stage=await mkdtemp(join(tmpdir(),"study-anchor-task-review-"));
  try{
    const dbPath=join(stage,"tasks.sqlite");
    const bytes=await readBounded(join(resolve(folder),name),MAX_TASK_SNAPSHOT_BYTES);
    if(bytes.length!==record.bytes||mediaSha256(bytes)!==inspected.expectedHashes.tasks)
      throw Error("任务备份已变化，请重新核验。");
    await writeFile(dbPath,bytes,{mode:0o600,flag:"wx"});
    const db=new DatabaseSync(dbPath,{readOnly:true});
    try{
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON");
      const table=db.prepare("SELECT type FROM pragma_table_list WHERE schema='main' AND name=?");
      for(const key of ["tasks","canvas_assignment_links","task_deadline_times","task_progress"]){
        if(table.get(key)?.type!=="table")throw Error("任务备份结构不支持，请使用独立恢复。");
      }
      const rows=db.prepare(`SELECT t.id,t.title,t.description,t.due_date AS dueDate,
        d.minute_of_day AS dueMinute,t.priority,t.completed,p.status AS progress
        FROM tasks t LEFT JOIN task_deadline_times d ON d.task_id=t.id AND d.due_date=t.due_date
        LEFT JOIN task_progress p ON p.task_id=t.id
        WHERE NOT EXISTS (SELECT 1 FROM canvas_assignment_links c WHERE c.task_id=t.id)
        AND length(t.title) BETWEEN 1 AND 120 AND length(t.description)<=2000
        ORDER BY t.updated_at DESC,t.id LIMIT ?`).all(MAX_RECOVERY_TASK_PREVIEW+1);
      const truncated=rows.length>MAX_RECOVERY_TASK_PREVIEW;
      return {truncated,rows:rows.slice(0,MAX_RECOVERY_TASK_PREVIEW).map(r=>{
        const status=r.completed===1?"completed":r.progress??"todo";
        if(typeof status!=="string"||!Object.hasOwn(TASK_STATUS_LABELS,status)||(r.completed!==0&&r.completed!==1))
          throw Error("任务备份状态不支持，请使用独立恢复。");
        const draft=parseCreateTask({title:r.title,description:r.description,dueDate:r.dueDate,
          priority:r.priority,...(r.dueMinute===null?{}:{dueMinute:r.dueMinute})});
        return {id:parseTaskId(r.id),title:draft.title,description:draft.description,dueDate:draft.dueDate,
          priority:draft.priority,...(draft.dueMinute==null?{}:{dueMinute:draft.dueMinute}),status:status as TaskStatus};
      })};
    }finally{db.close();}
  }finally{await rm(stage,{recursive:true,force:true});}
}
