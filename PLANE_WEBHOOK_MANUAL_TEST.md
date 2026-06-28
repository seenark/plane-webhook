# Manual test: Plane webhook receiver

คู่มือนี้เอาไว้ทดสอบแบบ manual ว่า Plane ยิง webhook มาอย่างไร, receiver รับได้ไหม, และมีข้อมูลอะไรเข้ามาบ้าง

> ตอนนี้ receiver ตัวนี้ **acknowledgement + structured logging only**
> - รับ `POST /webhooks/plane`
> - ตรวจ HMAC จาก `X-Plane-Signature`
> - validate payload
> - log ข้อมูลลง stdout
> - ตอบกลับ `202`

---

## 1) เตรียม `.env` ของ receiver

สร้างไฟล์ `apps/plane-webhook/.env`

```bash
PLANE_WEBHOOK_SECRET=<secret ที่ copy มาจาก Plane webhook settings>
PLANE_WEBHOOK_HOST=127.0.0.1
PLANE_WEBHOOK_PORT=3001
PLANE_WEBHOOK_LOG_PAYLOADS=true
PLANE_WEBHOOK_READ_PROJECT_PAGES=true
PLANE_POSTGRES_DATABASE_URL=<Plane Postgres connection string>
PLANE_API_BASE_URL=https://plane.codesook.dev
PLANE_API_KEY=<Plane API key>
```

ค่าแนะนำสำหรับ manual test:
- `PLANE_WEBHOOK_LOG_PAYLOADS=true` เพื่อให้เห็น `data` และ `activity` ใน log
- `PLANE_WEBHOOK_HOST=127.0.0.1` และ `PLANE_WEBHOOK_PORT=3001` ตามค่า default ของ app

> ถ้า `PLANE_WEBHOOK_LOG_PAYLOADS=false` จะเห็นเฉพาะ metadata หลัก และ **จะไม่เห็น** เนื้อหา `data` / `activity`
>
> เปิด `PLANE_WEBHOOK_READ_PROJECT_PAGES=true` เฉพาะตอนที่ receiver ต่อถึง Plane Postgres ได้เท่านั้น; ถ้ายังไม่พร้อมให้ปล่อยเป็น `false` แล้ว receiver จะ log เฉพาะ metadata ของ webhook ตามเดิม
---

## 2) เปิด receiver บน local

รันจาก root ของ repo:

```bash
bun run dev:plane-webhook
```

ถ้าขึ้นปกติ จะเห็นประมาณนี้:

```text
Plane webhook receiver listening on http://127.0.0.1:3001
```

ให้เปิด terminal นี้ค้างไว้ เพราะ webhook ที่เข้ามาจะถูกพิมพ์ลง stdout ที่นี่

---

## 3) เช็คว่า local receiver ตอบได้ก่อน

ในอีก terminal หนึ่ง:

```bash
curl -i http://127.0.0.1:3001/
```

ควรได้:

```http
HTTP/1.1 200 OK
```

และ body:

```json
{"ok":true,"service":"plane-webhook-receiver"}
```

ถ้าข้อนี้ยังไม่ผ่าน อย่าเพิ่งไปต่อที่ Plane

---

## 4) เตรียม Cloudflare Tunnel

คุณจะ setup tunnel เอง โดย target ควรชี้มาที่:

```text
http://127.0.0.1:3001
```

เมื่อได้ public URL แล้ว endpoint ที่ต้องเอาไปใส่ใน Plane คือ:

```text
https://<your-cloudflare-host>/webhooks/plane
```

---

## 5) ตั้งค่า webhook ใน Plane

ไปที่ Plane workspace settings แล้ว:

1. สร้าง webhook ใหม่
2. ใส่ URL เป็น
   `https://<your-cloudflare-host>/webhooks/plane`
3. เลือก event ที่ต้องการส่ง
4. copy secret ที่ Plane generate ให้
5. เอา secret นั้นมาใส่ใน `apps/plane-webhook/.env` เป็นค่า `PLANE_WEBHOOK_SECRET`
6. ถ้าแก้ `.env` หลัง server รันอยู่ ให้ restart `bun run dev:plane-webhook`

---

## 6) ยิง event จาก Plane แบบ manual

หลังตั้งค่า webhook แล้ว ให้ไปทำ action ใน Plane ที่แน่ใจว่าจะ trigger event เช่น:

- สร้าง issue ใหม่
- แก้ไข issue
- ลบ issue
- สร้าง/แก้ cycle
- สร้าง/แก้ module
- เพิ่ม comment ใน issue

ทุกครั้งที่ Plane ยิง webhook สำเร็จ ตัว receiver จะพิมพ์ log JSON ออกมาหนึ่งบรรทัด

---

## 7) ดูว่า server ได้ข้อมูลอะไรบ้าง

เมื่อ request ผ่าน signature + schema validation แล้ว จะเห็น log รูปแบบประมาณนี้:

```json
{
  "message":"plane_webhook_received",
  "deliveryId":"44444444-4444-4444-8444-444444444444",
  "event":"issue",
  "action":"created",
  "webhookId":"11111111-1111-4111-8111-111111111111",
  "workspaceId":"22222222-2222-4222-8222-222222222222",
  "workspaceSlug":"demo",
  "data": { "...": "..." },
  "activity": { "...": "..." }
}
```

ถ้าเปิด `PLANE_WEBHOOK_READ_PROJECT_PAGES=true` และ webhook เป็น `issue created` จะมี log เพิ่มอีกบรรทัด:

```json
{
  "message":"plane_project_pages_read",
  "deliveryId":"44444444-4444-4444-8444-444444444444",
  "issueId":"33333333-3333-4333-8333-333333333333",
  "projectId":"55555555-5555-4555-8555-555555555555",
  "workspaceSlug":"demo",
  "targetPageNames":["PROJECT","BUDGET_TIMELINE"],
  "documents":[
    {"name":"PROJECT","found":true,"page":{"name":"PROJECT","descriptionStripped":"..."}},
    {"name":"BUDGET_TIMELINE","found":false,"page":null}
  ]
}
```

ความหมายของ field หลัก:
- `deliveryId` = ค่า `X-Plane-Delivery` ของ request นี้
- `event` = event type จาก payload เช่น `issue`, `project`, `cycle`
- `action` = action ของ event เช่น `created`, `updated`, `deleted`
- `webhookId` = webhook id จาก Plane
- `workspaceId` = workspace UUID
- `workspaceSlug` = workspace slug
- `data` = object หลักของ resource ที่ Plane ส่งมา
- `activity` = activity context ที่ Plane ส่งมาด้วย

จุดสำคัญ:
- receiver ตัวนี้ **ไม่ได้ log raw headers ทั้งหมด**
- แต่ metadata สำคัญจาก header/payload ที่ใช้จริงจะสะท้อนออกมาใน log เช่น `deliveryId`, `event`
- ถ้าอยากดูเนื้อหา resource ที่ Plane ส่งมา ให้ดูใน `data` และ `activity`
- ใน `plane_project_pages_read`, `found:false` และ `page:null` คือผลปกติเมื่อ project นั้นยังไม่มี document ชื่อนั้น; webhook ยังตอบ `202` ตามเดิม
---

## 8) สิ่งที่ถือว่า “ผ่าน”

ถ้าทุกอย่างถูกต้อง:

- Plane จะยิงมาที่ URL ของ tunnel
- tunnel จะ forward มาที่ `127.0.0.1:3001`
- receiver จะ validate signature ผ่าน
- terminal ของ receiver จะเห็น JSON log 1 บรรทัดต่อ 1 delivery
- endpoint จะตอบกลับ:

```json
{"ok":true,"deliveryId":"...","event":"issue","action":"created"}
```

status code ที่ receiver ส่งกลับคือ:

```http
202 Accepted
```

---

## 9) ถ้าไม่เห็น log ให้ไล่ทีละข้อ

### กรณี 1: Plane บอกส่งไม่สำเร็จ
ให้เช็ค:
- webhook URL ใน Plane ถูกต้องไหม
- tunnel public URL ชี้มาที่ `http://127.0.0.1:3001` จริงไหม
- local receiver ยังรันอยู่ไหม

### กรณี 2: เรียก `GET /` ได้ แต่ Plane ยิงแล้วไม่เข้า
ให้เช็ค:
- Plane ใช้ path `/webhooks/plane` ตรงไหม
- tunnel route ไม่ได้ชี้ผิด path

### กรณี 3: เข้า server แต่ถูก reject
receiver นี้มี error หลัก ๆ แบบนี้:
- `401 {"error":"invalid_signature"}` = secret ใน `.env` ไม่ตรงกับ secret ของ webhook ใน Plane
- `400 {"error":"missing_delivery_id"}` = request ไม่มี `X-Plane-Delivery`
- `400 {"error":"missing_event_header"}` = request ไม่มี `X-Plane-Event`
- `400 {"error":"invalid_json"}` = body ไม่ใช่ JSON
- `400 {"error":"invalid_payload"}` = payload shape ไม่ตรง schema ที่ receiver รับ
- `400 {"error":"event_header_mismatch"}` = header `X-Plane-Event` ไม่ตรงกับ `payload.event`
- `415 {"error":"unsupported_media_type"}` = request ไม่ใช่ `application/json`

สำหรับ Plane จริง ปัญหาที่เจอบ่อยสุดคือ `invalid_signature` เพราะ secret ไม่ตรง

---

## 10) ทดสอบ local โดยไม่ต้องรอ Plane ก่อนก็ได้

ถ้าอยากเช็คว่า receiver ฝั่ง local ทำงานครบก่อน สามารถยิง signed request เองได้

### 10.1 สร้าง raw body

```bash
BODY='{"event": "issue", "action": "created", "webhook_id": "11111111-1111-4111-8111-111111111111", "workspace_id": "22222222-2222-4222-8222-222222222222", "workspace_slug": "demo", "data": {"id": "33333333-3333-4333-8333-333333333333"}, "activity": {"field": null}}'
```

### 10.2 สร้าง HMAC signature

```bash
SECRET='plane_wh_test_secret'
SIGNATURE=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $2}')
```

### 10.3 ยิงเข้า receiver

```bash
curl -i http://127.0.0.1:3001/webhooks/plane \
  -X POST \
  -H 'content-type: application/json' \
  -H 'x-plane-delivery: 44444444-4444-4444-8444-444444444444' \
  -H 'x-plane-event: issue' \
  -H "x-plane-signature: $SIGNATURE" \
  --data "$BODY"
```

ถ้าผ่านจะได้ `202` และฝั่ง server จะมี log JSON 1 บรรทัด

---

## 11) ถ้าเป้าหมายคือ “อยากรู้ว่า Plane ส่งอะไรมา”

ตอนนี้วิธีดูที่ตรงที่สุดคือ:

1. ตั้ง `PLANE_WEBHOOK_LOG_PAYLOADS=true`
2. เปิด receiver ทิ้งไว้
3. trigger event จริงจาก Plane
4. ดู JSON log ที่ stdout
5. copy `data` และ `activity` ที่ได้ไปวิเคราะห์ต่อ

เพราะ receiver ตอนนี้ยัง **ไม่เก็บลง database** และ **ยังไม่มี downstream action** ดังนั้น stdout log คือ source หลักสำหรับ manual inspection

---

## 12) หลังทดสอบเสร็จ

ถ้าไม่อยากให้ payload หลุดเข้า log ต่อ:

1. เปลี่ยน `PLANE_WEBHOOK_LOG_PAYLOADS=false`
2. restart server

เหมาะสำหรับตอนเริ่มต่อ automation จริง เพราะ `data` / `activity` อาจมีข้อมูล issue/user/workspace ที่ไม่อยากพิมพ์ลง log ตลอดเวลา

