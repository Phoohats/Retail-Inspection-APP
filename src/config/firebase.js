// ============================================================
//  STEP 1: ใส่ credentials จาก Firebase Console ที่นี่
//  https://console.firebase.google.com → Project Settings → Web App
// ============================================================
const FIREBASE_CONFIG = {
  apiKey:            "YOUR_API_KEY",
  authDomain:        "YOUR_PROJECT.firebaseapp.com",
  projectId:         "YOUR_PROJECT_ID",
  storageBucket:     "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId:             "YOUR_APP_ID"
};

// ============================================================
//  Firebase Init — เปลี่ยน true/false ถ้าต้องการบังคับ mode
// ============================================================
const USE_FIREBASE = FIREBASE_CONFIG.apiKey !== "YOUR_API_KEY";

let app = null;
let db  = null;
let storage = null;
let auth = null;

if (USE_FIREBASE) {
  try {
    if (!firebase.apps.length) {
      app = firebase.initializeApp(FIREBASE_CONFIG);
    } else {
      app = firebase.apps[0];
    }
    db      = firebase.firestore();
    storage = firebase.storage();
    auth    = firebase.auth ? firebase.auth() : null;
    // Enable offline persistence (ใช้งานได้แม้ไม่มี internet ชั่วคราว)
    db.enablePersistence({ synchronizeTabs: true }).catch(err => {
      if (err.code === 'failed-precondition') {
        console.warn('Firestore persistence: multiple tabs open');
      } else if (err.code === 'unimplemented') {
        console.warn('Firestore persistence: browser not supported');
      }
    });
    console.info('✅ Firebase connected — Project:', FIREBASE_CONFIG.projectId);
  } catch (err) {
    console.error('Firebase init failed:', err.message);
  }
} else {
  console.warn('⚠️ Firebase NOT configured — running in localStorage fallback mode');
  console.info('👉 แก้ไข src/config/firebase.js ใส่ credentials จริงจาก Firebase Console');
}

// Connection status helper
function getFirebaseStatus() {
  if (!USE_FIREBASE) return { connected: false, reason: 'not_configured' };
  if (!db)          return { connected: false, reason: 'init_failed' };
  return { connected: true, reason: 'ok' };
}
