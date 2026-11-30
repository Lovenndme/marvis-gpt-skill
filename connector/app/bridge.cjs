'use strict';
const http = require('node:http');
const { randomUUID, timingSafeEqual } = require('node:crypto');
const { once } = require('node:events');
const { SIWC_RESOURCE_URL, formatSiwcError } = require('./auth.cjs');
const { prepare, Replay, sse, usage, textOf, bad, namespace } = require('./wire.cjs');
const PREVIEW_ALIAS = 'marvis-gpt';
const PORT = 48932;
const ENDPOINT = 'http://127.0.0.1:' + PORT + '/v1/chat/completions';
const localError = (status, message) => Object.assign(new Error(message), { status, public: true });
function json(res, code, value) {
  res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
  res.end(JSON.stringify(value));
}
function eq(a,b) {
  const l=Buffer.from(a || ''),r=Buffer.from(b);
  return l.length === r.length && timingSafeEqual(l,r);
}
async function readRequest(req) {
  const chunks=[]; let size=0;
  for await (const c of req) { size+=c.length; if (size > 24*1024*1024) throw localError(413,'请求超过 24 MiB。'); chunks.push(c); }
  try { const body=JSON.parse(Buffer.concat(chunks).toString('utf8')); if(!body || typeof body !== 'object') throw new Error(); return body; }
  catch { throw bad('请求中没有有效的 JSON。'); }
}
function createBridge({ auth, config, remote=fetch, onEvent=()=>{}, observe, testSecret }) {
  const replay=new Replay(), active=new Set();
  let enabled=false;
  const server=http.createServer({headersTimeout:10000,requestTimeout:60000}, async (req,res) => {
    const port=res.socket.localPort;
    if (req.headers.host !== '127.0.0.1:'+port && req.headers.host !== 'localhost:'+port || req.headers.origin) return json(res,403,{error:{message:'Local Marvis requests only'}});
    const cfg=config.get();
    if (!eq(req.headers.authorization,'Bearer '+cfg.key)) return json(res,401,{error:{message:'请复制本机连接器的配对密钥。'}});
    if(req.method==='GET' && req.url==='/v1/models') return json(res,200,{object:'list',data:cfg.models.map(m=>({id:m.slug,object:'model',owned_by:'openai'}))});
    if(req.method!=='POST' || req.url!=='/v1/chat/completions') return json(res,404,{error:{message:'请使用完整的 /v1/chat/completions 地址。'}});
    const internal=Boolean(testSecret) && eq(req.headers['x-marvis-test'],testSecret);
    const source=internal?'check':'marvis';
    if((!enabled && !internal) || !cfg.models.length) return json(res,503,{error:{message:'请在连接器里登录、添加模型并启用 Marvis。'}});
    if(active.size>=8) return json(res,429,{error:{message:'已有 8 个请求正在处理，请稍后重试。'}});
    const id='chatcmpl-'+randomUUID(), created=Math.floor(Date.now()/1000);
    const ctl=new AbortController(), signal=AbortSignal.any([ctl.signal,AbortSignal.timeout(180000)]);
    active.add(ctl);
    res.on('close',()=>{if(!res.writableEnded)ctl.abort();});
    let upstreamStatus, toolsOffered=0, returnedTools=0, replayedTools=0, stream=false, probe, model;
    const base={id,created};
    async function delta(value, finish_reason=null) {
      const c={...base,object:'chat.completion.chunk',choices:[{index:0,delta:value,finish_reason}]};
      if(!res.write('data: '+JSON.stringify(c)+'\n\n')) await once(res,'drain',{signal});
    }
    try {
      const body=await readRequest(req);
      model=body.model===PREVIEW_ALIAS?cfg.legacyModel:body.model;
      if(!cfg.models.some(m=>m.slug===model)) throw localError(404,'请在连接器中添加此模型，并在 Marvis 填写相同的模型 ID。');
      base.model=model;
      const {payload,names}=prepare(body,model,replay);
      toolsOffered=names.size; replayedTools=payload.input.filter(i=>i.type==='function_call_output').length;
      stream=body.stream===true;
      probe=observe?.begin(body,source);
      const token=await auth.getAccessToken(signal).catch(e=>{throw localError(401,e.message);});
      const reply=await remote(SIWC_RESOURCE_URL+'/responses',{method:'POST',redirect:'error',signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'text/event-stream'},body:JSON.stringify(payload)});
      upstreamStatus=reply.status;
      if(!reply.ok) throw localError(reply.status,formatSiwcError(await reply.json().catch(()=>null),reply.status).message);
      let emitted='',refused='',completed;
      for await (const e of sse(reply.body)) {
        if(e.type==='response.failed' || e.type==='error') { const err=e.response?.error || e.error || e; throw localError(502,formatSiwcError(err,502).message); }
        if(e.type==='response.incomplete') throw localError(502,'GPT 未完成回复。原因 '+String(e.response?.incomplete_details?.reason||'unknown').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,70));
        if(stream && !res.headersSent) {
          res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no'});
          await delta({role:'assistant'});
        }
        if(e.type==='response.output_text.delta' && typeof e.delta==='string') {
          emitted+=e.delta; if(stream) await delta({content:e.delta});
        } else if(e.type==='response.refusal.delta' && typeof e.delta==='string') {
          refused+=e.delta; if(stream) await delta({content:e.delta});
        } else if(e.type==='response.completed') { completed=e.response; break; }
      }
      if(completed?.status!=='completed' || !Array.isArray(completed.output)) throw localError(502,'OpenAI 数据流中断，未收到完成事件。');
      const out=completed.output, callItems=out.filter(i=>i.type==='function_call');
      const unknown=out.find(i=>!['reasoning','message','function_call'].includes(i.type));
      if(unknown) throw localError(502,'GPT 返回了当前连接器不支持的输出类型。');
      const calls=callItems.map(c=>{
        if ((c.namespace!==undefined && c.namespace!==namespace) || !names.has(c.name) || !c.call_id || typeof c.arguments!=='string') throw localError(502,'GPT 返回的工具未在本轮声明，或调用参数不完整。');
        try{JSON.parse(c.arguments);}catch{throw localError(502,'工具参数没有组成完整 JSON。');}
        return {id:c.call_id,type:'function',function:{name:names.get(c.name),arguments:c.arguments}};
      });
      const chunks=out.filter(i=>i.type==='message').flatMap(i=>i.content||[]);
      const fullText=textOf(chunks.filter(i=>i.type==='output_text')), fullRefusal=textOf(chunks.filter(i=>i.type==='refusal'));
      if(!fullText.startsWith(emitted) || !fullRefusal.startsWith(refused)) throw localError(502,'流式增量与最终回复不一致。');
      const visible=fullText+fullRefusal;
      const why=calls.length?'tool_calls':'stop';
      returnedTools=calls.length;
      if(calls.length) replay.remember(model,out,names);
      probe?.complete({visible,calls,model:completed.model||model});
      if(stream) {
        if(fullText.length>emitted.length) await delta({content:fullText.slice(emitted.length)});
        if(fullRefusal.length>refused.length) await delta({content:fullRefusal.slice(refused.length)});
        if(calls.length) await delta({tool_calls:calls.map((c,index)=>({...c,index}))});
        await delta({},why);
        if(body.stream_options?.include_usage && completed.usage) res.write('data: '+JSON.stringify({...base,object:'chat.completion.chunk',choices:[],usage:usage(completed.usage)})+'\n\n');
        res.end('data: [DONE]\n\n');
      } else {
        const message={role:'assistant',content:visible || (calls.length?null:'')};
        if(calls.length)message.tool_calls=calls;
        json(res,200,{...base,object:'chat.completion',choices:[{index:0,message,finish_reason:why}],usage:usage(completed.usage)});
      }
      onEvent({ok:true,source,model,stream,toolsOffered,returnedTools,replayedTools,upstreamStatus});
    } catch(e) {
      const aborted=ctl.signal.aborted;
      const message=e.public?e.message:signal.aborted?'请求已停止或超时。':'无法完成 OpenAI 请求，请检查连接器的网络连接。';
      const status=e.status||502;
      if(!res.destroyed && !res.writableEnded) {
        const error={error:{message,type:'marvis_connector_error',code:'connector_'+status}};
        if(res.headersSent)res.end('data: '+JSON.stringify(error)+'\n\n');
        else json(res,status,error);
      }
      onEvent({ok:false,source,model:typeof model==='string' && cfg.models.some(m=>m.slug===model)?model:undefined,toolsOffered,returnedTools,replayedTools,upstreamStatus,status,error:message,aborted});
    } finally {active.delete(ctl);}
  });
  function disable() {enabled=false; for(const c of active)c.abort(); replay.clear();}
  return {server,enable(){enabled=true;},disable,get enabled(){return enabled;},get active(){return active.size;}};
}
module.exports={createBridge,PORT,ENDPOINT};
