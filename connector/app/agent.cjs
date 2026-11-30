'use strict';
const path=require('node:path'),net=require('node:net'),{spawnSync,spawn}=require('node:child_process');
const {setTimeout:sleep}=require('node:timers/promises');
const {request}=require('./agent-session.cjs'), {settings}=require('./local.cjs');
const root=path.join(__dirname,'..');
function options(argv){
  const [command='status',...tail]=argv;const o={command,models:[],seconds:0,kind:'text',enable:false};
  for(let i=0;i<tail.length;i++){
    const k=tail[i];
    if(k==='--enable')o.enable=true;
    else if(k==='--model'){const m=tail[++i];if(!m||m.startsWith('--')||m.length>160)throw new Error('请指定真实模型 ID。');o.models.push(m);}
    else if(k==='--kind'){o.kind=tail[++i];if(!['text','tool'].includes(o.kind))throw new Error('kind 只能是 text 或 tool。');}
    else if(k==='--seconds'){const raw=tail[++i];if(!/^\d{1,3}$/.test(raw||'')||Number(raw)>300)throw new Error('seconds 范围为 0 至 300。');o.seconds=Number(raw);}
    else throw new Error('未知选项 '+k);
  }
  return o;
}
function busyPort(port){return new Promise(resolve=>{
  const s=net.connect({host:'127.0.0.1',port});const finish=v=>{s.destroy();resolve(v);};
  s.once('connect',()=>finish(true));s.once('error',()=>finish(false));s.setTimeout(600,()=>finish(true));
});}
async function read(){try{return await request('status');}catch(e){if(e.code==='AGENT_ACTION')throw e;return null;}}
async function ensure(){
  const s=await read();if(s)return s;
  if((await Promise.all([48932,48933].map(busyPort))).some(Boolean))return null;
  const child=spawnSync(process.execPath,['--use-env-proxy',path.join(__dirname,'bootstrap.cjs'),'--agent'],{encoding:'utf8',windowsHide:true,timeout:160000});
  const state=await read();if(state)return state;
  if(child.status!==0)throw new Error('连接器启动失败；请检查本机端口、Windows 凭据保护或 macOS 钥匙串。');
  throw new Error('连接器已启动但未提供本用户的管理会话。');
}
function phase(state){return !state.sharing?'user_login_required':state.busy?'working':!state.configured.length?'choose_models':!state.enabled?'models_configured':'ready';}
const wrapped=(state,extra={})=>({phase:phase(state),...state,...extra});
async function until(done,seconds){
  const end=Date.now()+seconds*1000;
  let s=await request('status');
  while(!done(s)&&Date.now()<end){await sleep(Math.min(850,Math.max(1,end-Date.now())));s=await request('status');}
  return s;
}
function clipboard(value){
  const mac=process.platform==='darwin';
  const binary=mac?'/usr/bin/pbcopy':path.join(process.env.SystemRoot||'C:\\Windows','System32','clip.exe');
  const r=spawnSync(binary,[],{input:Buffer.from(value,mac?'utf8':'utf16le'),windowsHide:true,timeout:5000});
  if(r.status!==0)throw new Error('无法写入本机剪贴板。');
}
function fill(model,key,endpoint){
  const mac=process.platform==='darwin';
  const cmd=mac?'/usr/bin/osascript':path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const args=mac?['-l','JavaScript',path.join(root,'automation/fill-mac.js')]:['-NoProfile','-NonInteractive','-File',path.join(root,'automation/fill-windows.ps1')];
  const r=spawnSync(cmd,args,{input:JSON.stringify({model,key,endpoint}),encoding:'utf8',windowsHide:true,timeout:18000,maxBuffer:16384});
  if(r.status!==0)return {phase:'needs_marvis_ui',reason:'系统未允许本机辅助功能读取 Marvis 表单。'};
  try{
    const v=JSON.parse(r.stdout.replace(/^\uFEFF/,'').trim());
    if(!['saved_requested','needs_marvis_ui','form_not_empty','form_not_open'].includes(v.phase))throw new Error();
    return {phase:v.phase};
  }catch{return {phase:'needs_marvis_ui'};}
}
function open(){
  const child=spawn(process.execPath,['--use-env-proxy',path.join(__dirname,'bootstrap.cjs')],{detached:true,windowsHide:true,stdio:'ignore'});child.unref();
}
async function run(o){
  if(!['win32','darwin'].includes(process.platform))throw new Error('支持 Windows x64 与 Apple 芯片 Mac。');
  if(o.command==='open'){open();return {phase:'panel_requested'};}
  let s=o.command==='setup'?await ensure():await read();
  if(!s){
    const busy=(await Promise.all([48932,48933].map(busyPort))).some(Boolean);
    return {phase:busy?'ports_in_use':'stopped',hint:busy?'若正在运行旧版连接器，请从原管理页退出连接器后重试。其他程序占用时先报告。':'运行 setup。'};
  }
  if(o.command==='status')return wrapped(s);
  if(o.command==='wait-login'){
    s=await until(v=>!v.busy,o.seconds);return wrapped(s,{phase:s.sharing?'authorized':s.busy?'user_login_required':'authorization_incomplete'});
  }
  if(o.command==='setup'){
    if(!s.sharing){
      if(!s.busy)s=await request('login');
      return wrapped(s,{phase:'user_login_required'});
    }
    if(s.busy)return wrapped(s);
    if(!s.available.length){
      await request('refresh');s=await until(v=>!v.busy,30);if(!s.available.length)throw new Error(s.notice||'无法取得账号模型目录。');
    }
    s=await request('configure',{models:o.models,enable:o.enable});
    return wrapped(s);
  }
  if(o.command==='verification'){
    s=await until(v=>!v.verification||v.verification.passed,o.seconds);
    return {phase:!s.verification?'no_challenge':s.verification.passed?'marvis_verified':'awaiting_marvis',verification:s.verification};
  }
  if(o.models.length>1)throw new Error('这个操作每次只处理一个模型。');
  const model=o.models[0]||s.configured[0];
  if(!model||!s.configured.includes(model))throw new Error('先运行 setup，选择已添加的真实模型。');
  if(o.command==='check'){
    s=await request('check',{model,kind:o.kind});s=await until(v=>!v.jobs.includes(model+'/'+o.kind),o.seconds||45);
    const result=s.checks[model+'/'+o.kind];return {phase:result?(result.ok?'check_passed':'check_failed'):'check_running',model,kind:o.kind,result};
  }
  if(o.command==='challenge'){s=await request('challenge',{model,kind:o.kind});return {phase:'send_in_marvis',verification:s.verification};}
  if(o.command==='copy-key'){clipboard(settings().get().key);return {phase:'clipboard_ready',model,field:'Marvis 自定义模型 / API Key'};}
  if(o.command==='fill-form')return fill(model,settings().get().key,s.endpoint);
  throw new Error('命令可选 setup、status、wait-login、fill-form、copy-key、check、challenge、verification、open。');
}
if(require.main===module)Promise.resolve().then(()=>run(options(process.argv.slice(2)))).then(result=>console.log(JSON.stringify(result)),e=>{
  console.error(JSON.stringify({phase:'error',error:e.message}));process.exitCode=1;
});
module.exports={options,run};
