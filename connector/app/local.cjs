'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomBytes } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { createSiwcAuth, SIWC_ISSUER, SIWC_RESOURCE_URL, formatSiwcError } = require('./auth.cjs');
const mac = process.platform === 'darwin';
const os = require('node:os');
const dataDir = mac ? path.join(os.homedir(),'Library','Application Support','MarvisGPTConnector') : path.join(process.env.LOCALAPPDATA || os.homedir(), 'MarvisGPTConnector');
const vault = path.resolve(__dirname, '../bin/Vault.exe');
function codec() {
  if(mac)return require('./keychain.cjs').keychainCodec();
  let cipher, plain;
  function transform(mode, bytes) {
    const result = spawnSync(vault, [mode], { input: bytes.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
    if (result.status !== 0 || result.error) throw new Error('Windows 未能保护或读取当前用户的凭据。');
    return Buffer.from(result.stdout, 'base64');
  }
  return {
    isAvailable: () => process.platform === 'win32' && fs.existsSync(vault),
    encrypt(s) { const b = transform('protect', Buffer.from(s)); cipher = b; plain = s; return b; },
    decrypt(b) { if (!cipher || !cipher.equals(b)) { plain = transform('unprotect', b).toString('utf8'); cipher = Buffer.from(b); } return plain; },
  };
}
function launchBrowser(url, panel=false) {
  const dest = new URL(url);
  const valid=panel ? dest.protocol==='http:' && dest.hostname==='127.0.0.1' && dest.pathname==='/' : dest.origin===SIWC_ISSUER;
  if(!valid || dest.username || dest.password) throw new Error('网址无效。');
  let browser,args;
  if(mac){
    browser='/usr/bin/open';
    const hasChrome=fs.existsSync('/Applications/Google Chrome.app') || fs.existsSync(path.join(os.homedir(),'Applications/Google Chrome.app'));
    args=['-a',hasChrome?'Google Chrome':'Safari',url];
  }else{
  const installations = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const chrome = installations.map(dir => path.join(dir, 'Google/Chrome/Application/chrome.exe')).find(p => fs.existsSync(p));
  const edge = installations.map(dir => path.join(dir, 'Microsoft/Edge/Application/msedge.exe')).find(p => fs.existsSync(p));
  browser = chrome || edge;
  if (!browser) throw new Error('请安装 Chrome 或 Microsoft Edge 以打开登录页面。');
  args=panel?['--app='+url,'--window-size=860,820']:[url];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(browser, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.once('error', () => reject(new Error('浏览器未能打开。')));
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
function createAuth() {
  return createSiwcAuth({ storageFile: path.join(dataDir, mac?'login.keychain.json':'login.dpapi.json'), encryption: codec(), openBrowser:url=>launchBrowser(url) });
}
function settings(directory = dataDir, enc = codec(), filename = mac?'settings.keychain':'settings.dpapi') {
  const file = path.join(directory, filename);
  let data;
  function save(next) {
    fs.mkdirSync(directory, { recursive: true, mode:0o700 });
    const temp = file + '.' + randomUUID() + '.tmp';
    try { fs.writeFileSync(temp, enc.encrypt(JSON.stringify(next)), { flag: 'wx', mode:0o600 }); fs.renameSync(temp, file); data = next; }
    finally { fs.rmSync(temp, { force: true }); }
  }
  try { data = JSON.parse(enc.decrypt(fs.readFileSync(file))); }
  catch (err) {
    if (err.code !== 'ENOENT') throw new Error('无法读取连接器的本机设置。');
    save({ key: 'mvg-' + randomBytes(32).toString('base64url'), models:[] });
  }
  if (typeof data.key !== 'string' || !/^mvg-[A-Za-z0-9_-]{43}$/.test(data.key)) throw new Error('本机配对信息损坏。');
  if(!Array.isArray(data.models)){
    const old=typeof data.model==='string'&&data.model?data.model:null;
    save({key:data.key,models:old?[{slug:old,name:old}]:[],legacyModel:old});
  }
  return {get:()=>({...data,models:data.models.map(m=>({...m}))}),
    setEnabled(enabled){if(data.enabled!==enabled)save({...data,enabled});},
    setModels(models){save({...data,models,legacyModel:models.some(m=>m.slug===data.legacyModel)?data.legacyModel:null});}};
}
async function catalog(auth, signal) {
  const token = await auth.getAccessToken(signal);
  const response = await fetch(SIWC_RESOURCE_URL + '/models', { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: signal || AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw formatSiwcError(body, response.status);
  if (!Array.isArray(body?.models)) throw new Error('ChatGPT 返回的模型列表格式有变化。');
  const models = body.models.filter(m => m.visibility === 'list' && typeof m.slug === 'string' && m.slug && m.slug.length <= 160).map(m => ({ slug: m.slug, name: typeof m.display_name === 'string' ? m.display_name : m.slug }));
  if (!models.length) throw new Error('此账号没有可用于连接器的套餐模型。');
  return models;
}
// Node's external fetch can use a system proxy. Local credentials must always travel directly over loopback.
function postLocal(url, headers, body, timeout=15000) {
  const target=new URL(url);
  if(target.protocol!=='http:' || target.hostname!=='127.0.0.1' || target.username || target.password)throw new Error('需要本机回环地址。');
  return new Promise((resolve,reject)=>{
    const req=require('node:http').request(target,{method:'POST',headers,signal:AbortSignal.timeout(timeout)},res=>{
      const parts=[];let size=0;
      res.on('data',c=>{size+=c.length;if(size>2*1024*1024){res.destroy(new Error('本机测试回复过长。'));return;}parts.push(c);});
      res.on('error',reject);
      res.on('end',()=>resolve(new Response(parts.length?Buffer.concat(parts):null,{status:res.statusCode,headers:res.headers})));
    });req.on('error',reject);req.end(body);
  });
}
function hasSettings(){return fs.existsSync(path.join(dataDir,mac?'settings.keychain':'settings.dpapi'));}
module.exports = { createAuth, catalog, codec, settings, hasSettings, dataDir, launchBrowser, postLocal };
