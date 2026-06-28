# Plane webhook quickstart

คู่มือสั้นสำหรับ manual test ว่า Plane ยิง webhook อะไรเข้ามาบ้าง

## 1) ตั้งค่า `.env`

สร้าง `apps/plane-webhook/.env`

```bash
PLANE_WEBHOOK_SECRET=<secret จาก Plane webhook settings>
PLANE_WEBHOOK_HOST=127.0.0.1
PLANE_WEBHOOK_PORT=3001
PLANE_WEBHOOK_LOG_PAYLOADS=true
PLANE_WEBHOOK_READ_PROJECT_PAGES=true
PLANE_POSTGRES_DATABASE_URL=<Plane Postgres connection string>
```

> ใช้ `PLANE_WEBHOOK_LOG_PAYLOADS=true` เพื่อให้เห็น `data` และ `activity` ใน log
>
> ถ้าจะอ่าน project pages ให้เปิด `PLANE_WEBHOOK_READ_PROJECT_PAGES=true` เฉพาะตอนที่ receiver ต่อถึง Plane Postgres ได้
---

## 2) เปิด receiver

รันจาก root repo:

```bash
bun run dev:plane-webhook
```

ควรเห็น:

```text
Plane webhook receiver listening on http://127.0.0.1:3001
```

---

## 3) เช็ค local ก่อน

```bash
curl -i http://127.0.0.1:3001/
```

ควรได้:

```json
{"ok":true,"service":"plane-webhook-receiver"}
```

---

## 4) ตั้ง Cloudflare Tunnel

ให้ tunnel ชี้มาที่:

```text
http://127.0.0.1:3001
```

แล้วเอา public URL ไปใช้เป็น:

```text
https://<your-cloudflare-host>/webhooks/plane
```

---

## 5) ตั้ง webhook ใน Plane

ใน Plane workspace settings:

1. สร้าง webhook
2. ใส่ URL เป็น `https://<your-cloudflare-host>/webhooks/plane`
3. เลือก events ที่อยากทดสอบ
4. copy secret ของ webhook มาใส่ใน `PLANE_WEBHOOK_SECRET`
5. restart receiver ถ้าเพิ่งแก้ `.env`

---

## 6) Trigger event จริงจาก Plane

ลองทำ action ที่ทำให้เกิด webhook เช่น:

- create issue
- update issue
- delete issue
- add comment
- update cycle/module

---

## 7) ดูข้อมูลที่เข้า server

ทุกครั้งที่ Plane ยิงสำเร็จ terminal ของ receiver จะพิมพ์ JSON log ออกมา 1 บรรทัด เช่น:

```json
{
  "message":"plane_webhook_received",
  "deliveryId":"...",
  "event":"issue",
  "action":"created",
  "webhookId":"...",
  "workspaceId":"...",
  "workspaceSlug":"demo",
  "data": { "...": "..." },
  "activity": { "...": "..." }
}
```

field ที่ควรดู:
- `deliveryId`
- `event`
- `action`
- `data`
- `activity`

ถ้าเป้าหมายคือ “Plane ส่งอะไรมา” ให้ focus ที่ `data` และ `activity`

- ถ้าเปิด `PLANE_WEBHOOK_READ_PROJECT_PAGES=true` และ event เป็น issue-created จะมี `plane_project_pages_read` เพิ่มอีกบรรทัดสำหรับ `PROJECT` กับ `BUDGET_TIMELINE`; ถ้าเอกสารไหนไม่มีจะเห็น `found:false` และถือว่าปกติ
---

## 8) ถ้า request ไม่ผ่าน

error ที่เจอบ่อย:

- `401 {"error":"invalid_signature"}` → secret ไม่ตรง
- `400 {"error":"invalid_payload"}` → payload shape ไม่ตรง
- `400 {"error":"event_header_mismatch"}` → header event ไม่ตรง payload
- `415 {"error":"unsupported_media_type"}` → ไม่ได้ส่ง `application/json`

ปัญหาที่เจอบ่อยสุดจาก Plane จริงคือ `invalid_signature`

---

## 9) หลังทดสอบเสร็จ

ถ้าไม่อยาก log payload ต่อ:

```bash
PLANE_WEBHOOK_LOG_PAYLOADS=false
```

แล้ว restart server

---

## ไฟล์อ้างอิง

- แบบละเอียด: `PLANE_WEBHOOK_MANUAL_TEST.md`
- แบบสั้น: `PLANE_WEBHOOK_QUICKSTART.md`
