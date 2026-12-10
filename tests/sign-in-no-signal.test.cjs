const {test}=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'..','auth.js'),'utf8');

async function submit(view,fetch){
  let handler; const status={textContent:'',hidden:true,classList:{toggle(){}}};
  const button={disabled:false};
  const form={dataset:{view},hidden:false,addEventListener:(_,fn)=>{handler=fn;},querySelector:()=>button};
  const ctx=vm.createContext({URLSearchParams,encodeURIComponent,JSON,fetch,setTimeout(){},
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
