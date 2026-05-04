// ============================================================
//  STEP 1: ใส่ credentials จาก Firebase Console ที่นี่
//  https://console.firebase.google.com → Project Settings → Web App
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

// ============================================================
//  Firebase Init — เปลี่ยน true/false ถ้าต้องการบังคับ mode
// ============================================================
const USE_FIREBASE = FIREBASE_CONFIG.apiKey !== "__FIREBASE_API_KEY__";

let app = null;
let db  = null;
let storage = null;
let auth = null;
let firebaseAuthReady = Promise.resolve(null);
let firebaseUserRole = 'viewer';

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
    firebaseAuthReady = _initFirebaseAuth();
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
  return {
    connected: true,
    reason: 'ok',
    signedIn: Boolean(auth && auth.currentUser),
    role: firebaseUserRole
  };
}

function _initFirebaseAuth() {
  if (!auth) return Promise.resolve(null);

  _mountAuthPanel();
  return new Promise(resolve => {
    auth.onAuthStateChanged(async user => {
      firebaseUserRole = 'viewer';
      if (user) {
        try {
          const token = await user.getIdTokenResult(true);
          firebaseUserRole = token.claims && token.claims.role ? token.claims.role : 'viewer';
        } catch (err) {
          console.warn('Auth role lookup failed:', err.message);
        }
      }
      _renderAuthPanel(user);
      _updateFirebaseStatusText(user);
      resolve(user);
    });
  });
}

function _mountAuthPanel() {
  const mount = () => {
    if (document.getElementById('firebaseAuthPanel')) return;
    const panel = document.createElement('div');
    panel.id = 'firebaseAuthPanel';
    panel.innerHTML = `
      <style>
        #firebaseAuthPanel{position:fixed;right:14px;bottom:14px;z-index:650;background:#fff;border:1px solid #cbd5e1;border-radius:12px;box-shadow:0 8px 28px rgba(15,23,42,.16);padding:10px;max-width:320px;font-family:inherit}
        #firebaseAuthPanel.collapsed{padding:8px 10px}
        #firebaseAuthPanel .auth-title{font-size:12px;font-weight:800;color:#1e293b;margin-bottom:6px}
        #firebaseAuthPanel .auth-row{display:flex;gap:6px;margin-top:6px}
        #firebaseAuthPanel input{width:100%;min-width:0;border:1px solid #cbd5e1;border-radius:8px;padding:8px;font-size:12px}
        #firebaseAuthPanel button{border:0;border-radius:8px;padding:8px 10px;font-size:12px;font-weight:700;cursor:pointer;background:#2563eb;color:#fff;white-space:nowrap}
        #firebaseAuthPanel button.secondary{background:#f1f5f9;color:#334155}
        #firebaseAuthPanel .auth-meta{font-size:11px;color:#64748b;overflow-wrap:anywhere}
        @media(max-width:640px){#firebaseAuthPanel{left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom,0px));max-width:none}}
      </style>
      <div id="firebaseAuthContent"></div>`;
    document.body.appendChild(panel);
    _renderAuthPanel(auth.currentUser);
  };
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

function _renderAuthPanel(user) {
  const root = document.getElementById('firebaseAuthPanel');
  const box = document.getElementById('firebaseAuthContent');
  if (!root || !box || !auth) return;

  if (user) {
    root.classList.add('collapsed');
    box.innerHTML = `
      <div class="auth-title">Firebase signed in</div>
      <div class="auth-meta">${_escapeAuthHtml(user.email || user.uid)}<br>Role: <strong>${_escapeAuthHtml(firebaseUserRole)}</strong></div>
      <div class="auth-row">
        <button class="secondary" type="button" onclick="firebaseRefreshRole()">Refresh role</button>
        <button type="button" onclick="firebaseSignOut()">Sign out</button>
      </div>`;
    return;
  }

  root.classList.remove('collapsed');
  box.innerHTML = `
    <div class="auth-title">Firebase sign in required</div>
    <div class="auth-meta">Use an account with admin / manager / inspector role claim.</div>
    <div class="auth-row"><input id="fbEmail" type="email" autocomplete="username" placeholder="email"></div>
    <div class="auth-row"><input id="fbPassword" type="password" autocomplete="current-password" placeholder="password"></div>
    <div class="auth-row">
      <button type="button" onclick="firebaseEmailSignIn()">Sign in</button>
      <button class="secondary" type="button" onclick="firebaseGoogleSignIn()">Google</button>
    </div>`;
}

async function firebaseEmailSignIn() {
  const email = (document.getElementById('fbEmail') || {}).value || '';
  const password = (document.getElementById('fbPassword') || {}).value || '';
  if (!email || !password) return alert('Email and password are required.');
  try {
    await auth.signInWithEmailAndPassword(email.trim(), password);
  } catch (err) {
    alert('Firebase sign in failed: ' + err.message);
  }
}

async function firebaseGoogleSignIn() {
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    await auth.signInWithPopup(provider);
  } catch (err) {
    alert('Google sign in failed: ' + err.message);
  }
}

async function firebaseRefreshRole() {
  if (!auth || !auth.currentUser) return;
  await auth.currentUser.getIdToken(true);
  const token = await auth.currentUser.getIdTokenResult(true);
  firebaseUserRole = token.claims && token.claims.role ? token.claims.role : 'viewer';
  _renderAuthPanel(auth.currentUser);
  _updateFirebaseStatusText(auth.currentUser);
}

function firebaseSignOut() {
  if (auth) auth.signOut();
}

function _updateFirebaseStatusText(user) {
  const text = document.getElementById('statusText');
  if (!text) return;
  if (!USE_FIREBASE || !db) return;
  text.textContent = user
    ? `Firebase connected - ${user.email || user.uid} (${firebaseUserRole})`
    : 'Firebase connected - sign in required';
}

function _escapeAuthHtml(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
