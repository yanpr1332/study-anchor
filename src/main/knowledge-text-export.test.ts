import {describe,expect,it,vi} from "vitest";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {KnowledgeStore} from "./knowledge-store";
import {readSelectedKnowledgeText} from "./knowledge-import";
import {exportKnowledgeText} from "./knowledge-text-export";

describe("portable local knowledge snapshots",()=>{
  it("exports one Markdown snapshot without paths or metadata, and reimports its text",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-text-export-")),db=new KnowledgeStore(":memory:");
    try{
      const text="# 中文标题\n\nProof with \`a+b\`.\n";
      const first=db.importText({sourcePath:join(dir,"original.md"),title:"Unicode: 课程.md",format:"markdown",text}).document;
      const path=join(dir,"copy.md"),pick=vi.fn(async()=>path);
      const host={get:(id:string)=>db.getDocument(id),pick};
      expect(await exportKnowledgeText({id:first.id,expectedRevision:first.revision},host)).toEqual({saved:true});
      expect(pick).toHaveBeenCalledWith({defaultPath:"Unicode_ 课程.md",extension:"md"});
      expect(await readFile(path,"utf8")).toBe(text);
      const copied=await readSelectedKnowledgeText(path);
      expect(copied).toMatchObject({format:"markdown",text});
      expect(db.importText(copied).document.contentHash).toBe(first.contentHash);
      expect(db.getDocument(first.id).revision).toBe(first.revision);
      await expect(exportKnowledgeText({id:first.id,expectedRevision:first.revision},host)).rejects.toThrow("不会覆盖");
      expect(await readFile(path,"utf8")).toBe(text);
    }finally{db.close();await rm(dir,{recursive:true,force:true});}
  });

  it("does not write on cancellation or stale revisions and accepts no renderer destination",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-text-stale-")),db=new KnowledgeStore(":memory:");
    try{
      const path=join(dir,"note.txt"),source={sourcePath:"study-anchor-note:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        title:"CON",format:"text" as const,text:"private note"};
      const original=db.importText(source).document,request={id:original.id,expectedRevision:original.revision};
      const get=(id:string)=>db.getDocument(id),cancel=vi.fn(async()=>null);
      expect(await exportKnowledgeText(request,{get,pick:cancel})).toEqual({saved:false});
      expect(cancel).toHaveBeenCalledWith({defaultPath:"study-anchor-note.txt",extension:"txt"});
      await expect(exportKnowledgeText({...request,path},{get,pick:cancel})).rejects.toThrow("无效");
      const pick=vi.fn(async()=>{db.importText({...source,text:"new revision"});return path;});
      await expect(exportKnowledgeText(request,{get,pick})).rejects.toThrow("版本已变化");
      await expect(readFile(path)).rejects.toMatchObject({code:"ENOENT"});
      await writeFile(path,"unrelated",{flag:"wx"});
      await expect(exportKnowledgeText({id:original.id,expectedRevision:original.revision+1},
        {get,pick:async()=>path})).rejects.toThrow("不会覆盖");
      expect(await readFile(path,"utf8")).toBe("unrelated");
    }finally{db.close();await rm(dir,{recursive:true,force:true});}
  });

  it("rejects unsupported source types and mismatched native extensions before writing",async()=>{
    const db=new KnowledgeStore(":memory:");
    try{
      const html=db.importText({sourcePath:"/test.html",title:"HTML",format:"html",text:"<p>Text</p>"}).document;
      const get=(id:string)=>db.getDocument(id),pick=vi.fn(async()=>"bad.txt");
      await expect(exportKnowledgeText({id:html.id,expectedRevision:html.revision},{get,pick})).rejects.toThrow("仅支持");
      expect(pick).not.toHaveBeenCalled();
      const md=db.importText({sourcePath:"/test.md",title:"Markdown",format:"markdown",text:"# Header"}).document;
      await expect(exportKnowledgeText({id:md.id,expectedRevision:md.revision},{get,pick})).rejects.toThrow("扩展名");
    }finally{db.close();}
  });
});
