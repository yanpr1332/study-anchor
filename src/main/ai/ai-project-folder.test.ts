import {link,mkdir,mkdtemp,realpath,rename,rm,symlink,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {AIProjectFolders,PROJECT_FOLDER_TTL} from "./ai-project-folder";
import {AIProjectStore} from "./ai-project-store";

const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),"sa-project-folder-"));dirs.push(dir);
  const root=join(dir,"course"),other=join(dir,"course-other");
  await Promise.all([mkdir(root),mkdir(other)]);
  await mkdir(join(root,"subfolder"));
  await Promise.all([writeFile(join(root,"Lesson.md"),"Synthetic locally approved lesson"),
    writeFile(join(other,"Lesson.md"),"Separate synthetic course"),
    writeFile(join(root,"subfolder","deeper.md"),"Not listed"),
    writeFile(join(root,"sheet.txt"),"x".repeat(13_000)),
    writeFile(join(root,".hidden.txt"),"Skipped"),
    writeFile(join(root,"metadata.json"),"Skipped")]);
  return {dir,root,other};
}
const first="11111111-1111-4111-8111-111111111111",second="22222222-2222-4222-8222-222222222222";
const active=(id:string)=>[first,second].includes(id);
describe("AI project local folder permissions",()=>{
  it("exposes only opaque direct-file references under the selected folder, in one project and window",async()=>{
    const {root,other}=await fixture();
    const s=new AIProjectFolders(active);
    const a=await s.choose(1,first,async()=>root);
    const b=await s.choose(1,second,async()=>other);
    expect(a?.label).toBe("course");
    expect(a?.files.map(f=>f.name)).toEqual(["Lesson.md","sheet.txt"]);
    expect(JSON.stringify(a)).not.toContain(root);
    const valid=a!.files[0].id;
    expect(await s.read(1,first,valid)).toEqual({name:"Lesson.md",text:"Synthetic locally approved lesson",truncated:false});
    expect(await s.read(1,first,a!.files[1].id)).toMatchObject({truncated:true,text:"x".repeat(12_000)});
    await expect(s.read(1,second,valid)).rejects.toThrow("有效授权范围");
    await expect(s.read(1,first,b!.files[0].id)).rejects.toThrow("有效授权范围");
    await expect(s.read(1,first,"../course-other/Lesson.md")).rejects.toThrow("有效授权范围");
    await expect(s.read(1,first,join(other,"Lesson.md"))).rejects.toThrow("有效授权范围");
    await expect(s.read(2,first,valid)).rejects.toThrow("不属于此项目");
    expect(s.status(2,first)).toBeNull();
  });

  it("denies hard-linked entries, replacements and moved roots without reading a sibling",async()=>{
    const {root,other}=await fixture();
    await link(join(other,"Lesson.md"),join(root,"Hardlink.md"));
    const s=new AIProjectFolders(active);
    const grant=await s.choose(1,first,async()=>root);
    expect(grant?.files.map(f=>f.name)).not.toContain("Hardlink.md");
    const original=grant!.files.find(f=>f.name==="Lesson.md")!;
    await rename(join(root,"Lesson.md"),join(root,"moved.md"));
    await writeFile(join(root,"Lesson.md"),"replacement");
    await expect(s.read(1,first,original.id)).rejects.toThrow("已变化");
    await rename(root,root+"-moved");
    await mkdir(root);
    await writeFile(join(root,"sheet.txt"),"x".repeat(13_000));
    await expect(s.read(1,first,grant!.files.find(f=>f.name==="sheet.txt")!.id)).rejects.toThrow("文件夹已变化");
  });

  it("omits links and never traverses directory aliases",async()=>{
    const {root,other}=await fixture();
    const alias=join(root,"alias"),linkFile=join(root,"Alias.md");
    await symlink(other,alias,process.platform==="win32"?"junction":"dir");
    try{await symlink(join(other,"Lesson.md"),linkFile,"file");}
    catch(error){
      // Non-elevated Windows runners may deny file-symlink creation; its
      // ordinary directory-junction and hard-link tests still run there.
      if(process.platform!=="win32"||!["EPERM","EACCES"].includes((error as NodeJS.ErrnoException).code??""))throw error;
    }
    const s=new AIProjectFolders(active);
    await expect(s.choose(1,first,async()=>alias)).rejects.toThrow("不能选择链接");
    expect((await s.choose(1,first,async()=>root))?.files.map(f=>f.name)).toEqual(["Lesson.md","sheet.txt"]);
  });

  it("drops expired, revoked, archived and closed-window grants including an outstanding picker",async()=>{
    const {root}=await fixture();
    let now=0,archived=false;
    const s=new AIProjectFolders(id=>active(id)&&!archived,()=>now);
    const a=(await s.choose(7,first,async()=>root))!;
    now=PROJECT_FOLDER_TTL;
    expect(s.status(7,first)).toBeNull();
    await expect(s.read(7,first,a.files[0].id)).rejects.toThrow("过期");
    const b=(await s.choose(7,first,async()=>root))!;
    s.revoke(8,first);
    expect((await s.read(7,first,b.files[0].id)).text).toContain("approved");
    s.revoke(7,first);
    await expect(s.read(7,first,b.files[0].id)).rejects.toThrow("撤销");

    let select!:(path:string)=>void;
    const choose=s.choose(7,first,()=>new Promise(r=>{select=r;}));
    const expecting=expect(choose).rejects.toThrow("撤销");
    s.clearOwner(7);select(root);
    await expecting;
    expect(s.status(7,first)).toBeNull();
    const c=(await s.choose(7,first,async()=>root))!;
    const pending=s.read(7,first,c.files[0].id);
    const blocked=expect(pending).rejects.toThrow("撤销");
    s.revoke(7,first);
    await blocked;
    archived=true;
    const pick=vi.fn(async()=>root);
    await expect(s.choose(7,first,pick)).rejects.toThrow("未归档");
    expect(pick).not.toHaveBeenCalled();
  });

  it("consults the real project store for archive status",async()=>{
    const {root}=await fixture();
    const projects=new AIProjectStore(":memory:");
    try{
      const p=projects.createProject({name:"Synthetic",purpose:"Folder access"});
      const folders=new AIProjectFolders(id=>{const row=projects.getProject(id);return !!row&&!row.archivedAt;});
      const g=(await folders.choose(9,p.id,async()=>root))!;
      projects.archiveProject(p.id);
      await expect(folders.read(9,p.id,g.files[0].id)).rejects.toThrow("未归档");
    }finally{projects.close();}
  });
});

describe("AI project explicit subdirectory scopes",()=>{
  it("lists only first-level files in explicitly selected directories and never scans exclusions",async()=>{
    const {root:picked}=await fixture(),root=await realpath(picked);
    const allowed=join(root,"subfolder"),nested=join(allowed,"nested"),denied=join(root,"excluded");
    await Promise.all([mkdir(nested),mkdir(denied)]);
    await writeFile(join(nested,"Never.md"),"not selected");
    // If scanned, these would exceed the shared visit limit before producing a grant.
    for(let i=0;i<260;i++)await writeFile(join(denied,`synthetic-${i}.md`),"not selected");
    const s=new AIProjectFolders(active);
    const result=(await s.choose(1,first,async()=>root,{pickDirectories:async path=>{
      expect(path).toBe(root);return [allowed];
    }}))!;
    expect(result).toMatchObject({source:"folder-scoped",directories:["subfolder"]});
    expect(result.files.map(f=>f.name)).toEqual(["subfolder/deeper.md"]);
    expect(JSON.stringify(result)).not.toContain(root);
    expect(await s.read(1,first,result.files[0].id)).toMatchObject({text:"Not listed"});
    const replacement=await s.choose(1,first,async()=>root,{pickDirectories:async()=>[nested]});
    expect(replacement?.files.map(f=>f.name)).toEqual(["subfolder/nested/Never.md"]);
    await expect(s.read(1,first,result.files[0].id)).rejects.toThrow("有效授权范围");
  });

  it("rejects an entire invalid selection and a replaced directory, and keeps a grant on cancellation",async()=>{
    const {root:picked,other}=await fixture(),root=await realpath(picked);
    const allowed=join(root,"subfolder"),alias=join(root,"alias");
    await symlink(other,alias,process.platform==="win32"?"junction":"dir");
    const s=new AIProjectFolders(active);
    const choose=(paths:string[]|null)=>s.choose(1,first,async()=>root,{pickDirectories:async()=>paths});
    const original=(await choose([allowed]))!;
    for(const invalid of [root,other,alias,join(root,".hidden"),join(root,"..","outside")]){
      await expect(choose([allowed,invalid])).rejects.toThrow("明确选定");
      expect(s.status(1,first)).toEqual(original);
    }
    expect(await choose(null)).toEqual(original);
    await rename(allowed,join(root,"moved"));
    await mkdir(allowed);
    await writeFile(join(allowed,"deeper.md"),"not authorized replacement");
    await expect(s.read(1,first,original.files[0].id)).rejects.toThrow("已变化");
  });

  it("rejects a pending native directory selection after revocation",async()=>{
    const {root:picked}=await fixture(),root=await realpath(picked);
    const s=new AIProjectFolders(active);
    let select!:(paths:string[])=>void;
    let entered!:()=>void;
    const ready=new Promise<void>(resolve=>{entered=resolve;});
    const pending=s.choose(1,first,async()=>root,{pickDirectories:()=>new Promise(resolve=>{
      select=resolve;entered();
    })});
    const rejected=expect(pending).rejects.toThrow("撤销");
    await ready;
    s.revoke(1,first);select([join(root,"subfolder")]);
    await rejected;
    expect(s.status(1,first)).toBeNull();
  });
});
