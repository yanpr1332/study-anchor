import {useEffect,useRef,useState,type DragEvent} from "react";
import type {DropSide,WorkbenchWidget} from "./workbench-layout";

/** Scope drag actions to this workbench instance, never dragged text or files. */
export function useWorkbenchDrag(enabled:boolean,
  onReorder:(source:WorkbenchWidget,target:WorkbenchWidget,side:DropSide)=>void){
  const source=useRef<WorkbenchWidget|null>(null);
  const [dragging,setDragging]=useState<WorkbenchWidget|null>(null);
  const [drop,setDrop]=useState<{key:WorkbenchWidget;side:DropSide;zone:string}|null>(null);
  function clear(){
    source.current=null;
    setDragging(null);setDrop(null);
  }
  useEffect(()=>{if(!enabled)clear();},[enabled]);
  function handle(key:WorkbenchWidget){
    return {
      draggable:enabled,
      onDragStart:(event:DragEvent<HTMLElement>)=>{
        if(!enabled){event.preventDefault();return;}
        try{
          event.dataTransfer.effectAllowed="move";
          // Native drag implementations expect some data, but nothing reads it.
          event.dataTransfer.setData("application/x-study-anchor-widget","move");
        }catch{event.preventDefault();return;}
        source.current=key;setDragging(key);setDrop(null);
      },
      onDragEnd:clear,
    };
  }
  function dropSide(event:DragEvent<HTMLElement>):DropSide{
    const rect=event.currentTarget.getBoundingClientRect();
    return event.clientY<rect.top+rect.height/2?"before":"after";
  }
  function target(key:WorkbenchWidget,zone:string){
    const valid=()=>enabled&&source.current!==null&&source.current!==key;
    return {
      "data-wb-drop":drop?.zone===zone&&drop.key===key?drop.side:undefined,
      "data-wb-dragging":dragging===key||undefined,
      onDragOver:(event:DragEvent<HTMLElement>)=>{
        if(!valid())return;
        event.preventDefault();event.dataTransfer.dropEffect="move";
        const side=dropSide(event);
        setDrop(current=>current?.zone===zone&&current.key===key&&current.side===side
          ?current:{key,side,zone});
      },
      onDragLeave:(event:DragEvent<HTMLElement>)=>{
        if(event.relatedTarget instanceof Node&&event.currentTarget.contains(event.relatedTarget))return;
        setDrop(current=>current?.zone===zone&&current.key===key?null:current);
      },
      onDrop:(event:DragEvent<HTMLElement>)=>{
        if(!valid())return;
        event.preventDefault();
        const moving=source.current!,side=dropSide(event);
        clear();onReorder(moving,key,side);
      },
    };
  }
  return {handle,target,clear};
}
