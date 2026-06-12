// Static source contracts for the LINE owner-notification pipeline (2026-06-07):
//   - cloudFn_onPendingSignup  : trial-pending signup → push the platform owner
//   - Help desk escalation     : webhook pings the owner on a help request
// Firestore triggers + the webhook push hit the network/secret, so they aren't
// exercised by the no-emulator `check` suite — we lock their SHAPE here instead
// (same convention as onTenantCreated, which is also not emulator-tested).
// Run: node tests/signup-notify-checks.js
'use strict';
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const fns = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const line = fs.readFileSync(path.join(root, 'functions/line.js'), 'utf8');
const faq = fs.readFileSync(path.join(root, 'functions/line-faq.js'), 'utf8');
const mgr = fs.readFileSync(path.join(root, 'manager.html'), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name); }
  else { fail++; console.error('[FAIL] ' + name + ' — ' + (detail || '')); }
}

// ── Trial-pending → owner notification (cloudFn_onPendingSignup) ──
ok('onPendingSignup is an onDocumentCreated on users/{uid} with the LINE secret',
  /exports\.cloudFn_onPendingSignup = onDocumentCreated\(\s*\{\s*document: "users\/\{uid\}", secrets: \[line\.LINE_CHANNEL_ACCESS_TOKEN\]/.test(fns));
ok('onPendingSignup fires ONLY for a brand-new self-serve PENDING signup (skips provisioned + magic-link)',
  /cloudFn_onPendingSignup[\s\S]{0,1300}d\.pendingApproval !== true\) return;[\s\S]{0,160}d\.organizationId\) return;[\s\S]{0,160}d\.pendingOrgId\) return;/.test(fns));
ok('onPendingSignup reads ownerLineUserIds + pushes via line.linePush',
  /cloudFn_onPendingSignup[\s\S]{0,2200}ownerLineUserIds[\s\S]{0,1000}line\.linePush\(/.test(fns));
ok('onPendingSignup no-ops (logs) when no targets configured',
  /cloudFn_onPendingSignup[\s\S]{0,1900}no ownerLineUserIds configured[\s\S]{0,60}return;/.test(fns));

// ── Help desk escalation (webhook) ──
ok('isHelpRequest is a pure exported predicate',
  /function isHelpRequest\(/.test(faq) && /module\.exports = \{[^}]*isHelpRequest/.test(faq));
ok('webhook escalates a help request to the owner(s)',
  /faq\.isHelpRequest\(text\)/.test(line) && /_escalateHelpToOwners\(/.test(line));
ok('escalation reads ownerLineUserIds + pushes (best-effort)',
  /_escalateHelpToOwners[\s\S]{0,700}ownerLineUserIds[\s\S]{0,500}linePush\(/.test(line));

// ── Chatbot live config + conversation memory (2026-06-09) ──
ok('line.js loads botConfig live from platform/botConfig (default temp 0.8)',
  /_loadBotConfig[\s\S]{0,200}collection\("platform"\)\.doc\("botConfig"\)/.test(line)
    && /BOT_DEFAULTS[\s\S]{0,200}temperature: 0\.8/.test(line));
ok('aiReply uses config (systemPrompt/temperature/model) + threaded history',
  /async function aiReply\(userText, history, cfg\)/.test(line)
    && /systemInstruction: \{ parts: \[\{ text: cfg\.systemPrompt/.test(line)
    && /temperature: cfg\.temperature/.test(line)
    && /\(history \|\| \[\]\)\.concat/.test(line));
ok('per-user conversation memory stored/read at lineChats/{userId}',
  /_loadHistory[\s\S]{0,220}collection\("lineChats"\)/.test(line)
    && /_saveHistory[\s\S]{0,320}collection\("lineChats"\)/.test(line));
ok('webhook AI-path loads config + history then saves history',
  /_loadBotConfig\(\)[\s\S]{0,320}_loadHistory\(userId[\s\S]{0,200}aiReply\(ev\.message\.text, history, cfg\)[\s\S]{0,180}_saveHistory\(/.test(line));
ok('cloudFn_setBotConfig is developer-gated get/set',
  /exports\.cloudFn_setBotConfig = onCall\([\s\S]{0,220}isPlatformAdminToken\(token\)[\s\S]{0,800}action === "get"[\s\S]{0,700}action === "set"/.test(fns));
ok('manager has a developer-only Chatbot settings card wired to cloudFn_setBotConfig',
  /id="botCfgCard"[^>]*display:none/.test(mgr) && /httpsCallable\('cloudFn_setBotConfig'\)/.test(mgr));

console.log('\n=== signup-notify: ' + pass + ' passed, ' + fail + ' failed ===');
process.exit(fail ? 1 : 0);
