import {useState} from "react";
import {ASR_LANGUAGES,type AsrLanguage} from "../../shared/local-transcription-model";

const labels:Record<AsrLanguage,string>={auto:"自动检测",zh:"普通话",en:"英语"};

export default function LocalTranscription({disabled,perform,onSaved}:{
  disabled:boolean;perform:(work:()=>Promise<void>)=>Promise<void>;onSaved:()=>void;
}){
  const [language,setLanguage]=useState<AsrLanguage>("auto");
  const [running,setRunning]=useState(false);
  const [cancelRequested,setCancelRequested]=useState(false);
  function start(){
    if(disabled||running)return;
    void perform(async()=>{
      setRunning(true);setCancelRequested(false);
      try{if(await window.desktop.knowledge.transcribeRecording(language)==="saved")onSaved();}
      finally{setRunning(false);setCancelRequested(false);}
    });
  }
  return <details className="panel kb-source-lifecycle">
    <summary>用本机录音生成转写草稿</summary>
    <div className="kb-card-form">
      <p className="privacy-note">仅处理你有权使用的录音。需要先配置可信的本机 whisper.cpp 引擎与模型，
        不会自动下载或上传。支持不超过 10 分钟的 16 位 PCM WAV（单双声道，16/22.05/24/32/44.1/48 kHz）；
        可选配置可信本机 FFmpeg 后还可选择 MP3、M4A 或 MP4（只读取第一条音轨）。识别结果需人工核对，以独立 SRT 草稿保存。</p>
      <label>录音语种<select disabled={disabled||running} value={language} onChange={event=>{
        const value=ASR_LANGUAGES.find(option=>option===event.target.value);
        if(value)setLanguage(value);
      }}>{ASR_LANGUAGES.map(option=><option key={option} value={option}>{labels[option]}</option>)}</select></label>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={disabled||running} onClick={start}>
          选择录音并离线转写
        </button>
        {running&&<button type="button" className="secondary-button" disabled={cancelRequested}
          onClick={()=>{setCancelRequested(true);void window.desktop.knowledge.cancelTranscription()
            .then(confirmed=>{if(!confirmed)setCancelRequested(false);})
            .catch(()=>setCancelRequested(false));}}>取消转写</button>}
      </div>
      {running&&<p role="status">{cancelRequested?"正在取消；如果有文件对话框，请关闭它。":"正在处理。转写完成后会打开保存对话框。"}</p>}
    </div>
  </details>;
}
