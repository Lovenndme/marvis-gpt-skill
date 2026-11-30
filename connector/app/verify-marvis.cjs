'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomBytes}=require('node:crypto');
function contains(value,text){
  if(typeof value==='string')return value.includes(text);
  return Array.isArray(value)&&value.some(p=>p?.type==='text'&&typeof p.text==='string'&&p.text.includes(text));
}
function createVerification(){
  let session,timer;
  function clear(){
    clearTimeout(timer);
    if(session?.file){try{fs.unlinkSync(session.file);}catch(e){if(e.code!=='ENOENT')throw e;}
      try{fs.rmdirSync(session.dir);}catch(e){if(!['ENOENT','ENOTEMPTY'].includes(e.code))throw e;}}
    session=undefined;
  }
  function state(){
    if(!session)return null;
    const {model,kind,prompt,matched,echoed,toolResult,expires}=session;
    return {model,kind,prompt,matched,echoed,toolResult,expires,passed:matched&&echoed&&(kind!=='tool'||toolResult)};
  }
  function beginTest(model,kind='text'){
    if(!['text','tool'].includes(kind))throw new Error('无效的验收类型。');
    clear();
    const tag='MV-'+randomBytes(6).toString('hex').toUpperCase(),expires=Date.now()+8*60000;
    session={model,kind,expires,tag,value:tag,calls:new Set(),matched:false,echoed:false,toolResult:false,prompt:'请只回复 '+tag+'。'};
    if(kind==='tool'){
      session.dir=fs.mkdtempSync(path.join(os.tmpdir(),'marvis-read-check-'));
      session.file=path.join(session.dir,'sample.txt');session.value='MVFILE-'+randomBytes(10).toString('hex').toUpperCase();
      fs.writeFileSync(session.file,session.value,{flag:'wx',mode:0o600});
      session.prompt='['+tag+'] 请用本机只读工具读取 '+session.file+' ，只回复文件内的校验码。';
    }
    timer=setTimeout(clear,8*60000);timer.unref();return state();
  }
  function begin(body,source){
    const s=session;if(!s||source!=='marvis'||body.model!==s.model||Date.now()>s.expires)return;
    const mark=body.messages.some(m=>m.role==='user'&&contains(m.content,s.tag));
    const linked=body.messages.some(m=>m.role==='tool'&&s.calls.has(m.tool_call_id)&&contains(m.content,s.value));
    // Subtasks may omit the outer user's marker. Bind a file read to this sample's random path.
    const sameFile=s.kind==='tool'&&body.messages.some(m=>contains(m.content,s.file));
    return {complete({visible,calls}){
      if(session!==s)return;
      if(mark)s.matched=true;
      if(s.kind==='tool'&&(mark||sameFile))for(const c of calls)if(typeof c.id==='string')s.calls.add(c.id);
      if(linked)s.toolResult=true;
      if((mark||linked||s.toolResult)&&visible.includes(s.value))s.echoed=true;
    }};
  }
  return {beginTest,state,begin,clear};
}
module.exports={createVerification};
