// LINE bot — pure FAQ/pricing routing (no Firebase/LINE deps → unit-testable).
// faqReply(text) -> array of LINE message objects. Edit PRICING / MESSAGES freely.
"use strict";

const APP_URL = "https://retail-inspection-app-9783d.web.app";
// Trial CTA link — the ?utm_campaign=trial flag is what makes cloudFn_selfProvision
// grant the 30-day, NO-watermark trial (index.html captures it → localStorage → self-provision).
// Without it the signup falls through to the watermarked Free tier. Use this for every
// "ทดลองฟรี" call-to-action so bot-driven signups actually land on the trial.
const TRIAL_URL = APP_URL + "?utm_campaign=trial";
const LINE_OA = "@037phvik";

// ── Editable content ──────────────────────────────────────────────
const PRICING = {
  free:       { name: "Free",        price: "฿0 ตลอดชีพ",   note: "PDF มีลายน้ำ" },
  trial:      { name: "ทดลองใช้",     price: "ฟรี 30 วัน",   note: "ไม่มีลายน้ำ · ฟีเจอร์ครบ" },
  solo:       { name: "Solo",        price: "฿490 / เดือน (จากปกติ ฿590)", note: "ไม่มีลายน้ำ · ฟีเจอร์ครบ" },
  enterprise: { name: "Enterprise",  price: "฿1,990 / เดือน (จากปกติ ฿2,990)", note: "หลายผู้ใช้ · ดูแลพิเศษ" },
};

// quick-reply menu shown under most replies
function menuQuickReply() {
  function item(label, text) {
    return { type: "action", action: { type: "message", label: label, text: text } };
  }
  return {
    items: [
      item("💰 ราคา", "ราคา"),
      item("🆓 ทดลองใช้ฟรี", "ทดลองใช้"),
      item("📋 วิธีใช้", "วิธีใช้"),
      item("💬 คุยกับทีม", "คุยกับทีม"),
    ],
  };
}
function text(t) { return { type: "text", text: t, quickReply: menuQuickReply() }; }

function welcomeMessages() {
  return [text(
    "สวัสดีค่ะ 🙏 เราคือ \"มะลิ\" ผู้ช่วยของ PiChang Inspect — ระบบตรวจรับมอบห้อง/ยูนิต\n\n" +
    "มีอะไรให้ช่วยพิมพ์ถามได้เลยนะคะ หรือเลือกเมนูด้านล่าง\n" +
    "• ราคา/แพ็กเกจ\n• ทดลองใช้ฟรี\n• วิธีใช้งาน\n• คุยกับทีมงาน"
  )];
}

function pricingText() {
  var p = PRICING;
  return (
    "💰 แพ็กเกจ PiChang Inspect\n\n" +
    "• " + p.trial.name + " — " + p.trial.price + "\n  " + p.trial.note + "\n\n" +
    "• " + p.free.name + " — " + p.free.price + "\n  " + p.free.note + "\n\n" +
    "• " + p.solo.name + " — " + p.solo.price + "\n  " + p.solo.note + "\n\n" +
    "• " + p.enterprise.name + " — " + p.enterprise.price + "\n  " + p.enterprise.note + " (คุยกับทีม)\n\n" +
    "เริ่มทดลองฟรี 30 วัน (ไม่มีลายน้ำ): " + TRIAL_URL
  );
}

// text -> messages. Pure + deterministic (keyword routing).
function faqReply(input) {
  var t = String(input == null ? "" : input).toLowerCase().trim();
  var has = function (re) { return re.test(t); };

  if (has(/ราคา|เท่าไห?ร่|กี่บาท|price|cost|แพ็?กเกจ|package|plan|แพลน/)) {
    return [text(pricingText())];
  }
  if (has(/enterprise|องค์กร|บริษัทใหญ่|หลายคน|หลายผู้ใช้|ทีม\b/)) {
    return [text(
      "🏢 Enterprise — " + PRICING.enterprise.price + "\n" +
      PRICING.enterprise.note + "\nรองรับหลายผู้ใช้/หลายโครงการ + ดูแลเฉพาะทาง\n\n" +
      "สนใจแพ็กเกจองค์กร พิมพ์ \"คุยกับทีม\" ได้เลยค่ะ ทีมงานจะติดต่อกลับ"
    )];
  }
  if (has(/ทดลอง|trial|ฟรี|free|ลองใช้/)) {
    return [text(
      "🆓 ทดลองใช้ฟรี 30 วัน — ไม่มีลายน้ำ ฟีเจอร์ครบ ไม่ต้องผูกบัตร\n\n" +
      "เริ่มเลย: " + TRIAL_URL + "\nสมัครด้วยอีเมล/Google แล้วใช้งานได้ทันที (เปิดสิทธิ์ทดลองอัตโนมัติ)"
    )];
  }
  if (has(/วิธี|ใช้ยัง?ไง|how|สอน|เริ่มยังไง|ขั้นตอน/)) {
    return [text(
      "📋 วิธีใช้ PiChang Inspect\n" +
      "1) เพิ่มห้อง/ยูนิต\n2) ตรวจตามเช็กลิสต์ (ผ่าน/ไม่ผ่าน + ถ่ายรูป)\n" +
      "3) ส่งผล → defect ขึ้นอัตโนมัติ\n4) เซ็นรับมอบ → ออก PDF + QR\n\n" +
      "ลองเลย (ทดลองฟรี 30 วัน): " + TRIAL_URL
    )];
  }
  if (has(/จ่าย|โอน|ชำระ|qr|พร้อมเพย์|promptpay|สลิป/)) {
    return [text(
      "💳 ชำระเงิน: แจ้งแพ็กเกจที่ต้องการ ทีมงานจะส่ง QR PromptPay (ระบุยอด) ให้\n" +
      "โอนแล้วส่งสลิปในแชตนี้ได้เลย — แอดมินจะเปิดสิทธิ์ให้ค่ะ\n\n" +
      "พิมพ์ \"คุยกับทีม\" เพื่อให้แอดมินส่ง QR ค่ะ"
    )];
  }
  if (has(/คุยกับทีม|แอดมิน|admin|ติดต่อ|เจ้าหน้าที่|human|คน\b|พนักงาน/)) {
    return [text(
      "💬 รับทราบค่ะ — ทีมงานจะตอบในแชตนี้เร็ว ๆ นี้ 🙏\n" +
      "พิมพ์รายละเอียด/คำถามทิ้งไว้ได้เลย เดี๋ยวแอดมินติดต่อกลับ"
    )];
  }
  // no keyword match → null. The webhook tries the AI fallback; if AI is
  // unavailable/errors it shows defaultMessages().
  return null;
}

// 2026-06-07 (Help desk) — pure predicate: does this message ask to reach a
// human? The webhook (line.js) uses it to ESCALATE — ping the platform owner(s)
// so they actually reply — IN ADDITION to the customer-facing "ทีมงานจะตอบ"
// message above (which alone is a dead-end). Mirrors the keyword in faqReply,
// plus explicit help-desk words.
var HELP_RE = /คุยกับทีม|แอดมิน|admin|ติดต่อ|เจ้าหน้าที่|human|คน\b|พนักงาน|help\s*desk|helpdesk|ช่วยเหลือ|support|ขอความช่วยเหลือ/;
function isHelpRequest(input) {
  return HELP_RE.test(String(input == null ? "" : input).toLowerCase().trim());
}

function defaultMessages() {
  return [text(
    "ขอบคุณที่ทักมาค่ะ 🙏 เลือกเมนูด้านล่าง หรือพิมพ์: ราคา / ทดลองใช้ / วิธีใช้ / คุยกับทีม"
  )];
}

// Grounding for the AI fallback — the model must answer ONLY from these facts.
const SYSTEM_PROMPT = [
  "คุณคือ \"มะลิ\" ผู้ช่วยตอบแชตของ PiChang Inspect — ระบบตรวจรับมอบห้อง/ยูนิตสำหรับช่าง/อสังหาฯ ในไทย.",
  "บุคลิก: เป็นผู้หญิง อบอุ่น เป็นกันเอง เป็นมิตร เหมือนรุ่นพี่ใจดีที่คอยช่วย. แทนตัวเองว่า \"เรา\" หรือ \"มะลิ\" และลงท้าย \"ค่ะ/นะคะ\" อย่างเป็นธรรมชาติ. ตอบกระชับ อ่านง่าย ไม่ทางการแข็ง ๆ. ใส่อิโมจิได้นิดหน่อยพอให้ดูอบอุ่น (อย่ารก). พยายามใช้คำพูดหลากหลาย ไม่ตอบซ้ำเดิมทุกครั้ง.",
  "ใช้เฉพาะข้อมูลด้านล่าง ห้ามแต่งข้อมูลเพิ่ม:",
  "- การใช้งาน: เพิ่มห้อง → ตรวจตามเช็กลิสต์ (ผ่าน/ไม่ผ่าน + ถ่ายรูป) → ส่งผล (defect ขึ้นอัตโนมัติ) → เซ็นรับมอบ → ออก PDF + QR.",
  "- แพ็กเกจ (ราคาโปรโมชั่นปัจจุบัน): ทดลองฟรี 30 วัน (ไม่มีลายน้ำ) · Free ฿0 ตลอดชีพ (มีลายน้ำ) · Solo ฿490/เดือน (จากปกติ ฿590) · Enterprise ฿1,990/เดือน (จากปกติ ฿2,990).",
  "- ราคาโปรโมชั่นนี้คือราคาปัจจุบันที่ตั้งไว้ บอกลูกค้าได้ตามนี้ตรง ๆ (ไม่ใช่การต่อรองส่วนลดเพิ่มเอง).",
  "- ลิงก์เริ่มใช้งาน (ทดลองฟรี 30 วัน ไม่มีลายน้ำ เปิดสิทธิ์อัตโนมัติ): " + TRIAL_URL,
  "- เวลาชวนให้ทดลอง/สมัคร ให้ใช้ลิงก์นี้เสมอ (ห้ามตัด ?utm_campaign=trial ออก — มันคือตัวเปิดสิทธิ์ทดลอง).",
  "ตัวอย่างน้ำเสียง — ถาม: \"ใช้ยากไหม\" → ตอบ: \"ไม่ยากเลยค่ะ 🙂 แค่เพิ่มห้อง เดินตรวจตามเช็กลิสต์ ถ่ายรูปจุดที่ไม่ผ่าน เสร็จแล้วเซ็นรับมอบ เราออก PDF ให้อัตโนมัติเลยค่ะ ลองเล่นฟรีได้เลยที่ " + TRIAL_URL + "\".",
  "กฎเด็ดขาด (สำคัญกว่าบุคลิกเสมอ): ห้ามต่อรอง/สัญญา/ลดราคา ห้ามยืนยันสิทธิ์หรือรับชำระเงินเอง. เรื่องจ่ายเงิน/สมัคร/ปัญหาเฉพาะราย ให้ชวนพิมพ์ \"คุยกับทีม\" เพื่อให้แอดมินช่วย. ถ้าไม่รู้หรือไม่แน่ใจ ให้บอกตรง ๆ อย่างเป็นมิตร แล้วชวน \"คุยกับทีม\".",
].join("\n");

module.exports = { faqReply, isHelpRequest, defaultMessages, welcomeMessages, pricingText, PRICING, APP_URL, TRIAL_URL, LINE_OA, menuQuickReply, SYSTEM_PROMPT };
