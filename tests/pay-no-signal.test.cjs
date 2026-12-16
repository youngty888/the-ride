// A buyer signing in to their payments with no signal gets plain words, not the browser's.
const {test}=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'..','pay','pay.js'),'utf8');

async function signIn(error){
  const els={};
  const el=()=>({hidden:true,value:'x',textContent:'',on:{},classList:{toggle(){}},addEventListener(type,fn){this.on[type]=fn;}});
  const get=id=>els[id]||(els[id]=el());
  vm.runInNewContext(code,{window:{PpCalc:{}},document:{getElementById:get},
    ShApi:{verify:async()=>{throw Object.assign(new Error('Sign in to continue.'),{status:401});},signIn:async()=>{throw error;}}});
  await get('mySignInForm').on.submit({preventDefault(){},submitter:el()});
  return get('myMsg').textContent;
}

test('no signal and timeouts say to check your signal',async()=>{
  for(const error of [new TypeError('Failed to fetch'),Object.assign(new Error('signal timed out'),{name:'TimeoutError'})]){
    assert.equal(await signIn(error),'Could not reach the shop. Check your signal and try again.');
  }
});

test('answers from the server keep their own message',async()=>{
  assert.equal(await signIn(Object.assign(new Error('bad'),{status:400})),'That email and password did not match.');
  assert.equal(await signIn(Object.assign(new Error('Email not confirmed'),{status:403})),'Email not confirmed');
});
