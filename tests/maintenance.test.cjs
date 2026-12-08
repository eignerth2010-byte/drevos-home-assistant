/* Isolated state/request regression tests; actual DOM interactions use the browser fixture. */
const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const source=fs.readFileSync('custom_components/drevos/www/drevos-maintenance.js','utf8');
function fixture(){
  class Node{constructor(){this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.dataset={};this.children=[];this.listeners={};this.options=[];}append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}addEventListener(k,v){this.listeners[k]=v;}setAttribute(k,v){this[k]=v;}focus(){}select(){}}
  const nodes=new Map();const get=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);};get('channel').value='chamber';get('channel').options=[new Node(),new Node()];
  class Element{constructor(){this.isConnected=true;}attachShadow(){this.shadowRoot={getElementById:get,querySelectorAll:()=>[]};}}
  const classes=new Map(),document={hidden:false,addEventListener(){},removeEventListener(){},createElement:()=>new Node()};
  const time={now:Date.now()};class Clock extends Date{static now(){return time.now;}}
  const context={HTMLElement:Element,document,navigator:{clipboard:{writeText:async()=>{}}},Date:Clock,setInterval:()=>1,clearInterval(){},customElements:{get:k=>classes.get(k),define:(k,v)=>classes.set(k,v)}};
  vm.runInNewContext(source,context);const ui=new(classes.get('drevos-maintenance'))();
  const calls=[];let respond=async payload=>({available:true,active:false,code:null});
  const hass={language:'de',user:{is_admin:true},callWS:async message=>{calls.push(JSON.parse(JSON.stringify(message)));return respond(message.payload);}};
  ui._hass=hass;ui._gateway='oven_a';ui._active=true;
  return {ui,get,time,calls,hass,document,context,setRespond:fn=>respond=fn};
}
function active(f,seconds=900){f.ui._status={available:true,active:true,connected:true,expiresAt:f.time.now/1000+seconds,code:'DVS1-SYNTHETIC-EXPIRED-FIXTURE'};f.ui.tick();}

test('ordinary user cannot request or display an owner code',async()=>{
  const f=fixture();active(f);f.ui.hass={...f.hass,user:{is_admin:false}};
  assert.equal(f.get('content').hidden,true);assert.equal(f.get('code').value,'');
  await f.ui.refresh();assert.equal(f.calls.length,0);
});
test('grant requires explicit checkbox; double click sends one exact 15 minute action',async()=>{
  const f=fixture();f.ui._status={available:true,active:false};f.ui.controls();await f.ui.start();assert.equal(f.calls.length,0);
  let release;f.setRespond(()=>new Promise(r=>release=r));f.get('grant').checked=true;f.ui.controls();
  const first=f.ui.start();await f.ui.start();assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls[0],{type:'drevos/maintenance',gateway_id:'oven_a',payload:{action:'start',grant:'full-system-access',duration:900}});
  release({available:true,active:true,expiresAt:f.time.now/1000+900,code:'synthetic'});await first;assert.equal(f.get('grant').checked,false);
});
test('countdown expires visibly and clears code without sending a stop or oven command',()=>{
  const f=fixture();active(f,2);assert.match(f.get('remaining').textContent,/0:02/);f.time.now+=1000;f.ui.tick();assert.match(f.get('remaining').textContent,/0:01/);
  f.time.now+=1000;f.ui.tick();assert.equal(f.get('code').value,'');assert.equal(f.get('private').hidden,true);assert.match(f.get('support-state').textContent,/ausgeschaltet/);assert.equal(f.calls.length,0);
});
test('stop remains available during a slow comparison, with no repeat of the read',async()=>{
  const f=fixture();active(f);let release;
  f.setRespond(payload=>payload.action==='verification-read'?new Promise(r=>release=r):Promise.resolve({available:true,active:false,code:null}));
  const read=f.ui.readValues();assert.equal(f.get('stop').disabled,false);await f.ui.stop();assert.equal(f.get('code').value,'');
  release({id:'a'.repeat(32),available:true,observedAt:f.time.now/1000,values:{}});await read;
  assert.deepEqual(f.calls.map(c=>c.payload.action),['verification-read','stop']);assert.equal(f.ui._status.active,false);
});
test('old status response cannot resurrect a code after owner stop',async()=>{
  const f=fixture();active(f);let release;
  f.setRespond(payload=>payload.action==='status'?new Promise(r=>release=r):Promise.resolve({available:true,active:false,code:null}));
  const polling=f.ui.refresh();await f.ui.stop();release({available:true,active:true,expiresAt:f.time.now/1000+900,code:'stale'});await polling;
  assert.equal(f.ui._status.active,false);assert.equal(f.get('code').value,'');
});
test('gateway switch discards late results and never applies old identity to new oven',async()=>{
  const f=fixture();let release;f.setRespond(()=>new Promise(r=>release=r));const request=f.ui.refresh();
  f.ui._active=false;f.ui.selectGateway('oven_b');release({available:true,active:true,expiresAt:f.time.now/1000+900,code:'old'});await request;
  assert.equal(f.get('code').value,'');assert.equal(f.ui._gateway,'oven_b');assert.equal(f.calls[0].gateway_id,'oven_a');
});
test('leaving or hiding clears private code but never revokes the shared owner session',()=>{
  const f=fixture();active(f);f.ui.active=false;assert.equal(f.get('code').value,'');assert.equal(f.calls.length,0);
});
test('uncertain activation is not retried and exposes status recovery',async()=>{
  const f=fixture();f.ui._status={available:true};f.get('grant').checked=true;f.ui.controls();f.setRespond(async()=>{throw {code:'request_failed'};});
  await f.ui.start();assert.equal(f.calls.length,1);assert.match(f.get('error').textContent,/Status aktualisieren/);assert.equal(f.get('start').disabled,true);
});
test('old Pi reports required update and blocks mutation controls',async()=>{
  const f=fixture();f.setRespond(async()=>{throw {code:'pi_update_required'};});await f.ui.refresh();
  assert.equal(f.get('update').hidden,false);assert.equal(f.get('start').disabled,true);assert.equal(f.get('sample').disabled,true);
});
test('expired comparison cannot be saved and does not lose its entered checks',()=>{
  const f=fixture();f.ui._status={available:true};f.ui._snapshot={id:'a'.repeat(32),observedAt:f.time.now/1000-301};f.ui._checks=Object.fromEntries(Array.from({length:15},(_,i)=>[i,{status:'correct',display:''}]));
  f.ui.tick();assert.equal(f.get('save').disabled,true);assert.equal(Object.keys(f.ui._checks).length,15);assert.match(f.get('observed').textContent,/abgelaufen/);
});
test('unrelated HA updates retain typed display value and in-progress comparison selections',()=>{
  const f=fixture();f.get('display').value='17,5';const checks={one:{status:'different',display:'55'}};f.ui._checks=checks;f.ui._timer=1;
  f.ui.hass={...f.hass,states:{unrelated:{state:'new'}}};assert.equal(f.get('display').value,'17,5');assert.equal(f.ui._checks,checks);
});
test('duplicate register matches never report successful adoption',async()=>{
  const f=fixture();f.ui._status={available:true};f.get('display').value='17,5';f.ui.controls();
  f.setRespond(async payload=>payload.action==='search-start'?{search:'a'.repeat(32)}:{comparisons:3,candidates:[301,311],varied:true,adopted:false});
  await f.ui.sample();assert.match(f.get('search-result').textContent,/Mehrdeutige Zuordnung/);assert.doesNotMatch(f.get('search-result').textContent,/gespeichert/);
  assert.deepEqual(f.calls.map(c=>c.payload.action),['search-start','search-sample']);
});
