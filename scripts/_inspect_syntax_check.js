
const params = new URLSearchParams(location.search);
const UNIT_ID = params.get('unitId') || params.get('roomId');
let currentUnit = null;
let inspection = null;
let activeCatId = CHECKLIST_TEMPLATE[0].id;
let saveTimer = null;

document.addEventListener('DOMContentLoaded', init);
window.addEventListener('online', () => {
  updateStatusBar();
  showToast('กลับมาออนไลน์แล้ว — กำลัง sync...', 'success');
});
window.addEventListener('offline', () => {
  document.getElementById('statusDot').className = 'status-dot offline';
  document.getElementById('statusText').textContent = 'Offline — บันทึกใน queue';
});

async function init() {
  updateStatusBar();
  if (!UNIT_ID) return showToast('Missing unit id', 'error');

  currentUnit = await getRoomById(UNIT_ID);
  if (!currentUnit) return showToast('Unit not found', 'error');
  renderUnitInfo();

  // FIX #7: Load inspection by inspectionId param first (for direct history links),
  // then fall back to latest draft for this unit.
  // Do NOT auto-create a new draft if there is a submitted/final inspection —
  // that would discard the completed work from dashboard view.
  const inspId = params.get('inspectionId');
  if (inspId) {
    inspection = await getInspectionById(inspId);
  }
  if (!inspection) {
    inspection = await getInspection(UNIT_ID);  // latest for this unit
  }

  if (!inspection) {
    // No existing inspection at all — create new draft
    inspection = makeDraftInspection();
    await saveInspection(inspection);
  } else if (inspection.workflowStatus === 'draft') {
    // Existing draft — resume editing
  } else {
    // Submitted/final — show in read-only view, offer new round button
    showToast(`Inspection ${inspection.workflowStatus} — เปิดดูประวัติ`, 'default');
  }

  populateMeta();
  buildCategoryTabs();
  renderChecklist(activeCatId);
  updateProgress();
}

function makeDraftInspection() {
  return {
    id: createInspectionId(),
    unitId: UNIT_ID,
    roomId: UNIT_ID,
    projectId: currentUnit.projectId || 'default-project',
    templateId: 'standard-retail',
    templateVersionId: 'local-v1',
    round: (currentUnit.currentRound || 0) + 1,
    inspectionType: 'initial',
    handoverStage: 'before',
    workflowStatus: 'draft',
    isFinal: false,
    inspectedBy: '',
    inspectedByUid: currentUid(),
    ownerName: '',
    appointmentAt: currentUnit.scheduledDate || '',
    inspectedAt: today(),
    overallResult: 'pending',
    overallResultSource: 'computed',
    electricStart: '',
    waterStart: '',
    notes: '',
    items: initItemsFromTemplate(),
    createdBy: currentUid(),
    updatedBy: currentUid()
  };
}

function updateStatusBar() {
  const { connected } = getFirebaseStatus();
  document.getElementById('statusDot').className = connected ? 'status-dot' : 'status-dot offline';
  document.getElementById('statusText').textContent = connected ? 'Firebase connected' : 'Local fallback mode';
  updateQueueBadge();
  if (connected && typeof processPendingQueue === 'function') {
    processPendingQueue().then(r => { if (r.processed > 0) updateQueueBadge(); });
  }
}

function updateQueueBadge() {
  const count = typeof getPendingQueueCount === 'function' ? getPendingQueueCount() : 0;
  const badge = document.getElementById('queueBadge');
  document.getElementById('queueCount').textContent = count;
  badge.style.display = count > 0 ? '' : 'none';
}

function renderUnitInfo() {
  document.getElementById('headerTitle').textContent = `Unit ${currentUnit.unitNumber}`;
  document.getElementById('headerSub').textContent = currentUnit.projectName || currentUnit.project || '';
  document.getElementById('unitTitle').textContent = `Unit ${currentUnit.unitNumber}`;
  document.getElementById('unitMeta').textContent = [
    currentUnit.projectName || currentUnit.project,
    currentUnit.building,
    currentUnit.floor ? `Floor ${currentUnit.floor}` : '',
    currentUnit.type
  ].filter(Boolean).join(' · ');
  document.getElementById('unitStrip').style.display = '';
}

function populateMeta() {
  document.getElementById('metaHandoverStage').value = inspection.handoverStage || 'before';
  document.getElementById('metaInspectionType').value = inspection.inspectionType || 'initial';
  document.getElementById('metaInspector').value = inspection.inspectedBy || '';
  document.getElementById('metaOwner').value = inspection.ownerName || '';
  document.getElementById('metaDate').value = (inspection.inspectedAt || today()).split('T')[0];
  document.getElementById('metaAppt').value = (inspection.appointmentAt || '').split('T')[0];
  document.getElementById('metaElec').value = inspection.electricStart || '';
  document.getElementById('metaWater').value = inspection.waterStart || '';
  document.getElementById('metaNotes').value = inspection.notes || '';
}

function collectMeta() {
  inspection.handoverStage = document.getElementById('metaHandoverStage').value;
  inspection.inspectionType = document.getElementById('metaInspectionType').value;
  inspection.inspectedBy = document.getElementById('metaInspector').value.trim();
  inspection.inspectedByUid = currentUid();
  inspection.ownerName = document.getElementById('metaOwner').value.trim();
  inspection.inspectedAt = document.getElementById('metaDate').value || today();
  inspection.appointmentAt = document.getElementById('metaAppt').value || '';
  inspection.electricStart = document.getElementById('metaElec').value;
  inspection.waterStart = document.getElementById('metaWater').value;
  inspection.notes = document.getElementById('metaNotes').value;
  inspection.unitId = UNIT_ID;
  inspection.roomId = UNIT_ID;
  inspection.projectId = inspection.projectId || currentUnit.projectId || 'default-project';
  inspection.updatedBy = currentUid();
}

function switchCat(catId) {
  activeCatId = catId;
  buildCategoryTabs();
  renderChecklist(catId);
}

function setResult(itemId, result) {
  const item = findItem(itemId);
  const current = item.result || item.status || 'pending';
  const next = current === result && !item.forcedPass ? 'pending' : result;
  item.result = next;
  item.status = next;
  item.severity = next === 'fail' ? (item.severity || 'minor') : null;
  renderChecklist(activeCatId);
  buildCategoryTabs();
  updateProgress();
  autoSaveDraft();
}

function setSeverity(itemId, severity) {
  const item = findItem(itemId);
  if (!item) return;
  if (!['minor', 'major', 'critical'].includes(severity)) return;
  item.severity = severity;
  autoSaveDraft();
}

function setNote(itemId, note) {
  const item = findItem(itemId);
  if (!item) return;
  item.note = note;
  autoSaveDraft();
}

let photoSheetItemId = null;

function openPhotoSheet(itemId) {
  photoSheetItemId = itemId;
  document.getElementById('photoSheet').classList.add('active');
}

function closePhotoSheet() {
  document.getElementById('photoSheet').classList.remove('active');
}

function triggerCamera() {
  const input = photoSheetItemId ? document.getElementById(`cam-${photoSheetItemId}`) : null;
  closePhotoSheet();
  if (input) input.click();
}

function triggerGallery() {
  const input = photoSheetItemId ? document.getElementById(`file-${photoSheetItemId}`) : null;
  closePhotoSheet();
  if (input) input.click();
}

async function handlePhoto(itemId, input) {
  const files = Array.from(input.files || []);
  input.value = '';
  if (!files.length) return;
  const item = findItem(itemId);
  item.photos = item.photos || [];
  const roomLeft = MAX_PHOTOS_ITEM - item.photos.length;
  if (roomLeft <= 0) return showToast('Max photos reached', 'error');

  const uploadFiles = files.slice(0, roomLeft);
  if (files.length > uploadFiles.length) showToast(`Only ${roomLeft} more photo(s) can be added`, 'error');
  showToast(uploadFiles.length > 1 ? `Uploading ${uploadFiles.length} photos...` : 'Uploading photo...');

  let added = 0;
  for (const file of uploadFiles) {
    const photoType = item.result === 'fail' ? 'defect_before' : 'inspection';
    let localPhoto = null;
    try {
      localPhoto = localPhotoFromFile(file, itemId, photoType);
      item.photos.push(localPhoto);
      added += 1;
      const box = document.getElementById(`photos-${itemId}`);
      if (box) box.innerHTML = renderPhotoGrid(item);

      const photo = await withTimeout(uploadPhoto(file, inspection.id, itemId, {
        projectId: inspection.projectId,
        unitId: UNIT_ID,
        photoType
      }), 9000, 'photo upload');
      revokePhotoPreview(localPhoto);
      Object.assign(localPhoto, photo, {
        downloadUrl: photo.downloadUrl || photo.url || localPhoto.downloadUrl,
        url: photo.url || photo.downloadUrl || localPhoto.url,
        dataUrl: photo.dataUrl || '',
        localUrl: '',
        previewOnly: false
      });
      if (box) box.innerHTML = renderPhotoGrid(item);
    } catch (e) {
      if (!localPhoto) {
        showToast('Photo preview failed - please try again', 'error');
        continue;
      }
      console.warn('Photo cloud upload deferred:', e.message);
      const fallback = await fallbackPhotoFromFile(file, itemId, photoType);
      revokePhotoPreview(localPhoto);
      Object.assign(localPhoto, fallback);
      const box = document.getElementById(`photos-${itemId}`);
      if (box) box.innerHTML = renderPhotoGrid(item);
      showToast('Photo saved locally - cloud upload will need retry after Storage is ready', 'error');
      if (typeof enqueuePendingWrite === 'function') {
        enqueuePendingWrite({
          type: 'photo_retry',
          inspectionId: inspection.id,
          unitId: UNIT_ID,
          itemId,
          fileName: file.name,
          fileSize: file.size
        });
        updateQueueBadge();
      }
    }
  }

  if (added) {
    document.getElementById(`photos-${itemId}`).innerHTML = renderPhotoGrid(item);
    await saveDraft();
    showToast(added > 1 ? `${added} photos added` : 'Photo added', 'success');
  }
}

function updateProgress() {
  const total = inspection.items.length;
  const done = inspection.items.filter(i => i.result !== 'pending').length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const result = calcOverallResult(inspection.items);
  inspection.overallResult = result;
  document.getElementById('progLabel').textContent = `${done}/${total} reviewed`;
  document.getElementById('progPct').textContent = `${pct}%`;
  document.getElementById('progFill').style.width = `${pct}%`;
  document.getElementById('progFill').className = `progress-fill ${result === 'fail' ? 'red' : pct === 100 ? 'green' : 'blue'}`;
  const badge = document.getElementById('overallBadge');
  badge.className = `badge ${result === 'pass' ? 'badge-pass' : result === 'fail' ? 'badge-fail' : 'badge-pending'}`;
  badge.textContent = result;
  const isDraft     = inspection.workflowStatus === 'draft';
  const isSubmitted = inspection.workflowStatus === 'submitted';
  const allDone     = done === total && total > 0;
  document.getElementById('submitBtn').disabled = !allDone || !isDraft;
  document.getElementById('submitBtn').style.display    = isDraft ? '' : 'none';
  document.getElementById('saveDraftBtn').style.display = isDraft ? '' : 'none';
  document.getElementById('signOffBtn').style.display   = (inspection && inspection.workflowStatus !== 'final') ? '' : 'none';
  // Force Pass button: only in draft mode when there are still pending/fail items
  const hasIssues = isDraft && (!allDone || inspection.items.some(i => (i.result||'pending') === 'fail'));
  const fpBtn = document.getElementById('forcePassBtn');
  if (fpBtn) fpBtn.style.display = hasIssues ? '' : 'none';
}

function autoSaveDraft() {
  clearTimeout(saveTimer);
  document.getElementById('saveState').textContent = 'Unsaved changes';
  saveTimer = setTimeout(saveDraft, 3000);
}

async function saveDraft() {
  collectMeta();
  const btn = document.getElementById('saveDraftBtn');
  btn.disabled = true;
  btn.textContent = 'Saving...';
  document.getElementById('saveState').textContent = 'Saving...';
  try {
    inspection = await saveInspection(inspection);
    document.getElementById('saveState').textContent = 'Saved ' + new Date().toLocaleTimeString();
    showToast('Draft saved', 'success');
  } catch (e) {
    document.getElementById('saveState').textContent = 'Save failed';
    showToast('Save failed: ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save Draft';
  }
}

async function submitCurrentInspection() {
  collectMeta();
  if (!inspection.inspectedBy) return showToast('Inspector name is required', 'error');
  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = 'Submitting...';
  try {
    inspection = await saveInspection(inspection);
    const res = await submitInspection(inspection.id);
    // Reload inspection to get server-written workflowStatus + counts
    const refreshed = await getInspectionById(inspection.id);
    if (refreshed) inspection = refreshed;
    updateProgress();
    const defectMsg = res.defectCount > 0 ? ` · ${res.defectCount} defect(s) created` : '';
    showToast(`Submitted: ${res.overallResult}${defectMsg}`, 'success');
    // Stay on page so manager can sign off immediately
  } catch (e) {
    showToast('Submit failed: ' + e.message, 'error');
    btn.disabled = false;
    btn.textContent = 'Submit';
  }
}

function findItem(itemId) {
  return inspection.items.find(i => i.id === itemId);
}

// ── Force Pass (Issue #6) ────────────────────────────────────
function categoryName(catId) {
  if (catId === '__custom__') return 'Custom';
  const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);
  if (!cat) { document.getElementById('checklistArea').innerHTML = ''; return; } // guard unknown catId
  return cat ? cat.name : (catId || 'Custom');
}

function photoSrc(photo) {
  if (!photo) return '';
  if (typeof photo === 'string') return photo;
  return photo.downloadUrl || photo.url || photo.dataUrl || photo.localUrl || photo.previewUrl || '';
}

function withTimeout(promise, timeoutMs, label = 'operation') {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
    })
  ]);
}

function localPhotoFromFile(file, itemId, photoType = 'inspection') {
  const url = URL.createObjectURL(file);
  const now = new Date().toISOString();
  const photoId = `preview_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    photoId,
    photoType,
    itemId,
    storagePath: '',
    path: '',
    downloadUrl: url,
    url,
    localUrl: url,
    name: file.name,
    sizeBytes: file.size,
    size: file.size,
    addedAt: now,
    addedBy: currentUid(),
    local: true,
    previewOnly: true
  };
}

function revokePhotoPreview(photo) {
  const url = photo && (photo.localUrl || photo.previewUrl);
  if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
}

function fallbackPhotoFromFile(file, itemId, photoType = 'inspection') {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = ev => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const maxWidth = 900;
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round(h * maxWidth / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.66);
        const now = new Date().toISOString();
        const photoId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        resolve({
          photoId,
          photoType,
          itemId,
          storagePath: '',
          path: '',
          downloadUrl: dataUrl,
          url: dataUrl,
          dataUrl,
          name: file.name,
          sizeBytes: file.size,
          size: file.size,
          addedAt: now,
          addedBy: currentUid(),
          local: true
        });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function buildCategoryTabs() {
  const standardTabs = CHECKLIST_TEMPLATE.map(cat => {
    const items = inspection.items.filter(i => i.category === cat.id);
    const done = items.filter(i => i.result !== 'pending').length;
    const active = cat.id === activeCatId ? 'active' : '';
    const customCount = items.filter(i => i.isCustom).length;
    const customMark = customCount ? ` +${customCount} custom` : '';
    return `<button class="tab ${active}" onclick="switchCat('${cat.id}')">${cat.icon || ''} ${cat.name} ${done}/${items.length}${customMark}</button>`;
  });
  const customItems = inspection.items.filter(i => i.isCustom);
  const customActive = activeCatId === '__custom__' ? 'active' : '';
  const customDone = customItems.filter(i => i.result !== 'pending').length;
  const customTab = `<button class="tab ${customActive}" onclick="switchCat('__custom__')">➕ Custom ${customDone}/${customItems.length}</button>`;
  document.getElementById('catTabs').innerHTML = [...standardTabs, customTab].join('');
}

function renderChecklist(catId) {

  catId = catId || activeCatId; // default to current tab
    if (catId === '__custom__') {
    const items = inspection.items.filter(i => i.isCustom);
    document.getElementById('checklistArea').innerHTML = `
      <section class="check-section">
        <div class="check-head"><span>➕ รายการกำหนดเอง</span><span class="custom-count-chip">${items.length} รายการ</span></div>
        ${items.length ? items.map(renderItem).join('') : '<div class="empty-state" style="padding:18px"><h3>ยังไม่มีรายการกำหนดเอง</h3></div>'}
      </section>
      <div class="add-topic-card">
        <p style="margin:0 0 10px;color:var(--text-muted);font-size:13px">เพิ่มหัวข้อตรวจแบบ Manual สำหรับเงื่อนไขพิเศษหรือข้อตกลง Tenant/Landlord</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
          <input class="form-input" id="customItemName" placeholder="ชื่อหัวข้อ / ข้อตกลง..." style="max-width:320px">
          <select class="form-select" id="customItemCategory" style="max-width:180px">
            <option value="__custom__" selected>เฉพาะแท็บ Custom</option>
            ${CHECKLIST_TEMPLATE.map(c => `<option value="${c.id}">${c.icon || ''} ${c.name}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" onclick="addCustomItem()">+ เพิ่มหัวข้อ</button>
        </div>
        <div class="custom-row-meta">จำนวนอัปเดตทันที ชื่อซ้ำกันในหมวดหมู่เดียวกันจะถูกป้องกัน</div>
      </div>`;
    return;
  }
  const cat = CHECKLIST_TEMPLATE.find(c => c.id === catId);
  if (!cat) { document.getElementById('checklistArea').innerHTML = ''; return; } // guard: unknown catId
  const items = inspection.items.filter(i => i.category === catId);
  const customCount = items.filter(i => i.isCustom).length;
  document.getElementById('checklistArea').innerHTML = `
    <section class="check-section">
      <div class="check-head"><span>${cat.icon || ''} ${cat.name}</span><span>${items.length} items${customCount ? ` (${customCount} custom)` : ''}</span></div>
      ${items.map(renderItem).join('')}
    </section>`;
}

function renderItem(item) {
  const result = item.result || item.status || 'pending';
  const isForced = item.forcedPass === true;
  const failClass = result === 'fail' ? 'fail' : '';
  const severity = item.severity || 'minor';
  const customBadge = item.isCustom ? '<span class="item-custom-badge">Custom</span>' : '';
  const forcedBanner = isForced
    ? `<div class="force-pass-banner">Force Pass - ${escapeHtml(item.forcePassReason || '')} (${escapeHtml(item.forcePassBy || '')})</div>`
    : '';
  return `
    <div class="item ${failClass}" id="item-${item.id}">
      <div class="item-top">
        <div>
          <div class="item-name">${customBadge} ${escapeHtml(item.name)}</div>
          ${item.isCustom ? `<div class="custom-row-meta">Custom category: ${escapeHtml(categoryName(item.category))}</div>` : ''}
        </div>
        <div class="item-actions">
          <button class="status-btn ${result === 'pass' ? 'active-pass' + (isForced ? ' force-passed' : '') : ''}" onclick="setResult('${item.id}','pass')">✓ Pass</button>
          <button class="status-btn ${result === 'fail' ? 'active-fail' : ''}" onclick="setResult('${item.id}','fail')">✗ Fail</button>
          <button class="status-btn ${result === 'na' ? 'active-na' : ''}" onclick="setResult('${item.id}','na')">N/A</button>
          ${item.isCustom ? `<button class="status-btn" style="color:#dc2626" onclick="removeCustomItem('${item.id}')">Delete</button>` : ''}
        </div>
      </div>
      ${forcedBanner}
      <div class="item-detail">
        <div class="severity-row">
          <label class="form-label">Severity</label>
          <select class="form-select" onchange="setSeverity('${item.id}', this.value)">
            <option value="minor" ${severity === 'minor' ? 'selected' : ''}>Minor</option>
            <option value="major" ${severity === 'major' ? 'selected' : ''}>Major</option>
            <option value="critical" ${severity === 'critical' ? 'selected' : ''}>Critical</option>
          </select>
        </div>
        <textarea class="form-textarea" placeholder="Note / defect details..." oninput="setNote('${item.id}', this.value)">${escapeHtml(item.note || '')}</textarea>
        <div class="photo-grid" id="photos-${item.id}">${renderPhotoGrid(item)}</div>
        <input type="file" id="cam-${item.id}" accept="image/*" capture="environment" style="display:none" onchange="handlePhoto('${item.id}', this)">
        <input type="file" id="file-${item.id}" accept="image/*" multiple style="display:none" onchange="handlePhoto('${item.id}', this)">
      </div>
    </div>`;
}

function renderPhotoGrid(item) {
  const photos = item.photos || [];
  const thumbs = photos.map((p, idx) => {
    const src = photoSrc(p);
    return `
      <div class="photo-wrap">
        <button class="photo-remove" type="button" onclick="event.stopPropagation();removeItemPhoto('${escapeHtml(item.id)}', ${idx});" title="Delete photo">x</button>
        <button class="photo-thumb" type="button" onclick="openLightbox('${escapeHtml(src)}')"><img src="${escapeHtml(src)}" alt="photo ${idx + 1}"></button>
        <div class="photo-caption">Photo ${idx + 1}</div>
      </div>`;
  }).join('');
  const canAdd = photos.length < MAX_PHOTOS_ITEM;
  const addBtn = canAdd ? `
    <button class="photo-add" onclick="openPhotoSheet('${escapeHtml(item.id)}')" title="Add photo">
      <span style="font-size:22px;line-height:1">+</span>
      <span>Photo</span>
    </button>` : '';
  return thumbs + addBtn;
}

async function removeItemPhoto(itemId, photoIndex) {
  const item = findItem(itemId);
  if (!item || !Array.isArray(item.photos)) return;
  if (!confirm('Delete this photo and retake/select another one?')) return;
  item.photos.splice(photoIndex, 1);
  const box = document.getElementById(`photos-${itemId}`);
  if (box) box.innerHTML = renderPhotoGrid(item);
  await saveDraft();
  showToast('Photo deleted', 'success');
}

async function addCustomItem() {
  const nameEl = document.getElementById('customItemName');
  const catEl  = document.getElementById('customItemCategory');
  const name   = (nameEl.value || '').trim();
  if (!name) return showToast('กรุณาใส่ชื่อหัวข้อ', 'error');
  const catId  = catEl.value || '__custom__';
  const normalizedName = name.toLowerCase().replace(/\s+/g, ' ');
  const duplicate = inspection.items.find(i =>
    i.isCustom && i.category === catId && String(i.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === normalizedName
  );
  if (duplicate) return showToast('มีหัวข้อนี้อยู่แล้วในหมวดที่เลือก', 'error');

  const id = 'cust_' + Date.now();
  inspection.items.push({
    id, category: catId, name,
    result: 'pending', status: 'pending',
    severity: null, note: '',
    linkedDefectId: null, lockedFromPreviousRound: false,
    photos: [], isCustom: true,
    forcePassReason: null, forcePassBy: null, forcedPass: false
  });
  nameEl.value = '';
  renderChecklist('__custom__');
  buildCategoryTabs();
  updateProgress();
  await saveDraft();
  showToast(`เพิ่มหัวข้อ Custom แล้ว (รวม ${inspection.items.filter(i => i.isCustom).length} รายการ)`, 'success');
}

async function removeCustomItem(itemId) {
  const item = findItem(itemId);
  if (!item || !item.isCustom) return;
  if (!confirm(`ลบรายการ "${item.name}" หรือไม่?`)) return;
  inspection.items = inspection.items.filter(i => i.id !== itemId);
  renderChecklist(activeCatId);
  buildCategoryTabs();
  updateProgress();
  await saveDraft();
  showToast(`ลบหัวข้อ Custom แล้ว (เหลือ ${inspection.items.filter(i => i.isCustom).length} รายการ)`, 'success');
}

let _forcePassTarget = null;  // 'all' = force-pass whole inspection

function openForcePass() {
  _forcePassTarget = 'all';
  document.getElementById('fpReason').value = '';
  document.getElementById('fpBy').value = inspection.inspectedBy || '';
  document.getElementById('forcePassOverlay').classList.add('active');
}

function closeForcePass() {
  document.getElementById('forcePassOverlay').classList.remove('active');
}

function confirmForcePass() {
  const reason = document.getElementById('fpReason').value.trim();
  const byName = document.getElementById('fpBy').value.trim();
  if (!reason || reason.length < 5) return showToast('กรุณาระบุเหตุผลอย่างน้อย 5 ตัวอักษร', 'error');
  if (!byName) return showToast('กรุณาระบุชื่อผู้อนุมัติ', 'error');

  // Mark all pending items as force-passed
  inspection.items.forEach(item => {
    if ((item.result || 'pending') === 'pending') {
      item.result = 'pass'; item.status = 'pass';
    }
    if ((item.result || 'pass') === 'fail') {
      item.result = 'pass'; item.status = 'pass';
      item.severity = null;
    }
    item.forcedPass = true;
    item.forcePassReason = reason;
    item.forcePassBy = byName;
  });
  inspection.overallResult = 'pass';
  inspection.overallResultSource = 'force_pass';
  inspection.forcePassReason = reason;
  inspection.forcePassBy = byName;
  inspection.forcePassAt = new Date().toISOString();

  closeForcePass();
  renderChecklist(activeCatId);
  buildCategoryTabs();
  updateProgress();
  autoSaveDraft();
  showToast('Force Pass บันทึกแล้ว — ต้องกด Submit เพื่อยืนยัน', 'success');
}

// ── Sign-off ──────────────────────────────────────────────────
let sigDrawing = false;
let sigHasMark = false;

let sigPadCtx = null;
let sigSignatureBlob = null;
let sigSignatureDataUrl = '';

function openSignOff() {
  if (!inspection) {
    return showToast('ยังไม่ได้โหลดข้อมูลการตรวจ', 'error');
  }
  if (inspection.workflowStatus === 'final') {
    return showToast('การตรวจนี้เสร็จสิ้นและลงนามแล้ว', 'error');
  }
  if (inspection.workflowStatus === 'draft') {
    if (!confirm('การตรวจยังไม่ได้ Submit \n\nต้อง Submit ก่อนจึงลงนามได้ \n\nกด Submit แล้วลงนาม ?')) {
      return;
    }
    submitInspection && submitInspection().then(function() { _openSignOffDialog(); }).catch(function(e) { showToast('ไม่สามารถ Submit ได้: ' + (e.message || e), 'error'); });
    return;
  }
  _openSignOffDialog();
}

function _openSignOffDialog() {
  document.getElementById('soStaffName').value = inspection.inspectedBy || '';
  document.getElementById('soOwnerName').value = inspection.ownerName || '';
  document.getElementById('soAcceptedResult').value = inspection.overallResult !== 'pending' ? inspection.overallResult : '';
  clearSignatureAndPreview('all');
  resetWitnesses();
  document.getElementById('signOffOverlay').classList.add('active');
}

function closeSignOff() {
  document.getElementById('signOffOverlay').classList.remove('active');
}

function closeSigPad() {
  document.getElementById('sigPadOverlay').classList.remove('active');
  unlockSigPadScroll();
  // Always reset confirm button so it's ready next time
  const btn = document.getElementById('sigPadConfirmBtn');
  if (btn) { btn.disabled = false; btn.textContent = '✓ ยืนยันลายเซ็น'; }
}

// ── Third-party witness management ───────────────────────────
function addWitness() {
  var idx = thirdPartySigs.length;
  thirdPartySigs.push({ name: '', dataUrl: '', blob: null });
  var c = document.getElementById('witnessListContainer');
  if (!c) return;
  var card = document.createElement('div');
  card.className = 'sig-card';
  card.id = 'witness-card-' + idx;
  card.style.cssText = 'margin-bottom:10px';
  // Use data-widx to avoid quote-in-quote problems with onclick
  card.innerHTML = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">' +
    '<input class="form-input" id="witness-name-' + idx + '" placeholder="ชื่อ-นามสกุล ผู้ตรวจสอบร่วม ' + (idx+1) + '" style="flex:1">' +
    '<button class="btn btn-ghost btn-sm" data-widx="' + idx + '" onclick="removeWitness(+this.dataset.widx)" title="ลบ">✕</button></div>' +
    '<button class="btn btn-outline" style="width:100%;justify-content:center" data-widx="' + idx + '" onclick="openSigPadWitness(+this.dataset.widx)">✏️ เซ็นชื่อผู้ตรวจสอบร่วม ' + (idx+1) + '</button>' +
    '<div id="witness-preview-wrap-' + idx + '" class="sig-preview-wrap" style="display:none">' +
    '<img id="witness-preview-' + idx + '" src="" alt="ลายเซ็น">' +
    '<button class="btn btn-ghost btn-sm" style="margin-top:6px" data-widx="' + idx + '" onclick="clearWitnessSig(+this.dataset.widx)">🗑️ ลบลายเซ็น</button></div>' +
    '<span id="witness-status-' + idx + '" class="sig-status"></span>';
  // sync name on input
  card.querySelector('input').addEventListener('input', function() { thirdPartySigs[idx].name = this.value; });
  c.appendChild(card);
}

function removeWitness(idx) {
  var card = document.getElementById('witness-card-' + idx);
  if (card) card.remove();
  thirdPartySigs[idx] = null;
}

function clearWitnessSig(idx) {
  if (thirdPartySigs[idx]) { thirdPartySigs[idx].dataUrl = ''; thirdPartySigs[idx].blob = null; }
  var wp = document.getElementById('witness-preview-wrap-' + idx);
  var pi = document.getElementById('witness-preview-' + idx);
  var st = document.getElementById('witness-status-' + idx);
  if (pi) pi.src = '';
  if (wp) wp.style.display = 'none';
  if (st) st.textContent = '';
}

function resetWitnesses() {
  thirdPartySigs = [];
  var c = document.getElementById('witnessListContainer');
  if (c) c.innerHTML = '';
}

let sigPadScrollY = 0;
function preventSigPadScroll(e) {
  const overlay = document.getElementById('sigPadOverlay');
  if (overlay && overlay.classList.contains('active')) e.preventDefault();
}

function lockSigPadScroll() {
  sigPadScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  document.body.style.top = '-' + sigPadScrollY + 'px';
  document.body.classList.add('sig-pad-open');
  var _soBox = document.getElementById('signOffBox');
  if (_soBox) _soBox.style.overflow = 'hidden';
  document.addEventListener('touchmove', preventSigPadScroll, { passive: false });
}

function unlockSigPadScroll() {
  document.removeEventListener('touchmove', preventSigPadScroll);
  document.body.classList.remove('sig-pad-open');
  document.body.style.top = '';
  var _soBox = document.getElementById('signOffBox');
  if (_soBox) _soBox.style.overflow = '';
  if (sigPadScrollY) window.scrollTo(0, sigPadScrollY);
}

function initSigPad() {
  const canvas = document.getElementById('sigPadCanvas');
  if (!canvas) { console.error("sigPadCanvas not found"); return; }
  const wrap = canvas.parentElement;
  const dpr = window.devicePixelRatio || 1;
  const rect = wrap.getBoundingClientRect();
  const width = Math.max(Math.floor(rect.width), 280);
  const height = Math.max(Math.floor(rect.height), 240);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';

  // Clone canvas to wipe old event listeners
  const fresh = canvas.cloneNode(true);
  canvas.parentNode.replaceChild(fresh, canvas);
  const cv = document.getElementById('sigPadCanvas');
  sigPadCtx = cv.getContext('2d');
  sigPadCtx.scale(dpr, dpr);
  sigPadCtx.strokeStyle = '#111827';
  sigPadCtx.lineWidth = 3;
  sigPadCtx.lineCap = 'round';
  sigPadCtx.lineJoin = 'round';
  sigDrawing = false;
  sigHasMark = false;

  function getPoint(e) {
    var src = (e.touches && e.touches.length) ? e.touches[0]
             : (e.changedTouches && e.changedTouches.length) ? e.changedTouches[0]
             : e;
    var r = cv.getBoundingClientRect();
    return { x: src.clientX - r.left, y: src.clientY - r.top };
  }

  // ── Drawing logic ─────────────────────────────────
  function startDraw(e) {
    e.preventDefault();
    sigDrawing = true;
    var p = getPoint(e);
    sigPadCtx.beginPath();
    sigPadCtx.moveTo(p.x, p.y);
  }
  function moveDraw(e) {
    e.preventDefault();
    if (!sigDrawing) return;
    var p = getPoint(e);
    sigPadCtx.lineTo(p.x, p.y);
    sigPadCtx.stroke();
    sigHasMark = true;
  }
  function endDraw(e) {
    e.preventDefault();
    sigDrawing = false;
  }

  // ── Touch events (primary for iOS/mobile) ─────────
  cv.addEventListener('touchstart', startDraw, { passive: false });
  cv.addEventListener('touchmove',  moveDraw,  { passive: false });
  cv.addEventListener('touchend',   endDraw,   { passive: false });
  cv.addEventListener('touchcancel',endDraw,   { passive: false });

  // ── Pointer events (stylus + desktop mouse) ───────
  cv.addEventListener('pointerdown', function(e) {
    if (e.pointerType === 'touch') return; // handled by touch events above
    startDraw(e);
    if (cv.setPointerCapture) try { cv.setPointerCapture(e.pointerId); } catch(_){}
  }, { passive: false });
  cv.addEventListener('pointermove', function(e) {
    if (e.pointerType === 'touch') return;
    moveDraw(e);
  }, { passive: false });
  cv.addEventListener('pointerup',     function(e) { if (e.pointerType !== 'touch') endDraw(e); }, { passive: false });
  cv.addEventListener('pointercancel', function(e) { if (e.pointerType !== 'touch') endDraw(e); }, { passive: false });
}

function clearSigPad() {
  const canvas = document.getElementById('sigPadCanvas');
  if (!canvas || !sigPadCtx) return;
  sigPadCtx.clearRect(0, 0, canvas.width, canvas.height);
  sigHasMark = false;
}

let sigTarget = 'owner';
let sigThirdIdx = -1;          // index when signing third-party witness
let thirdPartySigs = [];        // [{name, dataUrl, blob}]
let ownerSignatureBlob = null;
let ownerSignatureDataUrl = '';
let staffSignatureBlob = null;
let staffSignatureDataUrl = '';

function openSigPadWitness(idx) { openSigPad("third", idx); }

function openSigPad(target, thirdIdx) {
  if (target === 'staff') { sigTarget = 'staff'; sigThirdIdx = -1; }
  else if (target === 'third') { sigTarget = 'third'; sigThirdIdx = (typeof thirdIdx === 'number') ? thirdIdx : -1; }
  else { sigTarget = 'owner'; sigThirdIdx = -1; }
  var _titles = { staff: 'เซ็นชื่อผู้ส่งมอบ', owner: 'เซ็นชื่อผู้รับมอบ', third: 'เซ็นชื่อผู้ตรวจสอบร่วม' + (typeof thirdIdx==='number' ? ' (' + (thirdIdx+1) + ')' : '') };
  var _title = document.querySelector('#sigPadHeader h3');
  if (_title) _title.textContent = '✏️ ' + (_titles[sigTarget] || 'วาดลายเซ็น');
  lockSigPadScroll();
  document.getElementById('sigPadOverlay').classList.add('active');
  requestAnimationFrame(initSigPad);
}

async function signatureCanvasSnapshot() {
  const source = document.getElementById('sigPadCanvas');
  const ratio = source.width / Math.max(source.height, 1);
  const outW = Math.min(900, source.width);
  const outH = Math.max(220, Math.round(outW / ratio));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, out.width, out.height);
  const dataUrl = out.toDataURL('image/png');
  // toBlob with 5s timeout — prevents infinite hang on some mobile browsers
  const blob = await Promise.race([
    new Promise(resolve => out.toBlob(resolve, 'image/png')),
    new Promise(resolve => setTimeout(() => resolve(null), 5000))
  ]);
  return { dataUrl, blob };
}

async function confirmSigPad() {
  if (!sigHasMark) return showToast('กรุณาวาดลายเซ็นก่อนกด ยืนยัน', 'error');
  // Guard against double-tap
  const confirmBtn = document.getElementById('sigPadConfirmBtn');
  if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = 'กำลังบันทึก...'; }
  let dataUrl = '', blob = null;
  try {
    const snap = await signatureCanvasSnapshot();
    dataUrl = snap.dataUrl; blob = snap.blob;
  } catch(e) {
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = '✓ ยืนยันลายเซ็น'; }
    return showToast('ไม่สามารถบันทึกลายเซ็นได้ กรุณาลองใหม่', 'error');
  }
  if (!dataUrl) {
    if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = '✓ ยืนยันลายเซ็น'; }
    return showToast('ไม่สามารถบันทึกลายเซ็นได้ กรุณาลองใหม่', 'error');
  }

  if (sigTarget === 'staff') {
    staffSignatureDataUrl = dataUrl; staffSignatureBlob = blob;
    document.getElementById('staffSigPreview').src = dataUrl;
    document.getElementById('staffSigPreviewWrap').style.display = 'block';
    document.getElementById('staffSigStatus').textContent = 'บันทึกลายเซ็นผู้ส่งมอบแล้ว';
  } else if (sigTarget === 'third' && sigThirdIdx >= 0) {
    if (!thirdPartySigs[sigThirdIdx]) thirdPartySigs[sigThirdIdx] = {};
    thirdPartySigs[sigThirdIdx].dataUrl = dataUrl; thirdPartySigs[sigThirdIdx].blob = blob;
    var _wp=document.getElementById('witness-preview-wrap-'+sigThirdIdx);
    var _pi=document.getElementById('witness-preview-'+sigThirdIdx);
    var _st=document.getElementById('witness-status-'+sigThirdIdx);
    if (_pi) _pi.src = dataUrl;
    if (_wp) _wp.style.display = 'block';
    if (_st) _st.textContent = 'บันทึกลายเซ็นผู้ตรวจสอบร่วมแล้ว';
  } else {
    ownerSignatureDataUrl = dataUrl; ownerSignatureBlob = blob;
    sigSignatureDataUrl = dataUrl; sigSignatureBlob = blob;
    document.getElementById('sigPreview').src = dataUrl;
    document.getElementById('sigPreviewWrap').style.display = 'block';
    document.getElementById('sigStatus').textContent = 'บันทึกลายเซ็นผู้รับมอบแล้ว';
  }
  closeSigPad();
}

function clearSignatureAndPreview(target = 'owner') {
  const clearOwner = target === 'owner' || target === 'all';
  const clearStaff = target === 'staff' || target === 'all';

  sigDrawing = false;
  sigHasMark = false;

  if (clearOwner) {
    ownerSignatureBlob = null;
    ownerSignatureDataUrl = '';
    sigSignatureBlob = null;
    sigSignatureDataUrl = '';
    const preview = document.getElementById('sigPreview');
    if (preview) preview.src = '';
    const wrap = document.getElementById('sigPreviewWrap');
    if (wrap) wrap.style.display = 'none';
    const status = document.getElementById('sigStatus');
    if (status) status.textContent = '';
  }

  if (clearStaff) {
    staffSignatureBlob = null;
    staffSignatureDataUrl = '';
    const preview = document.getElementById('staffSigPreview');
    if (preview) preview.src = '';
    const wrap = document.getElementById('staffSigPreviewWrap');
    if (wrap) wrap.style.display = 'none';
    const status = document.getElementById('staffSigStatus');
    if (status) status.textContent = '';
  }

  clearSigPad();
}

async function uploadSignatureSafe(blob, dataUrl, signatureRole) {
  if (typeof uploadSignature !== 'function') {
    return { storagePath: '', path: '', downloadUrl: dataUrl, url: dataUrl, local: true };
  }
  try {
    const payload = await withTimeout(uploadSignature(blob, inspection.id, {
      projectId: inspection.projectId,
      unitId: UNIT_ID,
      signatureRole,
      fallbackDataUrl: dataUrl
    }), 9000, `${signatureRole} signature upload`);
    return {
      ...payload,
      downloadUrl: payload.downloadUrl || payload.url || dataUrl,
      url: payload.url || payload.downloadUrl || dataUrl
    };
  } catch (e) {
    console.warn(`${signatureRole} signature cloud upload deferred:`, e.message);
    return { storagePath: '', path: '', downloadUrl: dataUrl, url: dataUrl, local: true };
  }
}

async function confirmSignOff() {
  const staffName = document.getElementById('soStaffName').value.trim();
  const ownerName = document.getElementById('soOwnerName').value.trim();
  const acceptedResult = document.getElementById('soAcceptedResult').value;
  if (!staffName) return showToast('กรุณากรอกชื่อผู้ส่งมอบ', 'error');
  if (!ownerName) return showToast('กรุณากรอกชื่อผู้รับมอบ', 'error');
  if (!acceptedResult) return showToast('กรุณาเลือกผลที่ผู้รับมอบยอมรับ', 'error');
  if (!staffSignatureBlob) return showToast('กรุณาเซ็นชื่อผู้ส่งมอบก่อน', 'error');
  if (!ownerSignatureBlob) return showToast('กรุณาเซ็นชื่อผู้รับมอบก่อน', 'error');

  const btn = document.getElementById('signOffConfirmBtn');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  try {
    let staffSignaturePath = '';
    let staffSignatureUrl = staffSignatureDataUrl;
    let ownerSignaturePath = '';
    let ownerSignatureUrl = ownerSignatureDataUrl;

    const staffSig = await uploadSignatureSafe(staffSignatureBlob, staffSignatureDataUrl, 'staff');
    staffSignaturePath = staffSig.storagePath || staffSig.path || '';
    staffSignatureUrl = staffSig.downloadUrl || staffSig.url || staffSignatureUrl;

    const ownerSig = await uploadSignatureSafe(ownerSignatureBlob, ownerSignatureDataUrl, 'owner');
    ownerSignaturePath = ownerSig.storagePath || ownerSig.path || '';
    ownerSignatureUrl = ownerSig.downloadUrl || ownerSig.url || ownerSignatureUrl;

        const witnessResults = [];
    for (var _wi = 0; _wi < thirdPartySigs.length; _wi++) {
      var _tw = thirdPartySigs[_wi];
      if (!_tw || !_tw.blob) continue;
      var _wnEl = document.getElementById('witness-name-' + _wi);
      var _wName = (_wnEl ? _wnEl.value.trim() : null) || _tw.name || ('Witness ' + (_wi + 1));
      var _wSig = await uploadSignatureSafe(_tw.blob, _tw.dataUrl, 'witness' + _wi);
      witnessResults.push({
        name: _wName,
        signatureUrl: _wSig.downloadUrl || _wSig.url || _tw.dataUrl,
        signaturePath: _wSig.storagePath || ''
      });
    }
    const signData = {
      staffName,
      ownerName,
      ownerAcceptedResult: acceptedResult,
      ownerAcceptedDefectIds: [],
      witnesses: witnessResults,
      staffSignaturePath,
      staffSignatureUrl,
      ownerSignaturePath,
      ownerSignatureUrl,
      signedDeviceInfo: {
        userAgent: navigator.userAgent,
        platform: /iPhone|iPad|Android/.test(navigator.userAgent) ? 'Mobile' : 'Desktop',
        screenWidth: screen.width,
        screenHeight: screen.height
      }
    };

    if (USE_FIREBASE && USE_CALLABLE_FUNCTIONS && typeof firebase !== 'undefined' && firebase.functions) {
      const fn = firebase.functions().httpsCallable('cloudFn_signOffInspection');
      await withTimeout(fn({ inspectionId: inspection.id, ...signData }), 15000, 'sign-off');
    } else {
      await withTimeout(signOffInspection(inspection.id, signData), 15000, 'sign-off');
    }

    closeSignOff();
    showToast('ลงนามรับมอบเรียบร้อย — เอกสารถูกล็อก', 'success');
    setTimeout(() => location.href = 'index.html', 1400);
  } catch (e) {
    showToast('Sign-off failed: ' + e.message, 'error');
    btn.disabled = false;
    btn.textContent = 'ยืนยันการรับมอบ';
  }
}

function openLightbox(url) {
  if (!url) return;
  document.getElementById('lightboxImg').src = url;
  document.getElementById('lightbox').classList.add('active');
}

function closeLightbox() {
  document.getElementById('lightbox').classList.remove('active');
}

function goBack() {
  location.href = 'index.html';
}

// ── Print / PDF — Professional A4 Form ───────────────────

// ── QR Code helper for print document ────────────────────────────
function _buildQr(insp) {
  try {
    var baseUrl = 'https://retail-inspection-app-9783d.web.app/inspect.html';
    var ts = new Date().getTime();
    var url = baseUrl + '?id=' + encodeURIComponent(insp.id || '') + '&t=' + ts;
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var img = qr.createImgTag(3, 6);
    return '<div style="text-align:center;margin:10px 0">' +
      '<div style="font-size:9pt;color:#555;margin-bottom:4px">📱 สแกน QR เพื่อดูข้อมูลออนไลน์</div>' +
      img +
      '<div style="font-size:8pt;color:#94a3b8;margin-top:4px;word-break:break-all">' + url + '</div></div>';
  } catch(e) {
    return '<div style="font-size:9pt;color:#94a3b8">🔗 ' + (insp.id || '-') + '</div>';
  }
}
// ── Export current inspection to Excel (HTML-Blob) ──────────────
function exportThisInspection() {
  collectMeta();
  const insp = inspection || {};
  const u = currentUnit || {};
  const items = insp.items || [];
  if (!items.length && !insp.id) {
    showToast('ไม่มีข้อมูลการตรวจที่จะ Export', 'error');
    return;
  }
  var resultLabel = { pass: 'ผ่าน', fail: 'ไม่ผ่าน', conditional_pass: 'ผ่านมีเงื่อนไข', na: 'N/A', pending: 'รอตรวจ' };
  var statusLabel  = { draft: 'ร่าง', submitted: 'ส่งตรวจแล้ว', final: 'เสร็จสิ้น' };
  var severityLabel = { critical: 'วิกฤต', major: 'สำคัญ', minor: 'เล็กน้อย' };
  var rows = [];
  var no = 0;
  if (items.length === 0) {
    no = 1;
    rows.push(
      '<tr>' +
      '<td>1</td>' +
      '<td>' + escapeHtml(u.unitNumber || '') + '</td>' +
      '<td>' + escapeHtml(u.projectName || u.project || '') + '</td>' +
      '<td>' + escapeHtml(u.building || '') + '</td>' +
      '<td>' + escapeHtml(String(u.floor || '')) + '</td>' +
      '<td>' + escapeHtml(insp.inspectedBy || '') + '</td>' +
      '<td>' + escapeHtml(insp.ownerName || '') + '</td>' +
      '<td>' + escapeHtml(String(insp.round || '')) + '</td>' +
      '<td colspan="9" style="color:#94a3b8;font-style:italic">ยังไม่มีรายการตรวจ</td>' +
      '<td>' + (resultLabel[insp.overallResult] || insp.overallResult || '') + '</td>' +
      '<td>' + (statusLabel[insp.workflowStatus] || insp.workflowStatus || '') + '</td>' +
      '</tr>'
    );
  } else {
    items.forEach(function(item) {
      no += 1;
      var itemResult = item.result || item.status || "pending";
      var photos = (item.photos || []).slice(0, 5);
      var photoLinks = photos.map(function(ph) {
        var url = ph.downloadUrl || ph.url || "";
        return url ? '<a href="' + url + '">รูป ' + photos.indexOf(ph)+1 + '</a>' : '';
      }).filter(Boolean).join("<br>");
      rows.push(
        '<tr>' +
        '<td>' + no + '</td>' +
        '<td>' + escapeHtml(u.unitNumber || '') + '</td>' +
        '<td>' + escapeHtml(u.projectName || u.project || '') + '</td>' +
        '<td>' + escapeHtml(u.building || '') + '</td>' +
        '<td>' + escapeHtml(String(u.floor || '')) + '</td>' +
        '<td>' + escapeHtml(insp.inspectedBy || '') + '</td>' +
        '<td>' + escapeHtml(insp.ownerName || '') + '</td>' +
        '<td>' + escapeHtml(String(insp.round || '')) + '</td>' +
        '<td>' + escapeHtml(categoryName(item.category) || item.category || '') + '</td>' +
        '<td>' + escapeHtml(item.name || '') + '</td>' +
        '<td>' + (item.isCustom ? 'ใช่' : '') + '</td>' +
        '<td class="result-' + escapeHtml(itemResult) + '">' + (resultLabel[itemResult] || itemResult) + '</td>' +
        '<td>' + (itemResult === 'fail' ? (severityLabel[item.severity] || item.severity || '') : '') + '</td>' +
        '<td>' + escapeHtml(item.note || '') + '</td>' +
        '<td>' + (item.forcedPass ? 'ใช่' : '') + '</td>' +
        '<td>' + escapeHtml(item.forcePassReason || '') + '</td>' +
        '<td>' + photoLinks + '</td>' +
        '<td>' + (resultLabel[insp.overallResult] || insp.overallResult || '') + '</td>' +
        '<td>' + (statusLabel[insp.workflowStatus] || insp.workflowStatus || '') + '</td>' +
        '</tr>'
      );
    });
  }
  var dateStr = new Date().toLocaleString('th-TH');
  var html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><style>' +
    'body{font-family:Sarabun,Arial,sans-serif;font-size:12px}' +
    'table{border-collapse:collapse;width:100%}' +
    'th{background:#1e3a8a;color:#fff;font-weight:700;border:1px solid #cbd5e1;padding:6px 8px;text-align:left;white-space:nowrap}' +
    'td{border:1px solid #cbd5e1;padding:5px 7px;vertical-align:top}' +
    'tr:nth-child(even){background:#f8fafc}' +
    '.title{font-size:16px;font-weight:800;color:#1e3a8a;margin-bottom:4px}' +
    '.meta{color:#64748b;margin-bottom:10px;font-size:11px}' +
    '.result-pass{background:#dcfce7;color:#15803d;font-weight:700}' +
    '.result-fail{background:#fee2e2;color:#dc2626;font-weight:700}' +
    '.result-conditional_pass{background:#fef9c3;color:#92400e;font-weight:700}' +
    '.result-na{color:#64748b;font-weight:700}' +
    '.result-pending{background:#fef3c7;color:#d97706;font-weight:700}' +
    'a{color:#2563eb;text-decoration:underline}' +
    '</style></head><body>' +
    '<div class="title">รายงานการตรวจรับมอบห้อง — Ananda Retail</div>' +
    '<div class="meta">ห้อง: ' + escapeHtml(u.unitNumber || '-') + ' | โครงการ: ' + escapeHtml(u.projectName || u.project || '-') + ' | ส่งออกเมื่อ: ' + dateStr + '</div>' +
    '<table><thead><tr>' +
    '<th>#</th><th>ห้อง/Unit</th><th>โครงการ</th><th>อาคาร</th><th>ชั้น</th>' +
    '<th>ผู้ตรวจ</th><th>ผู้รับมอบ</th><th>รอบ</th>' +
    '<th>หมวดหมู่</th><th>รายการตรวจ</th><th>Custom</th><th>ผล</th><th>ระดับ</th>' +
    '<th>หมายเหตุ</th><th>Force Pass</th><th>เหตุผล Force Pass</th><th>รูปภาพ/Links</th>' +
    '<th>ผลรวม</th><th>สถานะ</th>' +
    '</tr></thead>' +
    '<tbody>' + rows.join('') + '</tbody>' +
    '</table></body></html>';
  var bom = '\uFEFF';
  var blob = new Blob([bom + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  var fname = 'รายงานตรวจ_' + escapeHtml(u.unitNumber || 'unit') + '_' + new Date().toISOString().split('T')[0] + '.xls';
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('ส่งออก Excel สำเร็จ (' + no + ' รายการ)');
}
function printOrShare() {
  buildPrintDoc();
  // Double requestAnimationFrame ensures the browser has fully painted
  // the new printDoc innerHTML before the print dialog opens.
  // Single RAF is enough for gesture activation on iOS 15+.
  var _isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      if (_isIOS) {
        showToast('กด Share → Save to Files หรือ Print เพื่อบันทึก PDF', 'success');
      }
      window.print();
      setTimeout(function() {
        var pd = document.getElementById('printDoc');
        if (pd) pd.innerHTML = '';
      }, 3000);
    });
  });
}

function isMobilePrintDevice() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || window.innerWidth <= 760;
}

function resultPrintLabel(result) {
  return result === 'pass' ? 'PASS'
    : result === 'fail' ? 'FAIL'
    : result === 'na' ? 'N/A'
    : result === 'conditional_pass' ? 'CONDITIONAL PASS'
    : 'PENDING';
}

function resultPrintClass(result) {
  return result === 'pass' ? 'pd-result-pass'
    : result === 'fail' ? 'pd-result-fail'
    : result === 'na' ? 'pd-result-na'
    : 'pd-result-pend';
}

function printDateValue(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.split('T')[0];
  if (value.toDate && typeof value.toDate === 'function') return value.toDate().toISOString().split('T')[0];
  if (value.seconds) return new Date(value.seconds * 1000).toISOString().split('T')[0];
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString().split('T')[0];
}

function printPhotoStrip(item) {
  const photos = item.photos || [];
  if (!photos.length) return '<span style="color:#999">No photo</span>';
  const imgs = photos.map((p, idx) => {
    const src = photoSrc(p);
    if (!src) return '';
    const link = p.storagePath || p.path || p.downloadUrl || p.url || '';
    return `
      <div class="pd-photo-card">
        <img src="${escapeHtml(src)}" alt="photo ${idx + 1}">
        ${link ? `<div>${escapeHtml(String(link).slice(0, 70))}</div>` : ''}
      </div>`;
  }).join('');
  return `<div class="pd-photo-row">${imgs}</div>`;
}

function waitForPrintImages(timeoutMs = 1800) {
  const imgs = Array.from(document.querySelectorAll('#printDoc img'));
  if (!imgs.length) return Promise.resolve();
  return new Promise(resolve => {
    let done = false;
    let remaining = imgs.length;
    const finishOne = () => {
      remaining -= 1;
      if (!done && remaining <= 0) {
        done = true;
        resolve();
      }
    };
    setTimeout(() => {
      if (!done) {
        done = true;
        resolve();
      }
    }, timeoutMs);
    imgs.forEach(img => {
      if (img.complete) finishOne();
      else {
        img.onload = finishOne;
        img.onerror = finishOne;
      }
    });
  });
}

function buildPrintDoc() {
  collectMeta();
  const u = currentUnit || {};
  const insp = inspection || {};
  const items = insp.items || [];
  const todayText = new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' });
  const pass = items.filter(i => (i.result || i.status) === 'pass').length;
  const fail = items.filter(i => (i.result || i.status) === 'fail').length;
  const na = items.filter(i => (i.result || i.status) === 'na').length;
  const pending = items.filter(i => !i.result || (i.result || i.status) === 'pending').length;
  const photoCount = items.reduce((sum, item) => sum + ((item.photos || []).length), 0);
  const sign = insp.sign || {};
  const staffSig = sign.staffSignatureUrl ? `<img src="${escapeHtml(sign.staffSignatureUrl)}" alt="Staff signature">` : '';
  const ownerSig = sign.ownerSignatureUrl ? `<img src="${escapeHtml(sign.ownerSignatureUrl)}" alt="Owner signature">` : '';

  const rows = [];
  let rowNum = 0;
  const allCats = [...CHECKLIST_TEMPLATE, { id: '__custom__', name: 'Custom Items', icon: '' }];
  allCats.forEach(cat => {
    const catItems = cat.id === '__custom__'
      ? items.filter(i => i.isCustom)
      : items.filter(i => i.category === cat.id);
    if (!catItems.length) return;
    rows.push(`<tr class="pd-cat-row"><td colspan="6">${escapeHtml(cat.name)}</td></tr>`);
    catItems.forEach(item => {
      rowNum += 1;
      const result = item.result || item.status || 'pending';
      rows.push(`
        <tr>
          <td style="text-align:center;width:28px">${rowNum}</td>
          <td>
            <strong>${escapeHtml(item.name)}</strong>
            ${item.isCustom ? '<span class="pd-force-pass">CUSTOM</span>' : ''}
            ${item.forcedPass ? `<span class="pd-force-pass">FORCE PASS: ${escapeHtml(item.forcePassBy || '')}</span>` : ''}
          </td>
          <td style="text-align:center;width:82px" class="${resultPrintClass(result)}">${resultPrintLabel(result)}</td>
          <td style="text-align:center;width:70px">${result === 'fail' ? escapeHtml(item.severity || 'minor') : '-'}</td>
          <td>${item.note ? escapeHtml(item.note) : '-'}</td>
          <td style="width:230px">${printPhotoStrip(item)}</td>
        </tr>`);
    });
  });

  document.getElementById('printDoc').innerHTML = `
    <div class="pd-header">
      <div>
        <div class="pd-company">Ananda Development - Retail Inspection</div>
        <div class="pd-subtitle">Retail Unit Handover Inspection / Final Checklist Report</div>
      </div>
      <div class="pd-docno">
        <div>Document No.: <strong>${escapeHtml(insp.id ? insp.id.slice(-8).toUpperCase() : '-')}</strong></div>
        <div>Round: ${escapeHtml(insp.round || 1)}</div>
        <div>Printed: ${todayText}</div>
      </div>
    </div>

    <table class="pd-info-table">
      <tr><td>Unit</td><td>${escapeHtml(u.unitNumber || '-')}</td><td>Project</td><td>${escapeHtml(u.projectName || u.project || '-')}</td></tr>
      <tr><td>Building / Floor</td><td>${escapeHtml((u.building || '-') + ' / ' + (u.floor || '-'))}</td><td>Room Type</td><td>${escapeHtml(u.type || '-')}</td></tr>
      <tr><td>Inspector</td><td>${escapeHtml(insp.inspectedBy || '-')}</td><td>Receiver</td><td>${escapeHtml(insp.ownerName || '-')}</td></tr>
      <tr><td>Inspection Date</td><td>${escapeHtml(printDateValue(insp.inspectedAt) || '-')}</td><td>Appointment</td><td>${escapeHtml(printDateValue(insp.appointmentAt) || '-')}</td></tr>
      <tr><td>Electric Meter</td><td>${escapeHtml(insp.electricStart || '-')}</td><td>Water Meter</td><td>${escapeHtml(insp.waterStart || '-')}</td></tr>
      <tr><td>Overall Result</td><td colspan="3"><strong class="${resultPrintClass(insp.overallResult)}">${resultPrintLabel(insp.overallResult)}</strong></td></tr>
      ${insp.notes ? `<tr><td>Notes</td><td colspan="3">${escapeHtml(insp.notes)}</td></tr>` : ''}
    </table>

    <div class="pd-section-title">Inspection Summary</div>
    <table class="pd-info-table">
      <tr>
        <td>Total Items</td><td>${items.length}</td>
        <td>Photos</td><td>${photoCount}</td>
      </tr>
      <tr>
        <td>PASS</td><td class="pd-result-pass">${pass}</td>
        <td>FAIL</td><td class="pd-result-fail">${fail}</td>
      </tr>
      <tr>
        <td>N/A</td><td class="pd-result-na">${na}</td>
        <td>Pending</td><td class="pd-result-pend">${pending}</td>
      </tr>
    </table>

    <div class="pd-section-title">Item List With Evidence Photos</div>
    <table class="pd-items-table">
      <thead>
        <tr><th>#</th><th>Inspection Item</th><th>Result</th><th>Severity</th><th>Note</th><th>Photos / Links</th></tr>
      </thead>
      <tbody>${rows.join('')}</tbody>
    </table>

    <div class="pd-sign-section">
      <div class="pd-sign-box">
        <div class="pd-sign-title">Sender / Staff</div>
        <div class="pd-sign-image">${staffSig}</div>
        <div class="pd-sign-line"></div>
        <div class="pd-sign-name">Name: ${escapeHtml(sign.staffName || insp.inspectedBy || '')}</div>
        <div class="pd-sign-name">Date: ${escapeHtml(printDateValue(sign.staffSignedAt || sign.ownerSignedAt) || '')}</div>
      </div>
      <div class="pd-sign-box">
        <div class="pd-sign-title">Receiver / Owner</div>
        <div class="pd-sign-image">${ownerSig}</div>
        <div class="pd-sign-line"></div>
        <div class="pd-sign-name">Name: ${escapeHtml(sign.ownerName || insp.ownerName || '')}</div>
        <div class="pd-sign-name">Accepted Result: ${resultPrintLabel(sign.ownerAcceptedResult || insp.overallResult)}</div>
      </div>
    </div>

    ${sign.witnesses && sign.witnesses.length ? '<div class="pd-section-title">🔍 ผู้ตรวจสอบร่วม (Third Party)</div><div class="pd-sign-section">' + sign.witnesses.map(function(w){ return '<div class="pd-sign-box"><div class="pd-sign-title">' + escapeHtml(w.name||'Witness') + '</div><div class="pd-sign-image">' + (w.signatureUrl ? '<img src="'+escapeHtml(w.signatureUrl)+'" alt="ลายเซ็น">' : '') + '</div><div class="pd-sign-line"></div><div class="pd-sign-name">' + escapeHtml(w.name||'') + '</div></div>'; }).join('') + '</div>' : ''}
    <div class="pd-qr-row">${_buildQr(insp)}</div>
    <div class="pd-footer">สร้างด้วย Retail Inspection APP | อ้างอิง: ${escapeHtml(insp.id || '-')} | ลงนาม: ${escapeHtml(printDateValue(sign.ownerSignedAt || sign.staffSignedAt) || '')}</div>`;

  showToast('Preparing print / PDF...');

}

function showToast(msg, type = 'default') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = type === 'error' ? 'error' : type === 'success' ? 'success' : '';
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2600);
}

function currentUid() {
  if (typeof PUBLIC_USER_ID !== 'undefined' && PUBLIC_USER_ID) return PUBLIC_USER_ID;
  return auth && auth.currentUser ? auth.currentUser.uid : 'local-user';
}

function today() {
  return new Date().toISOString().split('T')[0];
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}
