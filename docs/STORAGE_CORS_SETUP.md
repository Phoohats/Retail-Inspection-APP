# Firebase Storage CORS Setup

## Why this is needed

The PDF generation flow (`src/print/pdfImages.js`) fetches photos from Firebase Storage as `Blob` and converts them to base64 so pdfmake can embed them inline. Reading the response body cross-origin requires the bucket to send `Access-Control-Allow-Origin` for our hosting origin.

While `firebasestorage.googleapis.com` adds CORS headers at the CDN edge for OPTIONS preflights and most metadata responses, the actual **GET response** for an object download depends on the **bucket's CORS policy**. If the bucket has no CORS policy set, modern Safari/WKWebView (especially in iOS in-app browsers like LINE) reject the cross-origin fetch with `TypeError: Load failed` and the `<img crossorigin> + canvas` fallback also fails because the canvas is tainted.

Symptom in app: PDF generation reports `0/N` images fetched and shows "upload pending" placeholders for every photo even though the images are actually stored in the bucket.

## What this fixes (and what it doesn't)

✅ Fixes:
- Cross-origin `fetch()` against bucket objects from the deployed web app
- `<img crossorigin>` + canvas readback in WKWebView hosts
- pdfmake embedding of cloud photos in the generated PDF

❌ Does NOT fix:
- Permission-denied errors (`HTTP 403`) — those are `storage.rules` issues
- Object-not-found errors (`HTTP 404`) — those are stale token / deleted file
- Network timeout — slow cellular signal

## One-time setup

You need either **gcloud CLI** installed locally OR **Cloud Shell** in the browser. Cloud Shell is recommended because it has gcloud pre-installed.

### Option A — Cloud Shell (no install)

1. Open https://console.cloud.google.com → click the **Activate Cloud Shell** icon (top-right, looks like a terminal `>_`)
2. In the shell prompt, run:

```bash
gcloud config set project retail-inspection-app-9783d
```

3. Upload the `storage.cors.json` file:
   - Click the three-dot menu in the Cloud Shell toolbar → **Upload**
   - Select `storage.cors.json` from this repo

4. Apply the CORS policy:

```bash
gcloud storage buckets update gs://retail-inspection-app-9783d.firebasestorage.app \
  --cors-file=storage.cors.json
```

5. Verify:

```bash
gcloud storage buckets describe gs://retail-inspection-app-9783d.firebasestorage.app \
  --format='value(cors_config)'
```

You should see your origins listed. CORS is now live (no propagation delay needed).

### Option B — Local gcloud CLI

1. Install gcloud SDK: https://cloud.google.com/sdk/docs/install
2. Authenticate: `gcloud auth login`
3. Set project: `gcloud config set project retail-inspection-app-9783d`
4. From this repo:

```bash
npm run deploy:cors
```

(That's the `gcloud storage buckets update ...` command pre-wired in `package.json`.)

## Verifying it worked

In a browser DevTools console on the live app, run:

```javascript
fetch('https://firebasestorage.googleapis.com/v0/b/retail-inspection-app-9783d.firebasestorage.app/o/<encoded-photo-path>?alt=media&token=<token>')
  .then(r => r.blob())
  .then(b => console.log('OK', b.size, b.type))
  .catch(e => console.error('FAIL', e.message));
```

Replace `<encoded-photo-path>` and `<token>` with values from a real photo in your inspection (copy from Firestore console → inspection doc → `items[].photos[].downloadUrl`).

✅ `OK <size> image/jpeg` → CORS works, PDF will embed photos
❌ `FAIL Load failed` → CORS still misconfigured, re-run gcloud command

## When to re-run

- After changing the deployed origin (e.g. custom domain)
- After deleting + recreating the Storage bucket
- Never automatically — CORS persists across normal `firebase deploy` operations

## Cost

Setting CORS is **free**. The bucket itself uses Firebase Storage free-tier pricing (5 GB stored + 1 GB downloaded per day). Setting CORS does NOT change billing tier.

## Why this isn't automated in `firebase deploy`

`firebase-tools` doesn't ship a CORS subcommand because Cloud Storage CORS is a Google Cloud Storage feature, not a Firebase one. It's intentionally a separate operation that requires GCP-level credentials.
