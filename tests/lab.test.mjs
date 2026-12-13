import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../SLINK_PDA_Test_Lab.user.js',import.meta.url),'utf8');
function fixture(mb=10){
 const values=new Map(),browser=new Map(),sent=[],listeners={},timers=new Map();
 let t=100000000,fail=false,peak=0,pending=0;
 const usage=()=>Array.from(values).reduce((n,[k,v])=>n+k.length+v.length+2,0);
 const native={
  usage:async()=>({used:usage(),quota:mb*1048576}),
  get:async k=>values.get(k)??null,
  async set(k,v){
   peak=Math.max(peak,++pending);await Promise.resolve();pending--;
   if(usage()+v.length-(values.get(k)?.length||0)>mb*1048576)throw Error('QuotaExceeded');
   values.set(k,v);
  },
  delete:async k=>values.delete(k),
  getMany:async keys=>Object.fromEntries(keys.map(k=>[k,values.get(k)??null])),
  setMany:async obj=>{for(const [k,v] of Object.entries(obj))values.set(k,v);}
 };
 const ctx={crypto,TextEncoder,document:{hidden:false,addEventListener(){}},performance:{now:()=>t},Date:{now:()=>t},
  setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},setInterval(){},
  localStorage:{setItem:(k,v)=>browser.set(k,v),getItem:k=>browser.get(k),removeItem:k=>browser.delete(k)},sessionStorage:{},
  navigator:{locks:{request:async(k,o,f)=>(f||o)(true)},userAgent:'Android Chrome/123.4'},
  addEventListener:(k,f)=>listeners[k]=f,dispatchEvent(){},CustomEvent:class{},
  flutter_inappwebview:{callHandler(){}},PDA_storage:native,
  async PDA_httpPost(url,h,body){
   const data=JSON.parse(body);sent.push(data);
   if(fail)throw Error('offline');
   return {status:200,responseText:JSON.stringify({config:{version:1,enabled:true,capacity:true},ack:data.catalog?.batch})};
  }};
 ctx.self=ctx.top=ctx.window=ctx;
 vm.runInNewContext(source.replace('setInterval(tick','Object.assign(window,{tick,options,read,save,cycle,run,seal,log,persist,observe});setInterval(tick'),ctx);
 return {ctx,values,browser,native,sent,listeners,timers,peak:()=>peak,offline:v=>fail=v,
  async step(ms=16000){t+=ms;await ctx.tick();}};
}
for(const mb of [10,50])test('early capacity, ACK before cleanup, ordinary cycles '+mb,async()=>{
 const f=fixture(mb);const {ctx,values,sent,step}=f;
 await step(2000);assert.equal(values.size,0);
 for(const stage of ['aggregate','single']){
  await step();assert.equal(ctx.read('journal').stage,stage);assert.ok(values.size);
  if(stage==='aggregate'){
   f.offline(true);await step();assert.ok(values.size);
   f.offline(false);await step(61000);assert.deepEqual(sent.at(-1),sent.at(-2));
  }else await step();
  assert.equal(values.size,0);assert.equal(ctx.read('journal'),undefined);
  const events=sent.at(-1).catalog.events;
  assert.equal(events.some(e=>e.result==='expectedQuota'),mb===10);
  assert.ok(events.some(e=>e.stage===stage&&e.attempted>=10*1048576));
  assert.ok(JSON.stringify(events).length<262144);
 }
 for(const stage of ['sequential','parallel','batch','churn','sizes']){
  await step(650000);assert.equal(ctx.read('journal')?.stage,stage);
  assert.equal(ctx.read('journal').ack,true);await step();assert.equal(values.size,0);
 }
 assert.equal(f.peak(),32);
 await verifyWorker(sent,ctx);
});
async function verifyWorker(sent,ctx){
 if(process.env.LAB_WORKER){
  const {handleLab}=await import(process.env.LAB_WORKER);
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(':memory:');db.exec(readFileSync(process.env.LAB_WORKER.replace('ingest.js','schema.sql'),'utf8'));
  const binding={prepare(sql){const s=db.prepare(sql);return {first:()=>s.get(),bind:(...a)=>({run:()=>s.run(...a),first:()=>s.get(...a)})};}};
  sent.push({...sent[0],catalog:ctx.seal()});
  for(const data of sent){
   db.exec('UPDATE pda_lab_catalogs SET received=0');
   const body=JSON.stringify(data);
   const res=await handleLab(new Request('https://example.org',{method:'POST',body,headers:{'content-length':body.length}}),binding);
   assert.equal(res.status,200);
  }
 }
}
test('non-cancellable write fences cleanup even after ACK',async()=>{
 const {ctx,step,native,timers,values}=fixture();
 await step(2000);
 let release;native.set=(k,v)=>new Promise(resolve=>release=()=>{values.set(k,v);resolve();});
 const started=step();await new Promise(setImmediate);
 for(const [fn,ms] of timers)if(ms===15000)fn();
 await started;assert.ok(ctx.read('journal').uncertain);
 await step();assert.ok(ctx.read('journal').ack);assert.ok(ctx.read('journal').uncertain);
 release();await new Promise(setImmediate);assert.ok(values.size);
});
test('bounded config and missing injection remain reportable',async()=>{
 const {ctx,step,sent}=fixture();
 assert.equal(ctx.options({deadline:1e8}).deadline,30000);
 assert.equal(ctx.options({record:1e9}).record,524288);
 delete ctx.flutter_inappwebview;
 await step();await step();
 assert.ok(sent.at(-1).catalog);assert.equal(ctx.read('journal'),undefined);
});
test('early manual report enrolls first, filters untrusted input and requires a matching ACK',async()=>{
 const {ctx,listeners,step,sent}=fixture();
 const id=crypto.randomUUID(),acks=[];
 ctx.dispatchEvent=e=>acks.push(e.detail);
 ctx.CustomEvent=class{constructor(name,init){this.detail=init.detail;}};
 listeners['slink:lab:startup:1']({preventDefault(){},detail:{version:'0.4.312',flags:3}});
 listeners['slink:lab:report:1']({detail:{id,version:'0.4.312',flags:3,elapsed:123,message:'private-string',wait:'private-string'}});
 await new Promise(setImmediate);
 assert.equal(sent[0].catalog,undefined);assert.equal(acks.length,0);
 await step(12000);
 const report=sent.at(-1).catalog.events.find(e=>e.op==='report');
 assert.equal(report.elapsed,123);
 assert.equal(JSON.stringify(sent).includes('private-string'),false);
 assert.equal(acks[0].id,id);assert.equal(acks[0].ok,true);
});
test('a background transition stops dispatch and preserves the one-shot marker',async()=>{
 const {ctx,step,native,values,listeners}=fixture();
 await step(2000);
 const set=native.set;
 native.set=async(k,v)=>{
  await set(k,v);
  listeners['tornpda:tabState']({detail:{isActiveTab:false}});
 };
 await step();assert.equal(values.size,1);assert.equal(ctx.read('aggregate'),1);
 assert.ok(ctx.read('pending').events.some(e=>e.result==='interrupted'));
 await step();assert.equal(values.size,1);
});
test('disabled tests and unknown mutations never dispatch',async()=>{
 const {ctx,step,values}=fixture();
 await step(2000);
 ctx.save('config',{expiry:500000000,value:{enabled:true,capacity:true,stop:true}});
 await step();assert.equal(values.size,0);
 ctx.save('journal',{owner:crypto.randomUUID(),uncertain:true});
 ctx.save('config',{expiry:600000000,value:{enabled:true,capacity:true}});
 await step();assert.equal(values.size,0);
});

function nextPage(previous){
 const page=fixture();
 for(const [k,v] of previous.browser)page.browser.set(k,v);
 for(const [k,v] of previous.values)page.values.set(k,v);
 return page;
}
function cleanupFixture(){
 const f=fixture();
 f.values.set('lab1.0','first');f.values.set('lab1.1','second');
 f.ctx.save('journal',{owner:crypto.randomUUID(),ack:true,keys:[...f.values.keys()],uncertain:false});
 return f;
}
for(const pause of ['delete','set'])test('resume after a settled '+pause+' across navigation',async()=>{
 const f=cleanupFixture(),original=f.native[pause];
 f.native[pause]=async(...args)=>{
  await original(...args);
  f.listeners.pagehide({});
 };
 await f.step();
 assert.equal(f.ctx.read('journal').uncertain,false);
 const next=nextPage(f),calls=[];
 for(const method of ['delete','set']){
  const fn=next.native[method];
  next.native[method]=async(...args)=>{calls.push(args[0]);return fn(...args);};
 }
 await next.step();
 const probe='lab1.probe.'+f.ctx.read('journal').probe;
 assert.match(probe,/^lab1\.probe\.[a-f0-9-]{36}$/);
 assert.deepEqual(calls,pause==='delete'?['lab1.1',probe,probe]:[probe]);
 assert.equal(next.values.size,0);
 assert.equal(next.ctx.read('journal'),undefined);
});
for(const reject of [false,true])test('timed-out cleanup stays fenced until late '+(reject?'rejection':'success'),async()=>{
 const f=cleanupFixture(),first=f.native.delete;
 let finish;
 f.native.delete=k=>new Promise((resolve,fail)=>{finish=()=>reject?fail(Error('rejected')):resolve(first(k));});
 const running=f.step();
 await new Promise(setImmediate);
 for(const [fn,ms] of f.timers)if(ms===15000)fn();
 await running;
 assert.equal(f.ctx.read('journal').uncertain,true);
 const next=nextPage(f);await next.step();
 assert.equal(next.values.size,2);
 await f.step();assert.equal(f.values.size,2);
 f.native.delete=first;finish();await new Promise(setImmediate);
 await f.step(1000000);
 assert.equal(f.values.size,0);
 assert.equal(f.ctx.read('journal'),undefined);
});
test('legacy cleanup with unknown outcome never triggers a write',async()=>{
 const f=cleanupFixture();
 f.ctx.save('journal',{owner:crypto.randomUUID(),uncertain:true});
 await f.step(86400000);
 assert.equal(f.values.size,2);
 assert.equal(f.ctx.read('journal').uncertain,true);
});
test('repeated pages do not trigger urgent uploads for one blocked journal',async()=>{
 const first=cleanupFixture();
 first.ctx.save('journal',{owner:crypto.randomUUID(),uncertain:true});
 await first.step();await first.step();
 assert.equal(first.sent.filter(s=>s.catalog).length,1);
 const second=nextPage(first);
 await second.step(90000);
 assert.equal(second.sent.length,0);
 assert.equal(second.values.size,2);
});
test('cleanup rejection retries are bounded and preserve outstanding keys',async()=>{
 const f=cleanupFixture();let attempts=0;
 f.native.delete=async()=>{attempts++;throw Error('rejected');};
 for(let i=0;i<5;i++)await f.step(1000000);
 assert.equal(attempts,3);
 assert.equal(f.ctx.read('journal').halted,true);
 assert.equal(f.values.size,2);
});

function orphan(extra={}){
 const f=fixture();
 const keys=Array.from({length:40},(_,i)=>'lab1.'+i).concat('lab1.60');
 f.ctx.save('aggregate',1);
 f.ctx.save('next',999999999);
 f.ctx.save('journal',{stage:'aggregate',keys,batch:crypto.randomUUID(),owner:crypto.randomUUID(),
  ack:true,uncertain:true,step:keys.length+4,before:10223974,...extra});
 return f;
}
test('1.0.1 interrupted probe delete verified read-only before independent single trial',async()=>{
 const f=orphan(),calls=[];
 for(const name of Object.keys(f.native)){
  const original=f.native[name];f.native[name]=async(...args)=>{calls.push([name,args]);return original(...args);};
 }
 await f.step(2000);
 assert.deepEqual(calls.map(c=>c[0]),['getMany','usage']);
 assert.equal(calls[0][1][0][0],'lab1.59');
 assert.equal(f.ctx.read('journal'),undefined);
 await f.step(12000);
 assert.equal(f.ctx.read('single'),undefined);
 await f.step(5000);
 assert.equal(f.ctx.read('journal').stage,'single');
 assert.equal(f.ctx.read('single'),1);
 assert.equal(f.ctx.read('pending').events.some(e=>e.result==='expectedQuota'),true);
 await verifyWorker(f.sent,f.ctx);
});
test('new recovery probe is isolated and can be verified after lost delete reply',async()=>{
 const probe=crypto.randomUUID(),f=orphan({probe});
 f.native.getMany=async keys=>{
  assert.equal(keys[0],'lab1.probe.'+probe);
  return {[keys[0]]:null};
 };
 await f.step();assert.equal(f.ctx.read('journal'),undefined);
});
test('missing evidence, unconfirmed uploads and unknown writes cannot advance',async()=>{
 for(const reason of ['present','fallback','usage','wrongStep','unack','stale','timeout','missing']){
  const f=orphan(reason==='wrongStep'?{step:43}:reason==='unack'?{ack:false}:{});
  let writes=0,reads=0;
  f.native.set=f.native.delete=async()=>{writes++;};
  f.native.getMany=async keys=>{
   reads++;
   if(reason==='fallback')return {};
   if(reason==='timeout')throw new Error('timeout');
   if(reason==='stale')f.ctx.save('journal',{owner:'replacement',uncertain:true});
   return {[keys[0]]:reason==='present'?'ok':null};
  };
  if(reason==='missing')delete f.native.getMany;
  if(reason==='usage')f.values.set('lab1.0','unrelated');
  for(let n=0;n<5;n++)await f.step(86400000);
  assert.equal(writes,0,reason);
  assert.ok(f.ctx.read('journal')?.uncertain,reason);
  assert.ok(reads<=3);
  if(['unack','wrongStep'].includes(reason))assert.equal(reads,0);
  if(reason==='stale')assert.equal(f.ctx.read('journal').owner,'replacement');
 }
});
test('navigation captures the actual outstanding operation and stale cleanup cannot overwrite another run',async()=>{
 const f=cleanupFixture();
 const replacement={owner:crypto.randomUUID(),uncertain:true};
 f.native.delete=async()=>{
  f.listeners.pagehide({});
  f.ctx.save('journal',replacement);
 };
 await f.step();
 assert.equal(f.ctx.read('journal').owner,replacement.owner);
 const events=f.ctx.read('history');
 const interrupted=events.find(e=>e.op==='delete'&&e.result==='interrupted');
 assert.ok(interrupted.operation);
 assert.ok(events.some(e=>e.operation===interrupted.operation&&e.result==='ok'));
});
test('pressure retains failures and one drop count, and capability timing distinguishes factory arrival',()=>{
 const f=fixture(),{ctx}=f;
 ctx.__pdaStorageFactory=()=>assert.fail('never call factory');
 ctx.observe();ctx.observe();ctx.persist();
 const initial=ctx.read('history');
 const samples=initial.filter(e=>e.op==='capability');
 assert.equal(samples.length,2);
 assert.equal(samples[0].flags&16,0);
 assert.equal(samples[1].flags&16,16);
 assert.equal(samples[1].elapsed,0);
 ctx.log('failure','blocked');
 for(let i=0;i<9;i++){
  for(let j=0;j<120;j++)ctx.log('get','ok',{operation:crypto.randomUUID()});
  ctx.persist();
 }
 const a=ctx.read('history');
 assert.ok(a.length<=600&&JSON.stringify(a).length<=200000);
 assert.ok(a.some(e=>e.result==='blocked'));
 assert.equal(a.filter(e=>e.op==='capability').length,2);
 assert.equal(a.filter(e=>e.dropped).length,1);
 const generated=initial.length+1+9*120;
 assert.equal(a.find(e=>e.dropped).dropped,generated-(a.length-1));
});
test('startup snapshot captures wait and outstanding counts without free text',async()=>{
 const f=fixture();
 f.listeners['slink:lab:startup:1']({preventDefault(){},detail:{
  version:'0.4.312',flags:140,wait:7000,pending:2,elapsed:8500,message:'PRIVATE'
 }});
 await f.step(1000);await f.step(12000);
 const events=f.sent.at(-1).catalog.events;
 const report=events.find(e=>e.source==='slink');
 assert.equal(report.wait,7000);
 assert.equal(report.pending,2);
 assert.equal(report.flags,140);
 assert.ok(events.some(e=>e.op==='probe'&&e.flags&1));
 assert.ok(!JSON.stringify(events).includes('PRIVATE'));
 await verifyWorker(f.sent,f.ctx);
});
test('a timed out verification read cannot release a newer journal on late success',async()=>{
 const f=orphan();
 let release;
 f.native.getMany=()=>new Promise(resolve=>{release=resolve;});
 const running=f.step();
 await new Promise(setImmediate);
 for(const [fn,ms] of f.timers)if(ms===15000)fn();
 await running;
 assert.equal(f.ctx.read('journal').uncertain,true);
 const newer={owner:crypto.randomUUID(),uncertain:true};
 f.ctx.save('journal',newer);
 release({'lab1.59':null});await new Promise(setImmediate);
 await f.step(1000000);
 assert.equal(f.ctx.read('journal').owner,newer.owner);
 assert.equal(f.ctx.read('single'),undefined);
});
