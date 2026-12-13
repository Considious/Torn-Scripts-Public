// ==UserScript==
// @name         SLINK PDA Test Lab
// @namespace    Considious/SLINK-PDA-Test-Lab
// @version      1.0.2
// @description  Opt-in native storage stress tests and automatic sanitized reporting. Allow a few minutes on first use.
// @match        https://www.torn.com/*
// @run-at       document-start
// @grant        none
// @updateURL    https://raw.githubusercontent.com/Considious/Torn-Scripts-Public/main/SLINK_PDA_Test_Lab.user.js
// @downloadURL  https://raw.githubusercontent.com/Considious/Torn-Scripts-Public/main/SLINK_PDA_Test_Lab.user.js
// ==/UserScript==
(()=>{
'use strict';
if(self!==top)return;
const native=typeof PDA_storage==='undefined'?undefined:PDA_storage;
const endpoint='https://slinkcontributionworker.richard-johnson554.workers.dev/api/pda-lab/v1';
const uuid=()=>crypto.randomUUID(), doc=uuid(), now=()=>Date.now(), mono=()=>performance.now();
const prefix='slink.lab.v1.', key=i=>'lab1.'+i;
const read=(k,d)=>JSON.parse(localStorage.getItem(prefix+k)??'null')??d;
function save(k,v){if(v==null)localStorage.removeItem(prefix+k);else localStorage.setItem(prefix+k,JSON.stringify(v));}
const delay=t=>new Promise(resolve=>setTimeout(resolve,t));
const clamp=(v,lo,hi,d)=>Number.isSafeInteger(v)?Math.min(hi,Math.max(lo,v)):d;
const version=v=>typeof v==='string'&&/^\d{1,4}(?:\.\d{1,5}){0,3}$/.test(v)?v:undefined;
const session=(()=>{try{return sessionStorage[prefix]??=uuid();}catch{return uuid();}})();
const ua=navigator.userAgent;
const env={session,doc,version:'1.0.2',os:/Android/i.test(ua)?'android':/iPhone|iPad/.test(ua)?'ios':'other',
 pda:version(ua.match(/TornPDA[ /]([\d.]+)/i)?.[1]),webview:version(ua.match(/(?:Chrome|AppleWebKit)\/([\d.]+)/)?.[1])};
const stages=['sequential','parallel','batch','churn','sizes'];
function options(c={}){
 const levels=[1,2,4,8,16,32].filter(n=>!Array.isArray(c.levels)||c.levels.includes(n));
 return {enabled:c.enabled===true&&!c.stop,capacity:c.capacity===true,cross:c.cross===true,staircase:c.staircase===true,
  version:clamp(c.version,1,1e9,1),epoch:clamp(c.epoch,1,1e9,1),levels,
  scenarios:stages.filter(s=>!Array.isArray(c.scenarios)||c.scenarios.includes(s)),
  samples:clamp(c.samples,1,8,4),interval:1000*clamp(c.interval,300,86400,600),
  cooldown:1000*clamp(c.cooldown,300,86400,900),upload:1000*clamp(c.upload,600,3600,1800),
  deadline:clamp(c.deadline,3000,30000,15000),record:clamp(c.record,1024,524288,102400),
  footprint:clamp(c.footprint,65536,13107200,13107200)};
}
let cfg=options(), stage='startup',tab=true,ready=0,seq=0,outstanding=0,interrupted=false;
let confirmed=0,active=false,events=[],urgent=false,manual=null,dropped=0,stats,expiry=0,auth;
const entered=mono(),pendingOps=new Map();
let suspended=false;
const foreground=()=>tab&&!document.hidden&&!suspended;
function discardIndex(list){
 // Prefer repetitive samples and successes to evidence of faults.
 const success=list.findIndex(e=>e.operation&&e.result==='ok'&&e.stage!=='recovery');
 if(success>=0)return success;
 const routine=list.findIndex(e=>['lock','tab','visible','hidden','navigation'].includes(e.op)&&e.result==='ok');
 if(routine>=0)return routine;
 return Math.max(0,list.findIndex(e=>['ok','acquired','waiting'].includes(e.result)&&e.op!=='summary'));
}
function log(op,result,data={}){
 const e={time:now(),doc,stage,op,result,activity:active?'active':'quiet',source:'lab',...data};
 if(events.length>=480){
  const i=discardIndex(events);
  events.splice(Math.max(0,i),1);dropped++;
 }
 events.push(e);
}
let lastFlags;
function observe(op='capability'){
 const bits=[!!native,typeof native?.get==='function',typeof native?.set==='function',!!globalThis.PDA_storage,
 typeof window.__pdaStorageFactory==='function',!!window.__PDA_platformReadyPromise,
 typeof window.flutter_inappwebview?.callHandler==='function',typeof window.PDA_httpPost==='function',
 document.readyState!=='loading',document.readyState==='complete',!document.hidden,tab,self===top,ready===1,ready===2];
 const flags=bits.reduce((v,b,i)=>v+(b?2**i:0),0);
 if(op==='capability'&&flags===lastFlags)return;
 lastFlags=flags;
 log(op,!native?'missing':!bits[1]||!bits[2]?'incomplete':bits[5]&&!ready?'waiting':'ok',
  {flags,elapsed:Math.round(mono()-entered),pending:pendingOps.size});
}
observe();
log('navigation','ok',{flags:['navigate','reload','back_forward','prerender'].indexOf(performance.getEntriesByType?.('navigation')?.[0]?.type)+1});
let watched;
try{
 window.flutter_inappwebview?.callHandler('PDA_getTabState')?.then?.(v=>{
  if(v&&typeof v.isActiveTab==='boolean'){tab=v.isActiveTab&&v.isWebViewVisible!==false;observe('tab');}
 }).catch(()=>{});
}catch{}
function watch(){
 const promise=window.__PDA_platformReadyPromise;
 if(promise&&promise!==watched){watched=promise;promise.then(()=>{ready=1;observe('ready');},()=>{ready=2;observe('ready');});}
 observe();
}
[50,250,1000,3000,8000].forEach(ms=>setTimeout(watch,ms));
addEventListener('flutterInAppWebViewPlatformReady',watch);
for(const name of ['pagehide','pageshow','freeze','resume','visibilitychange','tornpda:tabState']){
 (['freeze','resume','visibilitychange'].includes(name)?document:window).addEventListener(name,e=>{
  if(name==='pagehide'||name==='freeze')suspended=true;
  if(name==='pageshow'||name==='resume')suspended=false;
  if(name==='tornpda:tabState')tab=e.detail?.isActiveTab!==false&&e.detail?.isWebViewVisible!==false;
  if(active&&(!foreground()||name==='pagehide'||name==='freeze')){interrupted=true;urgent=true;}
  observe(name==='visibilitychange'?(document.hidden?'hidden':'visible'):name.includes(':')?'tab':name);
  if(name==='pagehide'||name==='freeze'){
   for(const [operation,info] of pendingOps){
    log(info.method,'interrupted',{operation,stage:info.stage,dispatch:info.dispatch,outstanding:pendingOps.size});
   }
   if(pendingOps.size)log('failure','interrupted',{outstanding:pendingOps.size});
   persist();
  }
 });
}
function classify(err){
 const s=String(err?.code||'')+' '+String(err?.message||err);
 return /global.*quota/i.test(s)?'globalQuota':/quota/i.test(s)?'quota':
  /cursorwindow|too big|too large|oversize/i.test(s)?'oversized':'rejected';
}
function deadline(p,ms,late){
 let timer,timed=false;
 const result=Promise.resolve(p).then(v=>{if(timed)late?.('late');return v;},e=>{if(timed)late?.('lateReject');throw e;});
 return Promise.race([result,new Promise((_,reject)=>{timer=setTimeout(()=>{timed=true;reject('timeout');},ms);})])
  .finally(()=>clearTimeout(timer));
}
function summarize(){
 if(!stats?.times.length)return;
 const {times,...rest}=stats;times.sort((a,b)=>a-b);
 const percentile=p=>times[Math.ceil(p*times.length)-1];
 log('summary',rest.failed?'failed':'ok',{...rest,total:times.length,min:times[0],median:percentile(.5),p95:percentile(.95),max:times.at(-1)});
}
function resetStats(){stats={times:[],success:0,failed:0,read:0,written:0,peak:0};}
let until=0,dirty=false,settled=true,known=new Set(),flight=new Set();
const bytes=value=>new TextEncoder().encode(JSON.stringify(value)).length;
async function op(method,args=[],expected,extra={}){
 if(!foreground()||interrupted)throw 'interrupted';
 if(!window.flutter_inappwebview?.callHandler)throw 'missing';
 if(mono()>until||stats.times.length>=440)throw 'budget';
 if(typeof native?.[method]!=='function')throw 'incomplete';
 const start=now(),operation=uuid(),batch=method.endsWith('Many');
 const keys=method==='usage'?[]:batch?(method==='getMany'?args[0]:Object.keys(args[0])):[args[0]];
 const writing=method.startsWith('set'),reading=method.startsWith('get');
 const size=writing?bytes(batch?args[0]:{[args[0]]:args[1]}):0;
 if(writing)keys.forEach(k=>known.add(k));
 const info={operation,start,seq:++seq,count:keys.length,bytes:size,expected:expected===undefined?'ok':'match',...extra};
 const t=mono(),group=stats,origin=stage;
 info.dispatch=now();info.outstanding=++outstanding;group.peak=Math.max(group.peak,outstanding);
 let result='ok',value;
 try{
  pendingOps.set(operation,{method,stage:origin,dispatch:info.dispatch});
  const request=Promise.resolve(native[method](...args));
  flight.add(request);
  const done=()=>{flight.delete(request);pendingOps.delete(operation);};request.then(done,done);
  value=await deadline(request,cfg.deadline,r=>{
   log(method,r,{operation,stage:origin,ms:mono()-t});urgent=true;
   if(!flight.size)settled=true;
  });
  if(reading)info.bytes=bytes(value??null);
  if(method==='usage'){
   if(!Number.isSafeInteger(value?.used)||value.used<0||!Number.isSafeInteger(value?.quota)||value.quota<=0)throw 'invalid';
   info.used=value.used;info.quota=value.quota;
  }
  if(expected!==undefined){
   const good=typeof expected==='function'?expected(value):value===expected;
   if(!good)throw 'integrity';
   info.check='verified';
  }
  if(method==='delete')known.delete(keys[0]);
  if(writing)group.written+=size;
  if(reading)group.read+=info.bytes;
  if(mono()-t>cfg.deadline*.8&&stage!=='cleanup')throw 'slow';
  group.success++;return value;
 }catch(e){
  result=['timeout','invalid','integrity','slow'].includes(e)?e:classify(e);
  if(result==='timeout')settled=false;
  group.failed++;throw result;
 }finally{
  if(result!=='timeout')pendingOps.delete(operation);
  outstanding--;info.end=now();info.ms=mono()-t;group.times.push(info.ms);
  log(method,result,info);
 }
}
const put=(i,v,meta)=>op('set',[key(i),v],undefined,meta);
const get=(i,v)=>op('get',[key(i),null],v);
const remove=i=>op('delete',[key(i)]);
async function together(list){
 const results=await Promise.allSettled(list);
 const failure=results.find(r=>r.status==='rejected');
 if(failure)throw failure.reason;
}
async function ordinary(){
 const n=cfg.samples;
 if((await op('usage')).used+Math.min(cfg.record+128,cfg.footprint)>cfg.footprint)throw 'budget';
 if(stage==='sequential'){
  for(let i=0;i<n*2;i++){await put(i,'a');await get(i,'a');await put(i,'b');await get(i,'b');await get(i,'b');await remove(i);await get(i,null);}
 }else if(stage==='parallel'){
  for(const count of cfg.levels){
   const run=fn=>together(Array.from({length:count},(_,i)=>fn(i)));
   await run(i=>put(i,'v'+i));await run(i=>get(i,'v'+i));
   await run(i=>put(33,'v'+i));await get(33,v=>Array.from({length:count},(_,i)=>'v'+i).includes(v));
   await run(i=>i%2?get(0,v=>v==='v0'||v==='new'):put(i,'new'));
   await run(i=>i%3===0?remove(i):i%3===1?get(i,i%2?'v'+i:'new'):put(i,'mixed'));
   await put(34,'probe');await get(34,'probe');
  }
 }else if(stage==='batch'){
  for(const count of [2,8,32]){
   const obj=Object.fromEntries(Array.from({length:count},(_,i)=>[key(i),'test'+i]));
   const keys=Object.keys(obj);
   for(let i=0;i<count;i++)await put(i,obj[keys[i]]);
   for(let i=0;i<count;i++)await get(i,obj[keys[i]]);
   await together(keys.map((k,i)=>put(i,obj[k])));
   await together(keys.map((k,i)=>get(i,obj[k])));
   await op('setMany',[obj]);
   const verify=v=>keys.every(k=>v?.[k]===obj[k]);
   await together([op('getMany',[keys],verify),op('getMany',[keys],verify)]);
  }
 }else if(stage==='churn'){
  for(let round=0;round<n;round++){
   for(let i=0;i<8;i++){await put(i,'x'.repeat(Math.min(cfg.record,4096)));await put(i,'x');}
   await op('usage');await together(Array.from({length:8},(_,i)=>remove(i)));await op('usage');
  }
 }else if(stage==='sizes'){
  for(const size of [1,10,48,100,250,500]){
   if(size*1024>Math.min(cfg.record,cfg.footprint-128))break;
   const value='z'.repeat(size*1024);await put(0,value);await get(0,value);await remove(0);
  }
 }
}
const limit=12*1024*1024;
async function capacity(){
 const before=await op('usage');
 if(before.used+limit+4096>cfg.footprint)throw 'budget';
 await put(60,'sentinel');await get(60,'sentinel');
 // Optional follow-up campaign for intermediate single-record limits.
 if(stage==='sizes'){
  for(const mb of [1,2,4,8]){
   const value='s'.repeat(mb*1048576);
   await put(0,value);await get(0,value);await op('usage');
  }
  return;
 }
 const count=stage==='aggregate'?48:1;
 let attempted=0,stored=0,records=0;
 const chunk=i=>String.fromCharCode(65+i%26).repeat(limit/count);
 try{
  for(let i=0;i<count;i++){
   const value=chunk(i);
   attempted+=bytes({[key(i)]:value});
   await put(i,value,{attempted,stored,records});
   stored=attempted;records++;
   await get(i,value);
   if(records%8===0)await op('usage');
  }
 }catch(e){
  if(e!=='quota')throw e;
  log('failure',before.used+attempted+32>=before.quota?'expectedQuota':'quota',{attempted,stored,records});
 }finally{log('summary',records===count?'ok':'failed',{attempted,stored,records});}
 await op('usage');await get(60,'sentinel');
 if(count>1)for(let i=0;i<records;i++)await get(i,chunk(i));
}
const validKeys=list=>Array.isArray(list)&&list.length<=61&&
 list.every(k=>typeof k==='string'&&/^lab1\.(?:[0-9]|[1-5][0-9]|60)$/.test(k));
const validId=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v);
function probeKey(j){
 if(j.probe===undefined)return key(59); // 1.0.1 checkpoint
 if(!validId(j.probe))throw 'invalid';
 return key('probe.'+j.probe);
}
async function cleanup(j){
 stage='cleanup';resetStats();until=mono()+60000;
 const list=j.keys;
 if(!validKeys(list))throw 'invalid';
 if(j.step===undefined)j.probe=uuid();
 const probe=probeKey(j);
 // Step numbers stay stable across documents. Keep the original usage sample
 // even if the app pauses immediately after the last deletion.
 const steps=[
  async()=>{j.before=(await op('usage')).used;},
  ...list.map(name=>()=>op('delete',[name])),
  async()=>{
   const after=await op('usage');
   if(j.before>0&&list.length&&after.used>=j.before)throw 'integrity';
  },
  ()=>op('set',[probe,'ok']),()=>op('get',[probe,null],'ok'),()=>op('delete',[probe]),
  ()=>op('get',[probe,null],null),()=>op('usage')
 ];
 j.step??=0;
 if(!Number.isInteger(j.step)||j.step<0||j.step>steps.length)throw 'invalid';
 while(j.step<steps.length){
  if(!foreground()||interrupted)throw 'interrupted';
  if(j.step>=list.length+2)stage='recovery';
  // The scheduler lock covers the transition. Persist intent before dispatch,
  // then commit the next step only after this operation has succeeded.
  const intent=uuid();
  save('journal',{...j,owner:doc,intent,uncertain:true});
  try{await steps[j.step]();}
  finally{if(read('journal')?.intent!==intent)throw 'stale';}
  j.step++;
  save('journal',j);
 }
 summarize();
}
function persist(){
 if(!events.length)return;
 try{
  const history=[];
  let lost=dropped;
  for(const e of read('history',[]).concat(events)){
   if(e.time<now()-86400000)continue;
   if(e.op==='summary'&&e.result==='budget'&&e.dropped){lost+=e.dropped;continue;}
   history.push(e);
  }
  let length=history.reduce((s,e)=>s+JSON.stringify(e).length+1,0);
  while(history.length>599||length>199700){
   const [e]=history.splice(discardIndex(history),1);
   length-=JSON.stringify(e).length+1;lost++;
  }
  if(lost)history.push({time:now(),doc,stage,op:'summary',result:'budget',dropped:Math.min(lost,Number.MAX_SAFE_INTEGER)});
  if(length>155000||history.length>470)urgent=true;
  save('history',history);events=[];dropped=0;
 }catch{/* Preserve the bounded in-memory ring if browser storage is full. */}
}
function seal(){
 persist();
 const pending=read('pending');
 if(pending)return pending;
 const list=read('history',[]);
 if(!list.length)return;
 const catalog={...env,batch:uuid(),config:cfg.version,start:list[0].time,end:Math.max(now(),list[0].time),events:list};
 save('pending',catalog);save('history',null);return catalog;
}
async function send(catalog){
 const body=JSON.stringify(catalog?{...auth,catalog}:auth);
 const req=typeof window.PDA_httpPost==='function'&&(!window.__PDA_platformReadyPromise||ready===1)?
  window.PDA_httpPost(endpoint,{'Content-Type':'application/json'},body).then(r=>({status:r.status,text:r.responseText})):
  fetch(endpoint,{method:'POST',body,credentials:'omit',referrerPolicy:'no-referrer'}).then(async r=>({status:r.status,text:await r.text()}));
 const r=await deadline(req,15000);
 if(+r.status!==200)throw 'unavailable';
 const reply=JSON.parse(r.text);
 if(!reply.config||catalog&&reply.ack!==catalog.batch)throw 'invalid';
 cfg=options(reply.config);confirmed=now();expiry=confirmed+1800000;
 save('registered',true);
 save('config',{value:reply.config,expiry});
 if(catalog){
  const journal=read('journal');
  if(journal?.batch===catalog.batch)save('journal',{...journal,ack:true});
  save('pending',null);save('upload',now());urgent=false;
  if(manual?.batch===catalog.batch){answer(manual.id,true);manual=null;}
 }
}
function answer(id,ok){dispatchEvent(new CustomEvent('slink:lab:ack:1',{detail:{id,ok}}));}
let lastManual=0,lastStartup=0;
addEventListener('slink:lab:startup:1',e=>{
 e.preventDefault();
 if(now()-lastStartup<30000)return;
 lastStartup=now();
 const d=e.detail;
 const fields={source:'slink',slink:version(d?.version),flags:clamp(d?.flags,0,255,0)};
 for(const k of ['wait','pending','elapsed','status','retry'])fields[k]=clamp(d?.[k],0,86400000,0);
 log('failure','failed',fields);
 observe('probe');
 urgent=true;
});
addEventListener('slink:lab:report:1',e=>{
 const d=e.detail;
 if(!d||typeof d.id!=='string'||!/^[a-f0-9-]{36}$/.test(d.id)||now()-lastManual<30000)return;
 lastManual=now();
 const safe={source:'slink',slink:version(d.version),flags:clamp(d.flags,0,255,0)};
 for(const k of ['pending','elapsed','status','wait','retry'])safe[k]=clamp(d[k],0,86400000,0);
 log('report','failed',safe);manual={id:d.id};urgent=true;void tick();
});
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel(prefix+'cross'):null;
let lastPeer=0;
if(channel)channel.onmessage=async({data})=>{
 if(!cfg.cross||!cfg.enabled||now()>expiry||active||!native||now()-lastPeer<300000||
  ![data?.doc,data?.id].every(s=>typeof s==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(s)))return;
 lastPeer=now();
 const meta={peer:data.doc,experiment:data.id,role:'member',stage:'cross',operation:uuid(),activity:'active'};
 try{
  if(navigator.locks)await navigator.locks.request(prefix+'probe',{ifAvailable:true},l=>log('lock',l?'acquired':'blocked',meta));
  const started=mono();
  const v=await deadline(native.get(key(58),null),cfg.deadline,r=>log('probe',r,meta));
  log('probe',v===data.id?'ok':'integrity',{...meta,ms:mono()-started});
 }catch(e){log('probe',e==='timeout'?e:'rejected',meta);}
 persist();
};
async function cross(){
 const id=uuid();await put(58,id);
 await navigator.locks.request(prefix+'probe',async()=>{
  channel.postMessage({id,doc});await delay(25);
  for(let i=0;i<8;i++){await op('get',[key(58),null],id,{experiment:id,role:'leader'});await delay(40);}
 });
}
async function cycle(name,big){
 stage=name;active=true;interrupted=false;settled=true;known=new Set();resetStats();
 until=mono()+(big?120000:45000);
 // Persist the fence before dispatch. A lost WebView cannot prove cancellation.
 save('journal',{owner:doc,stage,uncertain:true});
 if(big)save(name==='sizes'?'staircase':name,cfg.epoch);
 let failed=false;
 try{
  if(big)await capacity();else if(name==='cross')await cross();else await ordinary();
 }catch(e){
  failed=true;urgent=true;
  if(e==='globalQuota')save('pause',now()+cfg.cooldown);
  if(!big&&e!=='interrupted')save('failed.'+name,cfg.epoch);
  log('failure',typeof e==='string'&&['budget','missing','interrupted','slow','timeout','quota','oversized','globalQuota','integrity','incomplete','invalid','rejected'].includes(e)?e:'unknown');
 }
 summarize();active=false;
 const journal={owner:doc,stage,keys:[...known],uncertain:!settled||!!flight.size};
 if(big||failed){
  const catalog=seal();
  if(!catalog)throw 'blocked';
  journal.batch=catalog.batch;
  if(manual)manual.batch=catalog.batch;
  urgent=true;
 }else journal.ack=true;
 save('journal',journal);
 save('next',now()+(big?15000:failed?cfg.cooldown:cfg.interval));
 stage='idle';
}
function finishCleanup(j){
 // A recovered aggregate must not wait behind the ordinary rotation.
 if(j.stage==='aggregate')save('singleAfter',now()+15000);
 save('journal',null);
}
async function reconcile(j){
 // Only the last delete and its two read-only verification steps are
 // eligible. Earlier steps cannot establish that a mutation took effect.
 if(!validKeys(j.keys)||!validId(j.owner)||!Number.isInteger(j.step)||
    ![4,5,6].includes(j.step-j.keys.length)||!Number.isSafeInteger(j.before)||
    j.before<0||typeof native.getMany!=='function'||!cfg.enabled||now()>=expiry||
    (j.checks||0)>=3||now()<(j.checkAfter||0))return;
 const probe=probeKey(j),attempt=uuid();
 save('journal',{...j,attempt,checks:(j.checks||0)+1,checkAfter:now()+cfg.cooldown});
 active=true;interrupted=false;stage='recovery';resetStats();until=mono()+60000;
 try{
  const values=await op('getMany',[[probe]]);
  if(!values||!Object.hasOwn(values,probe)||values[probe]!==null)throw 'blocked';
  if((await op('usage')).used!==0)throw 'blocked';
  const current=read('journal');
  if(current?.attempt!==attempt||current.owner!==j.owner||current.step!==j.step)return;
  log('probe','ok',{peer:j.owner,check:'verified',seq:j.step});
  summarize();finishCleanup(j);
 }catch(e){
  log('probe',e==='timeout'?'timeout':'blocked',{peer:j.owner,seq:j.step});
 }finally{urgent=true;active=false;stage='idle';persist();}
}
async function recover(j){
 if(j.halted||now()<(j.retryAt||0))return;
 if(j.ack!==true||!foreground()||!native||!navigator.locks||!window.flutter_inappwebview?.callHandler||
    !['get','set','delete','usage'].every(m=>typeof native[m]==='function')||
    (window.__PDA_platformReadyPromise&&ready!==1)||flight.size)return;
 if(j.uncertain){
  if(j.owner!==doc)return reconcile(j);
  if(!settled||!Array.isArray(j.keys))return;
  j.uncertain=false;delete j.notified;save('journal',j);
 }
 active=true;interrupted=false;
 j.owner=doc;
 try{
  await cleanup(j);finishCleanup(j);
 }catch(e){
  if(e==='stale')return;
  j.uncertain=!settled||flight.size>0;
  if(e!=='interrupted'){
   j.retries=(j.retries||0)+1;
   j.retryAt=now()+cfg.cooldown;
   j.halted=j.retries>=3||!['timeout','rejected','slow','missing','incomplete','budget'].includes(e);
  }
  save('journal',j);
  log('failure',e==='timeout'||e==='interrupted'?e:'failed');urgent=true;
 }finally{active=false;stage='idle';persist();}
}
let busy=false,baseline=mono(),reported=false;
async function memoryOnly(){
 // Native storage and browser storage may both be unavailable.
 if(!events.length||mono()-baseline<60000)return;
 baseline=mono();
 auth??={device:uuid(),token:Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')};
 const snapshot=events.slice(-400);
 const catalog={...env,batch:uuid(),config:cfg.version,start:snapshot[0].time,end:now(),events:snapshot};
 const post=async data=>{
  const r=await deadline(fetch(endpoint,{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify(data)}),15000);
  if(!r.ok)throw 'unavailable';return r.json();
 };
 await post(auth);
 if((await post({...auth,catalog})).ack===catalog.batch)events=events.filter(e=>!snapshot.includes(e));
}
async function run(){
 if(!auth){
  auth=read('auth');
  if(!auth){
   save('registered',null);auth={device:uuid(),token:Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')};
   save('auth',auth);
  }
 }
 const cached=read('config');
 if(cached&&cached.expiry>expiry){expiry=cached.expiry;cfg=options(cached.value);}
 const pending=read('pending');
 const fence=read('journal');
 if((fence?.uncertain||fence?.halted)&&!reported){
  reported=true;
  if(!fence.notified){
   log('failure','blocked');urgent=true;
   save('journal',{...fence,notified:true});
  }
 }
 if(pending&&now()-pending.end>86400000&&!read('journal')?.batch){save('pending',null);return;}
 const last=read('upload',0);
 if(!last)save('upload',now());
 if(now()>=read('retry',0)){
  const catalog=!read('registered')?null:pending||((urgent||last&&now()-last>=cfg.upload)?seal():null);
  if(catalog||now()>=expiry||!read('registered')){
   if(manual&&!pending&&catalog)manual.batch=catalog.batch;
   save('retry',now()+60000);
   await send(catalog);save('retry',now()+11000);if(manual&&!manual.batch)urgent=true;
  }
 }
 const j=read('journal');
 if(j){await recover(j);return;}
 if(!navigator.locks||!foreground()||now()>=expiry||!cfg.enabled||read('pending'))return;
 if(!window.flutter_inappwebview?.callHandler||!native||!['get','set','delete','usage'].every(m=>typeof native[m]==='function')||ready===2||
    (window.__PDA_platformReadyPromise&&!ready)){
  if(!reported&&mono()-baseline>=10000){observe();urgent=true;reported=true;}
  return;
 }
 if(mono()-baseline<15000||now()<read('pause',0))return;
 const singleAfter=read('singleAfter');
 const readySingle=cfg.capacity&&read('aggregate',0)>=cfg.epoch&&read('single',0)<cfg.epoch&&singleAfter;
 if(now()<(readySingle||read('next',0)))return;
 if(cfg.capacity&&cfg.footprint>=13107200){
  const big=['aggregate','single',...(cfg.staircase?['staircase']:[])].find(s=>read(s,0)<cfg.epoch);
  if(big){
   if(!confirmed||now()-confirmed>=300000){
    if(now()>=read('retry',0)){
     save('retry',now()+60000);await send();save('retry',now()+11000);
    }
    return;
   }
   if(big==='single')save('singleAfter',null);
   await cycle(big==='staircase'?'sizes':big,true);return;
  }
 }
 const choices=cfg.scenarios.filter(s=>read('failed.'+s,0)<cfg.epoch);
 if(cfg.cross&&channel&&read('failed.cross',0)<cfg.epoch)choices.push('cross');
 if(!choices.length)return;
 const i=read('cursor',0);save('cursor',i+1);await cycle(choices[i%choices.length],false);
}
async function tick(){
 if(busy||!foreground())return;
 busy=true;
 try{
  try{read('auth');}catch{await memoryOnly();return;}
  if(!navigator.locks){
   if(!reported){log('lock','unavailable');reported=true;urgent=true;}
   // No scheduler lock means no synthetic mutations.
   baseline=mono();await run();return;
  }
  await navigator.locks.request(prefix+'scheduler',{ifAvailable:true},async lock=>{
   if(!lock){if(stage==='startup'){log('lock','blocked');stage='baseline';}return;}
   if(!reported&&stage==='startup'){stage='baseline';log('lock','acquired');}
   await run();
  });
 }catch{expiry=0;}finally{busy=false;persist();}
}
setInterval(tick,5000);setTimeout(tick,1500);
})();
