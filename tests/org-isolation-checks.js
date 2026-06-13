// Phase 2.5 — Multi-tenancy + Audit Baseline
// Static + functional checks for org isolation, role gates, audit Cloud Fn,
// migration script signature. Loads via vm sandbox + grep over rules + fn.
//
// Run: node tests/org-isolation-checks.js

'use strict';

const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const root = path.resolve(__dirname, '..');

let pass = 0, fail = 0;
function check(label, condition, detail) {
  if (condition) { console.log('PASS:', label); pass++; }
  else           { console.error('FAIL:', label, detail != null ? '— ' + JSON.stringify(detail) : ''); fail++; }
}

// ────────── load files ──────────
const rules        = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
const fnIndex      = fs.readFileSync(path.join(root, 'functions/index.js'), 'utf8');
const migrateFile  = path.join(root, 'scripts/migrate-add-orgid.js');
const migrate      = fs.existsSync(migrateFile)
  ? fs.readFileSync(migrateFile, 'utf8') : '';
const auditFile    = path.join(root, 'scripts/audit-tenant-isolation.js');
const audit        = fs.existsSync(auditFile)
  ? fs.readFileSync(auditFile, 'utf8') : '';
const inspectHtml  = fs.readFileSync(path.join(root, 'inspect.html'), 'utf8');
const managerHtml  = fs.readFileSync(path.join(root, 'manager.html'), 'utf8');
const firestoreJs  = fs.readFileSync(path.join(root, 'src/data/firestore.js'), 'utf8');
const brandingJs   = fs.readFileSync(path.join(root, 'assets/js/anvinest-branding.js'), 'utf8');

// ────────── Phase 2.5.1 — rules enforce orgId ──────────
check('2.5.1 rules has sameOrg() helper',
  /function\s+sameOrg\s*\(/.test(rules));
check('2.5.1 rules has callerOrg() helper',
  /function\s+callerOrg\s*\(/.test(rules));
check('2.5.1 units rule references organizationId',
  /match\s+\/units\/\{[\s\S]{0,800}?organizationId/.test(rules));
check('2.5.1 inspections rule references organizationId',
  /match\s+\/inspections\/\{[\s\S]{0,800}?organizationId/.test(rules));
check('2.5.1 public QR inspection read is get-only',
  /function\s+canPublicReadInspection/.test(rules)
    && /match\s+\/inspections\/\{[\s\S]{0,300}?allow\s+get\s*:[\s\S]{0,120}?canPublicReadInspection/.test(rules)
    && /match\s+\/inspections\/\{[\s\S]{0,360}?allow\s+list\s*:\s*if\s+isAuthed\(\)\s+&&\s+sameOrg/.test(rules));
check('2.5.1 public QR inspection read is submitted-or-signed only',
  /canPublicReadInspection[\s\S]{0,260}publicViewer\s*==\s*true/.test(rules)
    && /workflowStatus\s+in\s+\['submitted',\s*'signed'\]/.test(rules));
check('2.5.1 defects rule references organizationId',
  /match\s+\/defects\/\{[\s\S]{0,800}?organizationId/.test(rules));
check('2.5.1 auditLogs rule references organizationId (via sameOrg)',
  /match\s+\/auditLogs\/\{[\s\S]{0,400}?sameOrg/.test(rules));

// ────────── Phase 2.5.2 — role gates on destructive ops ──────────
check('2.5.2 rules check role for unlock/manager pathway',
  /isManager\(\)/.test(rules));
check('2.5.2 rules check role for admin',
  /isAdmin\(\)/.test(rules));
// 2026-06-13 (security) — platform admin is the developer CLAIM, decoupled
// from org membership. isDeveloper() must recognize developer:true + role
// 'developer', and must NOT treat org_builtflow membership as platform admin
// (the amplifier that gave a misplaced account cross-tenant god-mode).
check('2.5.2 platform admin = developer claim/role in rules (not org membership)',
  /request\.auth\.token\.get\('developer', false\)\s*==\s*true/.test(rules)
    && /callerRole\(\)\s*==\s*"developer"/.test(rules)
    && !/callerOrg\(\)\s*==\s*"org_builtflow"/.test(rules));
check('2.5.2 auditLogs create blocked client-side (only Cloud Fn)',
  /match\s+\/auditLogs\/\{[\s\S]{0,300}?allow\s+create\s*:\s*if\s+false/.test(rules));
check('2.5.2 auditLogs update/delete blocked',
  /match\s+\/auditLogs\/\{[\s\S]{0,400}?allow\s+update,\s*delete\s*:\s*if\s+false/.test(rules));

// ────────── Phase 2.5.3 — schema additive (normalize) ──────────
check('2.5.3 _normalizeUnit injects organizationId default',
  /function\s+_normalizeUnit[\s\S]{0,800}?organizationId:\s*unit\.organizationId/.test(firestoreJs));
check('2.5.3 _normalizeInspection injects organizationId default',
  /function\s+_normalizeInspection[\s\S]{0,1500}?organizationId:\s*insp\.organizationId/.test(firestoreJs));
check('2.5.3 _currentOrgId() helper exists',
  /function\s+_currentOrgId\s*\(/.test(firestoreJs));
check('2.5.3 _normalizeDefect or createDefectFromItem carries organizationId',
  /organizationId/.test(fs.readFileSync(path.join(root, 'src/data/firestore-defects.js'), 'utf8')));

// ────────── Phase 2.5.4 — Cloud Functions ──────────
check('2.5.4 cloudFn_appendAuditLog defined',
  /exports\.cloudFn_appendAuditLog\s*=/.test(fnIndex));
check('2.5.4 cloudFn_appendAuditLog whitelists event_type',
  /cloudFn_appendAuditLog[\s\S]{0,1500}?(ALLOWED_AUDIT_EVENTS|allowedEvents|whitelist)/.test(fnIndex));
check('2.5.4 cloudFn_appendAuditLog injects organizationId from token',
  /cloudFn_appendAuditLog[\s\S]{0,1500}?organizationId/.test(fnIndex));
check('2.5.4 adminSetUserClaims defined',
  /exports\.adminSetUserClaims\s*=/.test(fnIndex));
check('2.5.4 adminSetUserClaims rejects non-admin caller',
  /adminSetUserClaims[\s\S]{0,800}?(role[\s\S]{0,15}[!=]==?\s*['"]admin['"]|assertRole[\s\S]{0,50}admin)/.test(fnIndex));
check('2.5.4 functions treat Builtflow org as platform admin',
  /BUILTFLOW_ORG_ID\s*=\s*"org_builtflow"/.test(fnIndex) && /function\s+isPlatformAdminToken/.test(fnIndex));
check('2.5.4 Developer role forces lifetime and developer claim',
  /role\s*===\s*"developer"[\s\S]{0,260}expiresAt\s*=\s*0/.test(fnIndex) && /claims\.developer\s*=\s*true/.test(fnIndex));
check('2.5.4 Anvinest legacy tenant alias canonicalized server-side',
  /org_anvinest_001[\s\S]{0,80}org_anvinest/.test(fnIndex) && /function\s+canonicalOrgId/.test(fnIndex));

// ────────── Phase 2.5.5 — Migration script ──────────
check('2.5.5 scripts/migrate-add-orgid.js exists',
  migrate.length > 0);
check('2.5.5 migration validates --org argument shape',
  /\^org_\[a-z0-9_-\]\{2,32\}\$/.test(migrate));
check('2.5.5 migration supports --dry-run',
  /dry-?run/i.test(migrate));
check('2.5.5 migration iterates the 5 expected collections',
  ['units','inspections','defects','auditLogs','projects','photos']
    .every(c => migrate.indexOf(c) !== -1),
  ['units','inspections','defects','auditLogs','projects','photos']
    .filter(c => migrate.indexOf(c) === -1));
check('2.5.5 migration is idempotent (skips docs already with organizationId)',
  /(if\s+\([^)]{0,80}organizationId|already.*migrated|skip)/i.test(migrate));
check('2.5.5 migration defaults to unassigned-only and requires --overwrite for reassignment',
  /existingOrg\s*&&\s*!args\.overwrite/.test(migrate) && /--overwrite/.test(migrate));
check('2.5.5 tenant audit script exists and is read-only',
  audit.length > 0 && /audit-tenant-isolation/.test(audit) && !/\.(set|update|delete)\s*\(/.test(audit));

// ────────── Phase 2.5.6 — UI role gates ──────────
check('2.5.6 inspect.html has currentRole() / claims read',
  /currentRole|getIdTokenResult|customClaims/.test(inspectHtml));
check('2.5.6 inspect.html gates forcePass button by role',
  /forcePassBtn[\s\S]{0,400}?(canForcePass|currentRole|role\s*===|isInspector|hasRole)/.test(inspectHtml));
check('2.5.6 manager.html gates archive form by role',
  /handleArchiveUnit[\s\S]{0,800}?(currentRole|isManager|role\s*===)/.test(managerHtml)
  || /archiveUnitId[\s\S]{0,400}?(currentRole|isManager)/.test(managerHtml));
check('2.5.6 manager.html supports developer Shadow tenant testing',
  /setDeveloperShadowTenant/.test(managerHtml) && /inspect_dev_brand_org_id/.test(managerHtml));
check('2.5.6 branding engine separates active data org from brand org',
  /function\s+_brandingOrgId\s*\(/.test(brandingJs) && /templateContext/.test(brandingJs) && /renderTemplate/.test(brandingJs));
check('2.5.6 manager UI offers Developer role with automatic lifetime handling',
  /value:\s*'developer'/.test(managerHtml) && /handleUserRoleChange/.test(managerHtml) && /org_builtflow/.test(managerHtml));
check('2.5.6 Builtflow admin can use developer active-tenant override in data + branding layers',
  /authCache\.organizationId\s*===\s*'org_builtflow'/.test(firestoreJs)
    && /authCache\.organizationId\s*===\s*'org_builtflow'/.test(brandingJs));
check('2.5.6 Anvinest alias canonicalized client-side for data + branding',
  /org_anvinest_001[\s\S]{0,80}org_anvinest/.test(firestoreJs)
    && /org_anvinest_001[\s\S]{0,80}org_anvinest/.test(brandingJs));
check('2.5.6 branding resubscribes after auth claims resolve',
  /anv:auth-changed/.test(brandingJs) && /_setupFirestoreSync\(\)/.test(brandingJs));
check('2.5.6 branding ignores stale tenant listeners',
  /_syncVersion/.test(brandingJs)
    && /function\s+stillCurrent\s*\(/.test(brandingJs)
    && /orgAtSubscribe\s*===\s*_brandingOrgId\(\)/.test(brandingJs));
check('2.5.6 branding keeps tenant cache during auth restore',
  /const\s+initialOrg\s*=\s*_brandingOrgId\(\)/.test(brandingJs)
    && /initialOrg\s*\?\s*readBranding\(\{\s*allowSignedOutCache:\s*true\s*\}\)\s*:\s*_platformBrand\(\)/.test(brandingJs));
check('2.5.6 Anvinest has tenant template fallback while new tenants stay PiChang by default',
  /TENANT_DEFAULT_BRANDS[\s\S]{0,600}org_anvinest[\s\S]{0,600}assets\/img\/anvinest-logo\.svg/.test(brandingJs)
    && /platform-default-unconfigured-tenant/.test(brandingJs));
check('2.5.6 missing tenant branding doc falls back through tenant-default policy',
  /const\s+baseFallback\s*=\s*_tenantDefaultBrand\(orgAtSubscribe\)/.test(brandingJs)
    && /fallbackBrand\s*\?\s*Object\.assign\(\{\},\s*baseFallback/.test(brandingJs));
check('2.5.6 runtime branding updates visible header subtitle',
  /querySelectorAll\('\.header-title p'\)/.test(brandingJs)
    && /_formatHeaderSubtitle/.test(brandingJs));

// ────────── Phase 2.5.7 — functional: _currentOrgId behavior ──────────
function loadCtx() {
  const context = {
    console, window: {},
    localStorage: (function () {
      const store = new Map();
      return {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
        removeItem(k) { store.delete(k); },
        clear() { store.clear(); }
      };
    })(),
    USE_FIREBASE: false, db: null, auth: null, firebase: null,
    setTimeout, clearTimeout
  };
  vm.createContext(context);
  ['firestore.js','firestore-units.js','firestore-defects.js',
   'firestore-inspections.js','firestore-finals.js',
   'round-lifecycle.js','defect-lifecycle.js'].forEach(function (mod) {
    vm.runInContext(
      fs.readFileSync(path.join(root, 'src/data', mod), 'utf8'),
      context, { filename: 'src/data/' + mod }
    );
  });
  return context;
}

{
  const ctx = loadCtx();
  // saveInspection of a fresh draft → organizationId is present (default '')
  (async function () {
    const saved = await ctx.saveInspection({
      id: 'i1', unitId: 'u1', projectId: 'p1',
      templateId: 't', templateVersionId: 'tv',
      round: 1, inspectionType: 'initial',
      workflowStatus: 'draft', isFinal: false,
      items: [], inspectedBy: 'q', inspectedByUid: 'u-q',
      inspectedAt: '2026-05-22'
    });
    check('2.5.7 saveInspection result includes organizationId field',
      'organizationId' in saved, Object.keys(saved).slice(0, 12));

    const unit = ctx._normalizeUnit({ id: 'u2', unitNumber: 'A', projectName: 'P' });
    check('2.5.7 _normalizeUnit emits organizationId on normalized doc',
      'organizationId' in unit, Object.keys(unit).slice(0, 12));

    // ────────── Summary ──────────
    console.log('\n' + (pass + fail) + ' checks — ' + pass + ' passed, ' + fail + ' failed');
    if (fail > 0) process.exit(1);
  })();
}
