// LINE Messaging API webhook (v1: FAQ/pricing auto-reply).
// Firebase glue around the pure router in ./line-faq.js.
"use strict";

const crypto = require("node:crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const faq = require("./line-faq");

const LINE_CHANNEL_ACCESS_TOKEN = defineSecret("LINE_CHANNEL_ACCESS_TOKEN");
const LINE_CHANNEL_SECRET = defineSecret("LINE_CHANNEL_SECRET");
const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY"); // AI fallback (Gemini Flash)

const admin = require("firebase-admin");

// 2026-06-09 — bot behaviour is tunable LIVE via Firestore platform/botConfig
// (persona / temperature / model / memory) with NO redeploy. Code values are the
// safe defaults if the doc is unset. A developer edits it in Manager. Default
// temperature bumped 0.3 → 0.8 so wording is more varied / human.
const BOT_DEFAULTS = Object.freeze({
  systemPrompt: faq.SYSTEM_PROMPT,
  temperature: 0.8,
  model: "gemini-2.5-flash",
  maxOutputTokens: 512,
  memoryTurns: 6,          // past messages (user+model) fed back as context
  enabled: true,
});
async function _loadBotConfig() {
  try {
    const snap = await admin.firestore().collection("platform").doc("botConfig").get();
    const d = (snap.exists && snap.data()) || {};
    return {
      systemPrompt: (typeof d.systemPrompt === "string" && d.systemPrompt.trim()) ? d.systemPrompt : BOT_DEFAULTS.systemPrompt,
      temperature: (typeof d.temperature === "number" && d.temperature >= 0 && d.temperature <= 2) ? d.temperature : BOT_DEFAULTS.temperature,
      model: (typeof d.model === "string" && d.model.trim()) ? d.model.trim() : BOT_DEFAULTS.model,
      maxOutputTokens: (typeof d.maxOutputTokens === "number" && d.maxOutputTokens > 0) ? d.maxOutputTokens : BOT_DEFAULTS.maxOutputTokens,
      memoryTurns: (typeof d.memoryTurns === "number" && d.memoryTurns >= 0 && d.memoryTurns <= 20) ? Math.floor(d.memoryTurns) : BOT_DEFAULTS.memoryTurns,
      enabled: d.enabled !== false,
    };
  } catch (_) { return BOT_DEFAULTS; }
}

// Short per-user conversation memory (the "feels human / remembers" part). Stored
// at lineChats/{userId}.messages as a capped rolling array. Best-effort: any
// failure → stateless (the bot still replies).
async function _loadHistory(userId, turns) {
  if (!userId || !turns) return [];
  try {
    const snap = await admin.firestore().collection("lineChats").doc(userId).get();
    const msgs = (snap.exists && Array.isArray(snap.data().messages)) ? snap.data().messages : [];
    return msgs.slice(-turns).map(function (m) {
      return { role: m && m.role === "model" ? "model" : "user", parts: [{ text: String((m && m.text) || "").slice(0, 500) }] };
    });
  } catch (_) { return []; }
}
async function _saveHistory(userId, userText, aiText, turns) {
  if (!userId) return;
  try {
    const ref = admin.firestore().collection("lineChats").doc(userId);
    const snap = await ref.get();
    const msgs = (snap.exists && Array.isArray(snap.data().messages)) ? snap.data().messages : [];
    msgs.push({ role: "user", text: String(userText || "").slice(0, 500), at: Date.now() });
    msgs.push({ role: "model", text: String(aiText || "").slice(0, 500), at: Date.now() });
    await ref.set({ messages: msgs.slice(-Math.max(2, (turns || 6) * 2)), updatedAt: Date.now() }, { merge: true });
  } catch (_) {}
}

// AI fallback — answer free-form questions with Gemini, grounded in cfg.systemPrompt
// and threaded with the user's recent history. Returns a string, or null on ANY
// failure (→ caller shows the default menu). Never throws. Only called on no keyword match.
async function aiReply(userText, history, cfg) {
  try {
    const key = (GEMINI_API_KEY.value() || "").trim(); // trim guards against stray newline in the stored secret
    if (!key) return null;
    cfg = cfg || BOT_DEFAULTS;
    const contents = (history || []).concat([
      { role: "user", parts: [{ text: String(userText || "").slice(0, 500) }] },
    ]);
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(cfg.model) + ":generateContent?key=" + encodeURIComponent(key),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: cfg.systemPrompt }] },
          contents: contents,
          // thinkingBudget:0 keeps the whole maxOutputTokens budget for the Thai answer.
          generationConfig: { temperature: cfg.temperature, maxOutputTokens: cfg.maxOutputTokens, thinkingConfig: { thinkingBudget: 0 } },
        }),
      }
    );
    if (!res.ok) { console.error("[line-ai] gemini", res.status); return null; }
    const j = await res.json();
    const t = j && j.candidates && j.candidates[0] && j.candidates[0].content
      && j.candidates[0].content.parts && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text;
    return (t && t.trim()) || null;
  } catch (e) {
    console.error("[line-ai] error", e && e.message);
    return null;
  }
}

// Reply via LINE Messaging API (raw fetch — Node 20 global fetch, no SDK dep).
async function lineReply(replyToken, messages) {
  if (!replyToken || !messages || !messages.length) return;
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + LINE_CHANNEL_ACCESS_TOKEN.value().trim(),
    },
    body: JSON.stringify({ replyToken: replyToken, messages: messages.slice(0, 5) }),
  });
  if (!res.ok) {
    console.error("[line] reply failed", res.status, await res.text().catch(function () { return ""; }));
  }
}

// Push proactively (no replyToken) — used by the new-signup notifier.
// `to` is a LINE userId/groupId/roomId. Never throws (best-effort alert).
async function linePush(to, messages) {
  if (!to || !messages || !messages.length) return;
  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + LINE_CHANNEL_ACCESS_TOKEN.value().trim(),
      },
      body: JSON.stringify({ to: to, messages: messages.slice(0, 5) }),
    });
    if (!res.ok) {
      console.error("[line] push failed", res.status, await res.text().catch(function () { return ""; }));
    }
  } catch (e) {
    console.error("[line] push error", e && e.message);
  }
}

// Best-effort: fetch a LINE user's display name for the help-desk alert. "" on any failure.
async function _getProfileName(userId) {
  if (!userId) return "";
  try {
    const res = await fetch("https://api.line.me/v2/bot/profile/" + encodeURIComponent(userId), {
      headers: { "Authorization": "Bearer " + LINE_CHANNEL_ACCESS_TOKEN.value().trim() },
    });
    if (!res.ok) return "";
    const j = await res.json().catch(function () { return {}; });
    return (j && j.displayName) || "";
  } catch (_) { return ""; }
}

// Help desk (2026-06-07) — when a customer asks for a human, PING the platform
// owner(s) so they actually reply (the faqReply "ทีมงานจะตอบ" message alone is a
// dead-end). Targets = platform/notifications.ownerLineUserIds (same as the
// signup notifier). Best-effort: never throws, never blocks the customer reply.
async function _escalateHelpToOwners(ev, text) {
  try {
    const admin = require("firebase-admin");
    const snap = await admin.firestore().collection("platform").doc("notifications").get();
    const targets = (snap.exists && Array.isArray(snap.data().ownerLineUserIds))
      ? snap.data().ownerLineUserIds.filter(Boolean) : [];
    if (!targets.length) { console.warn("[line] help request but ownerLineUserIds is unset"); return; }
    const userId = (ev.source && ev.source.userId) || "(unknown)";
    const name = await _getProfileName(userId);
    const alert = [{ type: "text", text:
      "🆘 ลูกค้าขอความช่วยเหลือ (Help desk)\n" +
      (name ? "👤 " + name + "\n" : "") +
      "💬 " + String(text || "").slice(0, 300) + "\n" +
      "🆔 " + userId + "\n\n" +
      "ตอบลูกค้าได้ในแชต LINE OA นี้เลยครับ" }];
    await Promise.all(targets.map(function (to) { return linePush(to, alert); }));
  } catch (e) {
    console.error("[line] escalate help error", e && e.message);
  }
}

async function handleEvent(ev) {
  try {
    if (ev.type === "follow") {
      return await lineReply(ev.replyToken, faq.welcomeMessages());
    }
    if (ev.type === "message" && ev.message && ev.message.type === "text") {
      const text = ev.message.text;
      // Hidden helper: send "myid" to get your OWN LINE userId — needed to
      // register the platform owner as a signup-notification target. Safe:
      // it only ever reveals the sender's own id back to the sender.
      if (String(text || "").trim().toLowerCase() === "myid") {
        const uid = (ev.source && ev.source.userId) || "(ไม่พบ — ต้องทักจากแอป LINE ในฐานะผู้ใช้)";
        return await lineReply(ev.replyToken, [{ type: "text", text: "LINE userId ของคุณ:\n" + uid }]);
      }
      // Help desk escalation — fire-and-forget; the customer still gets the
      // faqReply "ทีมงานจะตอบ" message below, but now the owner is actually pinged.
      if (faq.isHelpRequest(text)) {
        _escalateHelpToOwners(ev, text).catch(function (e) { console.error("[line] escalate", e && e.message); });
      }
      const matched = faq.faqReply(text);
      if (matched) return await lineReply(ev.replyToken, matched);
      // no keyword match → Gemini AI fallback (live-configurable + conversation
      // memory); if AI disabled/unavailable/errors → default menu.
      const cfg = await _loadBotConfig();
      if (cfg.enabled === false) return await lineReply(ev.replyToken, faq.defaultMessages());
      const userId = (ev.source && ev.source.userId) || "";
      const history = await _loadHistory(userId, cfg.memoryTurns);
      const ai = await aiReply(ev.message.text, history, cfg);
      if (ai) {
        _saveHistory(userId, ev.message.text, ai, cfg.memoryTurns).catch(function () {});
        return await lineReply(ev.replyToken, [{ type: "text", text: ai, quickReply: faq.menuQuickReply() }]);
      }
      return await lineReply(ev.replyToken, faq.defaultMessages());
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
  { secrets: [LINE_CHANNEL_ACCESS_TOKEN, LINE_CHANNEL_SECRET, GEMINI_API_KEY], cors: false },
  async (req, res) => {
    // LINE verifies the endpoint with a POST (empty events) — must answer 200.
    const raw = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const sig = req.get("x-line-signature") || "";
    if (!verify(raw, sig, LINE_CHANNEL_SECRET.value().trim())) {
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

// Exposed so the new-signup Firestore trigger (index.js) can push proactively
// using the same channel access token, without re-defining the secret.
exports.linePush = linePush;
exports.LINE_CHANNEL_ACCESS_TOKEN = LINE_CHANNEL_ACCESS_TOKEN;
