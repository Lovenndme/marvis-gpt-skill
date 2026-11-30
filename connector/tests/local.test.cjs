'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {settings,codec}=require('../app/local.cjs');
test('two fresh installations generate distinct keys, and settings survive a restart as DPAPI ciphertext', {skip:process.platform!=='win32'},t=>{
  const dirs=[0,1].map(()=>fs.mkdtempSync(path.join(os.tmpdir(),'marvis-gpt-qa-')));
  t.after(()=>{for(const dir of dirs){const f=path.join(dir,'settings.dpapi');if(fs.existsSync(f))fs.unlinkSync(f);fs.rmdirSync(dir);}});
  const first=settings(dirs[0]), second=settings(dirs[1]);
  assert.notEqual(first.get().key,second.get().key);
  first.setModels([{slug:'sample-model',name:'Sample model'}]);const raw=fs.readFileSync(path.join(dirs[0],'settings.dpapi'));
  assert.equal(raw.includes(Buffer.from(first.get().key)),false);assert.equal(raw.includes(Buffer.from('sample-model')),false);
  assert.deepEqual(settings(dirs[0]).get(),first.get());
});
test('credential helper decrypts under this Windows user and rejects unrelated ciphertext', {skip:process.platform!=='win32'},()=>{
  const text='synthetic-test-text';const c=codec().encrypt(text);
  assert.equal(c.includes(Buffer.from(text)),false); assert.equal(codec().decrypt(c),text);assert.throws(()=>codec().decrypt(Buffer.from('not-ciphertext')));
});
