import {link,mkdir,mkdtemp,realpath,rename,rm,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {AIProjectFolders,PROJECT_FOLDER_TTL} from "./ai-project-folder";

const p="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});});
async function marker(root:string){
  await mkdir(join(root,".git","objects"),{recursive:true});
  await writeFile(join(root,".git","HEAD"),"ref: refs/heads/main\n");
  await writeFile(join(root,".git","config"),"[core]\n\tbare = false\n");
}
async function fixture(){
  const dir=await realpath(await mkdtemp(join(tmpdir(),"sa-git-source-")));dirs.push(dir);
  const repo=join(dir,"repo"),nested=join(repo,"src"),selected=join(nested,"entry.ts");
  await mkdir(nested,{recursive:true});
  await marker(repo);
  await writeFile(selected,"export const entry = 1;");
  await writeFile(join(nested,"other.ts"),"export const notSelected = true;");
  await writeFile(join(dir,"external.txt"),"outside");
  await writeFile(join(repo,"secret.txt"),"synthetic, not read");
  await writeFile(join(repo,".credentials.txt"),"synthetic, not read");
  const scope=new AIProjectFolders(id=>id===p||id===other);
  return {dir,repo,nested,selected,scope};
}

describe("explicit local Git sources",()=>{
  it("only includes explicitly picked files, hides absolute paths, and scopes refs by project/window",async()=>{
    const {repo,selected,scope}=await fixture();
    const pick=vi.fn(async()=>[selected]);
    const grant=await scope.choose(1,p,async()=>repo,pick);
    expect(pick).toHaveBeenCalledExactlyOnceWith(repo);
    expect(grant).toMatchObject({label:"repo",source:"git",files:[{name:"src/entry.ts"}]});
    expect(JSON.stringify(grant)).not.toContain(repo);
    const id=grant!.files[0].id;
    await expect(scope.read(1,p,id)).resolves.toEqual({name:"src/entry.ts",text:"export const entry = 1;",truncated:false});
    await expect(scope.read(1,other,id)).rejects.toThrow("不属于此项目");
    await expect(scope.read(2,p,id)).rejects.toThrow("不属于此项目");
    await expect(scope.read(1,p,"src/other.ts")).rejects.toThrow("授权");
  });

  it("does not treat ordinary folders or linked-worktree pointer files as repository roots",async()=>{
    const {dir,nested,scope}=await fixture();
    const pick=vi.fn(async()=>[]);
    await expect(scope.choose(1,p,async()=>nested,pick)).rejects.toThrow("Git 工作区");
    const worktree=join(dir,"worktree");
    await mkdir(worktree);
    await writeFile(join(worktree,".git"),"gitdir: ../../elsewhere");
    await expect(scope.choose(1,p,async()=>worktree,pick)).rejects.toThrow("Git 工作区");
    expect(pick).not.toHaveBeenCalled();
  });

  it("rejects outside, hidden, credential, hard-linked and nested-repository paths",async()=>{
    const {dir,repo,nested,scope}=await fixture();
    const hard=join(repo,"hard.txt");
    await link(join(dir,"external.txt"),hard);
    const inner=join(nested,"embedded");
    await mkdir(inner);
    await writeFile(join(inner,".git"),"gitdir: ../metadata");
    await writeFile(join(inner,"notes.txt"),"nested");
    for(const file of [join(dir,"external.txt"),join(repo,".credentials.txt"),join(repo,"secret.txt"),
      join(repo,".git","config"),hard,join(inner,"notes.txt")]){
      await expect(scope.choose(1,p,async()=>repo,async()=>[file])).rejects.toThrow("明确选定");
      expect(scope.status(1,p)).toBeNull();
    }
  });

  it("rejects directory aliases and identities replaced after selection",async()=>{
    const {dir,repo,nested,selected,scope}=await fixture();
    const sibling=join(dir,"sibling"),alias=join(repo,"alias");
    await mkdir(sibling);
    await writeFile(join(sibling,"entry.ts"),"Outside");
    await symlink(sibling,alias,process.platform==="win32"?"junction":"dir");
    await expect(scope.choose(1,p,async()=>repo,async()=>[join(alias,"entry.ts")])).rejects.toThrow("明确选定");
    const current=(await scope.choose(1,p,async()=>repo,async()=>[selected]))!;
    await rename(nested,nested+"-old");
    await symlink(sibling,nested,process.platform==="win32"?"junction":"dir");
    await expect(scope.read(1,p,current.files[0].id)).rejects.toThrow("已变化");
  });

  it("rejects changes to selected bytes or to the directory marker",async()=>{
    const {repo,selected,scope}=await fixture();
    const initial=(await scope.choose(1,p,async()=>repo,async()=>[selected]))!;
    await writeFile(selected,"edited");
    await expect(scope.read(1,p,initial.files[0].id)).rejects.toThrow("已变化");
    const newGrant=(await scope.choose(1,p,async()=>repo,async()=>[selected]))!;
    await rename(join(repo,".git"),join(repo,".git-old"));
    await marker(repo);
    await expect(scope.read(1,p,newGrant.files[0].id)).rejects.toThrow("已变化");
  });

  it("expires and cannot restore permission after revoke while file picker is open",async()=>{
    const {repo,selected}=await fixture();
    let clock=0;
    const scope=new AIProjectFolders(()=>true,()=>clock);
    const a=(await scope.choose(1,p,async()=>repo,async()=>[selected]))!;
    clock=PROJECT_FOLDER_TTL;
    await expect(scope.read(1,p,a.files[0].id)).rejects.toThrow("过期");
    let resolvePick!:(files:string[])=>void,started!:(value:unknown)=>void;
    const ready=new Promise(r=>{started=r;});
    const picking=scope.choose(1,p,async()=>repo,async()=>new Promise(r=>{resolvePick=r;started(null);}));
    const expected=expect(picking).rejects.toThrow("撤销");
    await ready;
    scope.revoke(1,p);
    resolvePick([selected]);
    await expected;
    expect(scope.status(1,p)).toBeNull();
  });
});
