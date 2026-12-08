import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach,describe,expect,it,vi} from "vitest";
import {KnowledgeStore} from "../knowledge-store";
import {LocalStore} from "../local-store";
import {NotionImportService,NotionVault,notionLocalId,notionResourceId,notionTaskScope} from "./notion-import";

const note="11111111-1111-4111-8111-111111111111";
const source="22222222-2222-4222-8222-222222222222";
const row="33333333-3333-4333-8333-333333333333";
const row2="44444444-4444-4444-8444-444444444444";
const token="ntn_fixture123456789";
const rich=(plain_text:string)=>[{type:"text",plain_text,href:"https://example.invalid/not-read"}];
const page=(id:string=note)=>({object:"page",id,properties:{Name:{type:"title",title:rich("Library note")}}});
const schema={object:"data_source",id:source,title:rich("Synthetic tasks"),
  properties:{Name:{id:"title",type:"title"},Notes:{id:"desc%",type:"rich_text"},Due:{id:"date",type:"date"},Private:{id:"p",type:"people"}}};
const makeRow=(id=row,title="Study title",start="2026-12-21T15:30:00+08:00")=>({
  object:"page",id,parent:{type:"data_source_id",data_source_id:source},properties:{
    arbitraryTitle:{id:"title",type:"title",title:rich(title)},
    arbitraryText:{id:"desc%",type:"rich_text",rich_text:rich("Preview body")},
    arbitraryDate:{id:"date",type:"date",date:{start}},
  },
});
const mockCrypto={isAsyncEncryptionAvailable:async()=>true,
  encryptStringAsync:async(s:string)=>Buffer.from(Array.from(Buffer.from(s),b=>b^0x87)),
  decryptStringAsync:async(b:Buffer)=>({result:Buffer.from(Array.from(b,v=>v^0x87)).toString(),shouldReEncrypt:false})};
const dirs:string[]=[];
afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
async function fixture(transport:typeof fetch,now?:()=>number){
  const dir=await mkdtemp(join(tmpdir(),"sa-notion-"));dirs.push(dir);
  const file=join(dir,"token.enc"),vault=new NotionVault(file,mockCrypto);
  const store=new NotionImportService(vault,transport,now);
  expect(await store.status()).toEqual({connected:false});
  await store.connect("window",token);
  const bytes=await readFile(file);
  expect(bytes.toString()).not.toContain(token);
  return {store,file};
}
const okList=(results:unknown[])=>Response.json({object:"list",has_more:false,results});
const bot=()=>Response.json({object:"user",type:"bot"});
const block=(text:string)=>({object:"block",type:"paragraph",paragraph:{rich_text:rich(text)},has_children:false});

describe("Notion explicit read-only import",()=>{
  it("uses only explicit UUID paths, previews inert top-level text and does not overwrite an edited note",async()=>{
    let content="A synthetic study note. <b>not HTML</b>";
    const transport:typeof fetch=vi.fn(async(input,init)=>{
      const u=new URL(String(input));
      expect(u.origin).toBe("https://api.notion.com");
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("Notion-Version")).toBe("2026-12-01");
      if(u.pathname==="/v1/users/me")return bot();
      if(u.pathname==="/v1/pages/"+note)return Response.json(page());
      if(u.pathname==="/v1/blocks/"+note+"/children")return okList([block(content),{type:"child_page",has_children:true}]);
      throw Error("unexpected path "+u.pathname);
    });
    const {store,file}=await fixture(transport);
    const noCalls=vi.mocked(transport).mock.calls.length;
    await expect(store.preview("window",{kind:"note",sourceId:"https://evil.invalid/"+note})).rejects.toThrow("ID");
    expect(vi.mocked(transport).mock.calls).toHaveLength(noCalls);
    expect(notionResourceId(note.replaceAll("-",""))).toBe(note);
    const kb=new KnowledgeStore(":memory:");
    try{
      const preview=await store.preview("window",{kind:"note",sourceId:note});
      expect(preview).toMatchObject({kind:"note",title:"Library note",text:content,skippedBlocks:1});
      const write:Parameters<NotionImportService["commit"]>[3]=(r,request)=>
        r.kind==="note"?kb.importNotionNote(notionLocalId("note",request.sourceId),r.title,r.text):{created:0,skipped:0};
      await expect(store.commit("different-window",preview.id,undefined,write)).rejects.toThrow("预览已失效");
      expect(kb.listDocuments()).toHaveLength(0);
      expect(await store.commit("window",preview.id,undefined,write)).toEqual({created:1,skipped:0});
      const saved=kb.listDocuments()[0];
      kb.editLocalNote({id:saved.id,expectedRevision:saved.revision,title:saved.title,text:"Independent edits"});
      content="New upstream title";
      const newer=await store.preview("window",{kind:"note",sourceId:note});
      expect(await store.commit("window",newer.id,undefined,write)).toEqual({created:0,skipped:1});
      expect(kb.getDocument(saved.id).text).toBe("Independent edits");
      expect(await store.disconnect()).toEqual({connected:false});
      await expect(readFile(file)).rejects.toMatchObject({code:"ENOENT"});
    }finally{kb.close();}
  });

  it("validates the chosen task columns by ID, paginates the selected data source and atomically adds only explicitly checked rows",async()=>{
    let outside=false;
    const transport:typeof fetch=vi.fn(async(input,init)=>{
      const u=new URL(String(input));
      if(u.pathname==="/v1/users/me")return bot();
      if(u.pathname==="/v1/data_sources/"+source)return Response.json(schema);
      expect(u.pathname).toBe("/v1/data_sources/"+source+"/query");
      expect(u.searchParams.getAll("filter_properties")).toEqual(["title","desc%","date"]);
      expect(init?.method).toBe("POST");
      const body=JSON.parse(String(init?.body));
      expect(body.page_size).toBe(25);
      if(!body.start_cursor)return Response.json({object:"list",has_more:true,next_cursor:"opaque-2",results:[makeRow()]});
      expect(body.start_cursor).toBe("opaque-2");
      const second=makeRow(row2,"Another task","2026-12-22");
      return okList([outside?{...second,parent:{type:"data_source_id",data_source_id:note}}:second]);
    });
    const {store}=await fixture(transport);
    expect(await store.listColumns("window",source)).toEqual([
      {id:"title",name:"Name",type:"title"},{id:"desc%",name:"Notes",type:"rich_text"},{id:"date",name:"Due",type:"date"},
    ]);
    await expect(store.preview("window",{kind:"tasks",sourceId:source,mapping:{title:"title",dueDate:"p"}})).rejects.toThrow("重新映射");
    const input={kind:"tasks",sourceId:source,mapping:{title:"title",description:"desc%",dueDate:"date"}};
    const preview=await store.preview("window",input);
    expect(preview).toMatchObject({kind:"tasks",rows:[{id:row,dueDate:"2026-12-21"},{id:row2,dueDate:"2026-12-22"}]});
    const local=new LocalStore(":memory:");
    try{
      const write:Parameters<NotionImportService["commit"]>[3]=(r,_q,ids)=>
        r.kind==="tasks"?local.importNotionTasks(r.rows.filter(x=>ids.includes(x.id)).map(({id,...draft})=>({id:notionLocalId("task",id),draft}))):{created:0,skipped:0};
      await expect(store.commit("window",preview.id,[note],write)).rejects.toThrow("已预览");
      expect(local.listTasks()).toEqual([]);
      expect(await store.commit("window",preview.id,[row2],write)).toEqual({created:1,skipped:0});
      expect(local.listTasks()).toMatchObject([{id:notionLocalId("task",row2),title:"Another task"}]);
      local.updateTask({id:notionLocalId("task",row2),title:"Preserve my edits"});
      const next=await store.preview("window",input);
      expect(await store.commit("window",next.id,[row2],write)).toEqual({created:0,skipped:1});
      expect(local.listTasks()[0].title).toBe("Preserve my edits");
      outside=true;
      await expect(store.preview("window",input)).rejects.toThrow("数据源之外");
      expect(local.listTasks()).toHaveLength(1);
    }finally{local.close();}
  });

  it("rechecks remote content and authorization and rejects a stale or canceled stage without calling a local writer",async()=>{
    let content="Original",forbidden=false,clock=1;
    const transport:typeof fetch=vi.fn(async(input)=>{
      const url=new URL(String(input));
      if(url.pathname==="/v1/users/me")return bot();
      if(forbidden)return Response.json({}, {status:404});
      return url.pathname.startsWith("/v1/pages")?Response.json(page()):okList([block(content)]);
    });
    const {store}=await fixture(transport,()=>clock);
    const req={kind:"note",sourceId:note},write=vi.fn(()=>({created:1,skipped:0}));
    let p=await store.preview("window",req);
    content="Outdated before confirmation";
    await expect(store.commit("window",p.id,undefined,write)).rejects.toThrow("已变化");
    p=await store.preview("window",req);
    forbidden=true;
    await expect(store.commit("window",p.id,undefined,write)).rejects.toThrow("未授予");
    forbidden=false;
    p=await store.preview("window",req);
    clock+=300_001;
    await expect(store.commit("window",p.id,undefined,write)).rejects.toThrow("失效");
    p=await store.preview("window",req);
    await store.cancel("window");
    await expect(store.commit("window",p.id,undefined,write)).rejects.toThrow("失效");
    expect(write).not.toHaveBeenCalled();
  });
});


describe("Notion explicit local task refresh",()=>{
  const id=notionLocalId("task",row),id2=notionLocalId("task",row2);
  const mapping={title:"title",description:"desc%",dueDate:"date"};
  const scope=notionTaskScope(source,mapping);
  const fields={title:"Initial",description:"Preview body",dueDate:"2026-12-21"};
  const request={kind:"tasks",sourceId:source,mapping};

  it("previews exact changes, rereads only the chosen Notion source and updates only the reviewed existing task",async()=>{
    let title="Initial",second="Other",denied=false,duplicate=false;
    const transport:typeof fetch=vi.fn(async (input,init)=>{
      const {pathname}=new URL(String(input));
      if(pathname==="/v1/users/me")return bot();
      if(pathname==="/v1/data_sources/"+source)return denied?new Response(null,{status:403}):Response.json(schema);
      expect(pathname).toBe("/v1/data_sources/"+source+"/query");
      expect(init?.method).toBe("POST"); // Notion's read-only query endpoint.
      return okList([makeRow(row,title),makeRow(duplicate?row:row2,second)]);
    });
    const {store}=await fixture(transport),dir=await mkdtemp(join(tmpdir(),"sa-notion-refresh-"));
    dirs.push(dir);
    const file=join(dir,"local.sqlite");
    let db=new LocalStore(file);
    const preview=()=>store.preview("window",request,(read,req)=>{
      const actual=notionTaskScope(req.sourceId,req.mapping);
      return new Map(read.rows.map(r=>[r.id,db.planNotionTask(notionLocalId("task",r.id),actual,r)]));
    });
    const write:Parameters<NotionImportService["commit"]>[3]=(r,q,ids,reviewed)=>{
      if(r.kind!=="tasks"||q.kind!=="tasks"||reviewed.kind!=="tasks")throw Error("fixture");
      return db.applyNotionTaskRefresh(notionTaskScope(q.sourceId,q.mapping),r.rows.filter(x=>ids.includes(x.id)).map(x=>({
        id:notionLocalId("task",x.id),fields:x,plan:reviewed.rows.find(p=>p.id===x.id)!.plan!,
      })));
    };
    try{
      const first=await preview();
      expect(first).toMatchObject({kind:"tasks",rows:[{id:row,plan:{action:"create"}},{id:row2,plan:{action:"create"}}]});
      expect(db.listTasks()).toEqual([]);
      expect(await store.commit("window",first.id,[row,row2],write)).toEqual({created:2,updated:0,skipped:0});
      db.close();db=new LocalStore(file); // Refresh survives restart.
      title="New Notion title";second="New second title";
      let p=await preview();
      expect(p).toMatchObject({kind:"tasks",rows:[{id:row,title,plan:{action:"update",before:fields}},{id:row2,plan:{action:"update"}}]});
      denied=true;
      await expect(store.commit("window",p.id,[row],write)).rejects.toThrow("读取权限");
      denied=false;p=await preview();
      title="Changed since approval";
      await expect(store.commit("window",p.id,[row],write)).rejects.toThrow("已变化");
      expect(db.listTasks().find(r=>r.id===id)?.title).toBe("Initial");
      p=await preview();
      expect(await store.commit("window",p.id,[row],write)).toEqual({created:0,updated:1,skipped:0});
      expect(db.listTasks().find(r=>r.id===id)).toMatchObject({id,title,priority:"normal",completed:false});
      expect(db.listTasks().find(r=>r.id===id2)?.title).toBe("Other");
      expect(await preview()).toMatchObject({kind:"tasks",rows:[{id:row,plan:{action:"unchanged"}},{id:row2,plan:{action:"update"}}]});
      duplicate=true;
      await expect(preview()).rejects.toThrow("重复任务");
    }finally{db.close();}
  });

  it("protects edited, legacy, re-mapped, enrolled and deleted tasks and rejects a stale batch atomically",()=>{
    const db=new LocalStore(":memory:");
    try{
      db.applyNotionTaskRefresh(scope,[{id,fields,plan:{action:"create"}},{id:id2,fields,plan:{action:"create"}}]);
      const changed={...fields,title:"New",dueDate:null};
      const plan=db.planNotionTask(id,scope,changed);
      expect(plan).toEqual({action:"update",before:fields});
      expect(db.planNotionTask(id,notionTaskScope(source,{title:"title"}),changed)).toEqual({action:"protected"});
      db.updateTask({id:id2,description:"User edits"});
      db.updateTask({id:id2,description:fields.description}); // Even edits back to original are protected.
      expect(db.planNotionTask(id2,scope,changed)).toEqual({action:"protected"});
      expect(()=>db.applyNotionTaskRefresh(scope,[{id,fields:changed,plan},{id:id2,fields:changed,plan}])).toThrow("未写入");
      expect(db.listTasks().find(r=>r.id===id)?.title).toBe("Initial");
      db.setTaskSyncEnabled(id,true,"55555555-5555-4555-8555-555555555555");
      expect(db.planNotionTask(id,scope,changed)).toEqual({action:"protected"});
      expect(db.removeTask(id2)).toBe(true);
      expect(db.planNotionTask(id2,scope,changed)).toEqual({action:"removed"});
      const legacy=notionLocalId("task",note);
      db.importNotionTasks([{id:legacy,draft:fields}]);
      expect(db.planNotionTask(legacy,scope,changed)).toEqual({action:"protected"});
      expect(db.listTasks()).toHaveLength(2);
    }finally{db.close();}
  });
});

describe("Notion explicit local note refresh",()=>{
  it("reopens a tracked note, updates only after a fresh same-window review, and reindexes the same document",async()=>{
    let body="Old keywordalpha",name="Original title",denied=false;
    const transport:typeof fetch=vi.fn(async(input,init)=>{
      const {pathname}=new URL(String(input));
      expect(init?.method).toBe("GET");
      if(pathname==="/v1/users/me")return bot();
      if(pathname==="/v1/pages/"+note)return denied?new Response(null,{status:403}):Response.json({
        ...page(),properties:{Name:{type:"title",title:rich(name)}},
      });
      expect(pathname).toBe("/v1/blocks/"+note+"/children");
      return okList([block(body)]);
    });
    const {store}=await fixture(transport),dir=await mkdtemp(join(tmpdir(),"sa-notion-note-refresh-"));
    dirs.push(dir);
    const file=join(dir,"notes.sqlite"),id=notionLocalId("note",note);
    let kb=new KnowledgeStore(file);
    const preview=()=>store.preview("window",{kind:"note",sourceId:note},undefined,(read,sourceId)=>
      kb.planNotionNote(notionLocalId("note",sourceId),read.title,read.text));
    const write:Parameters<NotionImportService["commit"]>[3]=(read,request,_selected,reviewed)=>{
      if(read.kind!=="note"||reviewed.kind!=="note"||!reviewed.plan)throw Error("fixture");
      return kb.applyNotionNoteRefresh(notionLocalId("note",request.sourceId),read.title,read.text,reviewed.plan);
    };
    try{
      let p=await preview();
      expect(p).toMatchObject({kind:"note",plan:{action:"create"}});
      expect(kb.listDocuments()).toEqual([]);
      expect(await store.commit("window",p.id,undefined,write)).toEqual({created:1,updated:0,skipped:0});
      const doc=kb.listDocuments()[0];
      kb.close();kb=new KnowledgeStore(file);
      expect(await preview()).toMatchObject({plan:{action:"unchanged"}});
      name="Title-only change";
      p=await preview();
      expect(p).toMatchObject({title:name,plan:{action:"update",before:{title:"Original title",text:body,revision:doc.revision}}});
      await expect(store.commit("other-window",p.id,undefined,write)).rejects.toThrow("预览已失效");
      expect(await store.commit("window",p.id,undefined,write)).toEqual({created:0,updated:1,skipped:0});
      expect(kb.getDocument(doc.id)).toMatchObject({title:name,revision:doc.revision+1,text:body});
      body="New keywordbeta";
      p=await preview();denied=true;
      await expect(store.commit("window",p.id,undefined,write)).rejects.toThrow("读取权限");
      denied=false;p=await preview();
      body="Changed again keywordgamma";
      await expect(store.commit("window",p.id,undefined,write)).rejects.toThrow("已变化");
      expect(kb.getDocument(doc.id).text).toBe("Old keywordalpha");
      p=await preview();
      await store.commit("window",p.id,undefined,write);
      expect(kb.getDocument(doc.id)).toMatchObject({revision:doc.revision+2,text:body});
      expect(kb.search("keywordalpha")).toEqual([]);
      expect(kb.search("keywordgamma")).toMatchObject([{documentId:doc.id,documentRevision:doc.revision+2}]);
      expect(kb.deleteDocument(doc.id)).toBe(true);
      expect(kb.planNotionNote(id,name,body)).toEqual({action:"removed"});
      expect(kb.listDocuments()).toEqual([]);
    }finally{kb.close();}
  });

  it("does not adopt legacy notes or overwrite a local edit made after preview",()=>{
    const kb=new KnowledgeStore(":memory:"),id=notionLocalId("note",note),legacy=notionLocalId("note",row);
    try{
      kb.importNotionNote(legacy,"Legacy","Imported before receipts");
      expect(kb.planNotionNote(legacy,"Update","A new heading")).toEqual({action:"protected"});
      kb.applyNotionNoteRefresh(id,"Imported","Original body",{action:"create"});
      const doc=kb.listDocuments().find(d=>d.title==="Imported")!;
      const plan=kb.planNotionNote(id,"Upstream","Changed upstream body");
      kb.editLocalNote({id:doc.id,expectedRevision:doc.revision,title:"Imported",text:"Independent edit"});
      kb.editLocalNote({id:doc.id,expectedRevision:doc.revision+1,title:"Imported",text:"Original body"});
      expect(()=>kb.applyNotionNoteRefresh(id,"Upstream","Changed upstream body",plan)).toThrow("未写入");
      expect(kb.planNotionNote(id,"Upstream","Changed upstream body")).toEqual({action:"protected"});
      expect(kb.getDocument(doc.id)).toMatchObject({title:"Imported",text:"Original body",revision:doc.revision+2});
    }finally{kb.close();}
  });
});


describe("Notion connection console",()=>{
  it("loads a legacy token offline, records confirmed writes and classified access failures, and clears them on reauthorization",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-notion-status-"));dirs.push(dir);
    const file=join(dir,"notion.enc"),vault=new NotionVault(file,mockCrypto);
    await writeFile(file,await mockCrypto.encryptStringAsync(token));
    let clock=1_800_000_000_000,http=200,calls=0;
    const transport:typeof fetch=vi.fn(async(input,init)=>{
      calls++;
      const {pathname}=new URL(String(input));
      if(pathname==="/v1/users/me"){
        if(new Headers(init?.headers).get("Authorization")?.endsWith("ntn_badfixture123"))return new Response(null,{status:401});
        return bot();
      }
      if(http!==200)return Response.json({message:"PRIVATE raw provider error",secret:token},{status:http});
      if(pathname==="/v1/pages/"+note)return Response.json(page());
      expect(pathname).toBe("/v1/blocks/"+note+"/children");
      return okList([block("PRIVATE note contents")]);
    });
    const svc=()=>new NotionImportService(vault,transport,()=>clock);
    let service=svc();
    expect(await service.status()).toEqual({connected:true,lastSuccessfulSyncAt:null,lastAccessError:null});
    expect(calls).toBe(0);
    const req={kind:"note",sourceId:note};
    let p=await service.preview("window",req);
    expect((await service.status()).connected).toBe(true);
    expect(await service.status()).toMatchObject({lastSuccessfulSyncAt:null});
    await expect(service.commit("window",p.id,undefined,()=>{throw Error("local conflict");})).rejects.toThrow("local conflict");
    expect(await service.status()).toMatchObject({lastSuccessfulSyncAt:null,lastAccessError:null});
    p=await service.preview("window",req);clock+=1_000;
    await service.commit("window",p.id,undefined,()=>({created:1,skipped:0}));
    const stamp=new Date(clock).toISOString();
    service=svc();
    expect(await service.status()).toEqual({connected:true,lastSuccessfulSyncAt:stamp,lastAccessError:null});
    for(const [code,expected] of [[429,"throttled"],[403,"source"],[401,"credential"],[500,"provider"]] as const){
      http=code;
      await expect(service.preview("window",req)).rejects.toThrow("Notion");
      service=svc();
      const before=calls;
      expect(await service.status()).toEqual({connected:true,lastSuccessfulSyncAt:stamp,lastAccessError:expected});
      expect(calls).toBe(before);
    }
    const clear=(await mockCrypto.decryptStringAsync(await readFile(file))).result;
    expect(clear).not.toContain("PRIVATE");
    expect(clear).not.toContain(note);
    expect(Object.keys(JSON.parse(clear)).sort()).toEqual(["lastAccessError","lastSuccessfulSyncAt","token","version"]);
    await expect(service.connect("window","ntn_badfixture123")).rejects.toThrow("令牌无效");
    expect(await service.status()).toMatchObject({lastSuccessfulSyncAt:stamp,lastAccessError:"provider"});
    await service.connect("window","ntn_newfixture12345");
    expect(await service.status()).toEqual({connected:true,lastSuccessfulSyncAt:null,lastAccessError:null});
    http=200;
    await service.preview("window",req);
    await service.disconnect();
    expect(await svc().status()).toEqual({connected:false});
    await expect(readFile(file)).rejects.toMatchObject({code:"ENOENT"});
  });

  it("does not report a confirmed local write as failed when the history cannot be saved",async()=>{
    const dir=await mkdtemp(join(tmpdir(),"sa-notion-status-error-"));dirs.push(dir);
    let writes=0;
    const vault=new NotionVault(join(dir,"token.enc"),{...mockCrypto,
      encryptStringAsync:async value=>{
        if(++writes>1)throw Error("storage unavailable");
        return mockCrypto.encryptStringAsync(value);
      },
    });
    const transport:typeof fetch=vi.fn(async(input)=>{
      const {pathname}=new URL(String(input));
      if(pathname==="/v1/users/me")return bot();
      return pathname.startsWith("/v1/pages/")?Response.json(page()):okList([block("Reviewed text")]);
    });
    const service=new NotionImportService(vault,transport,()=>300);
    await service.connect("window",token);
    const p=await service.preview("window",{kind:"note",sourceId:note}),write=vi.fn(()=>({created:1,skipped:0}));
    expect(await service.commit("window",p.id,undefined,write)).toEqual({created:1,skipped:0});
    expect(write).toHaveBeenCalledTimes(1);
    expect(await service.status()).toMatchObject({connected:true,lastSuccessfulSyncAt:new Date(300).toISOString()});
  });
});
