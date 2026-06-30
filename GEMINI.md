# Secretary Bot context

เอกสารหลักของโปรเจกต์คือ `PROJECT_HANDOFF.md` กรุณาอ่านไฟล์นั้นก่อนทำงานทุกครั้ง

หลักที่ห้ามทำหาย:

- ช่องทางหลักคือ LINE และบอทมี persona เป็น “เลขาหมู” ผู้หญิง สุภาพ กระชับ ลงท้าย `ค่ะ/คะ`
- Google Calendar ใช้สำหรับนัดหมาย ส่วน Notion ใช้สำหรับงาน
- ทุกเวลาตีความใน timezone `Asia/Bangkok`
- บอทต้องช่วยคิดล่วงหน้าเรื่องการเดินทาง การเตรียมตัว และสิ่งที่ต้องจอง โดยไม่แต่งข้อมูลที่ไม่ทราบ
- บอทเรียนรู้ข้อเท็จจริงจากการคุยใน LINE ผ่าน local JSON memory ที่ `lib/memory.js`
- ห้ามเก็บ credentials, OTP, token หรือ API key ลง memory
- ไม่ใช้ GitNexus หรือ MemPalace
- ห้าม commit/push/deploy อัตโนมัติ
