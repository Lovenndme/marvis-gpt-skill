'use strict';
const fs=require('node:fs'), path=require('node:path');
const {randomBytes,createHmac,timingSafeEqual}=require('node:crypto');
const {codec,dataDir,postLocal}=require('./local.cjs');
const fileName='agent-session-v1.sealed', route='/agent/v1';
const sign=(key,text)=>createHmac('sha256',key).update(text).digest('hex');
function equal(left,right){return typeof right==='string' && /^[a-f0-9]{64}$/.test(right) && timingSafeEqual(Buffer.from(left,'hex'),Buffer.from(right,'hex'));}
function encodeReply(secret,nonce,result){const body=JSON.stringify(result);return {body,signature:sign(secret,'reply\n'+nonce+'\n'+body)};}
function publishSession({dir=dataDir,cipher=codec(),port,now=Date.now}){
  const key=randomBytes(32), file=path.join(dir,fileName), temp=file+'.'+randomBytes(8).toString('hex')+'.tmp';
  const sealed=cipher.encrypt(JSON.stringify({version:1,port,key:key.toString('hex')}));
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  try{fs.writeFileSync(temp,sealed,{flag:'wx',mode:0o600});fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}
  const seen=new Map();
  return {
    close(){try{if(fs.readFileSync(file).equals(sealed))fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}},
    async handle(req,res,handler){
      const reject=code=>res.writeHead(code,{'Cache-Control':'no-store'}).end();
      if(req.method!=='POST'||req.headers.origin||req.headers['content-type']!=='application/json')return reject(403);
      let size=0;const chunks=[];
      try{
        for await(const c of req){size+=c.length;if(size>4096)return reject(413);chunks.push(c);}
        const raw=Buffer.concat(chunks).toString('utf8');
        if(!equal(sign(key,'request\n'+raw),req.headers['x-marvis-agent-proof']))return reject(403);
        const message=JSON.parse(raw), time=now();
        if(!Number.isSafeInteger(message.at)||Math.abs(time-message.at)>45000||typeof message.nonce!=='string'||!/^[a-f0-9]{32}$/.test(message.nonce))return reject(403);
        for(const [id,expires] of seen)if(expires<=time)seen.delete(id);
        if(seen.has(message.nonce))return reject(409);
        seen.set(message.nonce,time+91000);
        let result;
        try{result={ok:true,value:await handler(message.command,message.args||{})};}
        catch(e){result={ok:false,error:String(e.message||'操作失败。').slice(0,350)};}
        const reply=encodeReply(key,message.nonce,result);
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','X-Marvis-Agent-Proof':reply.signature});res.end(reply.body);
      }catch{if(!res.headersSent&&!res.destroyed)reject(400);}
    }
  };
}
async function request(command,args={},options={}){
  const file=path.join(options.dir||dataDir,fileName);
  const cipher=options.cipher||codec();
  const record=JSON.parse(cipher.decrypt(fs.readFileSync(file)));
  if(record.version!==1||!Number.isInteger(record.port)||record.port<1||record.port>65535||!/^[a-f0-9]{64}$/.test(record.key))throw new Error('连接器会话记录无效。');
  const secret=Buffer.from(record.key,'hex'), nonce=randomBytes(16).toString('hex');
  const body=JSON.stringify({at:Date.now(),nonce,command,args});
  const response=await postLocal('http://127.0.0.1:'+record.port+route,{'Content-Type':'application/json','X-Marvis-Agent-Proof':sign(secret,'request\n'+body)},body,10000);
  const raw=await response.text();
  if(!response.ok || !equal(sign(secret,'reply\n'+nonce+'\n'+raw),response.headers.get('x-marvis-agent-proof')))throw Object.assign(new Error('未连接到此用户启动的 Skill 版连接器。'),{code:'NO_SESSION'});
  const result=JSON.parse(raw);
  if(!result.ok)throw Object.assign(new Error(result.error),{code:'AGENT_ACTION'});
  return result.value;
}
module.exports={route,publishSession,request};
