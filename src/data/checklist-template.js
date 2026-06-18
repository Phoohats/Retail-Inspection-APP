// ============================================================
//  Checklist Template — มาตรฐานการตรวจรับมอบห้อง
//  แก้ไขเพิ่ม/ลด items ได้ตามโครงการ
// ============================================================

const CHECKLIST_TEMPLATE = [
  {
    id: 'structure',
    name: 'โครงสร้าง / พื้น',
    icon: '🏗️',
    items: [
      { id: 's01', name: 'พื้นคอนกรีต — ไม่มีรอยแตก / ยุบตัว' },
      { id: 's02', name: 'พื้นกระเบื้อง — ไม่หลวม / ไม่แตก / ไม่กระดก' },
      { id: 's03', name: 'ผิวพื้น — เรียบสม่ำเสมอ ไม่มีรอยนูน / บิ่น' },
      { id: 's04', name: 'รอยต่อกระเบื้อง — ยาแนวสมบูรณ์ สีตรง' },
      { id: 's05', name: 'รอยต่อพื้น-ผนัง — ยาแนวเรียบสม่ำเสมอ ไม่มีรอยแตก ไม่มีความชื้น' },
      { id: 's06', name: 'พื้นไม่มีโพรง — เคาะฟังไม่กลวง ไม่มีเสียงดัง/ยุบเวลาเหยียบ' },
      { id: 's07', name: 'พื้นไม้ / ลามิเนต / บัวเชิงผนัง (ถ้ามี) — ไม่ยุบตัว รอยต่อสนิท ไม่มีฝุ่นขึ้น' },
    ]
  },
  {
    id: 'walls',
    name: 'ผนัง / เพดาน',
    icon: '🧱',
    items: [
      { id: 'w01', name: 'ผนังฉาบปูน — เรียบ ไม่มีรอยแตก / พอง' },
      { id: 'w02', name: 'สีผนัง — สม่ำเสมอ ไม่มีคราบ / รอยด่าง / หลุดล่อน' },
      { id: 'w03', name: 'เพดาน — ไม่มีรอยแตก / รอยรั่ว / คราบน้ำ' },
      { id: 'w04', name: 'รอยต่อผนัง-เพดาน — เก็บงานเรียบร้อย ไม่มีรอยปริ' },
      { id: 'w05', name: 'กระเบื้องผนัง (ถ้ามี) — ไม่หลวม / ไม่แตก ยาแนวสมบูรณ์' },
      { id: 'w06', name: 'ฝ้าเพดาน — ไม่แอ่นตัว / ไม่ร่อน เก็บงานช่องไฟฝ้าเรียบร้อย' },
    ]
  },
  {
    id: 'doors',
    name: 'ประตู / หน้าต่าง',
    icon: '🚪',
    items: [
      { id: 'd01', name: 'ประตูทางเข้า — เปิด-ปิดสะดวก กุญแจ+ลูกบิดใช้งานได้' },
      { id: 'd02', name: 'ประตูห้องนอน — เปิด-ปิดสะดวก ไม่มีเสียงดัง' },
      { id: 'd03', name: 'ประตูห้องน้ำ — เปิด-ปิดสะดวก กลอนใช้งานได้' },
      { id: 'd04', name: 'บานประตู — ไม่มีรอยขีดข่วน / บิ่น / สีลอก' },
      { id: 'd05', name: 'หน้าต่าง — เปิด-ปิดได้ แน่นหนา กระจกไม่มีรอยแตก' },
      { id: 'd06', name: 'มุ้งลวด (ถ้ามี) — ครบ ไม่ขาด ติดตั้งตรง' },
      { id: 'd07', name: 'ซีลยาแนวรอบประตู/หน้าต่าง — สมบูรณ์ ไม่หลุด ไม่ดำ' },
      { id: 'd08', name: 'ระยะบาน-วงกบ ≤3มม. / ใต้บาน ≤5มม. — บานปิดสนิท ไม่ขบ/บิด งานอลูมิเนียม-ซิลิโคนเรียบร้อย' },
    ]
  },
  {
    id: 'electrical',
    name: 'ระบบไฟฟ้า',
    icon: '⚡',
    items: [
      { id: 'e01', name: 'ตู้ MDB/MCB — ครบ ป้ายระบุ Circuit ชัดเจน ทุก Breaker ทำงาน' },
      { id: 'e02', name: 'เต้ารับไฟฟ้า — ทุกจุดใช้งานได้ ไม่โยก ฝาครอบครบ' },
      { id: 'e03', name: 'สวิตช์ไฟ — ทุกจุดใช้งานได้ ไม่โยก ฝาครอบครบ' },
      { id: 'e04', name: 'ดาวน์ไลต์/หลอดไฟ — ครบทุกดวง ไม่มีดวงเสีย' },
      { id: 'e05', name: 'ไฟฉุกเฉิน + ป้าย EXIT (ถ้ามี) — ใช้งานได้' },
      { id: 'e06', name: 'สายดิน — ติดตั้งและทดสอบแล้ว' },
      { id: 'e07', name: 'มิเตอร์ไฟฟ้า — บันทึกค่าเริ่มต้น (หน่วย kWh)' },
      { id: 'e08', name: 'ตู้ CB/DB ที่ผู้เช่าติดตั้งเอง (ถ้ามี) — ได้มาตรฐาน เบรกเกอร์ทำงานปกติ มีสายดินทุกจุด' },
      { id: 'e09', name: 'เบรกเกอร์กันไฟดูด (RCD/ELCB) — ทดสอบตัดไฟเมื่อไฟรั่ว; บล็อกเครื่องทำน้ำอุ่น (ถ้ามี)' },
    ]
  },
  {
    id: 'plumbing',
    name: 'ระบบประปา / สุขาภิบาล',
    icon: '🚿',
    items: [
      { id: 'p01', name: 'ก๊อกน้ำอ่างล้างหน้า — ไม่รั่ว แรงดันปกติ ระบายน้ำดี' },
      { id: 'p02', name: 'ชักโครก — ชักน้ำได้ปกติ ไม่รั่ว ฝานั่งครบ' },
      { id: 'p03', name: 'ฝักบัว — น้ำไหลปกติ ไม่รั่ว ทดสอบ Hot/Cold' },
      { id: 'p04', name: 'อ่างอาบน้ำ (ถ้ามี) — ไม่มีรอยแตก ปลั๊กใช้งานได้ ระบายน้ำดี' },
      { id: 'p05', name: 'ท่อน้ำทิ้ง — ไม่อุดตัน ไม่มีกลิ่น ฝาปิดท่อครบ' },
      { id: 'p06', name: 'ก๊อกน้ำครัว — ไม่รั่ว แรงดันปกติ' },
      { id: 'p07', name: 'มิเตอร์น้ำ — บันทึกค่าเริ่มต้น (ลบ.ม.)' },
      { id: 'p08', name: 'ตะแกรง / Floor Drain ในพื้นที่ — ระบายน้ำเร็ว ไม่มีกลิ่น ฝา/ตะแกรงครบ' },
    ]
  },
  {
    id: 'ac',
    name: 'แอร์ / ระบายอากาศ',
    icon: '❄️',
    items: [
      { id: 'a01', name: 'แอร์ห้องนั่งเล่น — ทำความเย็นได้ รีโมทครบ ระบายน้ำทิ้งปกติ' },
      { id: 'a02', name: 'แอร์ห้องนอน — ทำความเย็นได้ รีโมทครบ ระบายน้ำทิ้งปกติ' },
      { id: 'a03', name: 'พัดลมระบายอากาศ (ห้องน้ำ) — ทำงานได้ ไม่มีเสียงดัง' },
      { id: 'a04', name: 'ท่อน้ำทิ้งแอร์ — ไม่อุดตัน น้ำไม่ย้อน' },
    ]
  },
  {
    id: 'kitchen',
    name: 'ครัว / อุปกรณ์',
    icon: '🍳',
    items: [
      { id: 'k01', name: 'ตู้ครัว — บานพับ กลอน ลิ้นชัก ใช้งานได้ปกติ' },
      { id: 'k02', name: 'เคาน์เตอร์ครัว — ไม่มีรอยแตก / บิ่น พื้นผิวสม่ำเสมอ' },
      { id: 'k03', name: 'อ่างล้างจาน — ไม่รั่ว ก๊อกทำงานได้ ระบายน้ำดี' },
      { id: 'k04', name: 'เตาแก๊ส / เตาไฟฟ้า (ถ้ามี) — ใช้งานได้ทุกหัว' },
      { id: 'k05', name: 'เครื่องดูดควัน (ถ้ามี) — ทำงานได้ ไม่มีเสียงผิดปกติ ไส้กรองครบ' },
      { id: 'k06', name: 'บ่อดักไขมัน (Grease Trap) (ถ้ามี F&B) — ไม่อุดตัน ไม่มีกลิ่น ฝาปิดครบ' },
    ]
  },
  {
    id: 'bathroom',
    name: 'ห้องน้ำ',
    icon: '🛁',
    items: [
      { id: 'b01', name: 'กระเบื้องผนัง+พื้นห้องน้ำ — ไม่แตก ไม่หลวม ยาแนวสมบูรณ์' },
      { id: 'b02', name: 'กระจกเงา — ไม่มีรอยแตก ติดตั้งมั่นคง' },
      { id: 'b03', name: 'ราวจับ (ถ้ามี) — ติดตั้งมั่นคง รับน้ำหนักได้' },
      { id: 'b04', name: 'ที่วางของ / ชั้นวาง — ติดตั้งตรง มั่นคง' },
      { id: 'b05', name: 'ฝ้าเพดานห้องน้ำ — ไม่มีรอยรั่ว คราบน้ำ หรือเชื้อรา' },
    ]
  },
  {
    id: 'furniture',
    name: 'เฟอร์นิเจอร์ Built-in',
    icon: '🪑',
    items: [
      { id: 'f01', name: 'ตู้เสื้อผ้า Built-in — บานพับ ลิ้นชัก บานเลื่อน ใช้งานได้' },
      { id: 'f02', name: 'โต๊ะ Built-in (ถ้ามี) — มั่นคง ไม่โยก พื้นผิวสมบูรณ์' },
      { id: 'f03', name: 'หัวเตียง Built-in (ถ้ามี) — ติดตั้งมั่นคง สมบูรณ์' },
      { id: 'f04', name: 'ชั้นวาง Built-in — ติดตั้งตรง รับน้ำหนักได้' },
    ]
  },
  {
    id: 'fire_safety',
    name: 'Smoke Detector & Sprinkler',
    icon: '🔥',
    items: [
      { id: 'fs01', name: 'Smoke Detector — ติดตั้งครบตามแบบ ทดสอบแล้วดังสัญญาณ' },
      { id: 'fs02', name: 'Sprinkler Head — ติดตั้งครบ ไม่มีรอยเสียหาย ไม่มีสิ่งกีดขวาง' },
      { id: 'fs03', name: 'Fire Alarm Panel — ระบบทำงานปกติ ไม่มี Fault' },
      { id: 'fs04', name: 'Emergency Light + Exit Sign — ติดตั้งครบ ทำงานได้เมื่อไฟดับ' },
      { id: 'fs05', name: 'ถังดับเพลิง — ครบตามจุด ยังอยู่ในอายุการใช้งาน (ตรวจสอบวันหมดอายุ)' },
      { id: 'fs06', name: 'Fire Hose Cabinet — ครบ ประตูเปิดได้ สายไม่รั่ว' },
    ]
  },
  {
    id: 'extras',
    name: 'อุปกรณ์ / งานระบบอื่นๆ',
    icon: '🔧',
    items: [
      { id: 'x01', name: 'กริ่งประตู / โทรศัพท์ภายใน — ใช้งานได้' },
      { id: 'x02', name: 'Outlet TV / Internet / โทรศัพท์ — ครบตามแบบ' },
      { id: 'x03', name: 'ราวตากผ้า (ถ้ามี) — ติดตั้งมั่นคง แข็งแรง' },
      { id: 'x04', name: 'ที่จอดรถ / หมายเลขที่จอด — ตรงตามสัญญา ไม่มีสิ่งกีดขวาง' },
      { id: 'x05', name: 'กุญแจห้อง + กุญแจไปรษณีย์ + บัตร Access — ครบตามจำนวน' },
      { id: 'x06', name: 'คู่มือเครื่องใช้ไฟฟ้า + ใบรับประกัน — ได้รับครบ' },
    ]
  },
  // ── งานภายนอกอาคาร (จากแบบฟอร์ม Anvinest After-Handover §A) — มักเป็นส่วนของ
  //    นิติ/Bare Shell สำหรับร้านในโครงการ; ใส่ไว้ให้ผู้ตรวจกด N/A อย่างชัดเจน ──
  {
    id: 'exterior',
    name: 'งานภายนอกอาคาร',
    icon: '🏢',
    items: [
      { id: 'ext01', name: 'หลังคา / ดาดฟ้า — ไม่แตกร้าว ไม่มีช่องแสงลอด ไม่มีการรั่วซึม' },
      { id: 'ext02', name: 'รางน้ำฝน / ท่อน้ำลงดิน — ติดตั้งแน่นหนา ไม่อุดตัน ระบายน้ำได้ดี' },
      { id: 'ext03', name: 'ผนังภายนอก — ไม่แตกร้าว ไม่มีรอยชื้น พื้นผิวเรียบสม่ำเสมอ' },
      { id: 'ext04', name: 'ทางเดิน / พื้นรอบอาคาร — ไม่แตกร้าว ไม่มีน้ำขัง สะอาด' },
      { id: 'ext05', name: 'พื้นที่สวน / ภูมิทัศน์ (ถ้ามี) — สภาพดี ไม่มีวัชพืชรุกราน' },
      { id: 'ext06', name: 'บ่อบำบัดน้ำเสีย / ถังเกรอะ (ถ้ามี) — ไม่มีกลิ่น ไม่เอ่อล้น ฝาปิดครบถ้วน' },
      { id: 'ext07', name: 'ท่อ / รางระบายน้ำรอบอาคาร — ไม่อุดตัน ระบายน้ำปกติ ไม่มีน้ำขัง' },
      { id: 'ext08', name: 'ฝ้าชายคา / เชิงชาย / ปิดลอนกันนก — เก็บงานเรียบร้อย ไม่มีช่องนก-แมลงเข้า' },
      { id: 'ext09', name: 'ฉนวนกันความร้อนใต้หลังคา (ถ้ามี) — ปูเต็มพื้นที่ ไม่ฉีกขาด' },
      { id: 'ext10', name: 'รั้ว / ประตูรั้ว (ถ้ามี) — ไม่มีสนิม สีไม่เลอะ เปิด-ปิดได้สะดวก' },
      { id: 'ext11', name: 'งานดิน / ทางเดินรอบอาคาร-รอบห้อง — ได้ระดับ ไม่ทรุดเป็นหลุม ไม่มีน้ำขัง' },
    ]
  },
  // ── หน้าร้าน (retail-specific — เพิ่มจากแหล่งอื่น เพราะ unit เป็นร้านค้า) ──
  {
    id: 'storefront',
    name: 'หน้าร้าน / Shopfront',
    icon: '🏬',
    items: [
      { id: 'sf01', name: 'ประตูม้วน / บานเลื่อนหน้าร้าน — เปิด-ปิดราบรื่น ล็อกได้ ไม่มีเสียงดัง' },
      { id: 'sf02', name: 'กระจกหน้าร้าน / Showcase — ไม่มีรอยแตก / บิ่น ซีลยาแนวสมบูรณ์' },
      { id: 'sf03', name: 'จุดติดตั้งป้ายร้าน (Signage) — โครง / จุดยึด / จุดต่อไฟพร้อมตามแบบ' },
      { id: 'sf04', name: 'ฝ้า / กันสาดหน้าร้าน — ติดตั้งเรียบร้อย ไม่มีรอยรั่ว / คราบน้ำ' },
    ]
  },
  // ── ระเบียง (จากแบบฟอร์ม §B4) ──
  {
    id: 'balcony',
    name: 'ระเบียง / ราวกันตก',
    icon: '🌇',
    items: [
      { id: 'bc01', name: 'ระเบียง + ราวกันตก — มั่นคงแข็งแรง ไม่มีสนิม ความสูงได้มาตรฐาน' },
      { id: 'bc02', name: 'พื้นระเบียง — ลาดเอียงถูกต้อง ระบายน้ำได้ดี ไม่มีรอยแตก' },
      { id: 'bc03', name: 'ทดสอบขังน้ำระเบียง — กันซึมพื้นไม่รั่ว ท่อ Floor Drain ไม่เยื้องศูนย์ ไม่มีน้ำขังเป็นแอ่ง' },
    ]
  },
  // ── บันได (จากแบบฟอร์ม §B8) ──
  {
    id: 'stairs',
    name: 'บันได',
    icon: '🪜',
    items: [
      { id: 'st01', name: 'ขั้นบันได — มั่นคงแข็งแรง ไม่มีรอยแตกร้าว พื้นผิวกันลื่นสมบูรณ์' },
      { id: 'st02', name: 'ราวบันได — มั่นคง ไม่โยกคลอน สูงได้มาตรฐาน ไม่มีสนิม' },
    ]
  }
];

// Status options
const ITEM_STATUSES = [
  { value: 'pending', label: 'รอตรวจ',       color: '#94a3b8', bg: '#f1f5f9' },
  { value: 'pass',    label: 'ผ่าน ✓',        color: '#16a34a', bg: '#dcfce7' },
  { value: 'fail',    label: 'ไม่ผ่าน ✗',    color: '#dc2626', bg: '#fee2e2' },
  { value: 'na',      label: 'N/A',           color: '#64748b', bg: '#f8fafc' },
];

// Derive overall inspection status from items
function calcOverallStatus(items) {
  if (!items || !items.length) return 'pending';
  const hasFail    = items.some(i => (i.result || i.status) === 'fail');
  const allDone    = items.every(i => (i.result || i.status) !== 'pending');
  if (!allDone)    return 'pending';
  if (hasFail)     return 'fail';
  return 'pass';
}

function calcOverallResult(items) {
  if (!items || !items.length) return 'pending';
  const normalized = items.map(i => ({ ...i, result: i.result || i.status || 'pending' }));
  if (normalized.some(i => i.result === 'pending')) return 'pending';
  const fails = normalized.filter(i => i.result === 'fail');
  if (fails.some(i => i.severity === 'critical' || i.severity === 'major')) return 'fail';
  if (fails.length) return 'conditional_pass';
  return 'pass';
}

// Initialize items array from template (first time)
function initItemsFromTemplate() {
  return CHECKLIST_TEMPLATE.flatMap(cat =>
    cat.items.map(item => ({
      id:       item.id,
      category: cat.id,
      name:     item.name,
      result:   'pending',
      status:   'pending',
      severity: null,
      note:     '',
      linkedDefectId: null,
      lockedFromPreviousRound: false,
      photos:   []
    }))
  );
}


// ─────────────────────────────────────────────────────────────
// Category icons (2026-06-17) — brand inline-SVG icon set (style 3:
// white glyph on a per-category tinted tile). Replaces emoji. Rendered
// via categoryIconTile() in the tab strip + section headers (HTML only —
// the <select><option> custom-item dropdown stays text, SVG cannot render there).
const CATEGORY_ICONS = {
  structure: { color: '#5B8C7B', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M12 4v16M4 12h16"/> </g> </svg>' },
  walls: { color: '#B07B52', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="4" y="5" width="7" height="4.5" rx="1"/><rect x="13" y="5" width="7" height="4.5" rx="1"/> <rect x="6.5" y="9.75" width="11" height="4.5" rx="1"/> <rect x="4" y="14.5" width="7" height="4.5" rx="1"/><rect x="13" y="14.5" width="7" height="4.5" rx="1"/> </g> </svg>' },
  doors: { color: '#7E8AA3', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="6" y="3.5" width="12" height="17" rx="1.5"/><rect x="8.5" y="6.5" width="7" height="11" rx="0.8"/> </g> <circle cx="14.2" cy="12" r="1.05" fill="#fff"/> </svg>' },
  electrical: { color: '#C9A24B', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="4.5" y="4.5" width="15" height="15" rx="3"/><path d="M13 7.5l-4 5h2.6l-1 4 4-5h-2.6z"/> </g> </svg>' },
  plumbing: { color: '#4E93A8', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M5 7h7v3H9v2"/><path d="M12 7h4.5a2.5 2.5 0 0 1 2.5 2.5V10"/> </g> <path d="M12 14.5c-1.1 1.3-1.7 2.3-1.7 3.1a1.7 1.7 0 0 0 3.4 0c0-.8-.6-1.8-1.7-3.1z" fill="#fff"/> </svg>' },
  ac: { color: '#5FA0B8', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="3.5" y="6" width="17" height="6.5" rx="2"/> <path d="M7 16.5q1-1.5 2-0M11 17q1-1.5 2 0M15 16.5q1-1.5 2 0"/> </g> </svg>' },
  kitchen: { color: '#C77B59', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="1.4"/> </g> </svg>' },
  bathroom: { color: '#6FA8B5', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M4 11.5h16v2.5a3.5 3.5 0 0 1-3.5 3.5h-9A3.5 3.5 0 0 1 4 14z"/> <path d="M6.5 17.5l-1 2M17.5 17.5l1 2"/> <path d="M7 11.5V7a1.8 1.8 0 0 1 1.8-1.8h.4"/><path d="M7 8.2h3"/> </g> </svg>' },
  furniture: { color: '#A0794F', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M12 3.5v17"/> </g> <circle cx="10.3" cy="12" r="0.95" fill="#fff"/><circle cx="13.7" cy="12" r="0.95" fill="#fff"/> </svg>' },
  exterior: { color: '#9AA39E', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M4 11l8-5.5 8 5.5"/><path d="M6 10v9h12v-9"/><rect x="10" y="13" width="4" height="4" rx="0.6"/> </g> </svg>' },
  storefront: { color: '#3F8C84', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M4 8.5l1.5-3h13L20 8.5z"/><path d="M5 8.5v10h14v-10"/> <path d="M5 11.5h14M9 11.5v7M13 11.5v7M17 11.5v7"/> </g> </svg>' },
  balcony: { color: '#8A9DA6', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M4 7.5h16"/><path d="M4 19h16"/><path d="M7 7.5V19M12 7.5V19M17 7.5V19"/> </g> </svg>' },
  stairs: { color: '#9AA39E', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M4 19h4v-4h4v-4h4v-4h4"/> </g> </svg>' },
  fire_safety: { color: '#C0533B', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/> </g> <circle cx="12" cy="12" r="1.3" fill="#fff"/> </svg>' },
  extras: { color: '#8A8F94', svg: '<svg width="22" height="22" viewBox="0 0 24 24"> <g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"> <path d="M16.5 5.5a3.5 3.5 0 0 0-4.6 4.3L5.6 16a1.6 1.6 0 0 0 2.3 2.3l6.2-6.2a3.5 3.5 0 0 0 4.3-4.6l-2 2-2.1-.6-.6-2.1z"/> </g> </svg>' },
  __custom__: { color: '#176A61', svg: '<svg width="22" height="22" viewBox="0 0 24 24"><g fill="none" stroke="#fff" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6v12M6 12h12"/></g></svg>' },
};
function categoryIconTile(catId) {
  var ic = CATEGORY_ICONS[catId];
  if (!ic) return '';
  return '<span class="cat-tile" style="background:' + ic.color + '">' + ic.svg + '</span>';
}
