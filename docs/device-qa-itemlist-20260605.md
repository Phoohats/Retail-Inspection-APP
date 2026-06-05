# Device QA Checklist — Plan-Pin Item-List (3c-lite + B2 + B3)

> รันบนเครื่องจริงก่อน deploy. Static/unit tests ผ่านหมด (pdf-plan-pin 27, plan-image 49,
> check 0) แต่ **PDF render + touch + iOS/LINE WebView ต้อง verify ด้วยตา**.
> Devices: ✅ iPhone Safari · ✅ iPhone LINE in-app · ✅ Android Chrome.

## 0. Pre-flight
- [ ] หา unit ที่มี **แบบแปลน** อัปแล้ว (หรืออัปใหม่ใน inspect.html) + มี defect (item ที่ result=fail) อย่างน้อย 2-3 รายการ

## 1. 3c-lite — ปักหมุด (inspect.html)
- [ ] เปิด inspect.html ของ unit ที่มีแปลน → เห็นปุ่ม **"📍 ปักหมุด"** (โผล่เฉพาะเมื่อมี planImage)
- [ ] กดปักหมุด → panel เปิด, แปลนโชว์, dropdown มีรายการ fail
- [ ] **แตะบนแปลน** → จุดส้ม (pending) โผล่ตรงที่แตะ + ปุ่ม "บันทึกหมุด" enable
- [ ] เลือกรายการ → บันทึก → toast "บันทึกหมุดแล้ว" + จุดแดงเลข item โผล่
- [ ] **reload หน้า → เปิด panel → หมุดยังอยู่ตำแหน่งเดิม** (พิสูจน์ persist + coord ถูก)
- [ ] ปักหมุดให้ item เดิมซ้ำที่ตำแหน่งใหม่ → toast "ย้ายตำแหน่งหมุด..." + หมุดย้าย (ไม่เพิ่ม)
- [ ] แตะหมุด → หมุดหาย (ลบ) → reload → ยังหาย
- [ ] **iOS LINE WebView:** แตะปักหมุดทำงานไหม (touch → จุดโผล่)? ถ้าแตะแล้วไม่โผล่ = ปัญหา onclick/touch
- [ ] ตัด net แล้วบันทึกหมุด → toast "บันทึกในเครื่อง — จะ sync เมื่อพร้อม" (ไม่ false-success)

## 2. B2 — Item-list บนจอ (defects.html)
- [ ] เปิด defects.html → แต่ละ defect ที่ปักหมุดแล้ว เห็น **แปลน + จุดแดง** ในการ์ด
- [ ] **จุดแดงตรงตำแหน่งเดียวกับที่ปักใน inspect.html** (เทียบ 2 จอ)
- [ ] defect ที่ unit ไม่มีแปลน / ไม่ได้ปักหมุด → cell ว่าง (ไม่ error, ไม่ broken-image)
- [ ] **broken-image test:** ถ้าทำ URL พัง (หรือ net หลุดตอนโหลดรูป) → cell ว่าง ไม่ใช่ icon รูปเสีย + หมุดลอย (fix1)
- [ ] กรอง (filter) แล้ว re-render → หมุดยังโชว์ (cache ทำงาน ไม่โหลดซ้ำ)
- [ ] โปรเจกต์หลาย unit → หมุดโผล่พร้อมกัน ไม่ trickle ทีละ unit (fix3 parallel)

## 3. B3 — PDF (จุดเสี่ยงสุด)
- [ ] กด export/print PDF จาก inspect.html ของ unit ที่ปักหมุด
- [ ] **PDF เปิดได้จริง** (ไม่ค้าง — pdfmake hang เป็น failure เดิม)
- [ ] ตารางมี **คอลัมน์ "ตำแหน่ง"** (column ที่ 6) แยกจาก "ภาพหลักฐาน" (fix_column)
- [ ] item ที่ปักหมุด → คอลัมน์ตำแหน่งโชว์ **แปลน + จุดแดง**; item ที่ไม่ปัก → "-"
- [ ] **จุดแดงใน PDF ตรงกับบนจอ** (เทียบ B2 vs PDF — coord เดียวกัน)
- [ ] หัวตาราง "ตำแหน่ง" + ทุกข้อความไทย **ไม่เป็น tofu □** (Sarabun/Roboto)
- [ ] ตารางไม่เพี้ยน/ไม่ทับ (7 คอลัมน์ยังพอดีหน้า)
- [ ] **ขนาดไฟล์ PDF สมเหตุผล** (ปักหลายหมุด — fix2 bake 360px ไม่ควรบวมเป็นสิบ MB)
- [ ] **iOS Safari + LINE:** PDF blob เปิด/แชร์ได้จริง (ไม่ใช่แค่ URL string — failure เดิม)
- [ ] หน้าหลายหน้า → header ตาราง (รวม "ตำแหน่ง") repeat ทุกหน้า

## 4. Regression (ของเดิมต้องไม่พัง)
- [ ] PDF ของ unit **ที่ไม่มีหมุด** ยัง gen ได้ปกติ (คอลัมน์ตำแหน่ง = "-" ทุกแถว)
- [ ] รูปถ่าย evidence ยังโชว์ในคอลัมน์ภาพหลักฐานเหมือนเดิม
- [ ] ลายเซ็น / watermark / branding ใน PDF ยังถูก

## ผลลัพธ์
- [ ] ✅ ผ่านหมด → พร้อม bump cache-key + deploy
- [ ] ❌ เจอปัญหา → จด device + อาการ + screenshot → ส่งกลับให้ debug

> **หลัง QA ผ่าน → deploy:** `bump cache-key (5 หน้า) → npm run deploy:hosting + deploy:rules (planPins)`
> 4 shared asset เปลี่ยน: defects.html · pdfImages.js · pdfReport.js · pdfDocDef.js (+ inspect.html, firestore-units.js)
