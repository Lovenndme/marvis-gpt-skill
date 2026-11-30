'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {once}=require('node:events');
const {createBridge}=require('../app/bridge.cjs');
const {prepare,Replay,sse}=require('../app/wire.cjs');
const model='test-gpt',key='mock-key', messages=[{role:'system',content:'style'},{role:'user',content:'test'}];
const tools=[{type:'function',function:{name:'read_value',description:'Get a value',parameters:{type:'object',properties:{}}}}];
const call={type:'function_call',call_id:'call_a',name:'read_value',namespace:'marvis',arguments:'{}',id:'fc_01',status:'completed'};
const thought={type:'reasoning',id:'rs_1',summary:[],encrypted_content:'opaque-encrypted-reasoning'};
const message=text=>({type:'message',role:'assistant',content:[{type:'output_text',text,annotations:[]}]});
const done=output=>({type:'response.completed',response:{status:'completed',model,output,usage:{input_tokens:5,output_tokens:2,total_tokens:7}}});
const encoded=events=>events.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';
async function setup(t, events) {
  const requests=[],history=[];
  const b=createBridge({auth:{getAccessToken:async()=>'mock-oauth'},config:{get:()=>({models:[{slug:model},{slug:'second-gpt'}],key})},onEvent:e=>history.push(e),remote:async(url,init)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');
    assert.equal(init.headers.Authorization,'Bearer mock-oauth');
    assert.equal(init.redirect,'error');const body=JSON.parse(init.body);requests.push(body);
    return new Response(encoded(await events(body,requests.length)),{headers:{'Content-Type':'text/event-stream'}});
  }});
  b.server.listen(0,'127.0.0.1');await once(b.server,'listening');
  t.after(async()=>{b.disable();b.server.closeAllConnections();await new Promise(r=>b.server.close(r));});
  b.enable();const addr='http://127.0.0.1:'+b.server.address().port;
  return {b,addr,requests,history,post:(extra={},headers={})=>fetch(addr+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...headers},body:JSON.stringify({model,messages,...extra})})};
}
test('model list and each Marvis request use the exact selected catalog ID',async t=>{
  const {addr,post,requests}=await setup(t,()=>[done([message('OK')])]);
  const list=await (await fetch(addr+'/v1/models',{headers:{Authorization:'Bearer '+key}})).json();
  assert.deepEqual(list.data.map(m=>m.id),[model,'second-gpt']);
  for(const slug of [model,'second-gpt']){const r=await (await post({model:slug})).json();assert.equal(r.model,slug);assert.equal(requests.at(-1).model,slug);}
  assert.equal((await post({model:'marvis-gpt'})).status,404);
});
test('nonstream validation aggregates actual output, removes rejected sampling parameters',async t=>{
  const {post,requests}=await setup(t,()=>[done([message('你好')])]);
  const r=await (await post({temperature:0.3,max_tokens:500,top_p:1})).json();assert.equal(r.choices[0].message.content,'你好');assert.equal(r.usage.total_tokens,7);
  assert.deepEqual(requests[0],{model,input:[{role:'developer',content:'style'},messages[1]],store:false,stream:true});
});
test('live text chunks, terminal fallback, usage and DONE appear once',async t=>{
  const {post}=await setup(t,()=>[{type:'response.output_text.delta',delta:'你'},done([message('你好')])]);
  const text=await (await post({stream:true,stream_options:{include_usage:true}})).text();
  const chunks=text.split('\n\n').filter(x=>x.startsWith('data: {')).map(x=>JSON.parse(x.slice(6)));
  assert.equal(chunks.map(c=>c.choices[0]?.delta?.content||'').join(''),'你好');
  assert.equal(chunks.at(-1).usage.total_tokens,7);assert.ok(text.endsWith('data: [DONE]\n\n'));
});
test('Marvis receives its original tool name, arguments and ID, and encrypted reasoning is replayed with its output',async t=>{
  const {post,requests}=await setup(t,(p,n)=>n===1?[done([thought,call])]:[done([message('only-test-value')])]);
  const r=await (await post({tools,tool_choice:{type:'function',function:{name:'read_value'}}})).json();
  const c=r.choices[0];assert.equal(c.finish_reason,'tool_calls');assert.deepEqual(c.message.tool_calls[0],{id:'call_a',type:'function',function:{name:'read_value',arguments:'{}'}});
  await (await post({messages:[...messages,c.message,{role:'tool',tool_call_id:'call_a',content:'only-test-value'}],tools})).text();
  assert.equal(requests[0].tools[0].type,'namespace');assert.equal(requests[0].tool_choice,'required');
  assert.deepEqual(requests[1].input.slice(-3),[thought,call,{type:'function_call_output',call_id:'call_a',output:'only-test-value'}]);
});
test('anonymized wire name maps back to Marvis and old uncached histories rebuild a namespace',()=>{
  const weird=[{type:'function',function:{name:'test/read',parameters:{type:'object'}}}];
  const prep=prepare({messages,tools:weird},model,new Replay());assert.equal(prep.names.get(prep.payload.tools[0].tools[0].name),'test/read');
  const p=prepare({messages:[{role:'assistant',tool_calls:[{id:'old',type:'function',function:{name:'read_value',arguments:'{}'}}]},{role:'tool',tool_call_id:'old',content:'a'}]},model,new Replay());
  assert.equal(p.payload.input[0].namespace,'marvis');assert.equal(p.payload.input[1].call_id,'old');
});
test('post-header upstream quota failure and truncated stream never signal success',async t=>{
  for(const end of [[{type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}],[]]){
    const {post}=await setup(t,()=>[{type:'response.output_text.delta',delta:'bit'},...end]);const txt=await (await post({stream:true})).text();assert.match(txt,/"error"/);assert.doesNotMatch(txt,/\[DONE\]|"finish_reason":"stop"/);
  }
});
test('rejects wrong pairing key and remote browser origin; pause blocks further calls',async t=>{
  const {b,post,requests}=await setup(t,()=>[]);assert.equal((await post({},{Authorization:'Bearer wrong'})).status,401);assert.equal((await post({},{Origin:'https://example.org'})).status,403);
  assert.equal((await post({model:'unlisted'})).status,404);b.disable();assert.equal((await post()).status,503);assert.equal(requests.length,0);
});
test('SSE parser handles split UTF-8, CRLF and multi-line events',async()=>{
  const bytes=Buffer.from('event: response\r\ndata: {"value":\r\ndata: "你"}\r\n\r\n');const body=(async function*(){for(const b of bytes)yield Buffer.from([b]);})();
  const out=[];for await(const e of sse(body))out.push(e);assert.deepEqual(out,[{value:'你'}]);
});
