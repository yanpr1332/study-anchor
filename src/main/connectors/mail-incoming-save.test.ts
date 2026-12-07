import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe,expect,it} from "vitest";
import {decodeIncomingMailFile,saveIncomingMailFile,validIncomingMailDestination} from "./mail-incoming-save";

const pdf=Buffer.from("%PDF-1.7\nfixture\n");
describe("inbound files are saved as a complete new local copy only",()=>{
  it("validates transfer encoding and the asserted file type without interpreting the file",()=>{
    const raw=pdf.toString("base64");
    expect(decodeIncomingMailFile(Buffer.from(raw.slice(0,8)+"\r\n"+raw.slice(8)),"application/pdf")).toEqual(pdf);
    expect(()=>decodeIncomingMailFile(Buffer.from(raw+"==="),"application/pdf")).toThrow();
    expect(()=>decodeIncomingMailFile(Buffer.from(raw),"image/png")).toThrow("类型");
    expect(()=>decodeIncomingMailFile(Buffer.from(raw),"application/javascript")).toThrow("类型");
  });

  it("refuses device names, remote paths, wrong extensions and overwrites",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"ate-incoming-"));
    try{
      expect(validIncomingMailDestination(join(dir,"NUL.pdf"),"pdf")).toBe(false);
      expect(validIncomingMailDestination("relative.pdf","pdf")).toBe(false);
      expect(validIncomingMailDestination("//server/share/file.pdf","pdf")).toBe(false);
      expect(validIncomingMailDestination(join(dir,"old.pdf.exe"),"pdf")).toBe(false);
      const existing=join(dir,"existing.pdf"),fresh=join(dir,"new.pdf");
      await writeFile(existing,"original");
      await expect(saveIncomingMailFile(existing,"pdf",pdf,()=>{})).rejects.toThrow("已存在");
      expect(await readFile(existing,"utf8")).toBe("original");
      await saveIncomingMailFile(fresh,"pdf",pdf,()=>{});
      expect(await readFile(fresh)).toEqual(pdf);
      expect((await readdir(dir)).sort()).toEqual(["existing.pdf","new.pdf"]);
    }finally{await rm(dir,{recursive:true,force:true});}
  });

  it("leaves no partial file if authority changes before publish",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"ate-incoming-revoked-"));
    try {
      let checks=0;
      await expect(saveIncomingMailFile(join(dir,"new.pdf"),"pdf",pdf,()=>{
        if(++checks===2)throw Error("revoked");
      })).rejects.toThrow();
      expect(await readdir(dir)).toEqual([]);
    }finally{await rm(dir,{recursive:true,force:true});}
  });
});
