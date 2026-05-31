// ============================================================
//  Units — getUnits / saveUnit / archiveUnit / updateUnitStatus / watchUnits
//  Extracted from src/data/firestore.js on 2026-05-19 as part of
//  Phase 2 module split. All globals (constants, helpers, normalizers,
//  COLLECTIONS, LOCAL_KEYS, db, _queueWithTimeout, _now, _uid,
//  _localGet/_localSet, _currentUid, _serverOrIso, _appendAuditLog,
//  _normalizeInspection/_normalizeUnit, USE_FIREBASE, etc.) are
//  defined in firestore.js — load AFTER firestore.js.
// ============================================================

// ------------------------------------------------------------
// Units
// ------------------------------------------------------------

async function getUnits() {
  if (USE_FIREBASE && db) {
    try {
      if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
      // 2026-05-22 — Phase 2.5 rule `sameOrg(resource.data)` requires
      // collection queries to explicitly filter by organizationId,
      // otherwise Firestore's static analyzer rejects the entire query
      // (silently — error is swallowed in catch, returning [] and the
      // dashboard shows "—" forever). Adding the org filter makes the
      // rule provable. If orgId isn't cached yet (cold page load before
      // auth fully resolves), do an awaited refresh — better one extra
      // round-trip than an empty UI.
      let orgId = (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
      if (!orgId && typeof _refreshCurrentOrgId === 'function') {
        try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) { /* swallow */ }
      }
      let q = db.collection(COLLECTIONS.UNITS);
      if (orgId) q = q.where('organizationId', '==', orgId);
      const snap = await _queueWithTimeout(
        q.get(),
        8000,
        'units list read'
      );
      const firestoreUnits = snap.docs
        .map(d => _normalizeUnit({ id: d.id, ...d.data() }))
        .filter(u => !u.isArchived)
        .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));

      // ── Auto-migration: push any localStorage units not yet in Firestore ──
      // Runs silently on every device; deduplicates by unit id so multiple
      // devices can migrate concurrently without creating duplicates.
      const localRaw = _localGet(LOCAL_KEYS.UNITS);
      if (Array.isArray(localRaw) && localRaw.length > 0) {
        const fsIds = new Set(snap.docs.map(d => d.id));
        const toMigrate = localRaw.filter(u => u.id && !fsIds.has(u.id));
        if (toMigrate.length > 0) {
          console.info('getUnits: migrating', toMigrate.length, 'local unit(s) → Firestore');
          await Promise.all(toMigrate.map(u => saveUnit(u)));
          // Return merged list so caller sees all units immediately
          const migrated = toMigrate.map(_normalizeUnit).filter(u => !u.isArchived);
          return [...firestoreUnits, ...migrated]
            .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));
        }
      }

      return firestoreUnits;
    } catch (e) { console.warn('getUnits Firebase failed:', e.message); }
  }

  // ── localStorage fallback (Firebase not configured or query failed) ────
  let units = _localGet(LOCAL_KEYS.UNITS);
  // Guard: treat non-array (corrupted/legacy object format) same as null → re-seed
  if (!Array.isArray(units)) {
    units = (_localGet(LOCAL_KEYS.LEGACY_ROOMS) || []).map(_migrateLegacyRoom);
    _localSet(LOCAL_KEYS.UNITS, units);
  }
  return units.filter(u => !u.isArchived).map(_normalizeUnit);
}

async function getUnitById(unitId) {
  if (!unitId) return null;
  if (USE_FIREBASE && db) {
    try {
      // 2026-05-22 — Wait for auth to fully restore before issuing
      // doc.get(). On a cold inspect.html open, this call ran while
      // Firebase Auth was still loading the session from IndexedDB →
      // request sent unauthenticated → rule reject → "Unit not found".
      if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
      // Primary: direct doc lookup by docId.
      const doc = await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(unitId).get(),
        8000,
        'unit read'
      );
      if (doc.exists) return _normalizeUnit({ id: doc.id, ...doc.data() });

      // 2026-05-22 — Fallback: the URL may pass the human-readable
      // `unitNumber` (e.g. "CODEX-COMMIT-1779106191135") rather than the
      // generated docId (e.g. "unit_mpb5wrcr_kyfj5n"). This happens when
      // links are shared from older versions or copy-pasted from the
      // dashboard label. Without this fallback, the caller sees a
      // "Unit not found" toast even though the unit clearly exists.
      // The Phase 2.5 rule `sameOrg(resource.data)` requires the query
      // to filter by organizationId — Firestore's static analyzer
      // can't prove the rule holds otherwise → rejects the query.
      const orgId = (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
      let q = db.collection(COLLECTIONS.UNITS).where('unitNumber', '==', unitId);
      if (orgId) q = q.where('organizationId', '==', orgId);
      const byNumber = await _queueWithTimeout(
        q.limit(1).get(),
        8000,
        'unit read by unitNumber'
      );
      if (!byNumber.empty) {
        const d = byNumber.docs[0];
        return _normalizeUnit({ id: d.id, ...d.data() });
      }
      return null;
    } catch (e) { console.warn('getUnitById:', e.message); }
  }
  const all = await getUnits();
  return all.find(u => u.id === unitId)
      || all.find(u => u.unitNumber === unitId)
      || null;
}

async function saveUnit(unit) {
  const id = unit.id || _uid('unit');
  const data = _normalizeUnit({
    ...unit,
    id,
    projectId: unit.projectId || _projectIdFromName(unit.project || unit.projectName),
    projectName: unit.projectName || unit.project || 'Default Project',
    status: unit.status || 'pending',
    currentRound: Number(unit.currentRound || 0),
    latestInspectionId: unit.latestInspectionId || '',
    isArchived: Boolean(unit.isArchived),
    createdAt: unit.createdAt || _serverOrIso(),
    updatedAt: _serverOrIso()
  });

  if (USE_FIREBASE && db) {
    try {
      const { id: _id, project, ...writeData } = data;
      // Same per-write 10 s cap as saveInspection — prevents Add Room
      // button hanging at "กำลังบันทึก..." forever when Firestore is
      // unresponsive (LINE WebView / restricted network).
      await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(id).set(writeData, { merge: true }),
        10000,
        'unit write'
      );
      await _queueWithTimeout(
        _ensureProject(writeData.projectId, writeData.projectName),
        8000,
        'project ensure'
      );
      return data;
    } catch (e) {
      // A genuine timeout (offline / flaky LINE WebView) MAY degrade to a
      // local draft so the user keeps their work. But any OTHER failure —
      // especially 'permission-denied' — means the write was REJECTED, not
      // merely slow. Silently writing to localStorage then would create a
      // PHANTOM unit the cloud never has → getUnitById returns "Unit not
      // found" on the inspect page while Save looks like it succeeded.
      // Surface those so saveRoomForm() shows the real error and does NOT
      // navigate to a unit that does not exist.
      // See PT Brain: "Silent localStorage fallback failure pattern".
      if (e && e.code !== 'firestore/timeout') {
        console.error('saveUnit rejected (no local fallback):', e.code, e.message);
        throw e;
      }
      console.warn('saveUnit timed out — keeping a local draft:', e.message);
    }
  }

  const rawUnits = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawUnits) ? rawUnits : [];
  const idx = units.findIndex(u => u.id === id);
  if (idx >= 0) units[idx] = data; else units.push(data);
  _localSet(LOCAL_KEYS.UNITS, units);
  _upsertLocalProject(data.projectId, data.projectName);
  return data;
}

async function archiveUnit(unitId, reason = 'Archived from UI') {
  if (USE_FIREBASE && db) {
    try {
      await db.collection(COLLECTIONS.UNITS).doc(unitId).set({
        isArchived: true,
        archivedAt: _serverOrIso(),
        archivedBy: _currentUid(),
        archiveReason: reason,
        updatedBy: _currentUid(),
        updatedAt: _serverOrIso()
      }, { merge: true });
      return;
    } catch (e) { console.warn('archiveUnit:', e.message); }
  }
  const rawU = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawU) ? rawU : [];
  const unit = units.find(u => u.id === unitId);
  if (unit) {
    unit.isArchived = true;
    unit.archivedAt = _now();
    unit.archivedBy = _currentUid();
    unit.archiveReason = reason;
    unit.updatedAt = _now();
  }
  _localSet(LOCAL_KEYS.UNITS, units);
}

async function updateUnitStatus(unitId, status, extras = {}, opts = {}) {
  // opts.strict — when true, throw on Firebase write failure instead of
  // silently writing only to localStorage. Submit/Commit paths use strict
  // mode so a unit-status write failure cannot be reported as success.
  // opts.timeoutMs — explicit override; otherwise strict gets 30 s,
  // non-strict gets 10 s. updateUnitStatus is a small patch (no items
  // array) so it doesn't need the full 60 s that the big inspection
  // doc gets — but it still needs more than 10 s on a slow LINE
  // WebView ACK to avoid spuriously failing the submit flow.
  const strict = Boolean(opts.strict);
  const timeoutMs = Number(opts.timeoutMs) > 0
    ? Number(opts.timeoutMs)
    : (strict ? 30000 : 10000);
  const patch = {
    status,
    updatedBy: _currentUid(),
    updatedAt: _serverOrIso(),
    ...extras
  };
  if (USE_FIREBASE && db) {
    try {
      await _queueWithTimeout(
        db.collection(COLLECTIONS.UNITS).doc(unitId).set(patch, { merge: true }),
        timeoutMs,
        'unit status write'
      );
      return;
    } catch (e) {
      console.warn('updateUnitStatus:', e.message);
      if (typeof window !== 'undefined') {
        window.__lastFirestoreError = {
          code: e && e.code ? String(e.code) : 'firestore/unknown',
          message: e && e.message ? String(e.message) : '',
          where: 'updateUnitStatus',
          timeoutMs: e && e.timeoutMs ? e.timeoutMs : null,
          at: _now()
        };
      }
      if (strict) throw e;
    }
  }
  const rawUS = _localGet(LOCAL_KEYS.UNITS);
  const units = Array.isArray(rawUS) ? rawUS : [];
  const unit = units.find(u => u.id === unitId);
  if (unit) Object.assign(unit, patch, { updatedAt: _now() });
  _localSet(LOCAL_KEYS.UNITS, units);
}

function watchUnits(callback) {
  if (USE_FIREBASE && db) {
    // 2026-05-22 — Phase 2.5 rules require org filter; listeners are
    // subject to the same static analyzer as one-shot queries, AND a
    // listener created before auth is restored stays "stuck" with the
    // un-authed channel forever (Firebase doesn't retry the Listen RPC
    // when auth state changes later). So we (1) wait for auth to settle
    // and (2) inject the org filter before opening the snapshot.
    let unsub = function () {};
    let cancelled = false;
    const setup = async function () {
      try {
        if (typeof _awaitAuthSettled === 'function') await _awaitAuthSettled();
        if (cancelled) return;
        let orgId = (typeof _currentOrgId === 'function' ? _currentOrgId() : '') || '';
        if (!orgId && typeof _refreshCurrentOrgId === 'function') {
          try { orgId = await _refreshCurrentOrgId() || ''; } catch (_) {}
        }
        if (cancelled) return;
        let q = db.collection(COLLECTIONS.UNITS);
        if (orgId) q = q.where('organizationId', '==', orgId);
        unsub = q.onSnapshot(snap => {
          const units = snap.docs
            .map(d => _normalizeUnit({ id: d.id, ...d.data() }))
            .filter(u => !u.isArchived)
            .sort((a, b) => String(a.unitNumber).localeCompare(String(b.unitNumber), 'th'));
          callback(units);
        }, err => {
          console.warn('watchUnits:', err.message);
          // Fall back to a one-shot read so the UI isn't permanently
          // stuck on "—" if the listener channel fails.
          getUnits().then(callback).catch(function () { callback([]); });
        });
      } catch (e) {
        console.warn('watchUnits setup failed:', e && e.message);
        getUnits().then(callback).catch(function () { callback([]); });
      }
    };
    setup();
    return function () { cancelled = true; try { unsub(); } catch (_) {} };
  }
  getUnits().then(callback);
  return () => {};
}
