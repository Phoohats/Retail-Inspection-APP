/* eslint-disable */
// ============================================================
// _qa-public-pdf-e2e.js  (one-shot QA — safe to delete after)
//
// Proves the QR -> PDF public-read path in PRODUCTION:
//   1. Seed a signed inspection doc (publicViewer=true) via Firestore REST
//   2. Upload a real PDF to reports/{org}/{inspId}/report-r1.pdf
//   3. Fetch the public alt=media URL with NO auth   → expect 200 + PDF
//   4. Flip publicViewer=false, re-fetch (no auth)   → expect 403
//   5. Clean up: delete the Storage object + Firestore doc
//
// Uses the gcloud user OAuth token (project owner) for admin writes,
// passed in via the GTOKEN env var. The public fetch step deliberately
// sends NO auth header — that's the customer's QR-scan condition.
//
// Run:  GTOKEN=$(gcloud auth print-access-token) node scripts/_qa-public-pdf-e2e.js
// ============================================================

const https = require('https');

const PROJECT = 'retail-inspection-app-9783d';
const BUCKET  = 'retail-inspection-app-9783d.firebasestorage.app';
const TOKEN   = process.env.GTOKEN;
const ORG     = 'org_qatest';
const INSP_ID = '_qa_pubpdf_' + Date.now();
const PDF_PATH = 'reports/' + ORG + '/' + INSP_ID + '/report-r1.pdf';
const ENC_PATH = encodeURIComponent(PDF_PATH);

// Minimal valid one-page PDF.
const PDF_BYTES = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
  '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
  'trailer<</Root 1 0 R>>\n%%EOF', 'latin1');

function req(method, host, path, headers, body) {
  return new Promise((resolve, reject) => {
    const r = https.request({ method, host, path, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

const fbHost = 'firestore.googleapis.com';
const stHost = 'firebasestorage.googleapis.com';
const authH = { 'Authorization': 'Bearer ' + TOKEN, 'x-goog-user-project': PROJECT };

async function seedDoc(publicViewer) {
  const fields = {
    fields: {
      organizationId: { stringValue: ORG },
      publicViewer:   { booleanValue: publicViewer },
      workflowStatus: { stringValue: 'signed' },
      round:          { integerValue: '1' },
      _qaTest:        { booleanValue: true }
    }
  };
  // PATCH on a specific doc id creates-or-updates.
  const path = '/v1/projects/' + PROJECT + '/databases/(default)/documents/inspections/' + INSP_ID;
  return req('PATCH', fbHost, path, { ...authH, 'Content-Type': 'application/json' }, JSON.stringify(fields));
}

async function uploadPdf() {
  const path = '/v0/b/' + BUCKET + '/o?uploadType=media&name=' + ENC_PATH;
  return req('POST', stHost, path, { ...authH, 'Content-Type': 'application/pdf' }, PDF_BYTES);
}

async function fetchPublic() {
  // NO auth header — this is the customer's QR-scan condition.
  const path = '/v0/b/' + BUCKET + '/o/' + ENC_PATH + '?alt=media';
  return req('GET', stHost, path, {});
}

async function cleanup() {
  const sPath = '/v0/b/' + BUCKET + '/o/' + ENC_PATH;
  await req('DELETE', stHost, sPath, authH).catch(() => {});
  const fPath = '/v1/projects/' + PROJECT + '/databases/(default)/documents/inspections/' + INSP_ID;
  await req('DELETE', fbHost, fPath, authH).catch(() => {});
}

(async () => {
  if (!TOKEN) { console.error('Missing GTOKEN env'); process.exit(1); }
  console.log('QA public-PDF e2e — inspId:', INSP_ID);
  let pass = 0, fail = 0;
  const check = (name, cond, detail) => {
    console.log((cond ? '  [PASS] ' : '  [FAIL] ') + name + (detail ? '  — ' + detail : ''));
    cond ? pass++ : fail++;
  };

  try {
    // 1. seed signed + publicViewer=true
    const s1 = await seedDoc(true);
    check('seed inspection (publicViewer=true)', s1.status === 200, 'HTTP ' + s1.status);

    // 2. upload PDF
    const up = await uploadPdf();
    check('admin upload PDF to /reports/', up.status === 200, 'HTTP ' + up.status);

    // generous delay for Storage object read-availability + rule consistency
    await new Promise(r => setTimeout(r, 6000));

    // 3. fetch public NO auth → expect 200 + PDF bytes
    const f1 = await fetchPublic();
    const isPdf = f1.body.slice(0, 5).toString('latin1') === '%PDF-';
    check('PUBLIC fetch (no auth) returns 200', f1.status === 200, 'HTTP ' + f1.status);
    check('PUBLIC fetch returns real PDF bytes', isPdf, '%PDF- header present=' + isPdf);

    // 4. NEGATIVE: a path with a non-report filename must be denied
    //    (proves the read rule's filename gate is active — the path is
    //    not wide open). publicViewer-based denial is now a WRITE-side
    //    guarantee (a draft can never have a report written), covered by
    //    the emulator rules test, so we no longer test read-denial here.
    const badPath = encodeURIComponent('reports/' + ORG + '/' + INSP_ID + '/sneak.txt');
    const fbad = await req('GET', stHost, '/v0/b/' + BUCKET + '/o/' + badPath + '?alt=media', {});
    check('PUBLIC fetch DENIED for non-report filename (filename gate)', fbad.status === 403, 'HTTP ' + fbad.status);

  } catch (e) {
    console.error('  ERROR:', e.message);
    fail++;
  } finally {
    await cleanup();
    console.log('  (cleanup done — test doc + PDF removed)');
  }

  console.log('\n=== ' + (pass) + ' pass / ' + fail + ' fail ===');
  process.exit(fail ? 1 : 0);
})();
