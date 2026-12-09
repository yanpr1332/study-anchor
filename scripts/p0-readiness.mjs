#!/usr/bin/env node
// Offline inventory only: structural validation and local hashes, not proof
// that a reviewer actually tested a device or that an institution approved access.
import {createHash} from "node:crypto";
import {constants,closeSync,fstatSync,lstatSync,mkdirSync,openSync,readSync,realpathSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {evidenceProfile} from "./p0-evidence-catalog.mjs";

const MANIFEST_LIMIT=256*1024;
const EVIDENCE_LIMIT=10*1024*1024;
const SHA=/^[0-9a-f]{40}$/;
const HASH=/^[0-9a-f]{64}$/;
const SAFE_NAME=/^[a-z0-9][a-z0-9_-]{0,79}\.(?:txt|md|json|pdf|png|jpg|webp)$/;
const RESERVED_FILE=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i;
const BLOCKED_REASONS=new Set(["not_run","needs_school_approval","needs_test_account","needs_device","implementation_missing","evidence_missing"]);
const FAILED_REASONS=new Set(["expected_behavior_not_observed","regression","permission_failure"]);

function commit(value){
  if(typeof value!=="string"||!SHA.test(value)||/^0+$/.test(value))throw Error("需要完整、有效的小写候选提交 SHA。");
  return value;
}
function requireKeys(value,keys,label){
  if(!value||typeof value!=="object"||Array.isArray(value)||
    Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))
    throw Error(`${label} 字段无效。`);
}
function stable(a,b){
  return a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
}
function readBounded(file,max){
  const first=lstatSync(file);
  if(!first.isFile()||first.size<1||first.size>max)throw Error("Unsafe file");
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const before=fstatSync(fd);
    if(!before.isFile()||!stable(first,before))throw Error("File identity changed");
    const bytes=Buffer.alloc(before.size+1);
    let offset=0;
    while(offset<bytes.length){
      const count=readSync(fd,bytes,offset,bytes.length-offset,offset);
      if(!count)break;
      offset+=count;
    }
    if(offset!==before.size||!stable(before,fstatSync(fd))||!stable(before,lstatSync(file)))throw Error("File changed");
    return bytes.subarray(0,offset);
  }finally{closeSync(fd);}
}

export function blankP0Report(sha,profileId="formal"){
  const profile=evidenceProfile(profileId);
  return {schema:1,product:"Study Anchor",target:profile.target,commit:commit(sha),
    checks:Object.fromEntries(profile.slots.map(({id,kind})=>[id,{status:"blocked",kind,reason:"not_run"}]))};
}

/** A ready result means ready for independent human review, never approved for release. */
export function checkP0Evidence(report,expectedSha,{evidenceDirectory,now=Date.now(),profileId="formal"}={}){
  const sha=commit(expectedSha);
  const profile=evidenceProfile(profileId);
  requireKeys(report,["schema","product","target","commit","checks"],"清单");
  if(report.schema!==1||report.product!=="Study Anchor"||report.target!==profile.target||report.commit!==sha)
    throw Error("清单版本、产品或候选提交不匹配。");
  requireKeys(report.checks,profile.slots.map(x=>x.id),"验收检查项");
  const checks=[],usedArtifacts=new Set(),usedDigests=new Set();
  let root;
  for(const slot of profile.slots){
    const item=report.checks[slot.id];
    if(!item||item.kind!==slot.kind)throw Error(`${slot.id} 的证据类型不匹配。`);
    if(item.status==="blocked"||item.status==="fail"){
      requireKeys(item,["status","kind","reason"],slot.id);
      const set=item.status==="blocked"?BLOCKED_REASONS:FAILED_REASONS;
      if(!set.has(item.reason))throw Error(`${slot.id} 的原因代码无效。`);
      checks.push({...slot,status:item.status,detail:item.reason});
      continue;
    }
    if(item.status!=="pass")throw Error(`${slot.id} 的状态无效。`);
    requireKeys(item,["status","kind","commit","reviewer","observedAt","artifact","sha256"],slot.id);
    const timestamp=typeof item.observedAt==="string"?Date.parse(item.observedAt):NaN;
    if(item.commit!==sha||typeof item.reviewer!=="string"||!/^[a-z][a-z0-9_-]{2,23}$/i.test(item.reviewer)||
      !Number.isFinite(timestamp)||timestamp>now+5*60_000||new Date(timestamp).toISOString()!==item.observedAt||
      typeof item.artifact!=="string"||(!SAFE_NAME.test(item.artifact)||RESERVED_FILE.test(item.artifact))||
      typeof item.sha256!=="string"||!HASH.test(item.sha256)||/^0+$/.test(item.sha256))
      throw Error(`${slot.id} 缺少候选提交、核对人、UTC 时间或文件哈希。`);
    if(usedArtifacts.has(item.artifact)||usedDigests.has(item.sha256))
      throw Error(`${slot.id} 不可复用已用于其他检查项的证据记录。`);
    usedArtifacts.add(item.artifact);usedDigests.add(item.sha256);
    let hash;
    try{
      if(!evidenceDirectory)throw Error("No evidence directory");
      if(!root)root=realpathSync(evidenceDirectory);
      hash=createHash("sha256").update(readBounded(join(root,item.artifact),EVIDENCE_LIMIT)).digest("hex");
    }catch{
      checks.push({...slot,status:"blocked",detail:"artifact_missing_or_unsafe"});
      continue;
    }
    const verified=hash===item.sha256;
    checks.push({...slot,status:verified?"record_checked":"blocked",detail:verified?null:"artifact_digest_mismatch"});
  }
  const scenarios=profile.scenarioIds.map(id=>{
    const matching=checks.filter(x=>x.group===id);
    const status=matching.some(x=>x.status==="fail")?"fail":
      matching.every(x=>x.status==="record_checked")?"records_checked":"blocked";
    return {id,title:matching[0].title,status};
  });
  const blockers=checks.filter(x=>x.status!=="record_checked");
  return {readyForHumanReview:blockers.length===0,releaseApproved:false,scenarios,checks,blockers,
    profile:profile.id,deferred:profile.deferred};
}
function main(args){
  const flags=args.filter(x=>x.startsWith("--profile="));
  const positional=args.filter(x=>!x.startsWith("--profile="));
  const [mode,file,sha,evidenceDir]=positional;
  const profileId=flags[0]===undefined?"formal":flags[0].slice("--profile=".length);
  if(flags.length>1||positional.some(x=>x.startsWith("--"))||!["init","check"].includes(mode)||!file||!sha||
    positional.length>(mode==="init"?3:4)){
    console.error("用法: node scripts/p0-readiness.mjs init|check <本地清单.json> <候选 SHA> [本机证据目录] [--profile=formal|personal-windows|personal-macos]");
    return 2;
  }
  try{
    commit(sha);
    const profile=evidenceProfile(profileId);
    if(mode==="init"){
      mkdirSync(dirname(resolve(file)),{recursive:true,mode:0o700});
      writeFileSync(resolve(file),JSON.stringify(blankP0Report(sha,profileId),null,2)+"\n",{flag:"wx",mode:0o600});
      console.log("已创建清单。所有项目均待验收，未标记任何通过。");
      return 0;
    }
    let report;
    try{report=JSON.parse(readBounded(resolve(file),MANIFEST_LIMIT).toString("utf8"));}
    catch{throw Error("无法读取本机 JSON 清单，文件无效、超限或存在链接。");}
    const out=checkP0Evidence(report,sha,{evidenceDirectory:evidenceDir,profileId});
    const complete=out.scenarios.filter(x=>x.status==="records_checked").length;
    const label=profileId==="formal"?"P0 E2E":profile.target;
    console.log(`${label} 证据齐全：${complete}/${out.scenarios.length}；待解决检查项：${out.blockers.length}。`);
    for(const item of out.deferred)console.log(`范围外或待定：${item.title}（${item.status}）。`);
    for(const b of out.blockers)console.log(`${b.id} [${b.kind}] ${b.status}/${b.detail}：${b.action}`);
    console.log(out.readyForHumanReview?"记录与哈希齐全，需独立人工核对；本工具不批准发布。":"证据不齐或存在失败，不能判定可发布。");
    return out.readyForHumanReview?0:1;
  }catch(error){
    // Raw OS or parser errors could contain private paths or input.
    if(mode==="init")console.error("未能创建清单；请核对 SHA、目录权限或是否已有同名文件。");
    else console.error(error instanceof Error?error.message:"清单校验失败。");
    return 1;
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  process.exitCode=main(process.argv.slice(2));
