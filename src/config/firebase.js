// ============================================================
// Firebase Web App Config
// Public Link Mode: anyone with the Hosting URL can use the app.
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

const USE_FIREBASE = FIREBASE_CONFIG.apiKey !== "__FIREBASE_API_KEY__";
const PUBLIC_LINK_MODE = true;
const PUBLIC_USER_ID = "public-link-user";
const USE_CALLABLE_FUNCTIONS = false;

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
    storage = firebase.storage();

    db.enablePersistence({ synchronizeTabs: true }).catch(err => {
      if (err.code === "failed-precondition") {
        console.warn("Firestore persistence: multiple tabs open");
      } else if (err.code === "unimplemented") {
        console.warn("Firestore persistence: browser not supported");
      }
    });

    console.info("Firebase connected in Public Link Mode - Project:", FIREBASE_CONFIG.projectId);
    _updateFirebaseStatusText();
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
    signedIn: false,
    role: firebaseUserRole,
    publicLinkMode: PUBLIC_LINK_MODE
  };
}

function _updateFirebaseStatusText() {
  const apply = () => {
    const text = document.getElementById("statusText");
    if (!text || !USE_FIREBASE || !db) return;
    text.textContent = PUBLIC_LINK_MODE
      ? "Firebase connected - public link mode"
      : "Firebase connected";
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  } else {
    apply();
  }
}
