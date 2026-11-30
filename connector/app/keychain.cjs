'use strict';
const {spawnSync}=require('node:child_process');
const {randomBytes,createCipheriv,createDecipheriv}=require('node:crypto');
const service='MarvisGPTConnector.Local.v1', account='wrapping-key-v1';
const aad=Buffer.from('MarvisGPTConnector:v1:keychain');
function keychainCodec(run=(args,input)=>spawnSync('/usr/bin/security',args,{input,encoding:'utf8',timeout:90000,maxBuffer:65536})) {
  let key;
  function lookup() {
    const result=run(['find-generic-password','-s',service,'-a',account,'-w']);
    if(result.status===44)return null; // errSecItemNotFound
    if(result.status!==0 || !/^[0-9a-f]{64}$/i.test(String(result.stdout).trim()))throw new Error('无法读取登录钥匙串。请在本机解锁钥匙串后重试。');
    return Buffer.from(result.stdout.trim(),'hex');
  }
  function master(create) {
    if(key)return key;
    key=lookup();
    if(!key && create){
      // Keep key bytes out of process arguments. Do not replace an existing wrapping key.
      const value=randomBytes(32).toString('hex');
      run(['-i'],'add-generic-password -s '+service+' -a '+account+' -w '+value+'\n');
      key=lookup();
    }
    if(!key)throw new Error('本机钥匙串缺少此连接器的加密密钥。');
    return key;
  }
  return {isAvailable:()=>true,
    encrypt(text){
      const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',master(true),nonce);cipher.setAAD(aad);
      const body=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
      return Buffer.concat([Buffer.from([1]),nonce,cipher.getAuthTag(),body]);
    },
    decrypt(bytes){
      if(bytes.length<29||bytes[0]!==1)throw new Error('登录密文格式无效。');
      const dec=createDecipheriv('aes-256-gcm',master(false),bytes.subarray(1,13));dec.setAAD(aad);dec.setAuthTag(bytes.subarray(13,29));
      return Buffer.concat([dec.update(bytes.subarray(29)),dec.final()]).toString('utf8');
    }
  };
}
module.exports={keychainCodec};
