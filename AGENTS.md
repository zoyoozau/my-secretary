# Project instructions

- อ่าน `PROJECT_HANDOFF.md` ให้ครบก่อนวิเคราะห์หรือแก้โค้ด และอัปเดตไฟล์นั้นเมื่อสถาปัตยกรรม สถานะ หรือ roadmap เปลี่ยน
- Git root คือโฟลเดอร์ `secretary-bot/` ไม่ใช่โฟลเดอร์แม่ `test/`
- คุยกับเจ้าของโปรเจกต์เป็นภาษาไทย ส่วน persona ของบอท LINE ต้องเป็นเลขาผู้หญิงและลงท้าย `ค่ะ/คะ`
- ห้ามอ่านค่า แสดงค่า commit หรือส่งต่อข้อมูลลับจาก `.env` และ `~/.secretary_config.json`
- โปรเจกต์นี้ไม่ใช้ GitNexus หรือ MemPalace อีกต่อไป ห้ามเพิ่มกลับมา หน่วยความจำใช้ `lib/memory.js`
- ก่อนส่งมอบให้รัน `npm run check`, `npm test` และ `npm audit --omit=dev`
- ห้าม commit/push/deploy เอง เว้นแต่เจ้าของโปรเจกต์สั่งในแชทนั้นโดยตรง
