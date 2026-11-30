// Fill the visible, empty "new custom model" form in Marvis using macOS Accessibility.
ObjC.import('Foundation');
function run(){
  const result=phase=>JSON.stringify({phase});
  try{
    const b=$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
    const d=JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(b,$.NSUTF8StringEncoding)));
    if(d.endpoint!=='http://127.0.0.1:48932/v1/chat/completions'||!/^mvg-[a-zA-Z0-9_-]{43}$/.test(d.key)||typeof d.model!=='string')return result('needs_marvis_ui');
    const proc=Application('System Events').applicationProcesses.whose({frontmost:true})()[0];
    if(!proc||!['Marvis','马维斯','Marvis马维斯'].includes(proc.name()))return result('form_not_open');
    const wins=proc.windows();if(!wins.length)return result('form_not_open');
    function attr(e,name){try{return e.attributes.byName(name).value();}catch{return '';}}
    const all=wins[0].entireContents();if(all.length>2500)return result('needs_marvis_ui');
    const fields={},save=[];let fresh=false;
    for(const e of all){
      if(attr(e,'AXHidden')===true)continue;
      const role=attr(e,'AXRole'),title=attr(e,'AXTitle')||'',desc=attr(e,'AXDescription')||'';
      if(title==='上一步'||desc==='上一步'||(role==='AXStaticText'&&attr(e,'AXValue')==='上一步'))fresh=true;
      if(role==='AXButton'&&/^(保存|验证并保存|保存配置)$/.test(title||desc))save.push(e);
      if(!['AXTextField','AXSecureTextField','AXTextArea'].includes(role))continue;
      const label=[title,desc,attr(e,'AXPlaceholderValue'),attr(e,'AXIdentifier')].join(' ');
      let name;
      if(role==='AXSecureTextField'||attr(e,'AXSubrole')==='AXSecureTextField'||/API\s*key/i.test(label))name='key';
      else if(/api\.example\.com\/v1\/chat\/completions|接口地址|请求地址/.test(label))name='endpoint';
      else if(!/展示|备注|显示/.test(label)&&/输入模型参数值|填写模型名称|模型名称|模型\s*ID/i.test(label))name='model';
      if(name){if(fields[name])return result('needs_marvis_ui');fields[name]=e;}
    }
    if(!fresh||save.length!==1||Object.keys(fields).length!==3)return result('form_not_open');
    for(const n of ['endpoint','model'])if(attr(fields[n],'AXValue'))return result('form_not_empty');
    for(const n of ['endpoint','model','key'])fields[n].value=d[n];
    if(attr(fields.endpoint,'AXValue')!==d.endpoint||attr(fields.model,'AXValue')!==d.model)return result('needs_marvis_ui');
    save[0].actions.byName('AXPress').perform();return result('saved_requested');
  }catch{return result('needs_marvis_ui');}
}
