'use strict';
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const {once}=require('node:events');
const {randomBytes,timingSafeEqual,createHmac}=require('node:crypto');
const {createBridge,PORT}=require('./bridge.cjs');
const {createAuth,settings,catalog,launchBrowser,postLocal}=require('./local.cjs');
const {runCheck}=require('./checks.cjs');
const ADMIN_PORT=48933;
const publicDir=path.join(__dirname,'../ui');
const matching=(a,b)=>typeof a==='string' && Buffer.byteLength(a)===Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
function proof(key,minute=Math.floor(Date.now()/60000)){return createHmac('sha256',key).update('open-local-window:'+minute).digest('hex');}
function listen(server,port){server.listen(port,'127.0.0.1');return once(server,'listening');}
async function start({auth=createAuth(),cfg,list=catalog,openPanel=u=>launchBrowser(u,true),remote=fetch,port=PORT,adminPort=ADMIN_PORT,resume=false,observe,record,agentAccess,trayState=()=>false,closed=()=>{}}={}) {
  const adminKey=randomBytes(32).toString('base64url'), testSecret=randomBytes(32).toString('hex');
  const checks=new Map(),jobs=new Set();
  let available=[],work='',notice='',last=null,lastWindow=0,stopping=false,loginCtl,revision=0,activePort=port,localAdminPort=adminPort;
  let channel;
  const verification=require('./verify-marvis.cjs').createVerification();
  const observer={begin(body,source){
    const a=observe?.begin(body,source),b=verification.begin(body,source);
    return a||b?{complete(result){a?.complete(result);b?.complete(result);}}:undefined;
  }};
  const bridge=createBridge({auth,config:{get:()=>cfg.get()},remote,testSecret,observe:observer,onEvent(e){
    record?.(e);
    if(e.source==='marvis' && !e.aborted){
      last={time:Date.now(),model:e.model||'',ok:e.ok,tools:e.returnedTools||0,detail:e.ok?(e.returnedTools?'已返回工具调用':'已返回模型回复'):e.error};++revision;
    }
  }});
  const endpoint=()=>'http://127.0.0.1:'+activePort+'/v1/chat/completions';
  const home=()=>'http://127.0.0.1:'+localAdminPort+'/#'+adminKey;
  const state=()=>{
    const a=auth.getStatus();
    return {signed:a.status==='connected',sharing:a.sharing,identity:a.account?.email||a.account?.name||'',active:bridge.enabled,models:cfg.get().models,available,endpoint:endpoint(),busy:work,checks:Object.fromEntries(checks),jobs:[...jobs],notice,last,revision};
  };
  async function refresh(){
    available=await list(auth);
    const keep=cfg.get().models.map(m=>available.find(a=>a.slug===m.slug)).filter(Boolean);
    if(JSON.stringify(keep)!==JSON.stringify(cfg.get().models))cfg.setModels(keep);
    if(!keep.length)bridge.disable();
  }
  async function post(body){
    const r=await postLocal(endpoint(),{Authorization:'Bearer '+cfg.get().key,'X-Marvis-Test':testSecret,'Content-Type':'application/json'},JSON.stringify({...body,stream:false}),185000);
    const result=await r.json();if(!r.ok)throw new Error(result.error?.message||'本机模型测试失败。');return result;
  }
  function task(label,fn){
    if(work||jobs.size)throw new Error('请等待当前操作结束。');
    work=label;notice='';++revision;
    Promise.resolve().then(fn).catch(e=>{notice=e.name==='TimeoutError'?'操作超时，请重试。':e.message;}).finally(()=>{work='';++revision;});
  }
  function test(kind,model){
    if(work || jobs.size)throw new Error('请等待当前操作结束。');
    if(!cfg.get().models.some(m=>m.slug===model) || !auth.getStatus().sharing)throw new Error('先登录并添加这个模型。');
    if(!['tool','text'].includes(kind))throw new Error('无效测试。');
    const id=model+'/'+kind;jobs.add(id);checks.delete(id);++revision;
    runCheck({kind,model,post}).then(result=>checks.set(id,result),e=>checks.set(id,{ok:false,detail:e.message})).finally(()=>{jobs.delete(id);++revision;});
  }
  async function show(){if(Date.now()-lastWindow<1000)return;await openPanel(home());lastWindow=Date.now();}
  async function stop(){
    if(stopping)return;stopping=true;loginCtl?.abort();bridge.disable();
    channel?.close();
    verification.clear();
    bridge.server.closeAllConnections();admin.closeAllConnections();
    await Promise.all([admin,bridge.server].map(s=>s.listening?new Promise(resolve=>s.close(resolve)):undefined));closed();
  }
  function action(cmd,body) {
    if(cmd==='pairing')return {key:cfg.get().key};
    if(cmd==='quit'){setTimeout(()=>stop(),130).unref();return {quitting:true};}
    if(cmd==='pause'){cfg.setEnabled?.(false);bridge.disable();notice='Marvis 已暂停。';}
    else if(cmd==='enable'){
      if(work || !auth.getStatus().sharing || !cfg.get().models.length)throw new Error('请先登录并添加至少一个模型。');
      cfg.setEnabled?.(true);bridge.enable();notice='已接受此电脑 Marvis 的请求。';
    }else if(cmd==='login'){
      task('等待浏览器授权',async()=>{bridge.disable();loginCtl=new AbortController();try{
        await auth.signIn({signal:loginCtl.signal,reconsent:!auth.getStatus().sharing && auth.getStatus().status==='connected'});
        if(auth.getStatus().sharing){await refresh();notice='已授权，可添加账号支持的模型。';}
        else notice='已登录。请重新授权并允许使用 ChatGPT 套餐。';
      }finally{loginCtl=undefined;}});
    }else if(cmd==='cancel-login'){loginCtl?.abort();notice='已取消本次登录。';}
    else if(cmd==='logout'){
      task('正在退出账号',async()=>{bridge.disable();cfg.setEnabled?.(false);const s=await auth.signOut();cfg.setModels([]);available=[];checks.clear();last=null;notice=s.warning||'此电脑上的账号已退出。';});
    }else if(cmd==='catalog')task('正在获取订阅模型',async()=>{await refresh();notice='已取得当前账号的模型列表。';});
    else if(cmd==='add'||cmd==='remove'){
      if(work||jobs.size)throw new Error('请等待当前操作结束。');
      const list=cfg.get().models;
      if(cmd==='add'){
        const m=available.find(v=>v.slug===body.model);
        if(!m)throw new Error('该模型不在当前账号的模型列表中。');
        if(!list.some(x=>x.slug===m.slug))cfg.setModels([...list,m]);notice='模型已添加。';
      }else{
        cfg.setModels(list.filter(m=>m.slug!==body.model));if(!cfg.get().models.length)bridge.disable();
        checks.delete(body.model+'/text');checks.delete(body.model+'/tool');notice='已从此电脑移除模型。';
      }
    }else if(cmd==='test')test(body.kind,body.model);
    else if(cmd!=='pause'&&cmd!=='enable')throw new Error('未知操作。');
    ++revision;return state();
  }
  function send(res,code,data){
    res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));
  }
  function summary(){
    const s=state();
    return {version:'0.3.0',signed:s.signed,sharing:s.sharing,enabled:s.active,trayReady:trayState(),busy:s.busy,
      configured:s.models.map(m=>m.slug),available:s.available.map(m=>m.slug),endpoint:s.endpoint,
      last:s.last&&{time:s.last.time,model:s.last.model,ok:s.last.ok,tools:s.last.tools||0},jobs:s.jobs,
      checks:Object.fromEntries(Object.entries(s.checks).map(([k,v])=>[k,{ok:v.ok,error:v.ok?undefined:v.detail}])),
      verification:verification.state(),notice:s.notice};
  }
  function agentAction(cmd,args){
    if(cmd==='status')return summary();
    if(cmd==='login'){
      if(!auth.getStatus().sharing && !work)action('login',{});
    }else if(cmd==='configure'){
      if(work||jobs.size)throw new Error('正在进行其他操作。');
      if(!auth.getStatus().sharing)throw new Error('需要本人授权使用 ChatGPT 套餐。');
      if(!Array.isArray(args.models)||args.models.length>20||args.models.some(s=>typeof s!=='string'))throw new Error('模型参数无效。');
      const current=cfg.get().models, wanted=args.models.length?args.models:current.length?current.map(m=>m.slug):available.slice(0,1).map(m=>m.slug);
      if(!wanted.length)throw new Error('当前账号没有可用模型。');
      const resolved=wanted.map(id=>available.find(m=>m.slug===id));
      if(resolved.some(m=>!m))throw new Error('指定型号不在该账号的可用目录中。请按 status 的 available 字段选择。');
      const add=resolved.filter((m,i)=>!current.some(v=>v.slug===m.slug)&&resolved.findIndex(v=>v.slug===m.slug)===i);
      if(add.length)cfg.setModels([...current,...add]);
      if(args.enable===true)action('enable',{});
    }else if(cmd==='refresh'){
      if(!work)action('catalog',{});
    }else if(cmd==='challenge'){
      if(!bridge.enabled||!cfg.get().models.some(m=>m.slug===args.model))throw new Error('请先启用已添加的模型。');
      verification.beginTest(args.model,args.kind||'text');
    }else if(cmd==='check'){
      if(!['text','tool'].includes(args.kind))throw new Error('测试类型无效。');
      if(!jobs.has(args.model+'/'+args.kind))test(args.kind,args.model);
    }else throw new Error('该操作不属于 Agent 配置接口。');
    return summary();
  }
  const admin=http.createServer({requestTimeout:15000,headersTimeout:8000},async(req,res)=>{
    const origin='http://127.0.0.1:'+localAdminPort;
    if(req.headers.host!=='127.0.0.1:'+localAdminPort || (req.headers.origin && req.headers.origin!==origin))return send(res,403,{});
    if(!cfg)return send(res,503,{});
    const url=req.url;
    if(url==='/agent/v1'&&channel)return channel.handle(req,res,agentAction);
    if(req.method==='GET' && ['/', '/panel.css','/panel.js'].includes(url)){
      const file={'/':'panel.html','/panel.css':'panel.css','/panel.js':'panel.js'}[url];
      res.writeHead(200,{'Content-Type':({'/':'text/html','/panel.css':'text/css','/panel.js':'text/javascript'})[url]+'; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});
      const stream=fs.createReadStream(path.join(publicDir,file));stream.on('error',()=>res.destroy());stream.pipe(res);return;
    }
    if(req.method==='POST' && url==='/reopen' && !req.headers.origin){
      const p=req.headers['x-marvis-reopen'],key=cfg.get().key;
      if(!matching(p,proof(key)) && !matching(p,proof(key,Math.floor(Date.now()/60000)-1)))return send(res,403,{});
      try{await show();return send(res,200,{opened:true});}catch{return send(res,503,{opened:false});}
    }
    if(!matching(req.headers.authorization,'Bearer '+adminKey))return send(res,401,{error:'请从本机启动器打开管理窗口。'});
    if(req.method==='GET' && url==='/api/state')return send(res,200,state());
    if(req.method!=='POST' || req.headers.origin!==origin || !url.startsWith('/api/') || !String(req.headers['content-type']||'').startsWith('application/json'))return send(res,404,{});
    try{
      let data='';for await(const c of req){data+=c;if(data.length>4096)return send(res,413,{});}
      const b=JSON.parse(data||'{}');send(res,200,action(url.slice(5),b));
    }catch(e){if(!res.destroyed)send(res,400,{error:e.message});}
  });
  try{
    await listen(admin,adminPort);localAdminPort=admin.address().port;
    cfg=cfg||settings();
    await listen(bridge.server,port);activePort=bridge.server.address().port;
    if(agentAccess)channel=agentAccess({port:localAdminPort});
    if(auth.getStatus().sharing){
      work='正在获取订阅模型';
      try{await refresh();if((resume||cfg.get().enabled===true)&&cfg.get().models.length)bridge.enable();}
      catch(e){notice=e.message;}finally{work='';}
    }
  }catch(e){await stop();throw e;}
  return {state,stop,show,home,endpoint,admin,bridge};
}
module.exports={start,proof,ADMIN_PORT};
