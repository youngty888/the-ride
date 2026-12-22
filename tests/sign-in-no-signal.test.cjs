const {test}=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','auth.js'),'utf8');

async function submit(view,fetch,timers={setTimeout(){},clearTimeout(){}}){
  let handler; const status={textContent:'',hidden:true,classList:{toggle(){}}};
  const button={disabled:false};
  const form={dataset:{view},hidden:false,addEventListener:(_,fn)=>{handler=fn;},querySelector:()=>button};
  const ctx=vm.createContext({URLSearchParams,encodeURIComponent,JSON,fetch,AbortController,...timers,
    FormData:class{get(){return 'x';}},
    document:{querySelectorAll:s=>s==='.auth-form'?[form]:[],querySelector:()=>null,
      getElementById:id=>id==='authStatus'?status:{addEventListener(){}}},
    window:{SICC_RIDE_SUPABASE:{url:'https://example.test',anonKey:'fake'}},
    RideSessionStore:{getItem:()=>null,setItem(){},removeItem(){}},
    location:{search:'',hash:'',origin:'https://example.test',pathname:'/auth.html'},history:{replaceState(){}}});
  vm.runInContext(source,ctx);
  await handler({preventDefault(){}});
  return {text:status.textContent,disabled:button.disabled};
}

test('no signal shows a plain message and the button works again',async()=>{
  for(const view of ['login','signup','recovery']){
    const r=await submit(view,async()=>{throw new TypeError('Failed to fetch');});
    assert.equal(r.text,'Could not reach the sign-in server. Check your signal and try again.',view);
    assert.equal(r.disabled,false);
  }
});

test('a real answer from the server is still shown as it is',async()=>{
  const r=await submit('login',async()=>({ok:false,json:async()=>({error_description:'Invalid login credentials'})}));
  assert.equal(r.text,'Invalid login credentials');
});

test('a request that hangs is given up on and the button works again',async()=>{
  // Fire the 20 second limit right away.
  const timers={setTimeout:(fn,ms)=>{if(ms===20000)queueMicrotask(fn);},clearTimeout(){}};
  const aborted=signal=>new Promise((_,reject)=>{const fail=()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'}));
    if(signal.aborted)fail();else signal.addEventListener('abort',fail);});
  const hangs={
    'no answer':(_,{signal})=>aborted(signal),
    'answer stops part way':async(_,{signal})=>({ok:true,json:()=>aborted(signal)})
  };
  for(const [name,fetch] of Object.entries(hangs)){
    const r=await submit('login',fetch,timers);
    assert.equal(r.text,'Could not reach the sign-in server. Check your signal and try again.',name);
    assert.equal(r.disabled,false,name);
  }
});
