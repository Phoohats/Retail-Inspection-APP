# LINE Bot (FAQ/pricing) — Setup & Deploy

v1 = auto-reply FAQ/pricing bot on the existing LINE OA **@037phvik**.
Code is ready (`functions/line.js` + `functions/line-faq.js`, webhook `cloudFn_lineWebhook`).
Remaining steps need things only you can do in the LINE console + 2 secrets.

## 1. Enable Messaging API on the OA (you)

1. https://manager.line.biz → your OA (@037phvik) → **Settings → Messaging API** → **Enable** (links the OA to a provider/channel).
2. https://developers.line.biz → that provider → the channel → **Messaging API** tab:
   - **Channel access token (long-lived)** → Issue → copy.
   - (Basic settings tab) **Channel secret** → copy.
3. **Messaging API tab → turn OFF "Auto-reply messages" and "Greeting messages"** (so the bot controls replies). Keep **"Use webhook" = ON**.

## 2. Store the two secrets (me, with your values)

```
firebase functions:secrets:set LINE_CHANNEL_ACCESS_TOKEN   # paste the access token
firebase functions:secrets:set LINE_CHANNEL_SECRET         # paste the channel secret
```
(Or you paste them and I deploy.)

## 3. Deploy the function (me)

```
npm run deploy:functions      # deploys cloudFn_lineWebhook (us-central1)
```
Then the webhook URL is:
```
https://us-central1-retail-inspection-app-9783d.cloudfunctions.net/cloudFn_lineWebhook
```

## 4. Point LINE at the webhook (you)

LINE Developers → Messaging API tab → **Webhook URL** = the URL above → **Verify** (should return success / 200) → ensure **Use webhook = ON**.

## 5. Test

Add the OA as a friend → it greets you. Send "ราคา" / "ทดลองใช้" / "วิธีใช้" / "คุยกับทีม" → auto-replies with quick-reply menu.

---

## What v1 does (edit content in `functions/line-faq.js` → `PRICING` / `faqReply`)

| User types | Bot replies |
|---|---|
| ราคา / price / แพ็กเกจ | all tiers (Trial / Free / Solo ฿590 / Enterprise ฿2,990) + app link |
| ทดลองใช้ / free | 30-day no-watermark trial + signup link |
| enterprise / องค์กร | Enterprise blurb → "คุยกับทีม" |
| วิธีใช้ / how | 4-step how-it-works + app link |
| จ่ายเงิน / qr / สลิป | how to pay (admin sends QR) |
| คุยกับทีม / admin | human handoff (admin replies in the OA) |
| anything else | default menu |

Every reply carries a quick-reply menu (ราคา · ทดลองใช้ฟรี · วิธีใช้ · คุยกับทีม).

## Security / notes
- Webhook verifies **X-Line-Signature** (HMAC-SHA256 over the raw body with the channel secret); bad signature → 401.
- Always returns 200 on valid calls so LINE doesn't disable the webhook.
- Raw `fetch` to the LINE reply API (no SDK dependency); reply capped at 5 messages (LINE limit).
- Pure router `faqReply()` is unit-tested in `tests/line-faq-checks.js` (in `npm run check`).

## Next (v2 ideas — not built)
Lead capture (log LINE userId + interest to Firestore for admin), account-linking (LINE ↔ tenant),
bot-generated PromptPay QR on request (reuse `promptpay.js` `toCard`), renewal-reminder push.
