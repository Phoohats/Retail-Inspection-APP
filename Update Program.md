---
name: update-program
description: >
  Universal modular development workflow สำหรับพัฒนาและอัปเดตโปรแกรมทุกประเภท
  (HTML, Python, React, Node.js ฯลฯ) โดยสร้าง Module ย่อยก่อนโดยไม่แตะ Main
  Pipeline จากนั้นทดสอบผ่าน TL1 → TL2 → TL3 แล้ว Bundle กลับ Main
  พร้อม Version Control และ Rollback Plan ทุกครั้ง
  Trigger: เพิ่มฟีเจอร์, แก้บัค, อัปเดตโปรแกรม, พัฒนาโปรแกรม,
  add feature, fix bug, update program, new module, สร้าง module,
  แก้ module, build feature, เพิ่มความสามารถ, ปรับปรุงโปรแกรม,
  develop, refactor, patch, improve, ต่อยอดโปรแกรม
  ห้ามแตะ Main Pipeline จนกว่าจะผ่าน TL3 และมี Backup แล้วเท่านั้น
---

# Universal Modular Development Workflow
### TL1 → TL2 → TL3 → Merge Strategy

> **กฎเหล็ก 3 ข้อ:**
> 1. **Backup ก่อนเสมอ** — ทุกครั้ง ไม่มีข้อยกเว้น
> 2. **อย่าแตะ Main จนกว่า TL3 จะผ่าน** — ทำงานใน Module ย่อยเท่านั้น
> 3. **เก็บ Backup ไว้อย่างน้อย 3 Version** — เผื่อ Rollback หลายขั้น

---

## ระดับการทดสอบ (Test Layers)

```
TL1  ─────────────────────────────────────────────────────────
     Unit / Isolated Test
     ▸ ทดสอบ Module ย่อยแบบแยกตัว ไม่ต่อกับ Main Program
     ▸ ใช้ Mock Data หรือ Minimal Context
     ▸ เป้าหมาย: Logic ถูกต้อง, ไม่มี Error

TL2  ─────────────────────────────────────────────────────────
     Integration Test
     ▸ เชื่อม Module กับ Data จริง และ State ของระบบจริง
     ▸ ทดสอบ Interaction กับ Module อื่นที่มีอยู่แล้ว
     ▸ เป้าหมาย: ทำงานร่วมกับระบบเดิมได้

TL3  ─────────────────────────────────────────────────────────
     Pre-merge System Test (Full Regression)
     ▸ ทดสอบทุกฟีเจอร์เดิม + ฟีเจอร์ใหม่ในสภาพแวดล้อม Production
     ▸ ต้องผ่าน Regression Test ทั้งหมดก่อน Merge
     ▸ เป้าหมาย: ไม่มีอะไรพังจากการเพิ่ม Feature ใหม่
```

---

## Phase 0 — Orient & Plan (ทุก Session)

### 0.1 ทำความเข้าใจโปรแกรมก่อน
```bash
# อ่านไฟล์หลักของโปรแกรม
# อ่าน README, CHANGELOG, หรือ doc ที่มีอยู่
# ดูโครงสร้างโฟลเดอร์
ls -la
```

ตรวจสอบให้ครบก่อนเขียน Code:
- **Version ปัจจุบัน** คืออะไร
- **Entry Point** ของโปรแกรมอยู่ที่ไหน
- **ส่วนไหน** ที่ Feature ใหม่จะไปแตะ
- **Dependencies** ที่เกี่ยวข้อง
- **Known Issues** หรือ Constraint ที่มีอยู่

### 0.2 สรุปแผนให้ User เห็นก่อนทำ
```
┌─────────────────────────────────────────────────┐
│  📋 แผนการพัฒนา: [ชื่อ Feature / Bug Fix]       │
├─────────────────────────────────────────────────┤
│  ✦ สิ่งที่จะเพิ่ม/แก้  : [อธิบายสั้น ๆ]        │
│  ✦ ไฟล์ที่จะแตะ        : [ระบุชื่อไฟล์/Module] │
│  ✦ ไฟล์ที่จะไม่แตะ    : [Main จนกว่า TL3 ผ่าน] │
│  ✦ ความเสี่ยง          : Low / Medium / High    │
│  ✦ เวลาโดยประมาณ       : [X นาที / ชั่วโมง]    │
│  ✦ Rollback Plan       : เปิด versions/xxx      │
└─────────────────────────────────────────────────┘
```
รอการยืนยันจาก User ก่อนเริ่ม Phase 1

---

## Phase 1 — Backup (บังคับ ห้ามข้าม)

### Pattern สำหรับ Single-file (HTML, Python, JS ฯลฯ)
```bash
# สร้างโฟลเดอร์ versions/ ถ้ายังไม่มี
mkdir -p versions/

# Backup พร้อม timestamp และ label
cp <main-file>.<ext> "versions/<program-name>_$(date +%Y%m%d_%H%M)_before_<feature>.<ext>"

# ยืนยัน Backup มีจริง
ls -lh versions/
echo "Backup confirmed."
```

### Pattern สำหรับ Multi-file Project
```bash
mkdir -p versions/
zip -r "versions/<project>_$(date +%Y%m%d_%H%M)_before_<feature>.zip" src/ \
  --exclude "*/node_modules/*" --exclude "*/__pycache__/*"
ls -lh versions/
```

### ตัวอย่างการตั้งชื่อ Backup
```
versions/retail_dashboard_20260115_1430_before_overdue_report.html
versions/myapp_20260220_0900_before_auth_module.zip
versions/tool_v2_20260301_before_bugfix_login.py
```

> ⛔ ถ้า Backup ไม่สำเร็จ → **หยุดทันที** แจ้ง User และแก้ปัญหา Backup ก่อน

---

## Phase 2 — Build Module (TL1: Isolated)

**สร้างไฟล์แยกต่างหาก อย่าแตะ Main Program**

### สร้าง TL1 Module
```bash
# Single-file program
cp <main-file>.<ext> "modules/TL1_<feature_name>.<ext>"

# Multi-file project
cp -r src/ "modules/TL1_<feature_name>/"
```

### หลักการพัฒนาใน TL1
- เขียน Code ของ Feature ใหม่ทั้งหมดใน TL1 ไฟล์เท่านั้น
- ใช้ Mock Data หรือ Hardcode ค่าชั่วคราวได้
- Focus ที่ **Logic ถูกต้อง** ก่อน ยังไม่ต้องสวยงาม
- Comment ทุก Block ที่เพิ่มว่า `// [NEW: feature_name]`

### TL1 Checklist ✓
```
[ ] รัน/เปิดไฟล์ TL1 ได้โดยไม่ Error
[ ] ไม่มี Syntax Error หรือ Runtime Error
[ ] Logic หลักของ Feature ทำงานถูกต้อง
[ ] ทดสอบ Happy Path ผ่าน
[ ] ทดสอบ Edge Case: ข้อมูลว่าง/null/0 ไม่ Crash
[ ] ไม่มี Infinite Loop หรือ Memory Leak
[ ] Code อ่านเข้าใจได้ มี Comment ที่จำเป็น
```

---

## Phase 3 — Integration Test (TL2)

เชื่อม Module กับ Context จริงของโปรแกรม

### สร้าง TL2 จาก TL1
```bash
cp "modules/TL1_<feature_name>.<ext>" "modules/TL2_<feature_name>.<ext>"
```

### สิ่งที่ต้องทำใน TL2
- แทน Mock Data ด้วยข้อมูลจริงหรือ Data Source จริง
- เชื่อม State Management / Global Variables จริง
- เชื่อม Event Handlers, Callbacks, APIs จริง
- ทดสอบว่า Feature ใหม่ไม่ทำลาย Feature เดิม

### TL2 Checklist ✓
```
[ ] Feature ทำงานกับข้อมูลจริง (ไม่ใช่ Mock)
[ ] State/Data ที่ Feature ใหม่ใช้ไม่ Conflict กับของเดิม
[ ] Function/Method ใหม่ไม่ชนชื่อกับของเดิม
[ ] Import/Dependencies ถูกต้อง ไม่ขาดตก
[ ] Feature ใหม่ทำงานร่วมกับ Module อื่นได้
[ ] Performance ไม่แย่ลงอย่างเห็นได้ชัด
[ ] [เพิ่ม Integration Test เฉพาะของโปรแกรมนี้ที่นี่]
```

---

## Phase 4 — Full System Test (TL3: Pre-merge)

ทดสอบในสภาพแวดล้อมเหมือน Production จริงทุกอย่าง

### สร้าง TL3 จาก TL2
```bash
cp "modules/TL2_<feature_name>.<ext>" "modules/TL3_<feature_name>.<ext>"
```

### Regression Test Template
```
=== REGRESSION TEST: [Program Name] v[X.X] ===

Core Functions:
[ ] [ฟีเจอร์เดิม 1] ยังทำงานได้
[ ] [ฟีเจอร์เดิม 2] ยังทำงานได้
[ ] [ฟีเจอร์เดิม 3] ยังทำงานได้
... (ระบุทุกฟีเจอร์ที่มีอยู่แล้ว)

Data Integrity:
[ ] ข้อมูลแสดงถูกต้อง ไม่หาย ไม่เพี้ยน
[ ] Save/Load ข้อมูลทำงานปกติ

UI/UX (ถ้ามี):
[ ] Layout ไม่แตก
[ ] Responsive / Mobile ยังดูได้
[ ] ไม่มี Visual Regression

New Feature Test:
[ ] [Test Case 1 ของ Feature ใหม่]
[ ] [Test Case 2 ของ Feature ใหม่]
[ ] Edge Case: [ระบุ]
[ ] Error Handling: [ระบุ]
```

### TL3 Checklist ✓ (ต้องผ่านทุกข้อ)
```
[ ] Regression Test ผ่านทั้งหมด — ของเดิมไม่มีอะไรพัง
[ ] Feature Test ผ่านทุก Test Case
[ ] ไม่มี Console Error / Warning ที่ผิดปกติ
[ ] Performance ยอมรับได้
[ ] ไม่มี Breaking Change ที่ไม่ได้แจ้ง User
[ ] Code สะอาด ลบ Debug/Test Code ออกแล้ว
[ ] Comment อธิบายส่วนที่ซับซ้อน
```

> ❌ ถ้าไม่ผ่าน TL3 → **ห้าม Merge** ไปแก้ TL2 หรือ TL1 แล้วเริ่ม TL3 ใหม่

---

## Phase 5 — Merge กลับ Main Pipeline

เมื่อ **TL3 ผ่านทุกข้อ** จึงทำ Phase นี้ได้

```bash
# Single-file
cp "modules/TL3_<feature_name>.<ext>" "<main-file>.<ext>"

# Multi-file
rsync -av --exclude "node_modules/" --exclude "__pycache__/" \
  "modules/TL3_<feature_name>/" "src/"
```

### Final Verification หลัง Merge
```
[ ] Main Program เปิด/รันได้ปกติ
[ ] Regression Test ผ่านทั้งหมด
[ ] Feature ใหม่ทำงานใน Main ได้
[ ] ไม่มี Error
[ ] แจ้ง User ว่า Merge สำเร็จ
```

### Update Changelog
```
CHANGELOG
══════════════════════════════════════
v1.0 | YYYY-MM-DD | Initial Release
       - [Feature รายการ]

v1.1 | YYYY-MM-DD | [Feature Name]
       + เพิ่ม: [อธิบาย]
       * แก้ไข: [อธิบาย]
       - ลบ: [อธิบาย]
       Tested: TL1 ✓  TL2 ✓  TL3 ✓
══════════════════════════════════════
```

---

## Phase 6 — Cleanup & Housekeeping

```bash
# ตรวจสอบจำนวน Backup (เก็บแค่ 5-10 ล่าสุด)
ls versions/ | wc -l

# ลบ Backup เก่าถ้าเกิน 10
ls -t versions/ | tail -n +6 | xargs -I{} rm "versions/{}"
```

แจ้ง User สรุปผล:
```
✅ Feature: [ชื่อ Feature] — Deploy สำเร็จ
─────────────────────────────────────
▸ Version ใหม่  : v[X.X]
▸ Backup ที่เก็บ : versions/xxx_before_<feature>
▸ TL Passed     : TL1 ✓  TL2 ✓  TL3 ✓
▸ สิ่งที่เปลี่ยน : [สรุปสั้น]
▸ Rollback      : cp versions/xxx <main-file>
```

---

## Rollback Procedure

```bash
# ดู Backup ที่มี
ls -lt versions/

# Rollback ทันที
cp "versions/<program>_YYYYMMDD_before_<feature>.<ext>" "<main-file>.<ext>"
echo "Rolled back successfully."
```

> ⏱ Rollback ควรทำได้ภายใน 30 วินาที ถ้า Backup ถูกตั้งชื่อดี

---

## โครงสร้างโฟลเดอร์ที่แนะนำ

```
<project-root>/
├── <main-program>          ← PRODUCTION (แตะได้แค่ตอน Merge)
│
├── versions/               ← Backup ทุก Version (เก็บ 5-10 ล่าสุด)
│   ├── <prog>_20260115_1200_before_feature_a.ext
│   ├── <prog>_20260210_0930_before_bugfix_b.ext
│   └── <prog>_20260301_1445_before_feature_c.ext
│
└── modules/                ← Working Area (ทำงานที่นี่)
    ├── TL1_<feature>.<ext>   ← Isolated Test
    ├── TL2_<feature>.<ext>   ← Integration Test
    └── TL3_<feature>.<ext>   ← Pre-merge Final Test
```

---

## Quick Reference — Copy-paste Ready

```bash
# BACKUP
mkdir -p versions/ modules/
cp <MAIN>.<EXT> "versions/<NAME>_$(date +%Y%m%d_%H%M)_before_<FEAT>.<EXT>"

# START TL1
cp <MAIN>.<EXT> "modules/TL1_<FEAT>.<EXT>"

# PROMOTE TL1 → TL2
cp "modules/TL1_<FEAT>.<EXT>" "modules/TL2_<FEAT>.<EXT>"

# PROMOTE TL2 → TL3
cp "modules/TL2_<FEAT>.<EXT>" "modules/TL3_<FEAT>.<EXT>"

# MERGE (หลังผ่าน TL3 Checklist เท่านั้น)
cp "modules/TL3_<FEAT>.<EXT>" <MAIN>.<EXT>

# ROLLBACK
cp "versions/<NAME>_YYYYMMDD_before_<FEAT>.<EXT>" <MAIN>.<EXT>
```

---

## ภาพรวม Flow

```
  USER REQUEST
       │
       ▼
  Phase 0 ── อ่าน Code + Orient
       │      สรุปแผน → รอ Confirm User
       ▼
  Phase 1 ── BACKUP ✓ (บังคับ)
       │      versions/<prog>_YYYYMMDD_before_<feat>
       ▼
  Phase 2 ── TL1: modules/TL1_<feat>
       │      Logic Isolated · Mock Data
       │      ✗ ไม่ผ่าน → แก้ใน TL1
       ▼ ✓
  Phase 3 ── TL2: modules/TL2_<feat>
       │      ข้อมูลจริง · Integration
       │      ✗ ไม่ผ่าน → แก้ใน TL2
       ▼ ✓
  Phase 4 ── TL3: modules/TL3_<feat>
       │      Full Regression · System Test
       │      ✗ ไม่ผ่าน → กลับ TL2/TL1
       ▼ ✓ ทุกข้อ
  Phase 5 ── MERGE → <main-program>
       │      Final Verify · Update Changelog
       ▼
  Phase 6 ── Cleanup · แจ้ง User ✅
```

---

*Universal Development Workflow | v1.0 | 2026-04-29*
*ใช้ได้กับ: HTML · Python · JavaScript · React · Node.js · และทุกภาษา*
