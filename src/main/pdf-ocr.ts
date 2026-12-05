import {realpath} from "node:fs/promises";
import {createRequire} from "node:module";
import {basename,dirname,extname,join,sep} from "node:path";
import type {PDFDocumentProxy,PDFPageProxy} from "pdfjs-dist";
import type {OcrLanguage} from "../shared/local-ocr-model";
import {localAbsolute,mediaSha256,readBounded} from "./local-media-io";
import {withOcrEngine,type OcrConfig} from "./local-ocr";
import {MAX_EXTRACTED_BYTES,MAX_PDF_BYTES,readPdfPageText} from "./pdf-extract";

export const MAX_OCR_PDF_PAGES=12;
const maxRasterPixels=5_000_000;
const maxDimension=3200;

export async function readOcrPdf(path:string){
  if(!localAbsolute(path)||extname(path).toLowerCase()!==".pdf")throw Error("请选择本机 PDF。");
  const bytes=await readBounded(path,MAX_PDF_BYTES);
  if(!bytes.toString("ascii",0,8).includes("%PDF-"))throw Error("所选文件不是有效的 PDF。");
  const sourcePath=await realpath(path);
  return {sourcePath,title:basename(sourcePath).slice(0,255),format:"ocr-pdf" as const,
    fileHash:mediaSha256(bytes),byteLength:bytes.length,bytes};
}

export function boundedPageScale(width:number,height:number):number{
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||
    width>20_000||height>20_000)throw Error("PDF 页面尺寸不受支持。");
  return Math.min(2.75,(maxDimension-1)/Math.max(width,height),
    Math.sqrt((maxRasterPixels-maxDimension*2)/(width*height)));
}

type Raster={canvas:HTMLCanvasElement&{toBuffer:(mime:string)=>Buffer};context:CanvasRenderingContext2D};
type RasterFactory={create:(width:number,height:number)=>Raster;destroy:(raster:Raster)=>void};
async function withPdf<T>(bytes:Buffer,signal:AbortSignal,
  visit:(pdf:PDFDocumentProxy,disableAnnotations:number)=>Promise<T>):Promise<T>{
  signal.throwIfAborted();
  const {getDocument,AnnotationMode}=await import("pdfjs-dist/legacy/build/pdf.mjs");
  const require=createRequire(__filename);
  const assets=dirname(require.resolve("pdfjs-dist/package.json"));
  const loading=getDocument({standardFontDataUrl:join(assets,"standard_fonts")+sep,
    cMapUrl:join(assets,"cmaps")+sep,cMapPacked:true,useWasm:false,data:new Uint8Array(bytes),disableFontFace:true,useSystemFonts:false,
    stopAtErrors:true,disableAutoFetch:true,disableStream:true,useWorkerFetch:false,isImageDecoderSupported:false,
    isOffscreenCanvasSupported:false,maxImageSize:24_000_000,canvasMaxAreaInBytes:96_000_000,enableXfa:false});
  try{
    const pdf=await loading.promise;
    signal.throwIfAborted();
    if(pdf.numPages<1||pdf.numPages>MAX_OCR_PDF_PAGES)
      throw Error("扫描 PDF 识字最多支持 12 页，请先在本机拆分。");
    return await visit(pdf,AnnotationMode.DISABLE);
  }finally{await loading.destroy();}
}

async function rasterPage(pdf:PDFDocumentProxy,page:PDFPageProxy,annotationMode:number,signal:AbortSignal):Promise<Buffer>{
  signal.throwIfAborted();
  const base=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:boundedPageScale(base.width,base.height)});
  const width=Math.ceil(viewport.width),height=Math.ceil(viewport.height);
  if(width>maxDimension||height>maxDimension||width*height>maxRasterPixels)
    throw Error("PDF 栅格页超过像素限制。");
  const factory=pdf.canvasFactory as RasterFactory;
  let raster:Raster;
  try{raster=factory.create(width,height);}
  catch{throw Error("当前安装版缺少本机 PDF 页面渲染组件。");}
  try{
    const job=page.render({canvas:null,canvasContext:raster.context,viewport,annotationMode,background:"#ffffff"});
    const abort=()=>job.cancel();
    signal.addEventListener("abort",abort,{once:true});
    try{await job.promise;}finally{signal.removeEventListener("abort",abort);}
    signal.throwIfAborted();
    return Buffer.from(raster.canvas.toBuffer("image/png"));
  }finally{factory.destroy(raster);}
}

export async function recognizeScannedPdf(path:string,config:OcrConfig,language:OcrLanguage,cancel:AbortSignal){
  const timeout=AbortSignal.timeout(240_000),signal=AbortSignal.any([cancel,timeout]);
  signal.throwIfAborted();
  const {bytes,...source}=await readOcrPdf(path);
  try{
    const pages=await withPdf(bytes,signal,(pdf,annotationMode)=>withOcrEngine(config,language,signal,async recognize=>{
      const outputs:string[]=[];
      let total=0;
      for(let number=1;number<=pdf.numPages;number++){
        signal.throwIfAborted();
        const page=await pdf.getPage(number);
        try{
          const selectable=await readPdfPageText(page);
          const text=selectable||await recognize(await rasterPage(pdf,page,annotationMode,signal),"png",true);
          total+=Buffer.byteLength(text,"utf8");
          if(total>MAX_EXTRACTED_BYTES)throw Error("PDF 提取正文超过 2 MiB；未导入。");
          outputs.push(text);
        }catch(error){
          if(signal.aborted)throw error;
          throw Error("PDF 第 "+number+" 页："+(error instanceof Error&&!/[\\/]/u.test(error.message)
            ?error.message:"无法安全读取或识别。"));
        }finally{page.cleanup();}
      }
      if(!outputs.some(text=>text.trim()))throw Error("PDF 没有可索引的文字；未导入。");
      return outputs;
    }));
    return {...source,pages};
  }catch(error){
    if(timeout.aborted&&!cancel.aborted)throw Error("扫描 PDF 识字超时，旧资料未修改。请拆分后重试。");
    throw error;
  }
}

export async function previewOcrPdfPage(bytes:Buffer,pageNumber:number,signal:AbortSignal):Promise<Buffer>{
  return withPdf(bytes,signal,async(pdf,annotationMode)=>{
    if(!Number.isSafeInteger(pageNumber)||pageNumber<1||pageNumber>pdf.numPages)
      throw Error("原 PDF 中没有该页。");
    const page=await pdf.getPage(pageNumber);
    try{return await rasterPage(pdf,page,annotationMode,signal);}
    finally{page.cleanup();}
  });
}
