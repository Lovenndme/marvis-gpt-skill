'use strict';
const el=id=>document.getElementById(id);
const fragment=location.hash.slice(1);
if(fragment){sessionStorage.setItem('marvis-panel',fragment);history.replaceState(null,'',location.pathname);}
const token=sessionStorage.getItem('marvis-panel')||'';
let state, configModel='', picker=false, previous='', toast='', timer, stopping=false;
function element(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n;}
function button(label,fn,cls='',disabled=false){const b=element('button',cls,label);b.type='button';b.disabled=disabled;b.onclick=fn;return b;}
function say(s,bad=false){el('notice').hidden=!s;el('notice').textContent=s;el('notice').className=bad?'notice bad':'notice';}
async function call(cmd,body){
  const method=body===undefined?'GET':'POST';
  const response=await fetch('/api/'+cmd,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})});
  const r=await response.json();if(!response.ok)throw new Error(r.error||'本机连接器未接受此操作。');return r;
}
async function sync(force=false){if(stopping)return;try{const s=await call('state');const h=JSON.stringify(s);if(force||h!==previous){previous=h;state=s;draw();}}catch(e){say(e.message||'无法连接。请从本机启动器重新打开。',true);}}
async function act(cmd,body={}){try{await call(cmd,body);await sync(true);}catch(e){say(e.message,true);}}
async function copy(value){try{await navigator.clipboard.writeText(value);toast='已复制';say(toast);clearTimeout(timer);timer=setTimeout(()=>{toast='';draw();},1500);}catch{say('系统未允许写入剪贴板，请检查本机浏览器的剪贴板权限。',true);}}
function field(name,value,fn){const n=element('div','field');n.append(element('span','',name),element('code','',value),button('复制',fn));return n;}
function config(slug){
  const n=element('div','config');
  n.append(element('p','','在 Marvis 的「配置自定义模型」中保存这三项，再在新对话右下角选中 '+slug+'。'));
  n.append(field('接口地址',state.endpoint,()=>copy(state.endpoint)),field('模型名称',slug,()=>copy(slug)),field('API Key','••••••••',async()=>{try{const v=await call('pairing',{});await copy(v.key);}catch(e){say(e.message,true);}}));return n;
}
function row(m){
  const n=element('div','modelrow'),top=element('div','top'),a=element('div','actions');
  top.append(element('strong','modelname',m.slug),a);n.append(top);
  const busy=Boolean(state.busy||state.jobs.length);
  for(const [kind,label] of [['text','测试对话'],['tool','测试工具']]){
    const id=m.slug+'/'+kind;
    a.append(button(state.jobs.includes(id)?'测试中…':label,()=>act('test',{model:m.slug,kind}),'linkbtn',busy||!state.sharing));
  }
  a.append(button(configModel===m.slug?'收起配置':'接入 Marvis',()=>{configModel=configModel===m.slug?'':m.slug;draw();}),
    button('移除',()=>act('remove',{model:m.slug}),'linkbtn danger',busy));
  for(const [k,label] of [['text','对话'],['tool','工具']]){
    const v=state.checks[m.slug+'/'+k];if(v)n.append(element('div','result'+(v.ok?'':' bad'),label+' · '+v.detail+(v.ms?' · '+(v.ms/1000).toFixed(1)+' 秒':'')));
  }
  if(configModel===m.slug)n.append(config(m.slug));return n;
}
function draw(){
  if(!state)return;const s=state,busy=Boolean(s.busy||s.jobs.length);
  say(toast||s.busy||s.notice||'');
  el('identity').textContent=s.signed?(s.identity||'当前账号'):'尚未登录';
  el('grant').textContent=s.signed?(s.sharing?'已授权使用 ChatGPT 套餐':'尚未授权使用套餐'):'在这台电脑上连接自己的 ChatGPT。';
  const a=el('accounts');a.replaceChildren();
  if(s.signed)a.append(button('重新授权',()=>act('login'),'',busy),button('退出账号',()=>{if(confirm('退出这台电脑的 ChatGPT 账号，并清除本机已添加的模型？'))act('logout');},'quiet',busy));
  else a.append(button('Continue with ChatGPT',()=>act('login'),'primary',busy));
  if(s.busy==='等待浏览器授权')a.append(button('取消',()=>act('cancel-login')));
  el('models').replaceChildren(...(s.models.length?s.models.map(row):[element('div','empty',s.signed?'还没有添加模型。':'登录后可获取当前账号支持的模型。')]));
  el('addmodel').disabled=!s.sharing||busy;el('picker').hidden=!picker||!s.sharing;
  const pick=el('modelpick'), old=pick.value;pick.replaceChildren();
  for(const m of s.available.filter(m=>!s.models.some(a=>a.slug===m.slug))){const op=element('option','',m.name&&m.name!==m.slug?m.name+' · '+m.slug:m.slug);op.value=m.slug;pick.append(op);}
  if([...pick.options].some(o=>o.value===old))pick.value=old;
  el('addselected').disabled=!pick.value||busy;el('refreshmodels').disabled=busy;
  el('running').textContent=s.active?'运行中':'已暂停';el('running').className=s.active?'badge on':'badge';
  el('toggle').textContent=s.active?'暂停连接':'启用连接';el('toggle').disabled=!s.active&&(!s.sharing||!s.models.length||busy);
  el('recent').textContent=s.last?(s.last.model||'Marvis')+' · '+s.last.detail:'尚未收到 Marvis 请求';
  el('lasttime').textContent=s.last?'最近请求 '+new Date(s.last.time).toLocaleTimeString():'';
}
el('addmodel').onclick=()=>{picker=!picker;draw();if(picker && !state.available.length)act('catalog');};
el('refreshmodels').onclick=()=>act('catalog');el('closepicker').onclick=()=>{picker=false;draw();};
el('addselected').onclick=async()=>{const model=el('modelpick').value;configModel=model;picker=false;await act('add',{model});};
el('toggle').onclick=()=>act(state.active?'pause':'enable');
el('quit').onclick=async()=>{if(!confirm('停止本机连接器并退出？'))return;try{await call('quit',{});stopping=true;say('已退出连接器，可以关闭窗口。');document.querySelectorAll('button').forEach(b=>b.disabled=true);}catch(e){say(e.message,true);}};
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
sync();setInterval(()=>{if(!document.hidden)sync();},2500);
