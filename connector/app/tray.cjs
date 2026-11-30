'use strict';
const path=require('node:path'), fs=require('node:fs'), {spawn}=require('node:child_process'), readline=require('node:readline');

function createTray({open,quit,command,args=[]}){
  const mac=process.platform==='darwin'&&!command;
  const binary=command||(mac?'/usr/bin/osascript':path.resolve(__dirname,'../bin','MarvisTray.exe'));
  const launchArgs=mac?['-l','JavaScript',path.resolve(__dirname,'../src/menu-mac.js'),String(process.pid)]:args;
  let child,ready=false,closing=false,opening=false;
  function start(){
    if(child||closing||(!command&&!fs.existsSync(binary)))return;
    const processHandle=spawn(binary,launchArgs,{stdio:['pipe','pipe','ignore'],windowsHide:true});
    child=processHandle;
    const lines=readline.createInterface({input:processHandle.stdout});
    lines.on('line',line=>{
      if(closing)return;
      if(line==='ready')ready=true;
      if(line==='open'&&!opening){
        opening=true;Promise.resolve().then(open).catch(()=>{}).finally(()=>{opening=false;});
      }
      if(line==='quit')Promise.resolve().then(quit).catch(()=>{});
    });
    function ended(){lines.close();if(child===processHandle){child=undefined;ready=false;}}
    processHandle.once('error',ended);processHandle.once('exit',ended);
    processHandle.stdin.on('error',()=>{});
  }
  function stop(){
    closing=true;
    if(!child)return;
    const current=child;current.stdin.end();
    const kill=setTimeout(()=>{if(current.exitCode===null && current.signalCode===null)current.kill();},1200);
    kill.unref();current.once('exit',()=>clearTimeout(kill));ready=false;
  }
  return {start,stop,get ready(){return ready;}};
}
module.exports={createTray};
