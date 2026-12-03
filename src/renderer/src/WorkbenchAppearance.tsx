import {useEffect,useRef,useState,type ChangeEvent} from "react";
import {
  BACKGROUND_KINDS,DEFAULT_APPEARANCE,MAX_BACKGROUND_BLUR,PALETTES,
  backgroundPaint,readBackgroundImage,type WorkbenchAppearance as Appearance,
} from "./workbench-appearance";
import "./workbench-appearance.css";

const paletteLabels={sage:"鼠尾草绿",ocean:"海湾蓝",violet:"暮紫",terracotta:"陶土红"};
const kindLabels={none:"默认背景",solid:"纯色",gradient:"渐变",image:"本地图片"};

export function WorkbenchBackdrop({appearance}:{appearance:Appearance}){
  const paint=backgroundPaint(appearance);
  return paint&&appearance.opacity>0?<div className="workbench-backdrop" aria-hidden="true">
    <div style={{background:paint,opacity:appearance.opacity/100,filter:`blur(${appearance.blur}px)`}}/>
  </div>:null;
}

export default function WorkbenchAppearance({
  appearance,onChange,onClose,storageWarning,
}:{
  appearance:Appearance;
  onChange:(patch:Partial<Appearance>)=>void;
  onClose:()=>void;
  storageWarning:string;
}){
  const panel=useRef<HTMLElement>(null);
  const selection=useRef(0);
  useEffect(()=>{
    panel.current?.focus();
    return ()=>{selection.current++;};
  },[]);
  const [reading,setReading]=useState(false);
  const [status,setStatus]=useState("");
  const cancelRead=()=>{
    selection.current++;
    setReading(false);
    setStatus("");
  };
  async function importImage(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value="";
    if(!file)return;
    const request=++selection.current;
    setReading(true);
    setStatus("正在读取本地图片…");
    try{
      const image=await readBackgroundImage(file);
      if(request!==selection.current)return;
      onChange({kind:"image",image});
      setStatus("已应用本地图片。");
    }catch(error){
      if(request===selection.current)setStatus(error instanceof Error?error.message:"无法使用这张图片。");
    }finally{
      if(request===selection.current)setReading(false);
    }
  }
  return <section className="panel wb-appearance" id="wb-appearance" ref={panel} tabIndex={-1} aria-labelledby="wb-appearance-title">
    <div className="wb-appearance-heading">
      <div><h2 id="wb-appearance-title">工作台外观</h2>
        <p>主题和配色应用到整个软件，背景只显示在工作台。图片保存在本机，不会上传。</p></div>
      <button type="button" className="secondary-button" onClick={()=>{cancelRead();onClose();}}>完成</button>
    </div>
    <div className="wb-appearance-controls">
      <label>配色<select value={appearance.palette} onChange={event=>{
        const palette=PALETTES.find(option=>option===event.target.value);
        if(palette)onChange({palette});
      }}>{PALETTES.map(option=><option key={option} value={option}>{paletteLabels[option]}</option>)}</select></label>
      <label>背景类型<select value={appearance.kind} onChange={event=>{
        const kind=BACKGROUND_KINDS.find(option=>option===event.target.value);
        cancelRead();
        if(kind&&kind!=="image")onChange({kind});
        else if(kind==="image"&&appearance.image)onChange({kind});
      }}>{BACKGROUND_KINDS.map(option=><option key={option} value={option}
        disabled={option==="image"&&!appearance.image}>{kindLabels[option]}</option>)}</select></label>
      {(appearance.kind==="solid"||appearance.kind==="gradient")&&<label>
        {appearance.kind==="gradient"?"渐变起点":"背景颜色"}
        <input type="color" value={appearance.from} onChange={event=>onChange({from:event.target.value})}/>
      </label>}
      {appearance.kind==="gradient"&&<label>渐变终点
        <input type="color" value={appearance.to} onChange={event=>onChange({to:event.target.value})}/>
      </label>}
      {appearance.kind!=="none"&&<label>背景不透明度：{appearance.opacity}%
        <input type="range" min={0} max={100} value={appearance.opacity}
          onChange={event=>onChange({opacity:event.target.valueAsNumber})}/>
      </label>}
      {(appearance.kind==="gradient"||appearance.kind==="image")&&<label>背景模糊：{appearance.blur} px
        <input type="range" min={0} max={MAX_BACKGROUND_BLUR} value={appearance.blur}
          onChange={event=>onChange({blur:event.target.valueAsNumber})}/>
      </label>}
    </div>
    <div className="wb-appearance-file">
      <label>选择本地图片
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={reading}
          aria-describedby="wb-background-file-hint" onChange={event=>{void importImage(event);}}/>
      </label>
      <small id="wb-background-file-hint">PNG / JPEG / WebP，最多 2 MiB，宽高各不超过 4096 像素。</small>
    </div>
    <div className="button-row">
      {appearance.image&&<button type="button" className="secondary-button" onClick={()=>{
        cancelRead();
        onChange({image:null,...(appearance.kind==="image"?{kind:"none"}:{})});
      }}>移除已保存图片</button>}
      <button type="button" className="text-button" onClick={()=>{cancelRead();onChange(DEFAULT_APPEARANCE);}}>恢复默认配色与背景</button>
    </div>
    {status&&<p role="status">{status}</p>}
    {storageWarning&&<p role="status">{storageWarning}</p>}
  </section>;
}
