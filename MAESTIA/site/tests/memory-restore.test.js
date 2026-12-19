// Run: node site/tests/memory-restore.test.js   (no dependencies)
const fs=require('fs'),vm=require('vm');
const h=fs.readFileSync(require('path').join(__dirname,'..','public','index.html'),'utf8');
const scripts=[...h.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
const eng=scripts.find(s=>s.includes('window.MxEngine={'));
function store(init){const m=Object.assign({},init||{});return{getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]},get length(){return Object.keys(m).length},key:i=>Object.keys(m)[i],_m:m}}
function run(local,session){
  const w={};const ctx={window:w,localStorage:store(local),sessionStorage:store(session),console,JSON,Date,Math,Object,Array,Number,String,isFinite,parseInt,parseFloat,setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,
    document:{addEventListener(){},getElementById:()=>null,querySelector:()=>null},addEventListener(){}};
  ctx.crypto={randomUUID:()=>'u-'+Math.random()};
  ctx.self=w;Object.assign(w,{localStorage:ctx.localStorage,sessionStorage:ctx.sessionStorage,document:ctx.document,addEventListener(){},crypto:ctx.crypto});
  vm.createContext(ctx);vm.runInContext(eng,ctx);return {ctx,w};
}
const ev=(id,key,t)=>({eid:id,key:key,t:t,r:3,due:t+1000,interval:1,ease:2.5,cardId:key,prevInterval:0,mode:'review'});
const card=(t)=>({due:t+1000,interval:1,ease:2.5,updatedAt:t,reps:1});
let pass=0,fail=0;const ok=(c,m)=>{c?pass++:(fail++,console.log('FAIL',m))};
const imported={v:1,updatedAt:5,cards:{cA:card(1000)},history:[ev('eA','cA',1000)]};
const local={v:1,updatedAt:9,cards:{cB:card(2000)},history:[ev('eB','cB',2000)]};
// 1) engine loads at all, no pending
let r=run({'maestia.memory.v1':JSON.stringify(local)},{});
ok(typeof r.w.MxEngine==='object','engine initialises under mocks');
ok(Object.keys(r.w.MxEngine.snapshot().cards).join()==='cB','no pending: unchanged');
// 2) pending memory merged into existing
r=run({'maestia.memory.v1':JSON.stringify(local)},{'maestia.restore.pending.mem':JSON.stringify(imported)});
let snap=r.w.MxEngine.snapshot();
ok(snap.cards.cA&&snap.cards.cB,'both devices cards present after merge');
ok(snap.history.length===2,'both review histories present');
const disk=JSON.parse(r.ctx.localStorage.getItem('maestia.memory.v1'));
ok(disk.cards.cA&&disk.cards.cB&&disk.history.length===2,'merge persisted to disk');
ok(r.ctx.sessionStorage.getItem('maestia.restore.pending.mem')===null,'pending memory cleared');
// 3) fresh device
r=run({},{'maestia.restore.pending.mem':JSON.stringify(imported)});
ok(r.w.MxEngine.snapshot().cards.cA&&r.w.MxEngine.snapshot().history.length===1,'fresh device receives memory');
// 4) corrupt pending file does not break engine
r=run({'maestia.memory.v1':JSON.stringify(local)},{'maestia.restore.pending.mem':'{broken'});
ok(Object.keys(r.w.MxEngine.snapshot().cards).join()==='cB','corrupt pending ignored, local data intact');
// 5) repeat merge adds nothing
r=run({'maestia.memory.v1':JSON.stringify(local)},{'maestia.restore.pending.mem':JSON.stringify(imported)});
const d1=r.ctx.localStorage.getItem('maestia.memory.v1');
const r2=run({'maestia.memory.v1':d1},{'maestia.restore.pending.mem':JSON.stringify(imported)});
ok(r2.w.MxEngine.snapshot().history.length===2,'restoring twice does not duplicate reviews');
console.log(`PASS ${pass} FAIL ${fail}`);
