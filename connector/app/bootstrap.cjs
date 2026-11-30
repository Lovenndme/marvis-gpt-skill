'use strict';
const {spawn}=require('node:child_process');
const {settings,hasSettings,postLocal}=require('./local.cjs');
const {start,proof,ADMIN_PORT}=require('./manager.cjs');
async function reopen(){
  if(!hasSettings())return false;
  const key=settings().get().key;
  try{
    const r=await postLocal('http://127.0.0.1:'+ADMIN_PORT+'/reopen',{'X-Marvis-Reopen':proof(key)},null,3500);
    return r.ok && (await r.json()).opened===true;
  }catch{return false;}
}
async function launch(){
  if(!process.argv.includes('--agent') && await reopen())return;
  const flags=process.argv.filter(arg=>arg==='--enable'||arg==='--agent');
  const child=spawn(process.execPath,['--use-env-proxy',__filename,'--serve',...flags],{detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{child.kill();reject(new Error('启动超时，请检查系统钥匙串或网络。'));},150000);
    function finish(err){clearTimeout(timeout);child.removeAllListeners('exit');if(child.connected)child.disconnect();child.unref();if(err)reject(err);else resolve();}
    child.once('error',()=>finish(new Error('无法启动本机连接器。')));
    child.once('exit',()=>finish(new Error('连接器未能启动，请检查 48932 和 48933 端口。')));
    child.once('message',m=>finish(m.ok?null:new Error(m.error||'启动失败。')));
  });
}
async function serve(){
  let m,tray;
  try{
    m=await start({resume:process.argv.includes('--enable'),agentAccess:require('./agent-session.cjs').publishSession,
      trayState:()=>Boolean(tray?.ready),closed:()=>tray?.stop()});
    tray=require('./tray.cjs').createTray({open:()=>m.show(),quit:()=>m.stop()});
    tray.start();
    if(!process.argv.includes('--agent'))await m.show();
    process.send?.({ok:true});
    process.once('SIGTERM',()=>m.stop());process.once('SIGINT',()=>m.stop());
  }catch(e){
    if(m)await m.stop();
    if(e.code==='EADDRINUSE'&&!process.argv.includes('--agent')){for(let i=0;i<4;i++){if(await reopen()){process.send?.({ok:true});return;}await new Promise(resolve=>setTimeout(resolve,200));}}
    process.send?.({ok:false,error:e.code==='EADDRINUSE'?'本机 48932 或 48933 端口已被占用。':e.message});
  }
}
if(process.argv.includes('--serve'))serve();
else launch().then(()=>console.log('管理窗口已打开。')).catch(e=>{console.error(e.message);process.exitCode=1;});
