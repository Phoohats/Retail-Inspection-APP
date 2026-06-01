const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const failures = [];

function assert(name, condition, detail) {
  if (condition) {
    console.log(`[pass] ${name}`);
  } else {
    failures.push(`${name}: ${detail}`);
    console.error(`[fail] ${name}: ${detail}`);
  }
}

// ─── LOAD FILES ──────────────────────────────────────────────────────────
const switcherPath = path.join(root, 'assets/js/anvinest-tenant-switcher.js');
const authPath     = path.join(root, 'assets/js/anvinest-auth.js');
const billingPath  = path.join(root, 'assets/js/anvinest-billing.js');

const switcherSrc = fs.existsSync(switcherPath) ? fs.readFileSync(switcherPath, 'utf8') : '';
const authSrc     = fs.existsSync(authPath)     ? fs.readFileSync(authPath, 'utf8')     : '';
const billingSrc  = fs.existsSync(billingPath)  ? fs.readFileSync(billingPath, 'utf8')  : '';

const htmlFiles = ['index.html', 'manager.html', 'inspect.html', 'defects.html', 'dashboard.html'];
const htmlContents = htmlFiles.map(f => ({
  name: f,
  src: fs.existsSync(path.join(root, f)) ? fs.readFileSync(path.join(root, f), 'utf8') : ''
}));

// ─── ASSERTIONS ──────────────────────────────────────────────────────────

// 1. anvinest-tenant-switcher.js exists
assert('Switcher file exists', fs.existsSync(switcherPath), 'anvinest-tenant-switcher.js is missing from assets/js/');

// 2. Module loaded by all 5 HTML pages
htmlContents.forEach(h => {
  assert(`Module loaded by ${h.name}`, h.src.includes('assets/js/anvinest-tenant-switcher.js'), `${h.name} is missing the tenant switcher script tag`);
});

// 3. Developer-only render guard exists
assert('Developer-only render guard exists',
  /_isDeveloper\(\)/.test(switcherSrc) &&
  /developer === true/.test(switcherSrc) &&
  /role === 'developer'/.test(switcherSrc) &&
  /organizationId === 'org_builtflow'/.test(switcherSrc),
  '_isDeveloper() must check for developer claim, role, or Builtflow org to prevent unauthorized access');

// 4. Developer check is GATED on render path
assert('Developer check is GATED on render path',
  /function _renderButton\(\)[\s\S]{0,400}\n\s*if\s*\(!_isDeveloper\(\)\)\s*return/.test(switcherSrc),
  '_renderButton must exit early if user is not a developer to prevent UI leaking to customers');

// 5. localStorage keys are the canonical pair
assert('localStorage keys are the canonical pair',
  switcherSrc.includes("'inspect_dev_active_org_id'") && switcherSrc.includes("'inspect_dev_brand_org_id'"),
  'Switcher must use the standard keys to remain compatible with the branding and data layers');

// 6. Both keys set together
assert('Both keys set together',
  /localStorage\.setItem\([\s\S]{0,50}DEV_ACTIVE_KEY[\s\S]{0,50}\)[\s\S]{0,50}localStorage\.setItem\([\s\S]{0,50}DEV_BRAND_KEY/.test(switcherSrc),
  '_setView must write both data and brand keys to keep the preview in sync');

// 7. Both keys cleared together
assert('Both keys cleared together',
  /localStorage\.removeItem\([\s\S]{0,50}DEV_ACTIVE_KEY[\s\S]{0,50}\)[\s\S]{0,50}localStorage\.removeItem\([\s\S]{0,50}DEV_BRAND_KEY/.test(switcherSrc),
  '_setView must clear both keys when resetting to Platform view');

// 8. Page reload after switch
assert('Page reload after switch',
  /_setView[\s\S]{0,500}location\.reload\(\)/.test(switcherSrc),
  'Page must reload after switching view to refresh branding and data listeners');

// 9. Sign-out clears dev override keys
assert('Sign-out clears dev override keys',
  /onAuthStateChanged[\s\S]{0,2000}\n\s*try\s*\{\s*localStorage\.removeItem\('inspect_dev_active_org_id'\)/.test(authSrc) &&
  /\n\s*try\s*\{\s*localStorage\.removeItem\('inspect_dev_brand_org_id'\)/.test(authSrc),
  'anvinest-auth.js must clear dev overrides on sign-out to prevent session leaking (Bug fixed in 05f4337)');

// 10. One-time purge in billing.js
assert('One-time purge in billing.js',
  billingSrc.includes("'anv_dev_override_purged_v1'") &&
  billingSrc.includes("localStorage.removeItem('inspect_dev_active_org_id')") &&
  billingSrc.includes("localStorage.removeItem('inspect_dev_brand_org_id')"),
  'billing.js must perform a one-time purge of stale overrides for users who haven\'t signed out since the fix');

// 11. Public API exposed
assert('Public API exposed',
  switcherSrc.includes('__anvTenantSwitcher =') &&
  switcherSrc.includes('refresh:') &&
  switcherSrc.includes('setView:') &&
  switcherSrc.includes('currentView:'),
  'The module must expose its API on window.__anvTenantSwitcher for programmatic/console access');

// 12. No hard-coded tenant list
assert('No hard-coded tenant list',
  switcherSrc.includes("'cloudFn_listTenants'") &&
  !switcherSrc.includes("[{ orgId: 'org_anvinest'"),
  'Switcher must fetch tenants dynamically from the cloud function to ensure new customers are visible');

// 13. Mobile dropdown is viewport-clamped (fixes iPhone left overflow)
assert('Mobile dropdown clamps to viewport left/width',
  switcherSrc.includes('max-width:calc(100vw - 16px)') &&
  /dropdown\.style\.left\s*=\s*left\s*\+\s*'px'/.test(switcherSrc) &&
  /dropdown\.style\.right\s*=\s*'auto'/.test(switcherSrc) &&
  /dropdown\.style\.width\s*=\s*width\s*\+\s*'px'/.test(switcherSrc),
  'Dropdown must calculate left/width and clear right alignment so it cannot render off-screen on mobile');

// 14. Mobile dropdown height adapts to the visible viewport.
assert('Mobile dropdown height adapts to viewport',
  /window\.innerHeight/.test(switcherSrc) &&
  /dropdown\.style\.maxHeight\s*=/.test(switcherSrc),
  'Dropdown max-height must be calculated from viewport height so the lower tenant rows stay reachable');


// ─── EXIT ────────────────────────────────────────────────────────────────
if (failures.length) {
  console.error(`\nTenant switcher checks failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

console.log('\nTenant switcher checks passed.');
