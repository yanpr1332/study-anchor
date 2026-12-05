import {afterEach,describe,expect,it} from "vitest";
import {mkdir,mkdtemp,rename,rm,symlink,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {MarkdownFolderImport} from "./knowledge-folder-import";
import {KnowledgeStore} from "./knowledge-store";

const dirs:string[]=[],stores:KnowledgeStore[]=[];
async function fixture(){
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-folder-"));
  dirs.push(dir);
  const root=join(dir,"Vault"),store=new KnowledgeStore(":memory:");
  stores.push(store);
  await mkdir(root);
  const session=new MarkdownFolderImport();
  return {dir,root,store,session};
}
afterEach(async()=>{
  while(stores.length)stores.pop()!.close();
  while(dirs.length)await rm(dirs.pop()!,{recursive:true,force:true});
});

describe("knowledge Markdown folder import",()=>{
  it("shows only bounded relative Markdown entries and imports only explicit selections",async()=>{
    const {dir,root,store,session}=await fixture();
    await mkdir(join(root,"课程"));
    await mkdir(join(root,".obsidian"));
    await mkdir(join(dir,"outside"));
    await Promise.all([
      writeFile(join(root,"课程","biology.md"),"chlorophyll absorbs light"),
      writeFile(join(root,"not-selected.markdown"),"calculus notes"),
      writeFile(join(root,"attachment.txt"),"attachment contents"),
      writeFile(join(root,".obsidian","plugin.md"),"Hidden configuration"),
      writeFile(join(dir,"outside","external.md"),"Never scan me"),
    ]);
    await symlink(join(dir,"outside"),join(root,"redirect"),process.platform==="win32"?"junction":"dir");
    const preview=(await session.preview(async()=>root))!;
    expect(preview.entries.map(x=>x.label)).toEqual(expect.arrayContaining(["课程/biology.md","not-selected.markdown"]));
    expect(preview.entries).toHaveLength(2);
    expect(JSON.stringify(preview)).not.toContain(dir);
    expect(store.listDocuments()).toEqual([]);
    const index=preview.entries.find(x=>x.label==="课程/biology.md")!.index;
    const result=await session.confirm({id:preview.id,indices:[index]},store,()=>true);
    expect(result).toMatchObject({selected:1,items:[{title:"课程/biology.md",status:"added"}]});
    expect(store.search("chlorophyll")).toHaveLength(1);
    expect(store.search("calculus")).toHaveLength(0);
    await expect(session.confirm({id:preview.id,indices:[index]},store,()=>true)).rejects.toThrow("失效");
  });

  it("rejects forged selections, expired and cancelled previews before any index write",async()=>{
    const {root,store}=await fixture();
    await writeFile(join(root,"note.md"),"safe note");
    let now=100;
    const session=new MarkdownFolderImport(()=>now);
    const preview=(await session.preview(async()=>root))!;
    const selection={id:preview.id,indices:[0]};
    for(const bad of [{...selection,path:root},{...selection,indices:[1]},
      {...selection,indices:[0,0]},{...selection,indices:["0"]}])
      await expect(session.confirm(bad,store,()=>true)).rejects.toThrow();
    await expect(new MarkdownFolderImport().confirm(selection,store,()=>true)).rejects.toThrow("失效");
    await expect(session.confirm(selection,store,()=>false)).rejects.toThrow("失效");
    now+=5*60_000;
    await expect(session.confirm(selection,store,()=>true)).rejects.toThrow("失效");
    const again=(await session.preview(async()=>root))!;
    session.cancel();
    await expect(session.confirm({...selection,id:again.id},store,()=>true)).rejects.toThrow("失效");
    expect(store.listDocuments()).toEqual([]);
  });

  it("skips changed files and a replaced parent directory without losing valid siblings",async()=>{
    const {dir,root,store,session}=await fixture();
    const child=join(root,"inner");
    await mkdir(child);
    await mkdir(join(dir,"outside"));
    await writeFile(join(child,"moved.md"),"initial");
    await writeFile(join(dir,"outside","moved.md"),"outside");
    await writeFile(join(root,"changed.md"),"before");
    await writeFile(join(root,"fine.md"),"valid sibling");
    const preview=(await session.preview(async()=>root))!;
    await rename(child,join(root,"inner-old"));
    await symlink(join(dir,"outside"),child,process.platform==="win32"?"junction":"dir");
    await writeFile(join(root,"changed.md"),"different after preview");
    const result=await session.confirm({id:preview.id,indices:preview.entries.map(x=>x.index)},store,()=>true);
    expect(result.items.map(i=>[i.title,i.status])).toEqual(expect.arrayContaining([
      ["inner/moved.md","failed"],["changed.md","failed"],["fine.md","added"]]));
    expect(store.listDocuments().map(d=>d.title)).toEqual(["fine.md"]);
  });

  it("reports a partial preview at the maximum traversal depth",async()=>{
    const {root,session}=await fixture();
    let nested=root;
    for(let i=0;i<7;i++){nested=join(nested,"d");await mkdir(nested);}
    await writeFile(join(nested,"too-deep.md"),"beyond traversal depth");
    await writeFile(join(root,"visible.md"),"visible");
    const preview=(await session.preview(async()=>root))!;
    expect(preview.truncated).toBe(true);
    expect(preview.entries.map(i=>i.label)).toEqual(["visible.md"]);
  });
});
