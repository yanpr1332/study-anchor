import {useState} from "react";
import type {KnowledgeDocument} from "../../shared/knowledge-model";
import {OCR_LANGUAGES,type OcrLanguage} from "../../shared/local-ocr-model";

const labels:Record<OcrLanguage,string>={eng:"英语",chi_sim:"简体中文","chi_sim+eng":"简体中文与英语"};

export default function LocalOcr({disabled,perform,onImported}:{
  disabled:boolean;perform:(work:()=>Promise<void>)=>Promise<void>;
  onImported:(result:{document:KnowledgeDocument;changed:boolean})=>Promise<void>;
}){
  const [language,setLanguage]=useState<OcrLanguage>("chi_sim+eng");
  const [kind,setKind]=useState<"image"|"pdf">("image");
  const [running,setRunning]=useState(false);
  const [cancelRequested,setCancelRequested]=useState(false);
  return <details className="panel kb-source-lifecycle">
    <summary>离线识别图片或扫描 PDF</summary>
    <div className="kb-card-form">
      <p className="privacy-note">需要先配置可信的 Tesseract 5 和相应语言文件。
        每次选择一张 PNG/JPEG（8 MiB）或一份扫描 PDF（12 MiB、12 页）。已有文字的 PDF 页保留原文字，只有无文字的页才识字。</p>
      <label>扫描件类型<select disabled={disabled||running} value={kind}
        onChange={event=>setKind(event.target.value==="pdf"?"pdf":"image")}>
        <option value="image">图片：PNG 或 JPEG</option><option value="pdf">扫描 PDF</option>
      </select></label>
      <label>识别语种<select disabled={disabled||running} value={language} onChange={event=>{
        const value=OCR_LANGUAGES.find(option=>option===event.target.value);
        if(value)setLanguage(value);
      }}>{OCR_LANGUAGES.map(option=><option key={option} value={option}>{labels[option]}</option>)}</select></label>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={disabled||running}
          onClick={()=>void perform(async()=>{
            setRunning(true);setCancelRequested(false);
            try{const result=await window.desktop.knowledge.ocrImage(language,kind);if(result)await onImported(result);}
            finally{setRunning(false);setCancelRequested(false);}
          })}>{kind==="pdf"?"选择 PDF 并识别入库":"选择图片并识别入库"}</button>
        {running&&<button type="button" className="secondary-button" disabled={cancelRequested}
          onClick={()=>{setCancelRequested(true);void window.desktop.knowledge.cancelOcr()
            .then(confirmed=>{if(!confirmed)setCancelRequested(false);})
            .catch(()=>setCancelRequested(false));}}>取消识别</button>}
      </div>
      {running&&<p role="status">{cancelRequested?"正在取消；如果有文件对话框，请关闭它。":"正在本机识别扫描件中的文字。"}</p>}
    </div>
  </details>;
}

export function OcrOriginalPreview({id,pageNumber,disabled,perform}:{
  id:string;pageNumber?:number;disabled:boolean;perform:(work:()=>Promise<void>)=>Promise<void>;
}){
  const [image,setImage]=useState<string|null>(null);
  const [failed,setFailed]=useState(false);
  return <section className="kb-card-form" aria-label="识字原图">
    <p className="privacy-note">识字结果可能有误。重新选择同一份原件可在这里核对，不复制原件到知识库。</p>
    {image?<><img className="kb-local-media kb-ocr-image" src={image} alt={pageNumber?"原 PDF 第 "+pageNumber+" 页":"与当前文字快照匹配的原始图片"}
      onError={()=>{setImage(null);setFailed(true);}}/>
      <button type="button" className="small-button" onClick={()=>setImage(null)}>关闭原件预览</button></>:
      <button type="button" className="small-button" disabled={disabled} onClick={()=>void perform(async()=>{
        setFailed(false);
        const selected=await window.desktop.knowledge.previewOcrImage(pageNumber?{id,pageNumber}:id);
        if(selected)setImage(selected);
      })}>{pageNumber?"选择原 PDF 并核对第 "+pageNumber+" 页":"选择并核对原图"}</button>}
    {failed&&<p role="alert">无法解码原图。</p>}
  </section>;
}
