#!/usr/bin/env bash
# Production smoke for Phase 11.1 follow-up series (2026-05-22).
#
# Probes every attack surface we just locked down to confirm the
# deployed rules + functions actually reject anonymous callers. Run
# this after any redeploy of firestore.rules / storage.rules /
# functions to catch a botched release before users hit it.
#
# Usage:
#   bash scripts/verify-rules-live.sh
#
# Exit code: 0 if every probe behaved as expected, 1 otherwise.

set -u
PROJECT="retail-inspection-app-9783d"
REGION="us-central1"

pass=0
fail=0
trace=()

# probe <label> <expected-http> <expected-body-regex|""> <curl args...>
probe() {
  local label="$1"; shift
  local expected_http="$1"; shift
  local body_regex="$1"; shift
  local out
  out=$(curl -sS -o /tmp/probe.body -w "%{http_code}" "$@" 2>&1) || true
  local body
  body=$(cat /tmp/probe.body 2>/dev/null | tr -d '\n' | head -c 200)
  local ok=1
  if [ "$out" != "$expected_http" ]; then ok=0; fi
  if [ -n "$body_regex" ] && ! echo "$body" | grep -qE "$body_regex"; then ok=0; fi
  if [ $ok -eq 1 ]; then
    pass=$((pass + 1))
    echo "  PASS  $label  (HTTP $out)"
  else
    fail=$((fail + 1))
    echo "  FAIL  $label  expected HTTP $expected_http, got $out; body~ $body"
    trace+=("$label")
  fi
}

echo "=== App / hosting reachability ==="
probe "main page loads" "200" "" \
  "https://$PROJECT.web.app/"

echo ""
echo "=== Firestore rules (anonymous → DENY) ==="
probe "anon read inspections/<id>" "403" "PERMISSION_DENIED" \
  "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/inspections/anything"
probe "anon read units/<id>" "403" "PERMISSION_DENIED" \
  "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/units/anything"
probe "anon read auditLogs/<id>" "403" "PERMISSION_DENIED" \
  "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/auditLogs/anything"
probe "anon write inspection with organizationId=''" "403" "PERMISSION_DENIED" \
  -X POST \
  "https://firestore.googleapis.com/v1/projects/$PROJECT/databases/(default)/documents/inspections?documentId=smoke-empty-org" \
  -H "Content-Type: application/json" \
  -d '{"fields":{"organizationId":{"stringValue":""},"createdBy":{"stringValue":"ghost"},"unitId":{"stringValue":"u"},"projectId":{"stringValue":"p"},"templateId":{"stringValue":"t"},"templateVersionId":{"stringValue":"tv"},"round":{"integerValue":"1"},"workflowStatus":{"stringValue":"draft"},"isFinal":{"booleanValue":false}}}'

echo ""
echo "=== Storage rules (anonymous → DENY) ==="
# REST GET on any bucket object without auth — should be 403, not 200/404.
probe "anon read inspection photo" "403" "" \
  "https://firebasestorage.googleapis.com/v0/b/$PROJECT.firebasestorage.app/o/inspections%2Fp1%2Fu1%2Fanything%2Fitem1%2Fphoto.jpg"
probe "anon read signature image" "403" "" \
  "https://firebasestorage.googleapis.com/v0/b/$PROJECT.firebasestorage.app/o/signatures%2Fp1%2Fu1%2Fanything%2Fsig.png"

echo ""
echo "=== Cloud Functions (anonymous → 401 unauthenticated) ==="
# v2 onCall functions live at the cloudfunctions.net domain. The
# functions framework wraps errors in { "error": { "status": ... } }.
fn_url() { echo "https://$REGION-$PROJECT.cloudfunctions.net/$1"; }
ANON_HEADERS='-H "Content-Type: application/json"'

probe "anon → cloudFn_signOffInspection" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_signOffInspection)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"inspectionId":"smoke-x","ownerAcceptedResult":"pass"}}'
probe "anon → cloudFn_overrideResult" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_overrideResult)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"inspectionId":"smoke-x","newResult":"pass","reason":"smoke-probe-attempt"}}'
probe "anon → cloudFn_unlockInspection" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_unlockInspection)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"inspectionId":"smoke-x","reason":"smoke-probe-attempt-long-enough-string-22"}}'
probe "anon → cloudFn_submitInspection" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_submitInspection)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"inspectionId":"smoke-x"}}'
probe "anon → cloudFn_archiveUnit" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_archiveUnit)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"unitId":"smoke-x","reason":"smoke-probe-attempt"}}'
probe "anon → cloudFn_waiveDefect" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_waiveDefect)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"defectId":"smoke-x","reason":"smoke-probe-attempt"}}'

# Phase A — Developer Console endpoints (must be unauthenticated → 401)
probe "anon → cloudFn_createTenant" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_createTenant)" \
  -H "Content-Type: application/json" \
  -d '{"data":{"orgId":"org_smoke_attack","name":"Bad Org"}}'
probe "anon → cloudFn_listTenants" "401" "unauthenticated|UNAUTHENTICATED" \
  -X POST "$(fn_url cloudFn_listTenants)" \
  -H "Content-Type: application/json" \
  -d '{"data":{}}'

echo ""
echo "=== Summary ==="
total=$((pass + fail))
echo "  $pass / $total passed"
if [ $fail -gt 0 ]; then
  echo "  Failures:"
  for t in "${trace[@]}"; do echo "    - $t"; done
  exit 1
fi
exit 0
