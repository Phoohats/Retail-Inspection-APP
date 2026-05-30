# LINE Bot (FAQ/pricing + AI fallback) — Setup & Deploy

v1 = auto-reply bot on the existing LINE OA **@037phvik**: keyword router first
(ราคา/ทดลอง/วิธีใช้/จ่ายเงิน/คุยกับทีม), and if nothing matches it falls back to
**Gemini Flash** answering from a grounded prompt (`SYSTEM_PROMPT` in `line-faq.js`).
Code is ready (`functions/line.js` + `functions/line-faq.js`, webhook `cloudFn_lineWebhook`).
Remaining steps need things only you can do in the LINE/Google console + 3 secrets.

## 1. Enable Messaging API on the OA (you)

1. https://manager.line.biz → your OA (@037phvik) → **Settings → Messaging API** → **Enable** (links the OA to a provider/channel).
2. https://developers.line.biz → that provider → the channel → **Messaging API** tab:
   - **Channel access token (long-lived)** → Issue → copy.
   - (Basic settings tab) **Channel secret** → copy.
3. **Messaging API tab → turn OFF "Auto-reply messages" and "Greeting messages"** (so the bot controls replies). Keep **"Use webhook" = ON**.

## 1b. Get a Gemini API key (you) — for the AI fallback

1. https://aistudio.google.com/apikey (a.k.a. ai.google.dev) → **Create API key** → copy.
2. Free tier is enough to start; gemini-2.5-flash is cheap. Key stays in Secret Manager (never in git).
   (Note: `gemini-2.0-flash` is closed to new API keys — the code uses `gemini-2.5-flash`.)

## 2. Store the three secrets (me, with your values)

```
firebase functions:secrets:set LINE_CHANNEL_ACCESS_TOKEN   # paste the access token
firebase functions:secrets:set LINE_CHANNEL_SECRET         # paste the channel secret
firebase functions:secrets:set GEMINI_API_KEY             # paste the Gemini API key
```
(Or you paste them and I deploy.) All three are required — the webhook declares all three in its `secrets:[...]`.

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
| anything else | **Gemini Flash** answers from the grounded prompt; if AI is down/errors → default menu |

Every reply carries a quick-reply menu (ราคา · ทดลองใช้ฟรี · วิธีใช้ · คุยกับทีม).

## Security / notes
- Webhook verifies **X-Line-Signature** (HMAC-SHA256 over the raw body with the channel secret); bad signature → 401.
- Always returns 200 on valid calls so LINE doesn't disable the webhook.
- Raw `fetch` to the LINE reply API (no SDK dependency); reply capped at 5 messages (LINE limit).
- Pure router `faqReply()` is unit-tested in `tests/line-faq-checks.js` (in `npm run check`).
- **AI fallback safety:** `SYSTEM_PROMPT` forbids the model from negotiating/promising prices,
  confirming entitlement, or accepting payment — those escalate to "คุยกับทีม". `aiReply()` never
  throws: any Gemini error/timeout/empty answer → `null` → the bot shows the default menu instead.
  User text is capped at 500 chars, temperature 0.3, maxOutputTokens 300.

## Next (v2 ideas — not built)
Lead capture (log LINE userId + interest to Firestore for admin), account-linking (LINE ↔ tenant),
bot-generated PromptPay QR on request (reuse `promptpay.js` `toCard`), renewal-reminder push.
