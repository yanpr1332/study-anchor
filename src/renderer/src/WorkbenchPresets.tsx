import {useEffect,useRef} from "react";
import {
  WORKBENCH_PRESET_IDS,presetLayout,visibleWorkbenchWidgets,
  type WorkbenchLayout,type WorkbenchPreset,type WorkbenchWidget,
} from "./workbench-layout";

export const WORKBENCH_PRESET_LABELS:Record<WorkbenchPreset,string>={
  balanced:"均衡",study:"学习",collaboration:"工作",minimal:"简洁",
};
export default function WorkbenchPresets({
  current,preview,labelFor,onPreview,onApply,onCancel,
}:{
  current:WorkbenchLayout["preset"];
  preview:WorkbenchPreset|null;
  labelFor:(widget:WorkbenchWidget)=>string;
  onPreview:(preset:WorkbenchPreset)=>void;
  onApply:()=>void;
  onCancel:()=>void;
}){
  const previewTitle=useRef<HTMLHeadingElement>(null);
  const options=useRef<Partial<Record<WorkbenchPreset,HTMLButtonElement>>>({});
  const lastPreview=useRef<WorkbenchPreset|null>(null);
  useEffect(()=>{
    if(preview!==null)previewTitle.current?.focus();
    else if(lastPreview.current!==null)options.current[lastPreview.current]?.focus();
    lastPreview.current=preview;
  },[preview]);
  const visible=preview===null?[]:visibleWorkbenchWidgets(presetLayout(preview));
  return <div className="wb-preset-picker">
    <p>当前布局：<strong>{current==="custom"?"自定义":WORKBENCH_PRESET_LABELS[current]}</strong>。先预览，再应用。</p>
    <div className="wb-presets" role="group" aria-label="工作台布局预设">
      {WORKBENCH_PRESET_IDS.map(preset=><button key={preset} type="button"
        ref={button=>{if(button)options.current[preset]=button;else delete options.current[preset];}}
        className={current===preset?"chip selected":"chip"}
        aria-pressed={current===preset}
        onClick={()=>onPreview(preset)}>{WORKBENCH_PRESET_LABELS[preset]}</button>)}
    </div>
    {preview!==null&&<div className="wb-preset-preview">
      <h3 ref={previewTitle} tabIndex={-1}>预览：{WORKBENCH_PRESET_LABELS[preview]}布局</h3>
      <p>按以下顺序显示 {visible.length} 个组件。应用后将替换当前卡片顺序、显隐和尺寸，不会更改模块里的数据。</p>
      <ol aria-label="预设组件显示顺序">{visible.map(key=><li key={key}>{labelFor(key)}</li>)}</ol>
      <div className="button-row">
        <button type="button" className="primary-button" onClick={onApply}>应用此布局</button>
        <button type="button" className="secondary-button" onClick={onCancel}>取消预览</button>
      </div>
    </div>}
  </div>;
}
