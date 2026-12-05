import {lstat,mkdtemp,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {basename,extname,join} from "node:path";
import {OCR_EXTENSIONS,OCR_LANGUAGES,type OcrLanguage} from "../shared/local-ocr-model";
import {localAbsolute,mediaSha256,readBounded,runLocalMediaEngine} from "./local-media-io";

const limits={bytes:8*1024*1024,pixels:24_000_000,axis:10_000};
const modelFiles={
  eng:[4_113_088,"7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2"],
  chi_sim:[2_469_156,"a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730"],
} as const;
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
const shaPattern=/^[a-f0-9]{64}$/u;
type ImageKind="png"|"jpeg";

export function parseOcrLanguage(value:unknown):OcrLanguage{
  if(!OCR_LANGUAGES.includes(value as OcrLanguage))throw Error("请选择受支持的识别语种。");
  return value as OcrLanguage;
}

export interface OcrConfig { executable:string;engineSha256:string;dataDir:string; }
export function ocrConfig(env:NodeJS.ProcessEnv):OcrConfig|null{
  const executable=env.STUDY_ANCHOR_TESSERACT_EXE??"",dataDir=env.STUDY_ANCHOR_TESSDATA_DIR??"";
  const engineSha256=env.STUDY_ANCHOR_TESSERACT_EXE_SHA256?.toLowerCase()??"";
  if(!localAbsolute(executable)||!localAbsolute(dataDir)||!shaPattern.test(engineSha256)||
    basename(executable).toLowerCase()!==(process.platform==="win32"?"tesseract.exe":"tesseract"))return null;
  return {executable,engineSha256,dataDir};
}

export function inspectOcrImage(bytes:Buffer,extension:string):{kind:ImageKind;width:number;height:number}{
  let width=0,height=0,kind:ImageKind;
  const bad=()=>Error("请选择有效的单张 PNG 或 JPEG，且不超过 8 MiB、2400 万像素。");
  if(bytes.length>limits.bytes||bytes.length<12)throw bad();
  if(extension===".png"&&bytes.subarray(0,8).equals(pngSignature)){
    kind="png";
    if(bytes.length<33||bytes.toString("ascii",12,16)!=="IHDR"||bytes.readUInt32BE(8)!==13)throw bad();
    width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20);
  }else if((extension===".jpg"||extension===".jpeg")&&bytes.readUInt16BE(0)===0xffd8){
    kind="jpeg";
    let i=2;
    while(i+3<bytes.length){
      if(bytes[i++]!==0xff)throw bad();
      while(i<bytes.length&&bytes[i]===0xff)i++;
      const marker=bytes[i++];
      if(marker===0xda||marker===0xd9||i+2>bytes.length)break;
      const length=bytes.readUInt16BE(i);
      if(length<2||i+length>bytes.length)throw bad();
      if(marker===0xc0||marker===0xc1||marker===0xc2){
        if(length<8||bytes[i+2]!==8)throw bad();
        height=bytes.readUInt16BE(i+3);width=bytes.readUInt16BE(i+5);
        break;
      }
      i+=length;
    }
  }else throw bad();
  if(width<1||height<1||width>limits.axis||height>limits.axis||width*height>limits.pixels)throw bad();
  return {kind,width,height};
}

export async function readOcrImage(path:string){
  const extension=extname(path).toLowerCase();
  if(!localAbsolute(path)||!OCR_EXTENSIONS.includes(extension.slice(1)))
    throw Error("请使用系统选择器选择本机 PNG 或 JPEG 文件。");
  const bytes=await readBounded(path,limits.bytes);
  const image=inspectOcrImage(bytes,extension),sourcePath=await realpath(path);
  return {sourcePath,title:basename(sourcePath).slice(0,255),fileHash:mediaSha256(bytes),byteLength:bytes.length,
    format:"ocr-image" as const,bytes,kind:image.kind};
}

export function ocrDraft(bytes:Buffer,allowEmpty=false):string{
  const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes).replace(/\r\n?/gu,"\n")
    .replace(/\f+$/u,"").trim();
  if((!text&&!allowEmpty)||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text))
    throw Error("未识别出可索引文字，旧资料未修改。请检查图片清晰度、方向和语种。");
  return text;
}

export async function recognizeOcrImage(path:string,config:OcrConfig,language:OcrLanguage,signal:AbortSignal){
  signal.throwIfAborted();
  const {bytes,kind,...source}=await readOcrImage(path);
  const draft=await withOcrEngine(config,language,signal,recognize=>recognize(bytes,kind,false));
  return {...source,pages:[draft]};
}

export async function withOcrEngine<T>(config:OcrConfig,language:OcrLanguage,signal:AbortSignal,
  work:(recognize:(bytes:Buffer,kind:ImageKind,allowEmpty:boolean)=>Promise<string>)=>Promise<T>):Promise<T>{
  signal.throwIfAborted();
  if(mediaSha256(await readBounded(config.executable,64*1024*1024))!==config.engineSha256)
    throw Error("Tesseract 引擎的 SHA-256 与配置不一致。");
  const models=await Promise.all(parseOcrLanguage(language).split("+").map(async lang=>{
    const [size,sha]=modelFiles[lang as keyof typeof modelFiles];
    const name=lang+".traineddata",data=await readBounded(join(config.dataDir,name),size);
    if(data.length!==size||mediaSha256(data)!==sha)throw Error("本机 OCR 语言文件与预期 SHA-256 不一致。");
    return {name,data};
  }));
  signal.throwIfAborted();
  const dir=await mkdtemp(join(tmpdir(),"study-anchor-ocr-"));
  let sequence=0;
  try{
    for(const model of models)await writeFile(join(dir,model.name),model.data,{flag:"wx",mode:0o600});
    return await work(async(bytes,kind,allowEmpty)=>{
      signal.throwIfAborted();
      inspectOcrImage(bytes,"."+kind);
      const index=++sequence,input="scan-"+index+"."+kind,prefix="result-"+index;
      const output=join(dir,prefix+".txt");
      await writeFile(join(dir,input),bytes,{flag:"wx",mode:0o600});
      try{
        await runLocalMediaEngine(config.executable,[input,prefix,"--tessdata-dir",".","-l",language,
          "--oem","1","--psm","3"],dir,signal,120_000,{
            timeout:"本机 OCR 超时；请试更小或更清晰的文件。",
            failed:"本机 OCR 失败；请核对图像、Tesseract 5 与安装的运行库。",
          });
        signal.throwIfAborted();
        if(allowEmpty){
          const outputStat=await lstat(output);
          if(outputStat.isFile()&&outputStat.size===0)return "";
        }
        return ocrDraft(await readBounded(output,2*1024*1024),allowEmpty);
      }finally{
        await rm(join(dir,input),{force:true});
        await rm(output,{force:true});
      }
    });
  }finally{await rm(dir,{recursive:true,force:true,maxRetries:3});}
}
