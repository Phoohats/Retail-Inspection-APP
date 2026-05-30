// LINE Messaging API webhook (v1: FAQ/pricing auto-reply).
// Firebase glue around the pure router in ./line-faq.js.
"use strict";

const crypto = require("node:crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const faq = require("./line-faq");

const LINE_CHANNEL_ACCESS_TOKEN = defineSecret("LINE_CHANNEL_ACCESS_TOKEN");
const LINE_CHANNEL_SECRET = defineSecret("LINE_CHANNEL_SECRET");

// Reply via LINE Messaging API (raw fetch — Node 20 global fetch, no SDK dep).
async function lineReply(replyToken, messages) {
  if (!replyToken || !messages || !messages.length) return;
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + LINE_CHANNEL_ACCESS_TOKEN.value(),
    },
    body: JSON.stringify({ replyToken: replyToken, messages: messages.slice(0, 5) }),
  });
  if (!res.ok) {
    console.error("[line] reply failed", res.status, await res.text().catch(function () { return ""; }));
  }
}

async function handleEvent(ev) {
  try {
    if (ev.type === "follow") {
      return await lineReply(ev.replyToken, faq.welcomeMessages());
    }
    if (ev.type === "message" && ev.message && ev.message.type === "text") {
      return await lineReply(ev.replyToken, faq.faqReply(ev.message.text));
    }
    if (ev.type === "message" && ev.replyToken) {
      // non-text (image/sticker/slip etc.) — acknowledge; admin sees it in the OA.
      return await lineReply(ev.replyToken, [{
        type: "text",
        text: "รับข้อความแล้วครับ 🙏 ทีมงานจะตอบเร็ว ๆ นี้ — พิมพ์ \"ราคา\" หรือ \"คุยกับทีม\" ได้เลย",
        quickReply: faq.menuQuickReply(),
      }]);
    }
  } catch (e) {
    console.error("[line] handleEvent error:", e && e.message);
  }
}

// Verify X-Line-Signature (HMAC-SHA256 over the raw body with the channel secret).
function verify(rawBody, signature, secret) {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("base64");
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch (_) { return false; }
}

exports.cloudFn_lineWebhook = onRequest(
  { secrets: [LINE_CHANNEL_ACCESS_TOKEN, LINE_CHANNEL_SECRET], cors: false },
  async (req, res) => {
    // LINE verifies the endpoint with a POST (empty events) — must answer 200.
    const raw = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const sig = req.get("x-line-signature") || "";
    if (!verify(raw, sig, LINE_CHANNEL_SECRET.value())) {
      res.status(401).send("bad signature");
      return;
    }
    const events = (req.body && req.body.events) || [];
    try {
      await Promise.all(events.map(handleEvent));
    } catch (e) {
      console.error("[line] webhook error:", e && e.message);
    }
    res.status(200).send("ok"); // always 200 so LINE doesn't disable the webhook
  }
);
