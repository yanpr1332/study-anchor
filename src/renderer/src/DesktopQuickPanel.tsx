import {useEffect,useRef,useState} from "react";
import {DESKTOP_TRAY_PREF,type DesktopTrayCommand,type DesktopTrayStatus,type TrayAvailability}
  from "../../shared/desktop-tray-model";
import "./DesktopQuickPanel.css";

const unavailable:DesktopTrayStatus={enabled:false,tray:"off",shortcut:"off"};
const labels:Record<TrayAvailability,string>={
  off:"未开启",active:"已就绪",unavailable:"当前不可用，可能受系统限制或入口被占用",unsupported:"此平台不支持",
};

function readChoice():boolean {
  try{return window.localStorage.getItem(DESKTOP_TRAY_PREF)==="enabled";}catch{return false;}
}
function saveChoice(enabled:boolean):void {
  try{window.localStorage.setItem(DESKTOP_TRAY_PREF,enabled?"enabled":"disabled");}catch{/* window remains usable */}
}

export default function DesktopQuickPanel({enabled,open,pendingToday,onClose,onCommand}:{
  enabled:boolean;open:boolean;pendingToday:number;onClose:()=>void;onCommand:(command:DesktopTrayCommand)=>void;
}){
  const modal=useRef<HTMLDialogElement>(null);
  const busyRef=useRef(false);
  const [status,setStatus]=useState<DesktopTrayStatus>(unavailable);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");

  useEffect(()=>{
    if(!enabled)return;
    let alive=true;
    setLoading(true);busyRef.current=true;
    const tray=window.desktop.tray;
    void (readChoice()?tray.setEnabled(true):tray.status())
      .then(value=>{if(alive){setStatus(value);setError("");}})
      .catch(()=>{if(alive)setError("系统快捷入口不可用；应用内快捷面板仍可操作。");})
      .finally(()=>{if(alive){setLoading(false);busyRef.current=false;}});
    return ()=>{alive=false;busyRef.current=false;};
  },[enabled]);
  useEffect(()=>{
    if(!open)return;
    const dialog=modal.current;
    if(dialog&&!dialog.open)dialog.showModal();
    return ()=>{if(dialog?.open)dialog.close();};
  },[open]);

  async function toggle(next:boolean){
    if(!enabled||busyRef.current)return;
    setError("");setLoading(true);busyRef.current=true;
    try{
      const value=await window.desktop.tray.setEnabled(next);
      setStatus(value);saveChoice(value.enabled);
    }catch{setError("无法更改系统入口，仍可使用应用内快捷面板。");}
    finally{setLoading(false);busyRef.current=false;}
  }
  function close(){modal.current?.close();onClose();}
  function choose(command:DesktopTrayCommand){close();onCommand(command);}
  if(!open)return null;

  return <dialog className="desktop-quick-panel" ref={modal} aria-labelledby="desktop-quick-heading"
    onCancel={event=>{event.preventDefault();close();}}>
    <header><h2 id="desktop-quick-heading">桌面快捷面板</h2>
      <button type="button" className="small-button" onClick={close}>关闭</button>
    </header>
    <p>今天还有 <strong>{pendingToday}</strong> 项未完成的本机个人任务。</p>
    <div className="button-row desktop-quick-actions">
      <button type="button" className="primary-button" disabled={!enabled} onClick={()=>choose("capture")}>快速新建</button>
      <button type="button" className="secondary-button" disabled={!enabled} onClick={()=>choose("search")}>全局搜索</button>
      <button type="button" className="secondary-button" disabled={!enabled} onClick={()=>choose("notifications")}>通知中心</button>
      <button type="button" className="secondary-button" onClick={()=>choose("overview")}>工作台</button>
    </div>
    <section aria-label="系统快捷入口设置">
      <h3>系统快捷入口（自愿开启）</h3>
      <label><input type="checkbox" checked={status.enabled}
        disabled={!enabled||loading||status.tray==="unsupported"}
        onChange={event=>void toggle(event.target.checked)}/>启用 Windows 托盘／macOS 菜单栏和全局快捷键</label>
      <p role="status">图标：{labels[status.tray]} · 全局快捷键：{labels[status.shortcut]}</p>
      <p>Windows：Ctrl+Alt+Shift+K · macOS：⌘+Option+Shift+K。</p>
      {status.enabled&&(status.shortcut==="unavailable"||status.tray==="unavailable")&&
        <button type="button" className="small-button" disabled={loading} onClick={()=>void toggle(true)}>重试系统入口</button>}
      {error&&<p role="alert">{error}</p>}
      <p>只在 Study Anchor 运行时可用，不会开机启动，不改变关闭窗口行为。不支持或受限制时，仍可从侧栏打开此面板。</p>
    </section>
  </dialog>;
}
