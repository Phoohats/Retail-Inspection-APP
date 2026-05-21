#!/usr/bin/env node
// Verify the live URL serves the latest cache key from local inspect.html.
// Catches the failure mode where `firebase deploy --only ...` reports
// "Deploy complete" but hosting stayed at a previous release.
//
// Usage: npm run deploy:verify
// Exit: 0 = live matches local, 1 = mismatch (CI should treat as deploy failure).
'use strict';

const fs    = require('fs');
const path  = require('path');
const https = require('https');

const LIVE_URL  = 'https://retail-inspection-app-9783d.web.app/inspect.html';
const LOCAL_HTM = path.join(__dirname, '..', 'inspect.html');

function fetchLive() {
  return new Promise((resolve, reject) => {
    https.get(LIVE_URL, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

function extractKey(html) {
  const matches = html.match(/v=([0-9]{8}-[a-z0-9-]+)/g) || [];
  const set = new Set(matches.map(m => m.replace('v=', '')));
  // Latest by lexicographic sort (keys start with YYYYMMDD)
  return Array.from(set).sort().reverse()[0] || '';
}

(async () => {
  const local = fs.readFileSync(LOCAL_HTM, 'utf8');
  const live  = await fetchLive();
  const localKey = extractKey(local);
  const liveKey  = extractKey(live);
  console.log('local key:', localKey);
  console.log('live  key:', liveKey);
  if (localKey && localKey === liveKey) {
    console.log('OK live matches local');
    process.exit(0);
  } else {
    console.error('MISMATCH - deploy did not propagate');
    console.error('  Run: npm run deploy:hosting');
    process.exit(1);
  }
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
