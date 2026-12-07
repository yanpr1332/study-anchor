import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "node:test";
import {P0_E2E_IDS,P0_SLOTS} from "./p0-evidence-catalog.mjs";
import {blankP0Report,checkP0Evidence} from "./p0-readiness.mjs";

const sha="a".repeat(40),other="b".repeat(40);
const observedAt="2026-10-01T00:00:00.000Z";
const now=Date.parse("2026-10-02T00:00:00.000Z");
const script=fileURLToPath(new URL("./p0-readiness.mjs",import.meta.url));
const hash=value=>createHash("sha256").update(value).digest("hex");
const p0=report=>checkP0Evidence(report,sha,{now});
function setup(t){
  const root=mkdtempSync(join(tmpdir(),"sa-p0-evidence-"));
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  return root;
}
function record(slot,artifact,data){
  return {status:"pass",kind:slot.kind,commit:sha,reviewer:"reviewer_a",observedAt,artifact,sha256:hash(data)};
}

test("exact PRD scenario inventory and no implicit acceptance",()=>{
  const prd=readFileSync(new URL("../docs/PRD.md",import.meta.url),"utf8");
  assert.deepEqual([...prd.matchAll(/^\| (E2E-\d{2}) \|/gm)].map(match=>match[1]),P0_E2E_IDS);
  assert.equal(new Set(P0_SLOTS.map(x=>x.id)).size,P0_SLOTS.length);
  const result=p0(blankP0Report(sha));
  assert.equal(result.releaseApproved,false);
  assert.equal(result.readyForHumanReview,false);
  assert.equal(result.scenarios.length,15);
  assert.equal(result.blockers.length,P0_SLOTS.length);
  assert.ok(result.blockers.some(check=>check.kind==="sjtu-jaccount-live"));
  assert.ok(result.blockers.some(check=>check.kind==="microsoft-live"));
});

test("rejects missing cases, wrong evidence kind, arbitrary statuses and stale commits",()=>{
  const missing=blankP0Report(sha);
  delete missing.checks["E2E-08/macos"];
  assert.throws(()=>p0(missing),/检查项/);
  const mixed=blankP0Report(sha);
  mixed.checks["E2E-08/windows"].kind="windows-ci";
  assert.throws(()=>p0(mixed),/证据类型/);
  mixed.checks["E2E-08/windows"]={status:"blocked",kind:"windows-device",reason:"This is freeform @private"};
  assert.throws(()=>p0(mixed),/原因代码/);
  const old=blankP0Report(other);
  assert.throws(()=>p0(old),/候选提交/);
  const wrong=blankP0Report(sha);
  const slot=P0_SLOTS.find(x=>x.id==="E2E-04/delivery");
  wrong.checks[slot.id]={...record(slot,"one.txt","fixture"),commit:other};
  assert.throws(()=>p0(wrong),/候选提交/);
});

test("requires bounded local artifacts with matching file bytes, no symlinks and no reuse",t=>{
  const root=setup(t),report=blankP0Report(sha);
  const slot=P0_SLOTS.find(x=>x.id==="E2E-08/windows");
  const next=P0_SLOTS.find(x=>x.id==="E2E-08/macos");
  const file="one.txt",data="Synthetic test-only manifest bytes.";
  report.checks[slot.id]=record(slot,file,data);
  const verify=()=>checkP0Evidence(report,sha,{evidenceDirectory:root,now});
  assert.equal(verify().checks.find(x=>x.id===slot.id).detail,"artifact_missing_or_unsafe");
  writeFileSync(join(root,file),"tampered");
  assert.equal(verify().checks.find(x=>x.id===slot.id).detail,"artifact_digest_mismatch");
  writeFileSync(join(root,file),data);
  assert.equal(verify().checks.find(x=>x.id===slot.id).status,"record_checked");
  assert.equal(verify().scenarios.find(x=>x.id==="E2E-08").status,"blocked");
  report.checks[next.id]=record(next,"two.txt",data);
  assert.throws(verify,/不可复用/);
  report.checks[next.id]=record(next,"../private.txt","different");
  assert.throws(verify,/文件哈希/);
  report.checks[next.id]=record(next,"con.txt","different");
  assert.throws(verify,/文件哈希/);
  const linked="linked.txt";
  if(process.platform!=="win32"){
    symlinkSync(file,join(root,linked));
    report.checks[slot.id]=record(slot,linked,data);
    delete report.checks[next.id];
    report.checks[next.id]=blankP0Report(sha).checks[next.id];
    assert.equal(verify().checks.find(x=>x.id===slot.id).detail,"artifact_missing_or_unsafe");
  }
});

test("complete local evidence only makes the bundle eligible for independent review",t=>{
  const root=setup(t),report=blankP0Report(sha);
  for(const [i,slot] of P0_SLOTS.entries()){
    const file=`case-${i}.txt`,data=`Synthetic test-only proof bytes for ${slot.id}`;
    writeFileSync(join(root,file),data);
    report.checks[slot.id]=record(slot,file,data);
  }
  const result=checkP0Evidence(report,sha,{evidenceDirectory:root,now});
  assert.equal(result.readyForHumanReview,true);
  assert.equal(result.releaseApproved,false);
  assert.equal(result.scenarios.filter(x=>x.status==="records_checked").length,15);
  report.checks["E2E-08/macos"]={status:"fail",kind:"macos-device",reason:"regression"};
  assert.equal(checkP0Evidence(report,sha,{evidenceDirectory:root,now}).readyForHumanReview,false);
});

test("CLI emits actionable blocked checks, does not overwrite or leak paths",t=>{
  const root=setup(t),report=join(root,"secret-input-name.json");
  const args=[script,"init",report,sha];
  assert.match(execFileSync(process.execPath,args,{encoding:"utf8"}),/所有项目均待验收/);
  assert.equal(spawnSync(process.execPath,args).status,1);
  const result=spawnSync(process.execPath,[script,"check",report,sha],{encoding:"utf8"});
  assert.equal(result.status,1);
  assert.match(result.stdout,/0\/15/);
  assert.match(result.stdout,/E2E-01\/timetable/);
  assert.doesNotMatch(result.stdout+result.stderr,/secret-input-name/);
});
