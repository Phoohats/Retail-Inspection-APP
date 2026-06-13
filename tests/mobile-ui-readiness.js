const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const failures = [];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function assert(name, condition, detail) {
  if (condition) {
    console.log(`[pass] ${name}`);
  } else {
    failures.push(`${name}: ${detail}`);
    console.error(`[fail] ${name}: ${detail}`);
  }
}

const base = read('assets/css/base.css');
const components = read('assets/css/components.css');
const pichangTheme = read('assets/css/pichang-theme.css');
const anvinestTheme = read('assets/css/anvinest-theme.css');
const index = read('index.html');
const inspect = read('inspect.html');
const dashboard = read('dashboard.html');
const manager = read('manager.html');
const tour = read('assets/js/anv-tour.js');

// 2026-06-09 — coach-mark guide tour + ❓ Help button (onboarding).
assert('coach-mark engine exports start/startOnce + spotlight + smart tooltip placement',
  /window\.AnvTour\s*=\s*\{[\s\S]{0,80}start[\s\S]{0,40}startOnce/.test(tour)
    && /box-shadow:0 0 0 9999px/.test(tour) && /function positionTip/.test(tour),
  'AnvTour must expose start/startOnce + a box-shadow spotlight + positionTip');
assert('tooltip placement avoids covering the highlighted button (feedback)',
  /function overlaps\(c\)/.test(tour) && /cands = \[/.test(tour),
  'positionTip must try sides and reject placements that overlap the target');
assert('inspect.html wires ❓ Help + TOUR_inspect + first-run',
  /id="btnHelp"/.test(inspect) && /window\.TOUR_inspect\s*=/.test(inspect)
    && /anv-tour\.js\?v=/.test(inspect) && /startOnce\('anv_tour_inspect_v1'/.test(inspect),
  'inspect.html must load anv-tour.js, define TOUR_inspect, wire #btnHelp, and start-once');
assert('index.html wires ❓ Help + TOUR_index + first-run',
  /id="btnHelp"/.test(index) && /window\.TOUR_index\s*=/.test(index)
    && /anv-tour\.js\?v=/.test(index) && /startOnce\('anv_tour_index_v1'/.test(index),
  'index.html must load anv-tour.js, define TOUR_index, wire #btnHelp, and start-once');

// 2026-06-12 — guide the add-room data-entry modal (หน้ากรอกข้อมูล) + the add-round button.
assert('index.html guides the add-room form (TOUR_roomForm + ❓ in modal + first-run on open)',
  /id="btnHelpRoom"/.test(index) && /window\.TOUR_roomForm\s*=/.test(index)
    && /#roomModal \.btn-primary/.test(index)
    && /startOnce\('anv_tour_roomform_v1'/.test(index)
    && /window\.openAddRoomModal\s*=\s*function/.test(index),
  'index.html must define TOUR_roomForm, wire #btnHelpRoom, and play it once when the room modal opens');
assert('inspect.html tour includes the add-round button',
  /window\.TOUR_inspect\s*=/.test(inspect) && /#btnStartNextRound/.test(inspect),
  'TOUR_inspect must include a step for #btnStartNextRound (เพิ่มรอบตรวจ)');

// 2026-06-13 (security) — stored-XSS regression. User-typed room fields must be
// HTML-escaped before innerHTML, and the unitNumber must NOT ride in an inline
// onclick (JS-string context an HTML escape cannot protect).
assert('index.html escapes user-typed room fields before render',
  /function escapeHtml\(/.test(index)
    && /\$\{escapeHtml\(r\.unitNumber\)\}/.test(index)
    && /escapeHtml\(r\.type/.test(index)
    && /\$\{escapeHtml\(proj\)\}/.test(index),
  'roomCard/project header must wrap unitNumber/type/building/project in escapeHtml');
assert('index.html does not pass unitNumber through an inline onclick (attribute-context XSS)',
  !/confirmDeleteRoom\('\$\{r\.id\}','\$\{r\.unitNumber\}'\)/.test(index)
    && /confirmDeleteRoom\('\$\{r\.id\}'\)/.test(index)
    && /function confirmDeleteRoom\(id\)/.test(index),
  'confirmDeleteRoom must take only the id and look the unit up from data');
assert('inspect.html escapes custom category names in the tab + header',
  (inspect.match(/\$\{escapeHtml\(cat\.name\)\}/g) || []).length >= 2,
  'cat.name must be escaped where it is rendered into the tab button and check-head');

// 2026-06-12 — Help/Support nav item below Manager. Signed-in → in-app modal
// (cloudFn_reportIssue pushes the owner's LINE with org/email/page context);
// not signed in → href falls back to the LINE OA deep link whose "คุยกับทีม"
// prefill still escalates via line-faq's HELP_RE.
const navjs = read('assets/js/anvinest-nav.js');
assert('drawer has Help/Support below Manager → LINE OA fallback with escalating prefill',
  /manager\.html[\s\S]{0,1200}line\.me\/R\/ti\/p\/@037phvik\?text=/.test(navjs)
    && /encodeURIComponent\('คุยกับทีม/.test(navjs)
    && /แจ้งปัญหา \/ Support/.test(navjs)
    && /item\.external \? ' target="_blank" rel="noopener"'/.test(navjs),
  'anvinest-nav.js must add a Support item after Manager with a คุยกับทีม LINE fallback and _blank/noopener');
assert('support modal sends in-app reports through cloudFn_reportIssue',
  /function openSupportModal/.test(navjs)
    && /httpsCallable\('cloudFn_reportIssue'\)/.test(navjs)
    && /firebase\.auth\(\)\.currentUser/.test(navjs)
    && /maxlength="1000"/.test(navjs),
  'nav must open an in-app modal for signed-in users and call cloudFn_reportIssue (with the LINE link as fallback)');
const fnsIndex = read('functions/index.js');
assert('cloudFn_reportIssue: signed-in only (NOT active-gated), throttled, persisted',
  /exports\.cloudFn_reportIssue\s*=\s*onCall/.test(fnsIndex)
    && /cloudFn_reportIssue[\s\S]{0,900}if \(!request\.auth\) throw new HttpsError\("unauthenticated"/.test(fnsIndex)
    && !/cloudFn_reportIssue[\s\S]{0,900}assertActiveAuth/.test(fnsIndex)
    && /supportThrottle\//.test(fnsIndex)
    && /collection\("supportReports"\)\.add/.test(fnsIndex),
  'reportIssue must allow expired users, throttle per uid, and persist the report before the LINE push');

// 2026-06-07 — the 9-column Developer-Console tenant table must scroll
// horizontally on mobile (wrapped in overflow-x:auto), not overflow the card and
// fall off the screen edge.
assert('dev tenant table is horizontally scrollable on mobile',
  /overflow-x:auto[\s\S]{0,200}<table style="width:100%;min-width:720px/.test(manager),
  'tenant table must be wrapped in overflow-x:auto with a min-width so it does not fall off the screen');

assert('base has smartphone breakpoint', base.includes('@media (max-width: 480px)'), 'missing 480px breakpoint');
assert('base prevents horizontal body overflow', base.includes('overflow-x: hidden'), 'body overflow guard missing');
assert('base wraps mobile header', base.includes('.app-header { flex-direction: column; }'), 'mobile header wrapping missing');
assert('base keeps toast above bottom nav', base.includes('#toast { bottom: 70px'), 'mobile toast offset missing');

assert('components has smartphone breakpoint', components.includes('@media (max-width: 480px)'), 'missing components breakpoint');
assert('components turns modal into bottom sheet', components.includes('align-items: flex-end') && components.includes('border-radius: 16px 16px 0 0'), 'mobile modal bottom sheet missing');
assert('components uses safe-area bottom padding', components.includes('env(safe-area-inset-bottom'), 'safe-area padding missing');
assert('components makes action buttons full width on small phones', components.includes('.room-card-actions { display: grid; grid-template-columns: 1fr 1fr; width: 100%; }'), 'mobile room action grid missing');
assert('components protects wide tables', components.includes('table { min-width: 640px; }'), 'table min-width/scroll support missing');
assert('mobile platform credit is anchored in lower safe area and does not block taps',
  pichangTheme.includes('.pi-powered-by')
    && pichangTheme.includes('position: fixed')
    && pichangTheme.includes('bottom: calc(2px + env(safe-area-inset-bottom, 0px))')
    && pichangTheme.includes('pointer-events: none')
    && !pichangTheme.includes('margin-bottom: 64px'),
  'PiChang platform credit should live near the mobile safe area, not above the bottom nav');

assert('header buttons use faux liquid glass contrast',
  anvinestTheme.includes('.header-right .btn.btn-white')
    && anvinestTheme.includes('linear-gradient(145deg, rgba(255,255,255,.30)')
    && anvinestTheme.includes('border: 1px solid rgba(255,255,255,.42) !important')
    && anvinestTheme.includes('inset 0 1px 0 rgba(255,255,255,.34)')
    && anvinestTheme.includes('text-shadow: 0 1px 1px rgba(0,0,0,.18)'),
  'header ghost buttons need a visible faux-glass fill, border, highlight, and text contrast');

assert('sidebar uses faux liquid glass active states',
  anvinestTheme.includes('.anv-drawer')
    && anvinestTheme.includes('radial-gradient(circle at 18% 4%, rgba(255,255,255,.18)')
    && anvinestTheme.includes('.anv-nav-item.active::before')
    && anvinestTheme.includes('box-shadow: 0 0 12px rgba(212,175,55,.55)')
    && anvinestTheme.includes('border-color: rgba(255,255,255,.32)'),
  'drawer/sidebar should have glass depth, clearer active state, and a gold active rail');

assert('index has mobile filter layout', index.includes('.filter-bar .filter-group') && index.includes('min-width: 100%'), 'index filter mobile layout missing');
assert('index confirm dialog adapts for mobile',
  components.includes('.confirm-overlay') && components.includes('align-items: flex-end'),
  'mobile confirm sheet missing — confirm-overlay should be in components.css');

assert('inspect has mobile sticky bar layout', inspect.includes('.sticky-bar{') && inspect.includes('grid-template-columns:1fr auto'), 'inspection mobile sticky bar missing');
assert('inspect has mobile tabs offset', inspect.includes('.tabs{padding:0 8px;position:sticky'), 'inspection tabs mobile sticky rule missing');
assert('inspect has mobile item action grid', inspect.includes('.item-actions{display:grid;grid-template-columns:repeat(3,1fr)'), 'inspection action grid missing');

assert('dashboard overrides inline KPI grid on mobile', dashboard.includes('#kpiGrid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }'), 'dashboard mobile KPI override missing');
assert('dashboard reduces chart height on mobile', dashboard.includes('.chart-wrap { height: 190px; }'), 'mobile chart height missing');

if (failures.length) {
  console.error(`\nMobile UI readiness failed: ${failures.length}`);
  failures.forEach((item, index) => console.error(`${index + 1}. ${item}`));
  process.exit(1);
}

console.log('\nMobile UI readiness checks passed.');
