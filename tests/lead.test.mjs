import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../src/index.js',import.meta.url),'utf8');
const worker=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default;
const main=await readFile(new URL('../public/assets/js/main.js',import.meta.url),'utf8');
const valid={name:'Test Buyer',city:'Київ',phone:'+380 50 123 45 67',email:'',consent:true,form_name:'fuel_hoses',utm:{gclid:'test-click'}};
const request=d=>new Request('https://example.test/api/lead',{method:'POST',body:JSON.stringify(d)});

test('optional email, routed delivery and stable lead identifier; no real email sent',async()=>{
  const real=globalThis.fetch;let payload;
  globalThis.fetch=async(url,opts)=>{assert.equal(url,'https://api.resend.com/emails');payload=JSON.parse(opts.body);return Response.json({id:'mock'});};
  try {
    const res=await worker.fetch(request(valid),{RESEND_API_KEY:'mock',MAIL_FROM:'test@example.test'});
    assert.equal(res.status,200);const data=await res.json();assert.ok(data.lead_id);
    assert.equal(data.branch,'kyiv');assert.deepEqual(payload.to,['kyiv@tubes-international.com']);
    assert.equal(payload.reply_to,undefined);assert.match(payload.html,/test-click/);assert.ok(payload.html.includes(data.lead_id));
    assert.match(payload.subject,/паливні рукави/);
    const withEmail=await worker.fetch(request({...valid,email:'buyer@example.test',form_name:'food_hoses_landing'}),{RESEND_API_KEY:'mock',MAIL_FROM:'test@example.test'});
    assert.equal(withEmail.status,200);assert.equal(payload.reply_to,'buyer@example.test');assert.match(payload.subject,/харчові шланги/);
  } finally {globalThis.fetch=real;}
});
test('validation and honeypot never send email',async()=>{
  const real=globalThis.fetch;globalThis.fetch=()=>{throw new Error('Must not send');};
  try {
    for(const d of [{...valid,email:'invalid'},{...valid,consent:false},{...valid,phone:''}])assert.equal((await worker.fetch(request(d),{})).status,422);
    assert.deepEqual(await (await worker.fetch(request({...valid,company_url:'bot'}),{})).json(),{ok:true});
  } finally {globalThis.fetch=real;}
});
test('delivery failure does not acknowledge a lead',async()=>{
  const real=globalThis.fetch;globalThis.fetch=async()=>new Response('mock failure',{status:500});
  try {assert.equal((await worker.fetch(request(valid),{RESEND_API_KEY:'mock',MAIL_FROM:'test@example.test'})).status,502);}finally{globalThis.fetch=real;}
});

function page({search='',storage=new Map(),response={ok:true,lead_id:'mock-id'},status=200}={}) {
  const els=new Map();const calls=[];const events=[];
  function el(id){if(!els.has(id))els.set(id,{id,value:'',disabled:false,checked:false,style:{},attrs:{},handlers:{},classList:{add(){},toggle(){return false;},remove(){}},getAttribute(k){return this.attrs[k]||null;},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this.handlers[k]=fn;},querySelectorAll(){return [];},focus(){},scrollIntoView(){}});return els.get(id);}
  for(const [id,value] of Object.entries({'f-name':'Buyer','f-city':'Київ','f-phone':'+380501234567','f-email':'','f-msg':'Fuel hose'}))el(id).value=value;
  el('f-consent').checked=true;
  const context={document:{getElementById:el,querySelector:()=>null,querySelectorAll:()=>[]},window:{location:{search,href:'https://example.test/palyvni-rukavy'+search},dataLayer:events},URLSearchParams,sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},fetch:async(url,opts)=>{calls.push(JSON.parse(opts.body));return {ok:status===200,json:async()=>response};},alert(){},console};
  vm.runInNewContext(main,context);
  return {els,calls,events,submit:async()=>{el('lead-form').handlers.submit({preventDefault(){}});await new Promise(r=>setTimeout(r,0));}};
}
test('attribution survives navigation and a new campaign replaces stale click IDs',async()=>{
  const storage=new Map();page({search:'?gclid=first&utm_campaign=fuel',storage});
  const next=page({storage});await next.submit();assert.equal(next.calls[0].utm.gclid,'first');assert.equal(next.calls[0].email,'');
  assert.equal(next.events.filter(x=>x.event==='generate_lead').length,1);
  const newVisit=page({search:'?utm_source=other',storage});await newVisit.submit();assert.equal(newVisit.calls[0].utm.gclid,undefined);
});
test('failed or false-success responses never emit generate_lead; submit can retry',async()=>{
  for(const opts of [{status:500},{response:{ok:false}},{response:{ok:true}}]){
    const p=page(opts);await p.submit();assert.equal(p.events.some(x=>x.event==='generate_lead'),false);assert.equal(p.els.get('submit-btn').disabled,false);
  }
});
test('double-submit is suppressed',async()=>{
  const p=page();await Promise.all([p.submit(),p.submit()]);assert.equal(p.calls.length,1);
});
