/* Actual card workflows with isolated HA/DOM; no connection to a real oven. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('custom_components/drevos/www/drevos-smoker-card.js','utf8');
function fixture({extended=true,language='de'}={}){
  const classes=new Map(),nodes=new Map();
  function node(id){
    if(!nodes.has(id))nodes.set(id,{value:'',checked:false,hidden:true,textContent:'',disabled:false,dataset:{},classList:{toggle(){}},focus(){},blur(){},querySelector(selector){return node(id+selector);}});
    return nodes.get(id);
  }
  class Element{isConnected=true;attachShadow(){return this.shadowRoot={addEventListener(){},querySelector:node,getElementById:node};}}
  const document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  vm.runInNewContext(source,{HTMLElement:Element,customElements:{get:k=>classes.get(k),define:(k,v)=>classes.set(k,v)},window:{},document,console,setTimeout,clearTimeout});
  const card=new (classes.get('drevos-smoker-card'))();card.config={language};card.render=()=>{};card.message=(text,error)=>card.feedback={text,error};
  card._map={kammertemperatur_soll:'number.fixture_target',heizelement:'switch.fixture_heat',luefter:'switch.fixture_fan'};
  const attrs={drevos_gateway_id:'oven_a',drevos_thermal_supported:true,drevos_thermal_mode:extended?'extended':'standard',drevos_chamber_max_c:extended?150:120,drevos_thermal_revision:'a'.repeat(32)};
  const calls=[],services=[];
  const listeners=new Map();
  const connection={connected:true,addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},emit(name){for(const fn of listeners.get(name)||[])fn();}};
  const respond=async payload=>{
    if(payload.action==='status')return {version:1,mode:extended?'extended':'standard',maxChamberC:extended?150:120,revision:'a'.repeat(32)};
    if(payload.action==='prepare')return {ticket:'b'.repeat(32),stage:0,expiresIn:120,chamberTargetC:150,name:payload.name,value:payload.value};
    if(payload.action==='confirm')return payload.stage===1?{ticket:'b'.repeat(32),stage:1}:{authorization:'c'.repeat(32),expiresIn:15};
    return {available:true};
  };
  attrs.drevos_key='kammertemperatur_soll';
  card._hass={user:{id:'admin_a',is_admin:true},connection,connected:true,states:{
    'number.fixture_target':{entity_id:'number.fixture_target',state:'100',attributes:attrs},
    'switch.fixture_heat':{entity_id:'switch.fixture_heat',state:'off',attributes:{drevos_gateway_id:'oven_a',drevos_key:'heizelement'}},
    'switch.fixture_fan':{entity_id:'switch.fixture_fan',state:'off',attributes:{drevos_gateway_id:'oven_a',drevos_key:'luefter'}},
  },callService:async(...args)=>services.push(args),callWS:async message=>{calls.push(JSON.parse(JSON.stringify(message)));return respond(message.payload);}};
  return {card,calls,services,node,document,attrs,connection,listeners};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function waitDialog(card){for(let i=0;i<10&&!card._dialog;i++)await flush();assert.ok(card._dialog,'a separate confirmation dialog must be open');}
async function confirm(card){await card.clicked({target:{closest:()=>({disabled:false,dataset:{},hasAttribute:key=>key==='data-confirm'})}});await flush();}

test('standard mode retains range120 and direct target writes, fan and heatOFF paths',async()=>{
  const f=fixture({extended:false});
  assert.equal(f.card.chamberMaximum(),120);
  assert.equal(await f.card.perform('kammertemperatur_soll','set_value',{value:120}),true);
  assert.equal(await f.card.perform('luefter','turn_on'),true);
  assert.equal(await f.card.perform('heizelement','turn_off'),true);
  assert.equal(f.services.length,3);assert.equal(f.calls.length,0);
});

for(const language of ['de','en'])test(`extended target requires two separate localized confirmations (${language})`,async()=>{
  const f=fixture({language}),c=f.card;
  assert.equal(c.chamberMaximum(),150);
  const pending=c.perform('kammertemperatur_soll','set_value',{value:150});
  await waitDialog(c);
  assert.match(f.node('.modalp').textContent,language==='de'?/Bestätigung 1 von 2/:/confirmation 1 of 2/);
  assert.equal(f.services.length,0);
  assert.deepEqual(f.calls.map(c=>c.payload.action),['status','prepare']);
  assert.equal(await c.perform('luefter','turn_on'),false);
  await confirm(c);await waitDialog(c);
  assert.match(f.node('.modalp').textContent,language==='de'?/Bestätigung 2 von 2/:/confirmation 2 of 2/);
  assert.deepEqual(f.calls.map(c=>c.payload.action),['status','prepare','confirm']);
  await confirm(c);assert.equal(await pending,true);
  assert.deepEqual(f.calls.map(c=>c.payload.action),['status','prepare','confirm','confirm','execute']);
  assert.deepEqual(f.calls.at(-1),{type:'drevos/thermal',gateway_id:'oven_a',payload:{action:'execute',name:'kammertemperatur_soll',value:'150',thermalAuthorization:'c'.repeat(32)}});
  assert.equal(c.state('kammertemperatur_soll').state,'100');
});

for(const stage of [1,2])test(`cancelling extended confirmation${stage} never writes a target`,async()=>{
  const f=fixture(),c=f.card,pending=c.perform('kammertemperatur_soll','set_value',{value:90});
  await waitDialog(c);if(stage===2){await confirm(c);await waitDialog(c);}
  c.cancelDialog();assert.equal(await pending,false);
  assert.equal(f.calls.some(c=>c.payload.action==='execute'),false);assert.equal(f.services.length,0);assert.equal(c._pending,false);
});

test('heating starts only after two additional confirmations showing frozen backend target',async()=>{
  const f=fixture(),c=f.card,pending=c.perform('heizelement','turn_on');
  await waitDialog(c);assert.match(f.node('.modalp').textContent,/150 °C/);
  await confirm(c);await waitDialog(c);assert.equal(f.calls.some(c=>c.payload.action==='execute'),false);
  await confirm(c);assert.equal(await pending,true);
  assert.equal(f.calls.at(-1).payload.name,'heizelement');assert.equal(f.calls.at(-1).payload.value,'ON');
  const before=f.calls.length;assert.equal(await c.perform('heizelement','turn_off'),true);
  assert.equal(f.calls.length,before);assert.equal(f.services.at(-1)[1],'turn_off');
});

for(const fault of ['hidden','disconnect','gateway','revision','admin'])test(`${fault} during confirmation cannot dispatch a protected command`,async()=>{
  const f=fixture(),c=f.card,pending=c.perform('heizelement','turn_on');await waitDialog(c);
  if(fault==='hidden'){f.document.visibilityState='hidden';c._thermalVisibility();}
  if(fault==='disconnect'){c.isConnected=false;c.disconnectedCallback();}
  if(fault==='gateway')c._map.heizelement='switch.other_gateway';
  if(fault==='revision')f.attrs.drevos_thermal_revision='e'.repeat(32);
  if(fault==='admin')c._hass.user.is_admin=false;
  if(c._dialog)await confirm(c);
  assert.equal(await pending,false);assert.equal(f.calls.some(c=>c.payload.action==='execute'),false);assert.equal(f.services.length,0);
});

test('unavailable thermal backend is not retried and direct services are never fallback',async()=>{
  const f=fixture(),c=f.card;c._hass.callWS=async message=>{f.calls.push(message);throw Error('offline');};
  assert.equal(await c.perform('kammertemperatur_soll','set_value',{value:150}),false);
  assert.equal(f.calls.length,1);assert.equal(f.services.length,0);assert.equal(c._pending,false);
});

test('old gateways do not gain150 from a forged max or a cached mode label',()=>{
  const f=fixture();f.attrs.drevos_thermal_supported=false;
  assert.equal(f.card.thermalExtended(),false);assert.equal(f.card.chamberMaximum(),120);
});

test('mode activation requires prerequisites and exactly one confirmation; does not change local mode optimistically',async()=>{
  const f=fixture({extended:false}),c=f.card;c._tab='info';
  f.node('[data-thermal-model]').value='smart50';
  await c.changeThermalMode();assert.equal(f.calls.length,1);assert.equal(f.calls[0].payload.action,'status');
  f.calls.length=0;f.node('[data-thermal-seal]').checked=true;f.node('[data-thermal-conditions]').checked=true;
  const pending=c.changeThermalMode();await waitDialog(c);assert.equal(f.calls.length,1);
  await confirm(c);await pending;
  assert.deepEqual(f.calls.map(c=>c.payload.action),['status','mode']);
  assert.deepEqual(f.calls[1].payload,{action:'mode',mode:'extended',model:'smart50',sealConfirmed:true,manufacturerConditionsConfirmed:true});
  assert.equal(c.chamberMaximum(),120);assert.equal(f.node('[data-thermal-seal]').checked,false);
});

test('mode cancellation makes no mode POST and target remains unchanged',async()=>{
  const f=fixture(),c=f.card;c._tab='info';const pending=c.changeThermalMode();await waitDialog(c);
  c.cancelDialog();await pending;assert.deepEqual(f.calls.map(c=>c.payload.action),['status']);assert.equal(f.services.length,0);
});

for(const cancel of [true,false])test(`recipe chamber value uses the same interactive proofs (${cancel?'cancelled':'confirmed'})`,async()=>{
  const f=fixture(),c=f.card;
  Object.assign(f.attrs,{min:0,max:150});
  for(const [key,state,min,max] of [['kerntemperatur_ziel','0',0,115],['rauch_soll','0',0,100],['timer_dauer','1',1,9999],['rauchbetrieb','off'],['timer_lauf','off'],['connection','on'],['controls_available','on'],['automatik','off']]){
    const id=(max?'number.':'switch.')+key;c._map[key]=id;c._hass.states[id]={entity_id:id,state,attributes:{min,max}};
  }
  const ws=c._hass.callWS;c._hass.callWS=async message=>{const result=await ws(message);if(message.payload.action==='execute')c.state('kammertemperatur_soll').state=message.payload.value;return result;};
  c._recipeDraft={phase:{durationMinutes:0},commands:[['kammertemperatur_soll',85]],binding:c.recipeBinding(),prepared:false};
  const pending=c.prepareRecipe();await waitDialog(c);
  assert.equal(f.services.length,0);assert.equal(c._recipeDraft.prepared,false);
  if(cancel)c.cancelDialog();else {await confirm(c);await waitDialog(c);await confirm(c);}
  assert.equal(await pending,!cancel);
  assert.equal(c._recipeDraft.prepared,!cancel);
  assert.equal(f.services.length,0);
  assert.equal(f.calls.filter(c=>c.payload.action==='execute').length,cancel?0:1);
  assert.ok(f.calls.every(c=>c.payload.name!=='heizelement'));
});

test('150 is accepted only with active status;151 is always rejected before any request',async()=>{
  const f=fixture();f.node('kammertemperatur_soll').value='151';
  await f.card.applyNumber('kammertemperatur_soll');assert.equal(f.calls.length,0);assert.equal(f.services.length,0);
  f.attrs.drevos_thermal_mode='standard';f.attrs.drevos_chamber_max_c=120;f.node('kammertemperatur_soll').value='150';
  await f.card.applyNumber('kammertemperatur_soll');assert.equal(f.calls.length,0);assert.equal(f.services.length,0);
});

function delayReply(f,phase){
  const ws=f.card._hass.callWS;let release=null;
  f.card._hass.callWS=async message=>{
    const result=await ws(message),p=message.payload;
    if((p.action===phase||phase==='confirm1'&&p.action==='confirm'&&p.stage===1||phase==='confirm2'&&p.action==='confirm'&&p.stage===2)&&release===null){
      await new Promise(resolve=>{release=resolve;});
    }
    return result;
  };
  return {async wait(){for(let i=0;i<10&&release===null;i++)await flush();assert.equal(typeof release,'function','the selected reply is held');},release(){release();}};
}
function interruptAndResume(f,fault){
  const c=f.card;
  if(fault==='hidden-returned'){f.document.visibilityState='hidden';c._thermalVisibility();f.document.visibilityState='visible';}
  if(fault==='admin-switched-returned'){
    c.hass={...c._hass,user:{id:'admin_b',is_admin:true}};
    c.hass={...c._hass,user:{id:'admin_a',is_admin:true}};
  }
  if(fault==='connection-replaced')c.hass={...c._hass,connection:{connected:true}};
  if(fault==='connection-reconnected'){
    f.connection.connected=false;f.connection.emit('disconnected');
    f.connection.connected=true;f.connection.emit('ready');
  }
  if(fault==='config-replaced')c.setConfig({...c.config});
  if(fault==='element-reconnected'){
    c.isConnected=false;c.disconnectedCallback();c.isConnected=true;c.connectedCallback();
  }
}

for(const phase of ['status','prepare','confirm1','confirm2'])for(const fault of ['hidden-returned','admin-switched-returned','connection-replaced','connection-reconnected','config-replaced','element-reconnected']){
  test(`in-flight ${phase} reply cannot revive a thermal flow after ${fault}`,async()=>{
    const f=fixture(),c=f.card,delayed=delayReply(f,phase);
    const pending=c.perform('heizelement','turn_on');
    if(['confirm1','confirm2'].includes(phase)){await waitDialog(c);await confirm(c);}
    if(phase==='confirm2'){await waitDialog(c);await confirm(c);}
    await delayed.wait();const before=f.calls.length;
    interruptAndResume(f,fault);delayed.release();
    assert.equal(await pending,false);
    assert.equal(f.calls.length,before,'no remaining proof or execute request may be dispatched');
    assert.equal(f.calls.some(c=>c.payload.action==='execute'),false);
    assert.equal(f.services.length,0);assert.equal(c._dialog,null);
  });
}

for(const phase of ['status','mode'])for(const fault of ['hidden-returned','admin-switched-returned','connection-replaced','connection-reconnected']){
  test(`mode flow does not resume a delayed ${phase} reply after ${fault}`,async()=>{
    const f=fixture({extended:false}),c=f.card;c._tab='info';
    f.node('[data-thermal-model]').value='smart50';f.node('[data-thermal-seal]').checked=true;f.node('[data-thermal-conditions]').checked=true;
    const delayed=delayReply(f,phase),pending=c.changeThermalMode();
    if(phase==='mode'){await waitDialog(c);await confirm(c);}
    await delayed.wait();const before=f.calls.length;
    interruptAndResume(f,fault);delayed.release();await pending;
    assert.equal(f.calls.length,before);assert.equal(c._dialog,null);
    assert.equal(f.node('[data-thermal-seal]').checked,true,'no stale success UI may acknowledge the prerequisites');
    assert.equal(f.services.length,0);
  });
}

test('a command already dispatched is reported uncertain after session invalidation during its reply',async()=>{
  const f=fixture(),c=f.card,delayed=delayReply(f,'execute'),pending=c.perform('heizelement','turn_on');
  await waitDialog(c);await confirm(c);await waitDialog(c);await confirm(c);await delayed.wait();
  interruptAndResume(f,'hidden-returned');delayed.release();assert.equal(await pending,false);
  assert.equal(f.calls.filter(c=>c.payload.action==='execute').length,1);assert.equal(c.feedback.error,true);
});

test('ordinary HA state updates with the same account and connection preserve the active confirmation flow',async()=>{
  const f=fixture(),c=f.card,pending=c.perform('heizelement','turn_on');await waitDialog(c);
  c.hass={...c._hass,user:{...c._hass.user},states:{...c._hass.states}};
  await confirm(c);await waitDialog(c);
  c.hass={...c._hass,user:{...c._hass.user},states:{...c._hass.states}};
  await confirm(c);assert.equal(await pending,true);
  assert.equal(f.calls.filter(c=>c.payload.action==='execute').length,1);
});

test('missing account or connection identity fails closed before any thermal request',async()=>{
  for(const field of ['user','connection']){
    const f=fixture();if(field==='user')delete f.card._hass.user.id;else delete f.card._hass.connection;
    assert.equal(await f.card.perform('heizelement','turn_on'),false);assert.equal(f.calls.length,0);assert.equal(f.services.length,0);
  }
});
