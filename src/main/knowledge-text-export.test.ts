import {describe,expect,it,vi} from "vitest";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {KnowledgeStore} from "./knowledge-store";
import {readSelectedKnowledgeText} from "./knowledge-import";
import {correctedTranscript,parseTimedTranscript} from "../shared/timed-transcript";
import {exportCorrectedTranscript,exportKnowledgeText} from "./knowledge-text-export";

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

describe("portable corrected subtitles",()=>{
  const srt="1\r\n00:00:01,002 --> 00:00:03,456\r\n初稿\r\n\r\n2\r\n00:00:02,300 --> 00:00:06,010\r\n保留未修改\r\n";
  const vtt="WEBVTT\n\nNOTE private metadata\n\nlater\n00:03.456 --> 00:07.004 line:90%\n尾段\n\n00:01.002 --> 00:05.005\n<v Speaker>初稿</v>\n";
  it.each([["srt",srt,0],["vtt",vtt,1]] as const)(
    "saves %s text corrections, with unchanged time ranges, original file and indexed evidence",
    async(format,text,index)=>{
      const dir=await mkdtemp(join(tmpdir(),"sa-caption-copy-")),db=new KnowledgeStore(":memory:");
      try{
        const original=join(dir,"原稿."+format),path=join(dir,"副本."+format);
        await writeFile(original,text);
        const first=db.importText(await readSelectedKnowledgeText(original)).document;
        const oldPassage=db.getPassage(first.id,index);
        const corrected="校正 🪴 <i>标记</i> &lt; -->\n第二行";
        const get=(id:string)=>db.getDocument(id),pick=vi.fn(async()=>path);
        const request={id:first.id,expectedRevision:first.revision,edits:[{index,text:corrected}]};
        expect(await exportCorrectedTranscript(request,{get,pick})).toEqual({saved:true});
        expect(pick).toHaveBeenCalledWith({defaultPath:"原稿-corrected."+format,extension:format});
        expect(await readFile(original,"utf8")).toBe(text);
        expect(get(first.id).text).toBe(text.replace(/\r\n/gu,"\n"));
        expect(db.getPassage(first.id,index)).toEqual(oldPassage);
        const copied=await readSelectedKnowledgeText(path);
        expect(copied.text).not.toMatch(/private metadata|line:90%|<i>|<v Speaker>/u);
        const before=parseTimedTranscript(text,format);
        before[index].text=corrected;
        if(format==="vtt")before.sort((a,b)=>a.startMs-b.startMs);
        expect(parseTimedTranscript(copied.text,format)).toEqual(before);
        const reimport=db.importText(copied).document;
        expect(reimport.id).not.toBe(first.id);
        expect(db.getPassage(reimport.id,0).body).toContain(corrected);
        await expect(exportCorrectedTranscript(request,{get,pick})).rejects.toThrow("不会覆盖");
      }finally{db.close();await rm(dir,{recursive:true,force:true});}
    },
  );
  it("rejects forged times or paths, bad edits, stale drafts and wrong file types without writing",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-caption-stale-")),db=new KnowledgeStore(":memory:");
    try{
      const source={sourcePath:join(dir,"source.srt"),title:"source",format:"srt" as const,text:srt};
      const old=db.importText(source).document,path=join(dir,"copy.srt");
      const valid={index:0,text:"fixed"},request={id:old.id,expectedRevision:old.revision,edits:[valid]};
      const get=(id:string)=>db.getDocument(id),pick=vi.fn(async()=>null);
      const invalid=[
        {...request,path},{...request,edits:[{...valid,startMs:0}]},
        {...request,edits:[{...valid,index:2}]},{...request,edits:[valid,valid]},
        {...request,edits:[{index:0,text:"   "}]},{...request,edits:[{index:0,text:"a\n \nb"}]},
        {...request,edits:[{index:0,text:"a\0b"}]},{...request,edits:[{index:0,text:"a\uD800b"}]},
      ];
      for(const input of invalid)await expect(exportCorrectedTranscript(input,{get,pick})).rejects.toThrow();
      const md=db.importText({sourcePath:join(dir,"notes.md"),title:"notes",format:"markdown",text:"# Notes"}).document;
      await expect(exportCorrectedTranscript({...request,id:md.id},{get,pick})).rejects.toThrow("仅支持");
      expect(pick).not.toHaveBeenCalled();
      await expect(exportCorrectedTranscript(request,{get,pick:async()=>join(dir,"copy.txt")})).rejects.toThrow("扩展名");
      expect(await exportCorrectedTranscript(request,{get,pick})).toEqual({saved:false});
      await expect(exportCorrectedTranscript(request,{get,pick:async()=>source.sourcePath})).rejects.toThrow("原始字幕路径");
      await expect(readFile(source.sourcePath)).rejects.toMatchObject({code:"ENOENT"});
      await expect(exportCorrectedTranscript(request,{get,pick:async()=>{
        db.importText({...source,text:srt.replace("初稿","已经更新")});
        return path;
      }})).rejects.toThrow("版本已变化");
      await expect(readFile(path)).rejects.toMatchObject({code:"ENOENT"});
      pick.mockClear();
      await expect(exportCorrectedTranscript(request,{get,pick})).rejects.toThrow("版本已变化");
      expect(pick).not.toHaveBeenCalled();
    }finally{db.close();await rm(dir,{recursive:true,force:true});}
  });

  it("bounds the expanded UTF-8 output before opening the save picker",()=>{
    const raw=Array.from({length:50},(_,i)=>
      (i+1)+"\n00:00:01,000 --> 00:00:02,000\n初稿"
    ).join("\n\n");
    expect(()=>correctedTranscript(raw,"srt",Array.from({length:50},(_,index)=>({
      index,text:"&".repeat(12_000),
    })))).toThrow("校正后的字幕超过 2 MiB");
  });
});
