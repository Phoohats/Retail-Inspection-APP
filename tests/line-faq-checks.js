// LINE bot FAQ router — functional unit test (pure, no Firebase/LINE deps).
// Run: node tests/line-faq-checks.js
"use strict";

const path = require("path");
const faq = require(path.resolve(__dirname, "..", "functions/line-faq.js"));

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { console.log("PASS:", label); pass++; }
  else { console.error("FAIL:", label, detail != null ? "— " + detail : ""); fail++; }
}
function firstText(input) {
  const msgs = faq.faqReply(input);
  return msgs && msgs[0] && msgs[0].text || "";
}

// routing
check("L1 'ราคา' → pricing (Solo promo ฿490)", /490/.test(firstText("ราคาเท่าไหร่")));
check("L2 pricing also shows Enterprise ฿1,990 promo", /1,990/.test(firstText("ราคา")));
check("L3 'ทดลองใช้' → trial 30 วัน + app url", /30 วัน/.test(firstText("ทดลองใช้")) && /web\.app/.test(firstText("ทดลองใช้")));
check("L4 'enterprise' → enterprise reply (฿1,990 promo)", /1,990/.test(firstText("enterprise")));
check("L5 'องค์กร' (thai) → enterprise", /Enterprise|องค์กร/i.test(firstText("สนใจแบบองค์กร")));
check("L6 'วิธีใช้' → how-to (เช็กลิสต์)", /เช็กลิสต์|วิธีใช้/.test(firstText("ใช้ยังไง")));
check("L7 'จ่ายเงิน/qr' → payment reply", /QR|พร้อมเพย์|ชำระ/i.test(firstText("จ่ายเงินยังไง")));
check("L8 'คุยกับทีม' → human handoff", /ทีมงาน|แอดมิน/.test(firstText("ขอคุยกับทีม")));
check("L9 unknown text → null (so the AI fallback handles it)", faq.faqReply("เฮลโหล่ าาา") === null);

// every reply carries the quick-reply menu (4 items)
const sample = faq.faqReply("ราคา")[0];
check("L10 reply is type text", sample.type === "text");
check("L11 reply has quickReply with 4 menu items",
  sample.quickReply && Array.isArray(sample.quickReply.items) && sample.quickReply.items.length === 4);

// welcome + content
check("L12 welcomeMessages() returns 1 message", faq.welcomeMessages().length === 1);
check("L13 pricingText has all 4 tiers", /ทดลองใช้/.test(faq.pricingText()) && /Free/.test(faq.pricingText()) && /Solo/.test(faq.pricingText()) && /Enterprise/.test(faq.pricingText()));
check("L14 matched reply count never exceeds LINE's 5-message limit",
  ["ราคา","ทดลอง","enterprise","วิธีใช้","คุยกับทีม"].every(function (q) { return faq.faqReply(q).length <= 5; }));

// AI-fallback wiring: no-match → null; default + grounding prompt present
check("L15 defaultMessages() = 1 text with the 4-item menu",
  faq.defaultMessages().length === 1 && faq.defaultMessages()[0].type === "text" && faq.defaultMessages()[0].quickReply.items.length === 4);
check("L16 SYSTEM_PROMPT grounds promo pricing (490 + 1,990) + handoff + no-negotiate rule",
  /490/.test(faq.SYSTEM_PROMPT) && /1,990/.test(faq.SYSTEM_PROMPT) && /คุยกับทีม/.test(faq.SYSTEM_PROMPT) && /ห้ามต่อรอง/.test(faq.SYSTEM_PROMPT));
// the trial CTA MUST carry ?utm_campaign=trial — that flag is what grants the 30-day no-watermark
// trial server-side; a bare APP_URL would silently provision the watermarked Free tier instead.
check("L17 trial reply links carry the ?utm_campaign=trial flag (grants 30-day trial)",
  /utm_campaign=trial/.test(firstText("ทดลองใช้")) && /utm_campaign=trial/.test(firstText("ราคา")));
check("L18 SYSTEM_PROMPT hands AI the trial-flagged link, not a bare URL",
  /utm_campaign=trial/.test(faq.SYSTEM_PROMPT));

// 2026-06-07 (Help desk) — isHelpRequest gates the webhook's escalation push.
check("L19 isHelpRequest true for human/contact keywords",
  ["คุยกับทีม", "ติดต่อแอดมิน", "ขอความช่วยเหลือ", "help desk", "talk to admin", "support"].every(function (q) { return faq.isHelpRequest(q) === true; }));
check("L20 isHelpRequest false for ordinary FAQ / greetings",
  ["ราคาเท่าไหร่", "สวัสดีครับ", "วิธีใช้งาน", "ทดลองฟรี"].every(function (q) { return faq.isHelpRequest(q) === false; }));
check("L21 isHelpRequest robust to empty/null/undefined",
  faq.isHelpRequest("") === false && faq.isHelpRequest(null) === false && faq.isHelpRequest(undefined) === false);

console.log("\nLINE FAQ bot: " + pass + " passed, " + fail + " failed.");
process.exit(fail > 0 ? 1 : 0);
