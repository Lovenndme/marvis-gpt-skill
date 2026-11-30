'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {start,proof}=require('../app/manager.cjs');
const {keychainCodec}=require('../app/keychain.cjs');
const {settings}=require('../app/local.cjs');
const timeout=ms=>new Promise(r=>setTimeout(r,ms));
test('Mac wrapping key stays out of argv; AES-GCM authenticates records and survives a restart',()=>{
  let stored, creates=0, fail=false;
  function run(args,input){if(args[0]==='-i'){
    assert.deepEqual(args,['-i']);const v=input.match(/-w ([a-f0-9]{64})\n$/)[1];++creates;stored=v;return {status:0,stdout:''};
  }if(fail)return {status:36};return stored?{status:0,stdout:stored+'\n'}:{status:44};}
  const c=keychainCodec(run);const bytes=c.encrypt('test-refresh-value');
  assert.ok(!bytes.includes(Buffer.from('test-refresh-value')));assert.equal(keychainCodec(run).decrypt(bytes),'test-refresh-value');assert.equal(creates,1);
  const tampered=Buffer.from(bytes);tampered[tampered.length-1]^=1;assert.throws(()=>c.decrypt(tampered));fail=true;assert.throws(()=>keychainCodec(run).encrypt('x'));assert.equal(creates,1);
});
test('only pre-existing pilot settings retain a compatibility route; new users only see real models',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'marvis-migration-')),file=path.join(dir,'fixture'),enc={encrypt:s=>Buffer.from(s),decrypt:b=>b.toString()};
  t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(dir);});
  const a=settings(dir,enc,'fixture');assert.deepEqual(a.get().models,[]);assert.equal(a.get().legacyModel,undefined);
  fs.writeFileSync(file,JSON.stringify({key:a.get().key,model:'gpt-real'}));
  const b=settings(dir,enc,'fixture');assert.equal(b.get().legacyModel,'gpt-real');assert.deepEqual(b.get().models,[{slug:'gpt-real',name:'gpt-real'}]);b.setModels([]);assert.equal(b.get().legacyModel,null);
});
test('authenticated local panel manages real IDs, separates self-tests from Marvis, checks text and round-trip tool, and prevents cross-origin commands',async t=>{
  let saved=[],signed=true,shown=0, toolRead=false;const key='test-control-key';
  const cfg={get:()=>({key,models:saved}),setModels:ms=>{saved=ms;}};
  const auth={getStatus:()=>({status:signed?'connected':'disconnected',sharing:signed}),getAccessToken:async()=>'oauth-test',
    signOut:async()=>{signed=false;return{};},signIn:async()=>{signed=true;}};
  function remote(url,init){
    const req=JSON.parse(init.body);let output;
    assert.equal(req.model,'gpt-a');
    if(req.tool_choice==='required')output=[{type:'function_call',call_id:'call_x',id:'fc_x',namespace:'marvis',name:'read_test_value',arguments:'{}'}];
    else{
      const returned=req.input.find(m=>m.type==='function_call_output');if(returned)toolRead=true;
      const text=returned?.output||req.input.find(m=>m.role==='user').content.split(': ').at(-1);
      output=[{type:'message',role:'assistant',content:[{type:'output_text',text}]}];
    }
    return new Response('data: '+JSON.stringify({type:'response.completed',response:{status:'completed',model:req.model,output}})+'\n\n');
  }
  const s=await start({cfg,auth,remote,list:async()=>[{slug:'gpt-a',name:'GPT A'},{slug:'gpt-b',name:'GPT B'}],port:0,adminPort:0,openPanel:async()=>{shown++;}});
  t.after(()=>s.stop());
  const u=new URL(s.home());const headers={Authorization:'Bearer '+u.hash.slice(1),'Content-Type':'application/json',Origin:u.origin};
  const req=(cmd,body={},h={})=>fetch(u.origin+'/api/'+cmd,{method:'POST',headers:{...headers,...h},body:JSON.stringify(body)});
  assert.equal((await fetch(u.origin+'/api/state')).status,401);assert.equal((await req('logout',{}, {Origin:'https://foreign.example'})).status,403);
  await req('add',{model:'gpt-a'});assert.deepEqual(s.state().models,[{slug:'gpt-a',name:'GPT A'}]);
  assert.equal((await req('add',{model:'gpt-other'})).status,400);
  assert.equal(JSON.stringify(s.state()).includes(key),false);assert.equal((await (await req('pairing')).json()).key,key);
  for(const kind of ['text','tool']){await req('test',{model:'gpt-a',kind});for(let i=0;i<80 && s.state().jobs.length;i++)await timeout(20);assert.equal(s.state().checks['gpt-a/'+kind]?.ok,true);}
  assert.equal(toolRead,true);assert.equal(s.state().last,null);assert.equal(s.bridge.enabled,false);
  await req('enable');
  const res=await fetch(s.endpoint(),{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-a',messages:[{role:'user',content:'say: hello'}]})});
  assert.equal((await res.json()).choices[0].message.content,'hello');assert.equal(s.state().last.model,'gpt-a');
  const reopen=await fetch(u.origin+'/reopen',{method:'POST',headers:{'X-Marvis-Reopen':proof(key)}});assert.equal(reopen.status,200);assert.equal(shown,1);
  await req('pause');await req('remove',{model:'gpt-a'});assert.deepEqual(s.state().models,[]);await req('logout');for(let i=0;i<40&&s.state().busy;i++)await timeout(10);assert.equal(s.state().signed,false);
});
