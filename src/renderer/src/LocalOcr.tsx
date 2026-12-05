import {useState} from "react";
import type {KnowledgeDocument} from "../../shared/knowledge-model";
import {OCR_LANGUAGES,type OcrLanguage} from "../../shared/local-ocr-model";

const labels:Record<OcrLanguage,string>={eng:"英语",chi_sim:"简体中文","chi_sim+eng":"简体中文与英语"};

export default function LocalOcr({disabled,perform,onImported}:{
  disabled:boolean;perform:(work:()=>Promise<void>)=>Promise<void>;
  onImported:(result:{document:KnowledgeDocument;changed:boolean})=>Promise<void>;
}){
  const [language,setLanguage]=useState<OcrLanguage>("chi_sim+eng");
  const [running,setRunning]=useState(false);
  const [cancelRequested,setCancelRequested]=useState(false);
  return <details className="panel kb-source-lifecycle">
    <summary>离线识别图片中的文字</summary>
    <div className="kb-card-form">
      <p className="privacy-note">需要先配置可信的 Tesseract 5 和相应语言文件。
        每次选择一张 PNG 或 JPEG，最多 8 MiB 和 2400 万像素。识字结果仅写入本机知识库，原图不改动、不上传。</p>
      <label>识别语种<select disabled={disabled||running} value={language} onChange={event=>{
        const value=OCR_LANGUAGES.find(option=>option===event.target.value);
        if(value)setLanguage(value);
      }}>{OCR_LANGUAGES.map(option=><option key={option} value={option}>{labels[option]}</option>)}</select></label>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={disabled||running}
          onClick={()=>void perform(async()=>{
            setRunning(true);setCancelRequested(false);
            try{const result=await window.desktop.knowledge.ocrImage(language);if(result)await onImported(result);}
            finally{setRunning(false);setCancelRequested(false);}
          })}>选择图片并识别入库</button>
        {running&&<button type="button" className="secondary-button" disabled={cancelRequested}
          onClick={()=>{setCancelRequested(true);void window.desktop.knowledge.cancelOcr()
            .then(confirmed=>{if(!confirmed)setCancelRequested(false);})
            .catch(()=>setCancelRequested(false));}}>取消识别</button>}
      </div>
      {running&&<p role="status">{cancelRequested?"正在取消；如果有文件对话框，请关闭它。":"正在本机识别图片中的文字。"}</p>}
    </div>
  </details>;
}

export function OcrOriginalPreview({id,disabled,perform}:{
  id:string;disabled:boolean;perform:(work:()=>Promise<void>)=>Promise<void>;
}){
  const [image,setImage]=useState<string|null>(null);
  const [failed,setFailed]=useState(false);
  return <section className="kb-card-form" aria-label="识字原图">
    <p className="privacy-note">识字结果可能有误。重新选择同一张图片可核对原图，不复制原图到知识库。</p>
    {image?<><img className="kb-local-media kb-ocr-image" src={image} alt="与当前文字快照匹配的原始图片"
      onError={()=>{setImage(null);setFailed(true);}}/>
      <button type="button" className="small-button" onClick={()=>setImage(null)}>关闭原图</button></>:
      <button type="button" className="small-button" disabled={disabled} onClick={()=>void perform(async()=>{
        setFailed(false);
        const selected=await window.desktop.knowledge.previewOcrImage(id);
        if(selected)setImage(selected);
      })}>选择并核对原图</button>}
    {failed&&<p role="alert">无法解码原图。</p>}
  </section>;
}
