import {afterEach,describe,expect,it,vi} from "vitest";
import {renderToStaticMarkup} from "react-dom/server";
import App from "./App";
import NotificationCenter,{DesktopReminderSettings,NoticeGroups} from "./NotificationCenter";
import {NOTICE_PREF_KEY,type NoticeFeed} from "../../shared/notification-center-model";

const seen="a".repeat(32),unseen="b".repeat(32);
const feed:NoticeFeed={capped:true,unavailable:["mail"],items:[
  {id:seen,kind:"deadline",title:"已读任务样本",detail:"今日",target:{kind:"page",page:"team"}},
  {id:unseen,kind:"team",title:"<svg onload=alert(1)>",detail:"合成数据",target:{kind:"page",page:"team"}},
]};
afterEach(()=>vi.unstubAllGlobals());
describe("local notification center surface",()=>{
  it("is mounted in the application shell and keeps other top actions",()=>{
    vi.stubGlobal("window",{localStorage:{getItem:()=>null}});
    const html=renderToStaticMarkup(<App/>);
    for(const text of ["全局搜索","快速新建","通知"])expect(html).toContain(text);
  });
  it("quiet mode in the actual modal leaves the list accessible and identifies read controls",()=>{
    vi.stubGlobal("window",{localStorage:{getItem:(k:string)=>k===NOTICE_PREF_KEY?'{"quiet":true}':null}});
    const html=renderToStaticMarkup(<NotificationCenter enabled isOpen refreshSignal={0}
      onOpenChange={()=>{}} onNavigate={()=>{}}/>);
    expect(html).toContain('aria-labelledby="notice-heading"');
    expect(html).toContain("免打扰（暂停系统提醒并隐藏未读角标）");
    expect(html).toContain("全部标为已读");
    expect(html).toContain("不会把邮件标为已读");
  });
  it("filters read rows, shows unavailable sources and escapes untrusted titles",()=>{
    const html=renderToStaticMarkup(<NoticeGroups feed={feed} prefs={{quiet:false,read:[seen]}}
      unreadOnly busy={false} onRead={()=>{}} onOpen={()=>{}}/>);
    expect(html).not.toContain("已读任务样本");
    expect(html).toContain("&lt;svg onload=alert(1)&gt;");
    expect(html).not.toContain("<svg");
    expect(html).toContain("暂时无法读取：近期邮件");
    expect(html).toContain("查看来源");
  });
  it("renders actual OS delivery states without implying that permission was granted",()=>{
    for(const [phase,message] of [
      ["ready","系统通知权限尚未确认"],
      ["muted","当前免打扰，不发送弹窗"],
      ["failed","投递失败"],
      ["unsupported","当前环境不支持"],
      ["unconfirmed","系统未确认"],
    ] as const){
      const html=renderToStaticMarkup(<DesktopReminderSettings busy={false}
        status={{phase,enabled:phase!=="unsupported"}} onChange={()=>{}}/>);
      expect(html).toContain(message);
      expect(html).toContain("仍可在应用内查看提醒");
      expect(html.includes("disabled")).toBe(phase==="unsupported");
    }
  });
});


it("labels personal-system consent separately from fixed-event system consent",()=>{
  const html=renderToStaticMarkup(<DesktopReminderSettings source="个人任务" busy={false}
    status={{enabled:false,phase:"off"}} onChange={()=>{}}/>);
  expect(html).toContain("本次运行启用个人任务系统提醒");
  expect(html).not.toContain("固定事项");
  expect(html).not.toContain('checked=""');
});
