/* eslint-disable */
// Prod e2e — cloudFn_selfProvision. Creates throwaway verified users,
// calls the callable as that user, verifies org+claims+tenant, cleans up.
const https = require('https');
const PROJECT='retail-inspection-app-9783d', APIKEY='AIzaSyBdCqC-YVW_LJziYHxaTydg74pAx92abnY';
const TOKEN=process.env.GTOKEN;
const FN='https://us-central1-'+PROJECT+'.cloudfunctions.net/cloudFn_selfProvision';
function rq(m,host,path,hd,b){return new Promise((res,rej)=>{const r=https.request({method:m,host,path,headers:hd},x=>{const c=[];x.on('data',d=>c.push(d));x.on('end',()=>res({s:x.statusCode,b:Buffer.concat(c).toString('utf8')}))});r.on('error',rej);if(b)r.write(b);r.end()})}
const aH={'Authorization':'Bearer '+TOKEN,'x-goog-user-project':PROJECT};
const IT='identitytoolkit.googleapis.com', FS='firestore.googleapis.com';

async function makeVerifiedUser(){
  const email='qa_sp_'+Date.now()+Math.floor(Math.random()*999)+'@example.com', pass='Test123456!';
  let r=await rq('POST',IT,'/v1/accounts:signUp?key='+APIKEY,{'Content-Type':'application/json'},JSON.stringify({email,password:pass,returnSecureToken:true}));
  const localId=JSON.parse(r.b).localId;
  await rq('POST',IT,'/v1/projects/'+PROJECT+'/accounts:update',{...aH,'Content-Type':'application/json'},JSON.stringify({localId,emailVerified:true}));
  r=await rq('POST',IT,'/v1/accounts:signInWithPassword?key='+APIKEY,{'Content-Type':'application/json'},JSON.stringify({email,password:pass,returnSecureToken:true}));
  return {localId,email,idToken:JSON.parse(r.b).idToken};
}
async function callSelfProvision(idToken,tier){
  const u=new URL(FN);
  return rq('POST',u.host,u.pathname,{'Authorization':'Bearer '+idToken,'Content-Type':'application/json'},JSON.stringify({data:{tier}}));
}
async function readTenant(orgId){
  const r=await rq('GET',FS,'/v1/projects/'+PROJECT+'/databases/(default)/documents/tenants/'+orgId,aH);
  return r.s===200?JSON.parse(r.b).fields:null;
}
async function cleanup(localId,orgId,idToken){
  if(orgId){await rq('DELETE',FS,'/v1/projects/'+PROJECT+'/databases/(default)/documents/tenants/'+orgId,aH).catch(()=>{});}
  await rq('DELETE',FS,'/v1/projects/'+PROJECT+'/databases/(default)/documents/users/'+localId,aH).catch(()=>{});
  if(idToken)await rq('POST',IT,'/v1/accounts:delete?key='+APIKEY,{'Content-Type':'application/json'},JSON.stringify({idToken})).catch(()=>{});
}

(async()=>{
  let pass=0,fail=0; const ck=(n,c,d)=>{console.log((c?'  [PASS] ':'  [FAIL] ')+n+(d?' — '+d:''));c?pass++:fail++;};

  // ── TRIAL tier ──
  console.log('── tier=trial ──');
  let u=await makeVerifiedUser(); let orgId='';
  try{
    const r=await callSelfProvision(u.idToken,'trial');
    const res=(JSON.parse(r.b).result)||{};
    orgId=res.organizationId||'';
    ck('selfProvision trial → HTTP 200',r.s===200,'HTTP '+r.s);
    ck('returns organizationId',/^org_[a-z0-9]{8}$/.test(orgId),orgId);
    ck('role = admin',res.role==='admin',res.role);
    ck('subscription = trial_solo',res.subscription==='trial_solo',res.subscription);
    ck('expiresAt ~ +30d',res.expiresAt>Date.now()+25*864e5 && res.expiresAt<Date.now()+35*864e5,String(res.expiresAt));
    const t=await readTenant(orgId);
    ck('tenant doc created',!!t,t?'yes':'no');
    if(t){ck('tenant.subscription=trial_solo',t.subscription&&t.subscription.stringValue==='trial_solo',t.subscription&&t.subscription.stringValue);
           ck('tenant.selfProvisioned=true',t.selfProvisioned&&t.selfProvisioned.booleanValue===true,'');}
  }finally{await cleanup(u.localId,orgId,u.idToken);}

  // ── FREE tier ──
  console.log('── tier=free ──');
  u=await makeVerifiedUser(); orgId='';
  try{
    const r=await callSelfProvision(u.idToken,'free');
    const res=(JSON.parse(r.b).result)||{};
    orgId=res.organizationId||'';
    ck('selfProvision free → HTTP 200',r.s===200,'HTTP '+r.s);
    ck('subscription = free',res.subscription==='free',res.subscription);
    ck('expiresAt = 0 (lifetime)',res.expiresAt===0,String(res.expiresAt));
    const t=await readTenant(orgId);
    ck('tenant.subscription=free',t&&t.subscription&&t.subscription.stringValue==='free','');
  }finally{await cleanup(u.localId,orgId,u.idToken);}

  // ── idempotency: 2nd call no-ops ──
  console.log('── idempotency ──');
  u=await makeVerifiedUser(); orgId='';
  try{
    const r1=await callSelfProvision(u.idToken,'free'); const o1=(JSON.parse(r1.b).result||{}).organizationId;
    orgId=o1;
    // need fresh token to carry the new claim for the no-op path; but even
    // without it, the users-doc guard should return alreadyProvisioned
    const r2=await callSelfProvision(u.idToken,'free'); const res2=(JSON.parse(r2.b).result||{});
    ck('2nd call no-ops (alreadyProvisioned or same org)',res2.alreadyProvisioned===true||res2.organizationId===o1,JSON.stringify(res2).slice(0,80));
  }finally{await cleanup(u.localId,orgId,u.idToken);}

  console.log('\n=== '+pass+' pass / '+fail+' fail ===');
  process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(1)});
