'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {start}=require('../app/manager.cjs');
const {publishSession,request}=require('../app/agent-session.cjs');
const {createVerification}=require('../app/verify-marvis.cjs');
const {createTray}=require('../app/tray.cjs');
const {setTimeout:sleep}=require('node:timers/promises');

test('current-user management keeps setup repeatable, validates all IDs and respects pause across launches',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'marvis-agent-test-'));
  const cipher={encrypt:s=>Buffer.from(s),decrypt:b=>b.toString()};
  const record={models:[],key:'fixture-pairing-key',enabled:false};
  const cfg={get:()=>record,setModels:models=>{record.models=models;},setEnabled:v=>{record.enabled=v;}};
  const args={cfg,auth:{getStatus:()=>({status:'connected',sharing:true,account:{email:'private@example.test'}})},
    list:async()=>['gpt-a','gpt-b'].map(slug=>({slug,name:slug})),port:0,adminPort:0,
    agentAccess:opts=>publishSession({...opts,dir,cipher}),trayState:()=>true};
  let app=await start(args);
  t.after(async()=>{await app.stop();fs.rmdirSync(dir);});
  const call=(action,payload)=>request(action,payload,{dir,cipher});
  const status=await call('status');
  assert.equal(status.trayReady,true);assert.equal(status.enabled,false);
  assert.doesNotMatch(JSON.stringify(status),/fixture-pairing-key|private@example/);
  await assert.rejects(call('configure',{models:['gpt-b','invalid']}),/目录/);
  assert.deepEqual((await call('status')).configured,[]);
  const added=await call('configure',{models:['gpt-b','gpt-b']});
  assert.equal(added.enabled,false);assert.deepEqual(added.configured,['gpt-b']);
  const enabled=await call('configure',{models:[],enable:true});
  assert.equal(enabled.enabled,true);assert.deepEqual(enabled.configured,['gpt-b']);
  const u=new URL(app.home());
  // Knowing the Marvis pairing key cannot invoke or authenticate the agent channel.
  assert.equal((await fetch(u.origin+'/agent/v1',{method:'POST',headers:{Authorization:'Bearer '+record.key,'Content-Type':'application/json'},body:'{}'})).status,403);
  await app.stop();app=await start(args);assert.equal((await call('status')).enabled,true);
  const u2=new URL(app.home());
  const paused=await fetch(u2.origin+'/api/pause',{method:'POST',headers:{Authorization:'Bearer '+u2.hash.slice(1),'Content-Type':'application/json',Origin:u2.origin},body:'{}'});
  assert.equal(paused.status,200);await app.stop();app=await start(args);
  assert.equal((await call('status')).enabled,false);
  await assert.rejects(call('unknown'),/接口/);
});

test('Marvis verification excludes self-tests and requires the correct model, tool ID, file and final echo',t=>{
  const v=createVerification();t.after(v.clear);
  const c=v.beginTest('gpt-test','tool');
  const file=c.prompt.match(/读取 (.+?) ，/)[1],value=fs.readFileSync(file,'utf8');
  assert.ok(!c.prompt.includes(value));
  const messages=[{role:'user',content:c.prompt}];
  const body={model:'gpt-test',messages};
  assert.equal(v.begin(body,'check'),undefined);
  assert.equal(v.begin({...body,model:'wrong'},'marvis'),undefined);
  v.begin(body,'marvis').complete({visible:'',calls:[{id:'actual_tool_call'}]});
  v.begin({...body,messages:[...messages,{role:'tool',tool_call_id:'wrong',content:value}]},'marvis').complete({visible:value,calls:[]});
  assert.equal(v.state().passed,false);
  v.begin({...body,messages:[...messages,{role:'tool',tool_call_id:'actual_tool_call',content:value}]},'marvis').complete({visible:value,calls:[]});
  assert.equal(v.state().passed,true);
  const text=v.beginTest('gpt-test','text');
  assert.equal(fs.existsSync(file),false);
  const marker=text.prompt.match(/MV-[A-F0-9]+/)[0];
  v.begin({model:'gpt-test',messages:[{role:'user',content:text.prompt}]},'marvis').complete({visible:marker,calls:[]});
  assert.equal(v.state().passed,true);
});

test('tray readiness, open and quit events are delivered through its child process',async t=>{
  let show=0;
  let done;
  const end=new Promise(ok=>{done=ok;});
  const tray=createTray({command:process.execPath,args:['-e',"console.log('ready');console.log('open');setTimeout(()=>console.log('quit'),25)"],open:()=>{show++;},quit:done});
  t.after(()=>tray.stop());tray.start();
  const timer=AbortSignal.timeout(5000);
  await Promise.race([end,sleep(5000,undefined,{signal:timer,ref:false}).then(()=>{throw Error('tray timeout');})]);
  assert.equal(show,1);
});
