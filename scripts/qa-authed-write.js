/* eslint-disable */
// Diagnostic — does the /reports/ WRITE rule allow an authenticated
// admin (same org, signed inspection) in PROD? Isolates the 403.
// Creates a throwaway user + claims + inspection, uploads AS that user,
// then cleans up.
const https = require('https');
const PROJECT='retail-inspection-app-9783d', BUCKET='retail-inspection-app-9783d.firebasestorage.app';
const APIKEY='AIzaSyBdCqC-YVW_LJziYHxaTydg74pAx92abnY';
const TOKEN=process.env.GTOKEN;
const ORG='org_qatest', ID='_qa_aw_'+Date.now();
const EMAIL='qa_aw_'+Date.now()+'@example.com', PASS='Test123456!';
const PDF=Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF','latin1');

function rq(m,host,path,hd,b){return new Promise((res,rej)=>{const r=https.request({method:m,host,path,headers:hd},x=>{const c=[];x.on('data',d=>c.push(d));x.on('end',()=>res({s:x.statusCode,b:Buffer.concat(c).toString('utf8')}))});r.on('error',rej);if(b)r.write(b);r.end()})}
const aH={'Authorization':'Bearer '+TOKEN,'x-goog-user-project':PROJECT};
const IT='identitytoolkit.googleapis.com', FS='firestore.googleapis.com', ST='firebasestorage.googleapis.com';

(async()=>{
  // 1. signUp
  let r = await rq('POST',IT,'/v1/accounts:signUp?key='+APIKEY,{'Content-Type':'application/json'},JSON.stringify({email:EMAIL,password:PASS,returnSecureToken:true}));
  const localId = JSON.parse(r.b).localId;
  console.log('1. signUp localId:', localId);

  // 2. set admin/org claims via admin API
  r = await rq('POST',IT,'/v1/projects/'+PROJECT+'/accounts:update',{...aH,'Content-Type':'application/json'},JSON.stringify({localId,customAttributes:JSON.stringify({organizationId:ORG,role:'admin',expiresAt:0})}));
  console.log('2. set claims:', r.s===200?'OK':r.b.slice(0,150));

  // 3. fresh sign-in to get token WITH claims
  r = await rq('POST',IT,'/v1/accounts:signInWithPassword?key='+APIKEY,{'Content-Type':'application/json'},JSON.stringify({email:EMAIL,password:PASS,returnSecureToken:true}));
  const idToken = JSON.parse(r.b).idToken;
  // decode claims
  const payload = JSON.parse(Buffer.from(idToken.split('.')[1],'base64').toString());
  console.log('3. token claims: org='+payload.organizationId+' role='+payload.role);

  // 4. seed signed inspection (admin)
  r = await rq('PATCH',FS,'/v1/projects/'+PROJECT+'/databases/(default)/documents/inspections/'+ID,{...aH,'Content-Type':'application/json'},JSON.stringify({fields:{organizationId:{stringValue:ORG},workflowStatus:{stringValue:'signed'},round:{integerValue:'1'},publicViewer:{booleanValue:true},_qaTest:{booleanValue:true}}}));
  console.log('4. seed inspection:', r.s===200?'OK':r.b.slice(0,120));
  await new Promise(x=>setTimeout(x,1500));

  // 5. upload AS the user (Firebase auth scheme), correct contentType
  const path = encodeURIComponent('reports/'+ORG+'/'+ID+'/report-r1.pdf');
  r = await rq('POST',ST,'/v0/b/'+BUCKET+'/o?uploadType=media&name='+path,{'Authorization':'Firebase '+idToken,'Content-Type':'application/pdf'},PDF);
  console.log('\n5. AUTHED WRITE (Content-Type: application/pdf) → HTTP '+r.s);
  if(r.s!==200) console.log('   body:', r.b.slice(0,250));

  // 6. if failed, retry with octet-stream to test contentType sensitivity
  if(r.s!==200){
    const path2 = encodeURIComponent('reports/'+ORG+'/'+ID+'/report-r1.pdf');
    const r2 = await rq('POST',ST,'/v0/b/'+BUCKET+'/o?uploadType=media&name='+path2,{'Authorization':'Firebase '+idToken,'Content-Type':'application/octet-stream'},PDF);
    console.log('6. AUTHED WRITE (Content-Type: octet-stream) → HTTP '+r2.s+(r2.s!==200?' body:'+r2.b.slice(0,150):''));
  }

  // cleanup
  await rq('DELETE',ST,'/v0/b/'+BUCKET+'/o/'+path,aH).catch(()=>{});
  await rq('DELETE',FS,'/v1/projects/'+PROJECT+'/databases/(default)/documents/inspections/'+ID,aH).catch(()=>{});
  await rq('POST',IT,'/v1/accounts:delete?key='+APIKEY,{'Content-Type':'application/json'},JSON.stringify({idToken})).catch(()=>{});
  console.log('\n(cleanup done)');
})();
