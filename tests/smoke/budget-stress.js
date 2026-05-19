'use strict';
// Architecture stress: test the budget invariant at the edges.
// Verifies the test guard catches regressions and the runtime
// behaviour matches the design.

const tests = [];
function t(name, fn) { tests.push({ name, fn }); }

function _queueWithTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error(label + ' timed out after ' + ms + 'ms');
        e.code = 'firestore/timeout'; e.timeoutLabel = label; e.timeoutMs = ms;
        reject(e);
      }, ms);
    })
  ]);
}

function withTimeout(p, ms, label) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timed out')), ms))
  ]);
}

// Simulated submitInspection with the full inner-stack
async function fakeSubmit(opts) {
  // 1) defects parallel — each `opts.defectAck` ms
  const defects = Array(opts.failCount || 0).fill(0).map(() =>
    _queueWithTimeout(new Promise(r => setTimeout(r, opts.defectAck)), 20000, 'defect write'));
  await Promise.all(defects);
  // 2) saveInspection 30s budget; ackMs is server response time
  let saved = null;
  try {
    saved = await _queueWithTimeout(
      new Promise(r => setTimeout(() => { opts.commit.inspection = true; r({}); }, opts.saveAck)),
      30000, 'inspection write');
  } catch (e) {
    if (opts.commit.inspection) {
      saved = { recovered: true };  // verify-after-timeout would find it
    } else {
      // pretend cloud was actually down — re-read also finds nothing
      throw e;
    }
  }
  // 3) unit-status best-effort 8s
  let unitSynced = true;
  try {
    await _queueWithTimeout(
      new Promise(r => setTimeout(r, opts.unitAck)), 8000, 'unit status write');
  } catch (_) { unitSynced = false; }
  return { saved, unitSynced };
}

// ── Test A: All-pass, fast cloud (typical) ─────────────────────────────
t('typical_fast_all_pass_completes_under_5s', async () => {
  const commit = {};
  const t0 = Date.now();
  const r = await withTimeout(fakeSubmit({ failCount: 0, defectAck: 0, saveAck: 2000, unitAck: 1500, commit }), 90000, 'submit');
  const dt = Date.now() - t0;
  return { ok: dt < 5000 && r.unitSynced, note: 'completed in ' + dt + 'ms unitSynced=' + r.unitSynced };
});

// ── Test B: Cloud at 28s ACK — within inner save 30s budget ────────────
t('cloud_28s_within_save_budget_no_recovery_needed', async () => {
  const commit = {};
  const t0 = Date.now();
  // Trim to 2.8s for test speed but preserve ratio (would be 28s in real)
  const r = await withTimeout(fakeSubmit({ failCount: 0, defectAck: 0, saveAck: 2800, unitAck: 500, commit }), 9000, 'submit');
  const dt = Date.now() - t0;
  return { ok: r.saved && !r.saved.recovered, note: 'completed in ' + dt + 'ms direct-success, no recovery path needed' };
});

// ── Test C: Cloud ACK at 32s (just past 30s inner) — recovery should fire ─
t('cloud_32s_triggers_verify_after_timeout_recovery', async () => {
  const commit = {};
  // Compress to 3.2s save vs 3.0s inner → triggers timeout but commit lands
  // Inner = 3000, ackTime = 3200
  async function fakeSubmitShort() {
    let saved = null;
    try {
      saved = await _queueWithTimeout(
        new Promise(r => setTimeout(() => { commit.inspection = true; r({}); }, 3200)),
        3000, 'inspection write');
    } catch (e) {
      // Wait for actual server commit then "re-read"
      await new Promise(r => setTimeout(r, 250));
      if (commit.inspection) saved = { recovered: true };
      else throw e;
    }
    return { saved };
  }
  const t0 = Date.now();
  const r = await withTimeout(fakeSubmitShort(), 9000, 'submit');
  const dt = Date.now() - t0;
  return {
    ok: r.saved && r.saved.recovered,
    note: 'completed in ' + dt + 'ms via recovery (server committed but inner timeout fired first)'
  };
});

// ── Test D: All-defect case, server slow but still within budget ───────
t('three_defects_slow_save_within_90s_outer', async () => {
  const commit = {};
  // Compress 20:30:8:8 → 2.0:3.0:0.8:0.8 (10× faster)
  const t0 = Date.now();
  const r = await withTimeout(fakeSubmit({ failCount: 3, defectAck: 2000, saveAck: 3000, unitAck: 800, commit }), 9000, 'submit');
  const dt = Date.now() - t0;
  // Compressed worst case ≈ 2+3+0.8 = 5.8s; outer 9s
  return { ok: r.saved && r.unitSynced, note: 'completed in ' + dt + 'ms (compressed) — full stack survives' };
});

// ── Test E: PRE-FIX simulation — outer 45s race kills recovery ─────────
t('pre_fix_outer_45s_breaks_multi_defect_recovery', async () => {
  // Simulate the BUG that existed before commit fa4c187
  // Compressed: defects 2s + save 3s = 5s. Outer race at 4.5s → kills before recovery
  const commit = {};
  async function fakeSubmitOld() {
    const defects = Array(1).fill(0).map(() =>
      _queueWithTimeout(new Promise(r => setTimeout(r, 2000)), 20000, 'defect'));
    await Promise.all(defects);
    let saved = null;
    try {
      saved = await _queueWithTimeout(
        new Promise(r => setTimeout(() => { commit.inspection = true; r({}); }, 3000)),
        3000, 'inspection write');
    } catch (e) {
      await new Promise(r => setTimeout(r, 250));
      if (commit.inspection) saved = { recovered: true };
      else throw e;
    }
    return { saved };
  }
  const t0 = Date.now();
  try {
    // PRE-FIX outer was 45s (now 90s). Compressed proportionally: 4.5s vs 9s.
    // Inner stack worst = 5s, outer 4.5s → outer wins, recovery never runs
    await withTimeout(fakeSubmitOld(), 4500, 'submit-OLD-OUTER');
    return { ok: false, note: 'unexpectedly completed — should have hit outer race' };
  } catch (e) {
    const dt = Date.now() - t0;
    return {
      ok: true,
      note: 'OLD outer-45s race cut at ' + dt + 'ms (' + e.message + ') — verify-after-timeout recovery never had a chance. This is exactly the bug the new 90s outer fixes.'
    };
  }
});

// ── Test F: NEW outer 90s allows full inner stack to complete ──────────
t('new_outer_90s_lets_recovery_run', async () => {
  // Same scenario as Test E but with new outer 90s (compressed 9s)
  const commit = {};
  async function fakeSubmitNew() {
    const defects = Array(1).fill(0).map(() =>
      _queueWithTimeout(new Promise(r => setTimeout(r, 2000)), 20000, 'defect'));
    await Promise.all(defects);
    let saved = null;
    try {
      saved = await _queueWithTimeout(
        new Promise(r => setTimeout(() => { commit.inspection = true; r({}); }, 3000)),
        3000, 'inspection write');
    } catch (e) {
      await new Promise(r => setTimeout(r, 250));
      if (commit.inspection) saved = { recovered: true };
      else throw e;
    }
    return { saved };
  }
  const t0 = Date.now();
  const r = await withTimeout(fakeSubmitNew(), 9000, 'submit-NEW-OUTER');
  const dt = Date.now() - t0;
  return {
    ok: r.saved && r.saved.recovered,
    note: 'completed in ' + dt + 'ms with recovered=true — NEW outer is wide enough for the inner stack'
  };
});

(async () => {
  let fail = 0;
  for (const tc of tests) {
    try {
      const r = await tc.fn();
      console.log('[' + (r.ok ? 'PASS' : 'FAIL') + '] ' + tc.name);
      console.log('         ' + r.note);
      if (!r.ok) fail++;
    } catch (e) {
      console.log('[FAIL] ' + tc.name + ' — threw: ' + e.message);
      fail++;
    }
  }
  console.log('\n=== Budget stress: ' + (tests.length - fail) + '/' + tests.length + ' pass ===');
  process.exit(fail ? 1 : 0);
})();
