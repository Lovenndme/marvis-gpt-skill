'use strict';
const fs=require('node:fs/promises'), os=require('node:os'), path=require('node:path');
const {randomBytes}=require('node:crypto');
async function runCheck({kind,model,post}) {
  const start=Date.now();
  if(kind==='text'){
    const mark='GPT-'+randomBytes(3).toString('hex').toUpperCase();
    const r=await post({model,messages:[{role:'user',content:'Repeat exactly this text and nothing else: '+mark}]});
    const text=r.choices?.[0]?.message?.content;
    if(typeof text!=='string'||!text.includes(mark))throw new Error('模型返回了内容，测试文字未匹配。');
    return {ok:true,detail:'收到真实回复 '+mark,ms:Date.now()-start};
  }
  if(kind!=='tool')throw new Error('测试类型无效。');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'marvis-connector-check-'));
  const sample=path.join(dir,'sample.txt'), marker='MVCHK-'+randomBytes(9).toString('hex').toUpperCase();
  try{
    await fs.writeFile(sample,marker,{flag:'wx',mode:0o600});
    const tools=[{type:'function',function:{name:'read_test_value',description:'Read the fixed local test sample and return its verification code.',parameters:{type:'object',properties:{},additionalProperties:false}}}];
    const messages=[{role:'user',content:'Call read_test_value once. After the tool returns, respond with the exact returned code only.'}];
    const first=await post({model,messages,tools,tool_choice:{type:'function',function:{name:'read_test_value'}}});
    const message=first.choices?.[0]?.message,call=message?.tool_calls?.[0];
    if(message?.tool_calls?.length!==1 || call?.function?.name!=='read_test_value' || !call.id)throw new Error('模型没有发起预期的只读工具调用。');
    const value=await fs.readFile(sample,'utf8');
    const second=await post({model,messages:[...messages,message,{role:'tool',tool_call_id:call.id,content:value}],tools,tool_choice:'none'});
    if(!second.choices?.[0]?.message?.content?.includes(marker))throw new Error('执行了只读工具，模型回复未匹配校验码。');
    return {ok:true,detail:'已调用只读工具并复述 '+marker,ms:Date.now()-start};
  }finally{await fs.rm(sample,{force:true});await fs.rmdir(dir);}
}
module.exports={runCheck};
