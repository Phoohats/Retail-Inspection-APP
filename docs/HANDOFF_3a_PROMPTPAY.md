# HANDOFF — Billing 3a PromptPay (core slice) · for Gemini (junior)

Senior has already: backed up the 2 files (`versions/preFix_billing3a_20260530/`) and written the
acceptance test. **Your job: edit exactly 2 files so the acceptance test passes.**

## Scope (core slice ONLY)
Implement PromptPay one-time charge so an org admin can pay → tenant gets `subscription:'solo'`.
Webhook, secret handling, and firestore.rules are **SENIOR-OWNED — do NOT add them**.

## The target (read-only — DO NOT EDIT)
`tests/billing-promptpay-checks.js` — run by `npm run check`. Read it to see exactly what's required.
You must make it go from **2/13 → 13/13** WITHOUT editing it. Editing/relaxing it = failed review.

## Edit ONLY these 2 files

### 1) `functions/index.js`
- Add near the top (after the existing const block) a **server-side** plan catalog:
  ```js
  const PLAN_CATALOG = {
    solo_monthly: { amount: 59000, currency: "thb", cycle: "month", sub: "solo" }, // 590.00 THB in satang
    solo_annual:  { amount: 590000, currency: "thb", cycle: "year",  sub: "solo" },
  };
  ```
- Add a `require("omise")(...)` init bound to a secret. Use the v2 secret pattern:
  ```js
  const { onCall, HttpsError } = require("firebase-functions/v2/https"); // already imported
  const { defineSecret } = require("firebase-functions/params");
  const OMISE_SECRET_KEY = defineSecret("OMISE_SECRET_KEY");
  ```
- Add `exports.cloudFn_createPromptPayCharge = onCall({ secrets: [OMISE_SECRET_KEY] }, async (request) => { ... })`:
  - `assertRole(request, ["admin"])` — admin/org-owner only. Capture `callerOrg`.
  - Read `planId` from `request.data`. Look up `const plan = PLAN_CATALOG[planId]`; if missing → `throw new HttpsError("invalid-argument","Unknown plan")`.
  - **amount comes from `plan.amount` ONLY. NEVER read `request.data.amount`.** (anti-tamper invariant)
  - Create the charge via omise with a **PromptPay source** and stamp `metadata: { orgId: callerOrg, planId }`:
    ```js
    const omise = require("omise")({ secretKey: OMISE_SECRET_KEY.value(), omiseVersion: "2019-05-29" });
    const charge = await omise.charges.create({
      amount: plan.amount, currency: plan.currency,
      source: { type: "promptpay" },
      metadata: { orgId: callerOrg, planId },
    });
    ```
  - Return `{ chargeId: charge.id, amount: plan.amount,
      qrImage: charge.source && charge.source.scannable_code && charge.source.scannable_code.image
               && charge.source.scannable_code.image.download_uri }`.

### 2) `assets/js/anvinest-billing.js`
- In the renew modal (`_showRenewModal`), add a **"จ่ายผ่าน PromptPay (อัตโนมัติ)"** button NEXT TO the existing LINE-OA slip button (keep the LINE button as fallback).
- Clicking it calls `firebase.functions().httpsCallable('cloudFn_createPromptPayCharge')({ planId: 'solo_monthly' })`, then **renders the returned `qrImage` (download_uri) as a dynamic `<img>`** in the modal (replacing the static `assets/img/promptpay-qr.png`).
- After showing the QR, attach a `firebase.firestore().collection('tenants').doc(orgId).onSnapshot(...)` listener; when `subscription` becomes `'solo'`, show a "✅ ต่ออายุสำเร็จ" state and call `window.__anvBilling.refresh()`.

## HARD constraints
- **Do NOT run any shell/test/deploy commands.** Only edit the 2 files above. The senior runs verification.
- **Do NOT edit any test file, package.json, firestore.rules, storage.rules.**
- **Do NOT add `cloudFn_omiseWebhook`** (senior-owned — acceptance check C1 enforces its absence).
- Do NOT `npm install` omise — `node --check` does not resolve requires; leave the dep for the senior.
- Keep apostrophe-in-string safety (double-quote strings containing `'`).

## Report back (print at the end)
1. The 2 files you changed + a 1-line why for each.
2. Any assumption you made.
3. Which acceptance assertions (A1–B4) you believe now pass, and any you could not satisfy + why.
4. Anything you flagged as senior-owned and left undone.
