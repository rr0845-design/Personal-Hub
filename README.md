# Personal Hub (Minimal Workspace for GitHub Pages)

ศูนย์รวมการจัดระเบียบชีวิตและงานส่วนตัวแบบเรียบง่าย พื้นหลังสีดำล้วน (`#000000`) ไร้ขอบ โฟกัสเฉพาะตัวอักษร คั่นทุกส่วนและคั่นหน้าด้วยเส้นบาง `1px` — เป็นไฟล์ HTML/CSS/JS ล้วน อัปโหลดขึ้น **GitHub Pages** ได้ทันที

## ฟีเจอร์หลัก
- **หน้า "วันนี้" (Hub Overview)**: รวมภาพรวมทุกอย่างไว้ในหน้าเดียว คั่นแต่ละส่วนด้วยเส้นบาง — กิจกรรมจาก Google Calendar, งานที่ต้องทำ, เอกสาร/ข่าวจาก Google Docs และหน้าบันทึกล่าสุด
- **งานที่ต้องทำ (To-Do Hub)**: เชื่อมต่อ **Google Tasks API** เพิ่ม/ติ๊ก/ลบงาน, สลับรายการ (Task Lists), กำหนดวันและความสำคัญ (`!`), ดูรายละเอียด (Notes) และดึงรายการ `[ ]` จากหน้าบันทึกทั้งหมดมารวมให้อัตโนมัติ (ทำงานแบบออฟไลน์ได้ด้วย)
- **ปฏิทิน (Google Calendar)**: ดูกิจกรรมจาก Google Calendar รายวัน / 7 วัน / 14 วัน / 30 วัน เลือกปฏิทินได้ และเพิ่มกิจกรรมใหม่ได้โดยตรงจากเว็บ
- **เอกสาร / ข่าว (Google Docs Reader)**: ค้นหาและกรองไฟล์ตามโฟลเดอร์บน Google Drive (เช่น โฟลเดอร์ `ข่าว` หรือ `News`) แล้วเปิดอ่านในโหมดพื้นหลังสีดำ ไร้สิ่งรบกวน ปรับขนาดตัวอักษร ปักหมุดไว้อ่าน หรือคัดลอกเข้ามาเป็นโน้ตส่วนตัวได้
- **หน้าบันทึกส่วนตัว (Notion-like Block Editor)**: รองรับ Slash Command (`/`), Markdown shortcut, เส้นคั่นหน้า (`---`), หน้าย่อยซ้อนกัน, ลากสลับบล็อก, ค้นหาด่วน (`⌘K`) และโหมดเรียงหน้า
- **ซิงค์ข้อมูลขึ้น Cloud Drive**: รองรับทั้ง Google Drive ออนไลน์ (OAuth 2.0) และเชื่อมไฟล์ตรงกับโฟลเดอร์ Cloud Drive ในเครื่อง (iCloud / Google Drive Desktop / OneDrive)

## วิธีอัปโหลดขึ้น GitHub Pages
1. สร้าง Repository บน GitHub แล้วอัปโหลดไฟล์ทั้งหมดในโฟลเดอร์นี้ขึ้นไป (`index.html`, `styles.css`, `config.js`, `.nojekyll`, และโฟลเดอร์ `js/`)
2. ไปที่ **Settings → Pages → Build and deployment**
3. เลือก Source เป็น **Deploy from a branch** → Branch `main` → Folder `/ (root)` → กด **Save**
4. เปิดใช้งานได้ที่ `https://<username>.github.io/<repo>/`

## วิธีตั้งค่า Google OAuth (ปลดล็อก Google Drive + Tasks + Docs + Calendar ในครั้งเดียว)
1. ไปที่ [Google Cloud Console](https://console.cloud.google.com/) → สร้างโปรเจกต์ใหม่
2. ไปที่ **APIs & Services → Library** แล้วกด Enable ทั้ง 3 ตัว:
   - **Google Drive API** (สำหรับซิงค์ข้อมูลและเปิดอ่านไฟล์ Google Docs)
   - **Google Calendar API** (สำหรับดูและเพิ่มกิจกรรมในปฏิทิน)
   - **Google Tasks API** (สำหรับซิงค์และจัดการรายการ To-Do กับ Google Tasks)
3. ไปที่ **APIs & Services → OAuth consent screen** → เลือก **External** → กรอกชื่อแอปและอีเมล → ในหน้า **Test users** ให้เพิ่มอีเมล Google ของตัวคุณเอง
4. ไปที่ **APIs & Services → Credentials → Create Credentials → OAuth client ID** → เลือกชนิด **Web application**
5. ในช่อง **Authorized JavaScript origins** เพิ่ม URL ของ GitHub Pages เช่น `https://<username>.github.io` (และเพิ่ม `http://localhost:8080` หากต้องการทดสอบในเครื่อง)
6. นำ **Client ID** ที่ได้ไปวางในช่องตั้งค่าภายในปุ่ม **Google / Cloud** บนหน้าเว็บ (หรือวางไว้ในไฟล์ `config.js` ตรง `GOOGLE_CLIENT_ID`)

## ทดสอบเปิดในเครื่อง
```bash
python3 -m http.server 8080
```
จากนั้นเปิด `http://localhost:8080`
