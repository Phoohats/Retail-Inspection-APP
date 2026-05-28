// Add/Edit Room modal handlers for index.html. Kept as a classic script so inline onclick handlers can call them.
// Dependencies are resolved at click time from index.html globals: allRooms, editingRoomId, populateProjectFilter, populateYearFilter, applyFilters, showToast, RetailData.

// ── ADD / EDIT ROOM MODAL ──────────────────────────────────
function openAddRoomModal() {
  editingRoomId = null;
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

async function saveRoomForm() {
  const unit    = document.getElementById('fUnit').value.trim();
  const project = document.getElementById('fProject').value.trim();
  if (!unit || !project) { showToast('กรุณากรอก หมายเลขห้อง และ โครงการ', 'error'); return; }

  const btn = document.querySelector('#roomModal .btn-primary');
  btn.disabled = true; btn.textContent = 'กำลังบันทึก...';

  try {
    const room = {
      id:          editingRoomId,
      unitNumber:  unit,
      project,
      building:    document.getElementById('fBuilding').value.trim(),
      floor:       document.getElementById('fFloor').value,
      type:        document.getElementById('fType').value,
      status:      editingRoomId ? (allRooms.find(r => r.id === editingRoomId)?.status || 'pending') : 'pending'
    };
    const wasNewRoom = !editingRoomId;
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
  } catch (e) {
    showToast('❌ บันทึกไม่สำเร็จ: ' + e.message, 'error');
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
