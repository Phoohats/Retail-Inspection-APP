// ============================================================
// Firebase Web App Config
// AUTH / MULTI-TENANT MODE. Users sign in; Phase 2.5 Firestore + Storage
// rules enforce auth + organizationId + expiresAt per tenant. The legacy
// "public link mode" (anyone with the URL) is RETIRED — keeping the old
// behaviour produced a mixed state where authenticated users were given the
// "public-link-user" identity and unit-create was rejected by the rules.
// ============================================================
const FIREBASE_CONFIG = {
  apiKey:            "AIzaSyBdCqC-YVW_LJziYHxaTydg74pAx92abnY",
  authDomain:        "retail-inspection-app-9783d.firebaseapp.com",
  projectId:         "retail-inspection-app-9783d",
  storageBucket:     "retail-inspection-app-9783d.firebasestorage.app",
  messagingSenderId: "205090425910",
  appId:             "1:205090425910:web:3daa049f4a170772be5c97",
  measurementId:     "G-16DJJQLD02"
};

// LINE sign-in (plan 2.1 D2): the LIFF app id from LINE Developers, e.g.
// "2001234567-AbCdEfGh". Empty = LINE sign-in off (src/auth/line-liff.js does
// nothing). Public value, not a secret.
window.PICHANG_LIFF_ID = window.PICHANG_LIFF_ID || "";
const USE_FIREBASE = FIREBASE_CONFIG.apiKey !== "__FIREBASE_API_KEY__";
const PUBLIC_LINK_MODE = false; // retired — app is auth/multi-tenant (see header)
// No-auth LOCAL fallback identity ONLY. Never used for a signed-in user —
// see _currentUid() (firestore.js) / _photoPayload (storage.js) which now
// return the real auth.currentUser.uid first.
const PUBLIC_USER_ID = "public-link-user";
const USE_CALLABLE_FUNCTIONS = false;
const FIREBASE_WEBVIEW_UA = typeof navigator !== "undefined"
  && /Line\/|FBAN|FBAV|Instagram|MicroMessenger|iPhone|iPad|CriOS|FxiOS/i.test(navigator.userAgent || "");

let app = null;
let db = null;
let storage = null;
let auth = null;
let firebaseAuthReady = Promise.resolve(null);
let firebaseUserRole = "public";

if (USE_FIREBASE) {
  try {
    if (!firebase.apps.length) {
      app = firebase.initializeApp(FIREBASE_CONFIG);
    } else {
      app = firebase.apps[0];
    }
    db = firebase.firestore();
    try {
      db.settings({
        experimentalForceLongPolling: FIREBASE_WEBVIEW_UA,
        useFetchStreams: !FIREBASE_WEBVIEW_UA,
        ignoreUndefinedProperties: true
      });
    } catch (settingsErr) {
      console.warn("Firestore settings skipped:", settingsErr.message);
    }
    storage = firebase.storage();
    // 2026-05-22 — CRITICAL: assign the local `auth` variable so the
    // helpers in firestore.js (`_currentOrgId`, `_refreshCurrentOrgId`,
    // `_awaitAuthSettled`) actually have something to read from. Without
    // this, `auth` stayed null and every helper short-circuited as
    // "no auth available" → queries fired without waiting for Firebase
    // Auth to restore from IndexedDB → Phase 2.5 rules rejected as
    // unauthenticated.
    if (typeof firebase.auth === 'function') {
      try { auth = firebase.auth(); }
      catch (authErr) { console.warn("Firebase Auth init skipped:", authErr.message); }
    }

    if (FIREBASE_WEBVIEW_UA) {
      console.info("Firestore persistence skipped for iOS/in-app WebView; using long-polling transport.");
    } else {
      db.enablePersistence({ synchronizeTabs: true }).catch(err => {
        if (err.code === "failed-precondition") {
          console.warn("Firestore persistence: multiple tabs open");
        } else if (err.code === "unimplemented") {
          console.warn("Firestore persistence: browser not supported");
        }
      });
    }

    console.info("Firebase connected in Public Link Mode - Project:", FIREBASE_CONFIG.projectId);
    console.info("Storage bucket configured:", FIREBASE_CONFIG.storageBucket);
    _updateFirebaseStatusText();

    // Probe the storage bucket once at startup. The probe targets a path that
    // does not exist; we use the error code to decide bucket health:
    //  - storage/object-not-found  → bucket exists, file doesn't (HEALTHY)
    //  - storage/unauthorized      → bucket exists, rules denied us (HEALTHY,
    //    rules are deployed and active — our catch-all match denies reads on
    //    paths outside inspections/ defects/ signatures/, which is correct)
    //  - storage/unknown / network → bucket missing OR Storage not enabled (BAD)
    // P0 2026-11-14 (speed) — run the probe once per browser session, not on
    // every page (it is a wasted request that always returns 403/404).
    let _probeDone = false;
    try { _probeDone = sessionStorage.getItem('anv_bucket_probe_done') === '1'; } catch (_) {}
    if (!_probeDone) try {
      try { sessionStorage.setItem('anv_bucket_probe_done', '1'); } catch (_) {}
      const probeRef = storage.ref('__bucket_probe__');
      probeRef.getMetadata().catch(probeErr => {
        const code = probeErr && probeErr.code ? String(probeErr.code) : 'unknown';
        const HEALTHY = ['storage/object-not-found', 'storage/unauthorized'];
        if (HEALTHY.indexOf(code) === -1) {
          console.warn(`[firebase.js] storage probe code=${code} bucket=${FIREBASE_CONFIG.storageBucket} — check that Storage is enabled and storage.rules are deployed (npx firebase deploy --only storage).`);
          if (typeof window !== 'undefined') {
            window.__storageBucketProbeError = { code, bucket: FIREBASE_CONFIG.storageBucket, at: new Date().toISOString() };
          }
        } else {
          console.info(`[firebase.js] storage probe OK (code=${code}) — bucket reachable, rules active.`);
          if (typeof window !== 'undefined') window.__storageBucketProbeError = null;
        }
      });
    } catch (probeOuter) {
      console.warn('[firebase.js] storage probe threw:', probeOuter.message);
    }
  } catch (err) {
    console.error("Firebase init failed:", err.message);
  }
} else {
  console.warn("Firebase NOT configured - running in localStorage fallback mode");
}

function getFirebaseStatus() {
  if (!USE_FIREBASE) return { connected: false, reason: "not_configured" };
  if (!db) return { connected: false, reason: "init_failed" };
  return {
    connected: true,
    reason: PUBLIC_LINK_MODE ? "public_link" : "ok",
    signedIn: !!(auth && auth.currentUser),
    role: firebaseUserRole,
    publicLinkMode: PUBLIC_LINK_MODE
  };
}

function _updateFirebaseStatusText() {
  const apply = () => {
    const text = document.getElementById("statusText");
    if (!text || !USE_FIREBASE || !db) return;
    text.textContent = PUBLIC_LINK_MODE
      ? "เชื่อมต่อแล้ว · บันทึกอัตโนมัติ"
      : "เชื่อมต่อแล้ว · บันทึกอัตโนมัติ";
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  } else {
    apply();
  }
}
