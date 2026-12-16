const {test}=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'..','auth.js'),'utf8');

// Opens auth.html at the given address, with someone possibly already signed in.
function open(search,hash,session=null){
  const el=()=>({hidden:true,textContent:'',classList:{toggle(){}},addEventListener(){},focus(){}});
  const forms=['login','signup','invite','recovery'].map(view=>({...el(),dataset:{view}}));
  const status=el(), signOut=el();
  vm.runInNewContext(code,{URLSearchParams,JSON,
    window:{SICC_RIDE_SUPABASE:{url:'https://example.test',anonKey:'fake'}},
    RideSessionStore:{getItem:()=>session,setItem(){},removeItem(){}},
    location:{search,hash,pathname:'/auth.html'},history:{replaceState(){}},
    document:{querySelectorAll:s=>s==='.auth-form'?forms:[],querySelector:()=>null,
      getElementById:id=>id==='authStatus'?status:signOut}});
  return {view:forms.find(f=>!f.hidden).dataset.view,message:status.hidden?'':status.textContent};
}

test('an expired reset link asks for a new one, even when someone is signed in',()=>{
  const signedIn=JSON.stringify({access_token:'abc'});
  const error='error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
  for(const [search,hash] of [['?mode=invite','#'+error],['?mode=invite&'+error,'']]){
    const r=open(search,hash,signedIn);
    assert.equal(r.view,'recovery');
    assert.match(r.message,/expired or was already used/);
  }
});

test('working links and normal visits are unchanged',()=>{
  assert.deepEqual(open('?mode=invite','#access_token=abc&type=recovery'),{view:'invite',message:''});
  assert.deepEqual(open('',''),{view:'login',message:''});
  assert.deepEqual(open('?mode=signup',''),{view:'signup',message:''});
});
