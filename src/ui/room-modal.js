// Add/Edit Room modal handlers for index.html. Kept as a classic script so inline onclick handlers can call them.
// Dependencies are resolved at click time from index.html globals: allRooms, editingRoomId, populateProjectFilter, populateYearFilter, applyFilters, showToast, RetailData.

// ── ADD / EDIT ROOM MODAL ──────────────────────────────────
// P0 2026-11-14 — one id per "add room" dialog. Kept across repeated Save
// taps (e.g. after an error shown AFTER the cloud write succeeded), so a
// second tap overwrites the same unit instead of creating a twin.
let _pendingNewRoomId = null;
function _newRoomId() {
  if (!_pendingNewRoomId) {
    _pendingNewRoomId = 'unit_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }
  return _pendingNewRoomId;
}

function openAddRoomModal() {
  editingRoomId = null;
  _pendingNewRoomId = null;
  document.getElementById('modalTitle').textContent = '＋ เพิ่มห้องใหม่';
  ['fUnit','fProject','fBuilding','fFloor'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('fType').value = '';
  document.getElementById('roomModal').classList.add('active');
  document.getElementById('fUnit').focus();
}

function editRoom(id) {
  const r = allRooms.find(r => r.id === id);
  if (!r) return;
  editingRoomId = id;
  document.getElementById('modalTitle').textContent = '✎ แก้ไขข้อมูลห้อง';
  document.getElementById('fUnit').value     = r.unitNumber  || '';
  document.getElementById('fProject').value  = r.project     || '';
  document.getElementById('fBuilding').value = r.building    || '';
  document.getElementById('fFloor').value    = r.floor       || '';
  document.getElementById('fType').value     = r.type        || '';
  document.getElementById('roomModal').classList.add('active');
}

function closeRoomModal() {
  document.getElementById('roomModal').classList.remove('active');
  editingRoomId = null;
}

// 2026-06-16 — "Missing or insufficient permissions" on a unit create is
// almost always a STALE/expired Firebase ID token: the Firestore rules gate
// on the token (isAuthed()/expiresAt + createdBy == auth.uid), not on client
// state. A token cached from before a claims change (or just gone stale) fails
// the rule even though the account is fine server-side. Detect that case and
// force-refresh the token, then retry once — self-heals without the user
// having to sign out/in. Same failure family as firebase.js _currentUid
// (commit 9546a99). If the refreshed token is STILL rejected (claims genuinely
// expired), show an actionable message instead of the raw Firestore string.
function _isPermissionDenied(e) {
  if (!e) return false;
  const code = String(e.code || '').toLowerCase();
  const msg  = String(e.message || '').toLowerCase();
  return code.indexOf('permission-denied') !== -1
    || msg.indexOf('insufficient permissions') !== -1
    || msg.indexOf('missing or insufficient') !== -1;
}

async function saveRoomForm() {
  const unit    = document.getElementById('fUnit').value.trim();
  const project = document.getElementById('fProject').value.trim();
  if (!unit || !project) { showToast('กรุณากรอก หมายเลขห้อง และ โครงการ', 'error'); return; }

  const btn = document.querySelector('#roomModal .btn-primary');
  btn.disabled = true; btn.textContent = 'กำลังบันทึก...';

  // 2026-11-14 (P0) — Fix the id ONCE, before persist(). The permission-denied
  // retry below used to call persist() with id:null again, so saveUnit minted a
  // second id and every failed-looking save left two identical units behind
  // (6 pairs found in live data, 31 Aug → 14 Nov 2026). With a fixed id the
  // retry overwrites the same doc instead of creating a twin.
  const room = {
    id:          editingRoomId || _newRoomId(),
    unitNumber:  unit,
    project,
    building:    document.getElementById('fBuilding').value.trim(),
    floor:       document.getElementById('fFloor').value,
    type:        document.getElementById('fType').value,
    status:      editingRoomId ? (allRooms.find(r => r.id === editingRoomId)?.status || 'pending') : 'pending'
  };
  const wasNewRoom = !editingRoomId;

  async function persist() {
    const saved = await window.RetailData.saveRoom(room);
    if (wasNewRoom) {
      allRooms.unshift(saved);
    } else {
      const idx = allRooms.findIndex(r => r.id === editingRoomId);
      if (idx >= 0) allRooms[idx] = saved;
    }
    populateProjectFilter();
    populateYearFilter();
    applyFilters();
    closeRoomModal();
    if (wasNewRoom) {
      // Auto-navigate to the new unit's inspection page so the user
      // immediately sees the result of their action AND can start the
      // checklist. Previous behaviour was just a toast — easy to miss,
      // and required user to scroll the list to find the new card.
      showToast('✅ เพิ่มห้องใหม่แล้ว — กำลังเปิดหน้าตรวจสอบ...');
      setTimeout(() => {
        window.location.href = 'inspect.html?roomId=' + encodeURIComponent(saved.id);
      }, 600);
    } else {
      showToast('✅ แก้ไขข้อมูลห้องแล้ว');
    }
  }

  try {
    await persist();
  } catch (e) {
    if (_isPermissionDenied(e)) {
      try {
        const u = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
        if (u && u.getIdToken) {
          await u.getIdToken(true);   // refresh custom claims, then retry once
          await persist();
          return;
        }
      } catch (e2) { e = e2; }
    }
    const friendly = _isPermissionDenied(e)
      ? 'สิทธิ์/เซสชันมีปัญหา — กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่ (Sign out → Sign in) แล้วลองอีกครั้ง'
      : e.message;
    showToast('❌ บันทึกไม่สำเร็จ: ' + friendly, 'error');
  } finally {
    btn.disabled = false; btn.textContent = '💾 บันทึก';
  }
}

// ── OVERLAY ────────────────────────────────────────────────
function _wireOverlayClick() {
  // Close modals on overlay click
  const modal = document.getElementById('roomModal');
  if (modal) {
    modal.addEventListener('click', e => {
      if (e.target === e.currentTarget) closeRoomModal();
    });
  }
}

// Wire up events
_wireOverlayClick();

// Global exposure
window.openAddRoomModal = openAddRoomModal;
window.editRoom = editRoom;
window.closeRoomModal = closeRoomModal;
window.saveRoomForm = saveRoomForm;
