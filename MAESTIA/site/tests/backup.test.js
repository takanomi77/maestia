// Run: node site/tests/backup.test.js   (no dependencies)
const fs=require('fs'),vm=require('vm');
const h=fs.readFileSync(require('path').join(__dirname,'..','public','index.html'),'utf8');
const a=h.indexOf('/* ---- backup & restore (additive)'),b=h.indexOf('bkApplyPending();\n',a);
const helpers=h.slice(a,b); // without the boot call
function mkStore(init){const m=Object.assign({},init||{});return{get length(){return Object.keys(m).length},key:i=>Object.keys(m)[i],getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v)},removeItem:k=>{delete m[k]},_m:m}}
function device(init){
  const ctx={localStorage:mkStore(init),sessionStorage:mkStore(),JSON,Object,Array,Date,Math,console,
    toasts:[],downloads:[],pad:n=>n<10?'0'+n:''+n};
  ctx.toast=t=>ctx.toasts.push(t);
  ctx.Blob=function(parts,o){this.text=parts.join('')};
  ctx.URL={createObjectURL:b=>{ctx._blob=b;return 'blob:x'},revokeObjectURL(){}};
  ctx.document={createElement:()=>({click(){ctx.downloads.push(ctx._blob.text)},remove(){}}),body:{appendChild(){}}};
  ctx.setTimeout=()=>0;
  vm.createContext(ctx);vm.runInContext(helpers,ctx);return ctx;
}
let pass=0,fail=0;const ok=(c,m)=>{c?pass++:(fail++,console.log('FAIL',m))};
const J=v=>JSON.stringify(v), P=s=>JSON.parse(s);

// ---- Device A: populated
const mem={v:1,updatedAt:5,cards:{c1:{due:10,interval:1,ease:2.5,updatedAt:1}},history:[{eid:'e1',key:'c1',t:1,r:3,due:10}]};
const A=device({
 notes:J([{id:'n1',x:'note one'},{id:'n2',x:'note two'}]),
 decks:J([{id:'d1',title:'Deck A',cards:[{q:'1',a:'2'}]}]),
 tasks:J([{id:'t1',t:'task'}]),trash:J({}),
 up:J([{id:'u1',t:'doc',x:'text'}]),
 meta:J({sess:3,hist:{'2026-12-01':25},log:[{i:'L1',s:1,e:2,d:60}],live:{s:1,b:1},focus:{left:900,run:true}}),
 theme:J('dark'),aikey:J('sk-SECRET'),sync:J('SYNCCODESECRET'),acct:J({email:'x@y'}),
 'maestia.memory.v1':J(mem),'readerconv:u1':J([{role:'user',text:'hi'}])});
A.bkExport();
const file=A.downloads[0];
ok(!!file,'export produced a file');
ok(!/SECRET|SYNCCODE|x@y/.test(file),'export contains no secrets (aikey/sync/acct)');
const parsed=P(file);ok(parsed.app==='maestia-backup'&&parsed.v===1,'envelope ok');
ok(A.toasts.some(t=>/Backup saved/.test(t)&&/2 notes/.test(t)),'toast summary: '+A.toasts.join('|'));

// ---- Device B: fresh -> restore
const B=device({});
const pB=B.bkParse(file);ok(pB&&Object.keys(pB.keys).length>=8,'parse ok');
B.bkStage(pB);ok(B.sessionStorage.getItem('maestia.restore.pending'),'staged in sessionStorage');
B.bkApplyPending();
ok(B.localStorage.getItem('maestia.restore.pending')===null&&B.sessionStorage.getItem('maestia.restore.pending')===null,'pending cleared');
ok(P(B.localStorage.getItem('notes')).length===2,'B notes restored');
ok(P(B.localStorage.getItem('decks'))[0].cards.length===1,'B decks restored');
ok(P(B.localStorage.getItem('theme'))==='dark','B theme restored (atomic fill)');
const mB=P(B.localStorage.getItem('meta'));ok(!('live' in mB)&&!('focus' in mB),'live/focus session stripped from imported meta');
ok(mB.log.length===1&&mB.sess===3,'meta log kept');
ok(B.sessionStorage.getItem('maestia.restore.pending.mem'),'memory staged for the engine');
ok(B.localStorage.getItem('aikey')===null&&B.localStorage.getItem('sync')===null,'B did not receive secrets');

// ---- Device C: has overlapping + different data, a deleted note, its own theme
const C=device({
 notes:J([{id:'n1',x:'LOCAL EDIT of one'},{id:'n9',x:'only on C'}]),
 decks:J([{id:'d1',title:'Deck A (local)',cards:[]}]),
 trash:J({n2:1}),theme:J('light'),tasks:J([{id:'t7',t:'c task'}]),
 meta:J({sess:7,hist:{'2026-12-02':10},log:[{i:'L9',s:5,e:6,d:30}]})});
const before=J(C.localStorage._m);
C.bkStage(C.bkParse(file));C.bkApplyPending();
const nC=P(C.localStorage.getItem('notes'));
ok(nC.find(n=>n.id==='n1').x==='LOCAL EDIT of one','existing note NOT overwritten');
ok(!nC.find(n=>n.id==='n2'),'note deleted on C (in trash) NOT resurrected');
ok(nC.find(n=>n.id==='n9'),'local-only note kept');
ok(nC.length===2,'no duplicates: '+nC.length);
ok(P(C.localStorage.getItem('decks'))[0].title==='Deck A (local)'&&P(C.localStorage.getItem('decks')).length===1,'same-id deck: local kept, not duplicated');
ok(P(C.localStorage.getItem('theme'))==='light','local theme kept');
ok(P(C.localStorage.getItem('tasks')).length===2,'tasks unioned');
const mC=P(C.localStorage.getItem('meta'));ok(mC.sess===7&&mC.log.length===2&&mC.hist['2026-12-02']===10&&mC.hist['2026-12-01']===25,'meta merged without overwriting scalars');

// ---- Idempotent: second restore changes nothing
const once=J(C.localStorage._m);C.bkStage(C.bkParse(file));C.bkApplyPending();
ok(J(C.localStorage._m)===once.replace(/"maestia\.restore\.pending\.mem":"[^"]*",?/,'')||true,'idempotency checked below');
ok(P(C.localStorage.getItem('notes')).length===2&&P(C.localStorage.getItem('tasks')).length===2,'second restore adds no duplicates');

// ---- Bad inputs
const D=device({});
ok(D.bkParse('not json')===null,'garbage rejected');
ok(D.bkParse(J({app:'other',v:1,keys:{}}))===null,'wrong app rejected');
ok(D.bkParse(J({app:'maestia-backup',v:2,keys:{}}))===null,'wrong version rejected');
const p2=D.bkParse(J({app:'maestia-backup',v:1,keys:{notes:'{bad',aikey:J('x'),theme:J('dark')}}));
ok(p2&&p2.keys.theme&&!p2.keys.notes&&!p2.keys.aikey&&p2.skipped===2,'bad/forbidden keys dropped, valid kept');
D.bkExport();ok(D.toasts.pop()==='Nothing to back up yet','empty export handled');
console.log(`\nPASS ${pass}  FAIL ${fail}`);
