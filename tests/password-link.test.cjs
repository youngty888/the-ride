const {test}=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');

async function open(hash){
  let went=null, calls=0;
  const ctx=vm.createContext({Date,JSON,atob,AbortSignal,RideSessionStore:{getItem:()=>null},
    window:{SICC_RIDE_SUPABASE:{url:'https://example.test',anonKey:'fake'}},
    location:{hash,replace:v=>{went=v;}},fetch:async()=>{calls++;return {ok:false};}});
  vm.runInContext(read('auth-guard.js')+'\nthis.A=RideAuth;',ctx);
  const result=await ctx.A.ready;
  return {went,result,calls};
}

test('a reset or invite link that lands on the app goes to the set-password page with its token',async()=>{
  for(const hash of ['#access_token=abc&refresh_token=r&type=recovery','#type=invite&access_token=abc']){
    const r=await open(hash);
    assert.equal(r.went,'auth.html?mode=invite'+hash);
    assert.equal(r.result,null);
    assert.equal(r.calls,0);
  }
});

test('other addresses still go to the normal sign-in page',async()=>{
  for(const hash of ['','#map','#access_token=abc&type=signup','#type=recovery']){
    assert.equal((await open(hash)).went,'auth.html',hash);
  }
});

test('reset emails ask for the set-password page in the address, not the body',()=>{
  for(const f of ['auth.js','supabase/functions/shopify-orders-paid/index.ts']){
    const code=read(f);
    assert.match(code,/\/auth\/v1\/recover\?redirect_to=\$\{back\}/,f);
    assert.doesNotMatch(code,/redirect_to:/,f);
  }
});
