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
