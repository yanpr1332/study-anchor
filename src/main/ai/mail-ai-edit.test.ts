import {describe,expect,it,vi} from "vitest";
import {MailAIEdit} from "./mail-ai-edit";

const id="07dd8395-fdb5-43b8-8b0c-ce4715cf98d0";
const issueTime=new Date("2026-12-05T01:00:00Z");
const request={mode:"to-en",excerpt:"请确认下周的组会时间。",allowSendOnce:true};
const fixture=()=>{
  let currentAccount:string|null="a@example.edu",clock=issueTime.getTime();
  const result={text:'{"body":"Please confirm the time for next week’s group meeting."}',
    model:"model",usage:{inputTokens:10,outputTokens:10},createdAt:issueTime.toISOString()};
  const ask=vi.fn(()=>result);
  const prepare=vi.fn((prompt:string)=>({approvalId:id,prompt,provider:"openai" as const,
    endpointLabel:"api.example.edu",model:"model",expiresAt:new Date(clock+60000).toISOString(),maxOutputTokens:512}));
  const confirm=vi.fn(async(_id:string,_now:Date,verify?:()=>void)=>{
    verify?.();
    return ask();
  });
  const cancelScope=vi.fn();
  const edit=new MailAIEdit({prepare,confirm,cancelScope},()=>currentAccount,()=>new Date(clock));
  return {prepare,confirm,cancelScope,ask,edit,result,changeAccount:(value:string|null)=>{currentAccount=value;},
    advance:(millis:number)=>{clock+=millis;}};
};
describe("explicit draft excerpt assistance",()=>{
  it("sends only the chosen excerpt after a one-shot native confirmation",async()=>{
    const f=fixture();
    const p=f.edit.prepare(5,request);
    expect(p.prompt).toContain(request.excerpt);
    expect(p.prompt).toContain("翻译成英语");
    expect(p.prompt).not.toContain("a@example.edu");
    expect(f.confirm).not.toHaveBeenCalled();
    const yes=vi.fn(async()=>true);
    await expect(f.edit.confirm(6,id,yes)).rejects.toThrow("窗口");
    expect(yes).not.toHaveBeenCalled();
    await expect(f.edit.confirm(5,id,yes)).resolves.toMatchObject({body:"Please confirm the time for next week’s group meeting."});
    expect(yes).toHaveBeenCalledWith(expect.objectContaining({prompt:p.prompt}));
    expect(f.confirm).toHaveBeenCalledWith(id,expect.any(Date),expect.any(Function),"mail-compose");
    expect(f.ask).toHaveBeenCalledTimes(1);
    await expect(f.edit.confirm(5,id,yes)).rejects.toThrow("取消");
  });
  it("cannot send after cancellation, expiry or an account change",async()=>{
    const f=fixture();
    f.edit.prepare(1,request);
    await expect(f.edit.confirm(1,id,async()=>false)).resolves.toBeNull();
    f.edit.prepare(1,request);
    await expect(f.edit.confirm(1,id,async()=>{f.changeAccount(null);return true;})).rejects.toThrow("取消");
    f.changeAccount("a@example.edu");
    f.edit.prepare(1,request);
    f.advance(60_001);
    await expect(f.edit.confirm(1,id,async()=>true)).rejects.toThrow("过期");
    expect(f.ask).not.toHaveBeenCalled();
  });
  it("rechecks scope after asynchronous provider setup and before a paid request",async()=>{
    const f=fixture();
    f.edit.prepare(2,request);
    f.confirm.mockImplementationOnce(async(_id,_now,verify)=>{
      f.edit.cancel(2);
      verify?.();
      return f.ask();
    });
    await expect(f.edit.confirm(2,id,async()=>true)).rejects.toThrow("取消");
    expect(f.ask).not.toHaveBeenCalled();
  });
  it("rejects extra metadata, invalid text, and unsafe output instead of editing",async()=>{
    const f=fixture();
    for(const invalid of [{...request,recipient:"a@example.edu"},{...request,mode:"send"},{...request,allowSendOnce:false},
      {...request,excerpt:"A".repeat(1001)},{...request,excerpt:"\u202Eunsafe"},{...request,excerpt:"\uD83D"}])
      expect(()=>f.edit.prepare(1,invalid)).toThrow("有效");
    expect(f.prepare).not.toHaveBeenCalled();
    for(const bad of [{body:"<b>HTML</b>"},{body:"Text",to:"other@example.edu"},{body:"   To: other@example.edu"},
      {body:"See https://example.edu"},{body:""},{body:"\uD83D"}]){
      f.edit.prepare(1,request);
      f.ask.mockReturnValueOnce({...f.result,text:JSON.stringify(bad)});
      await expect(f.edit.confirm(1,id,async()=>true)).rejects.toThrow("安全的纯文本建议");
    }
  });
});
