# Lấy chính xác dữ liệu AWS Quick — hướng dẫn đầy đủ

Mục tiêu: lấy **2 artifact** để tôi chuyển gateway sang `upstreamMode: "live"`.

| # | Artifact | Có từ | Dùng để |
|---|---|---|---|
| 1 | `quick.har` → `quick.sanitized.json` | DevTools **Network → Save all as HAR** | Hợp đồng HTTP: auth, agents, spaces, sessions, quota |
| 2 | `qs-frames.json` → `qs-frames.sanitized.json` | **Tap** trong Console | Hợp đồng chat: WebSocket + CBOR (HAR **không** chứa) |

Cả hai bước đều tự xoá token/cookie/email trước khi ghi ra file. Không có gì được gửi đi đâu.

---

# PHẦN 1 — HAR (đã xong với bạn, chỉ để tham khảo)

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api
npm run phase0:har        # tự tìm *.har trong Downloads
npm run phase0:classify   # in ra: auth=aws-signin, transport=websocket, rpc-v2-cbor
```

Kết quả đúng của bạn:

```
auth family          : aws-signin
stream transport     : websocket
wsproxy sub-protocol : rpc-v2-cbor
api auth shape       : session cookies + x-amzn-csrf-token + x-amzn-target
```

---

# PHẦN 2 — WebSocket frames (bước còn thiếu)

## 0. Chuẩn bị (10 giây)

- Chrome hoặc Edge
- Đang đăng nhập `https://quick.aws.com`, đang ở trang chat
- **Không** mở DevTools trước khi trang load — mở lúc này cũng được, vì tap bản mới gắn được vào socket đang sống

## 1. Mở đúng Console target

1. `F12` → tab **Console**
2. Góc trên trái Console có dropdown chọn context. Chọn **`quick.aws.com`** (top frame)
   - Nếu bạn đang chat trong iframe/embed, chọn đúng frame đó

## 2. Cài tap

1. Mở file này bằng Notepad/VS Code:
   `D:\1_Project\gemini-app2api\quick-app2api\scripts\phase0-ws-tap.js`
2. `Ctrl+A` → `Ctrl+C` (copy **toàn bộ**, kể cả dòng đầu `/* ... */`)
3. Paste vào Console → `Enter`

Phải thấy:

```
[tap] armed. Frames so far: 0.
Now: click "+ New chat" (or just send a message) — no reload needed.
Check progress: window.__qsFrames.length
Export when done: __qsSave()   (downloads qs-frames.json — recommended)
Already recorded frames are kept when you re-paste.
```

Nếu **không** thấy dòng `[tap] armed` → bị CSP chặn paste, xem mục *Sự cố* #5.

> **Không reload trang.** Reload xoá patch. (Đây là lý do lần trước bạn ra 0 frame.)

## 3. Tạo traffic

1. Bấm **+ New chat** (nếu app đang idle) — để app mở một WebSocket mới
2. Gửi đúng: `hi`
3. Đợi câu trả lời chạy xong (chữ hiện dần)

## 4. Xác nhận tap đang bắt

Trong Console gõ:

```js
window.__qsFrames.length
```

- `0` → chat lại 1 lần nữa; nếu vẫn 0 xem *Sự cố* #1–#3
- `≥ 5` → tốt. Gõ thêm để xem có frame nhị phân:

```js
window.__qsFrames.filter(f => f.binary).length
```

## 5. Xuất file (3 cách, ưu tiên từ trên xuống)

**Cách A — tải file trực tiếp (khuyên dùng):**

```js
__qsSave()
```

→ `[tap] saved qs-frames.json (52 frames) to your Downloads folder`

**Cách B — nếu `__qsSave is not defined`** (tap cũ, hoặc chưa paste bản mới). Dán 1 dòng:

```js
(()=>{const b=new Blob([JSON.stringify(window.__qsFrames)],{type:'application/json'});const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download='qs-frames.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000);console.log('saved',window.__qsFrames.length,'frames')})()
```

**Cách C — clipboard:**

```js
copy(__qsFramesJson())
```

`copy()` **luôn trả `undefined`** — đó là thành công, JSON đã ở clipboard. Mở Notepad, `Ctrl+V` để kiểm tra (phải bắt đầu bằng `[{"t":0,"dir":"attach"`), rồi Save As `qs-frames.json` vào `C:\Users\<bạn>\Downloads\`.

## 6. Sanitize + kiểm tra

```powershell
cd D:\1_Project\gemini-app2api\quick-app2api
npm run phase0:ws
```

Output đúng (ví dụ):

```
=== websocket frames ===
frames   : 52 (in 33 / out 17)
binary   : 50   decoded as: cbor

first frames:
  #0 attach text
  #1 out    cbor 214B
       {"1":{...},"2":"hi"}
  #2 in     cbor 96B
       {"2":{"1":"Hel"}}

=== readiness ===
  ok   frames recorded
  ok   at least one outgoing frame (your message)
  ok   at least 3 incoming frames (the streamed reply)
  ok   frames decoded as CBOR
  ok   frames carry text payloads

READY — send the sanitized file below and I can implement the adapter.
```

Nếu thấy `NOT READY` → sửa đúng dòng `FAIL` rồi làm lại từ Bước 3.

## 7. Gửi tôi

1. `C:\Users\<bạn>\Downloads\qs-frames.sanitized.json`
2. Output của `npm run phase0:ws`

**Không gửi** `qs-frames.json` (bản thô) và không gửi HAR thô — bản `.sanitized.json` đã đủ và đã xoá bí mật.

---

# Chính xác cái gì được redact

| Loại | Xử lý |
|---|---|
| Header `cookie`, `authorization`, `x-csrf-token`, `x-amz-*`, `aws-waf-token` | **xoá khỏi artifact** |
| Query `code`, `state`, `token`, `access_token`, `signature`, `X-Amz-*` | **xoá** |
| Key JSON/`CBOR` khớp `token|secret|cookie|csrf|mbtc|arn|email|session|sub|userid|accountid|jwt|signature` | thay bằng `[redacted]` |
| Chuỗi text > 2 000 ký tự | cắt bớt, ghi rõ số ký tự |
| URL WebSocket (`mbtc`, `workingSessionId`, `awsAccountId`) | redacted ngay trong tap |
| **Cấu trúc + tên field + kiểu dữ liệu** | **giữ nguyên** ← đây là phần tôi cần |

---

# Sự cố thường gặp (tra đúng triệu chứng)

### #1 `window.__qsFrames.length` = 0 sau khi gửi tin nhắn
- Bạn đã **reload** sau khi paste → làm lại Bước 2, **không reload**
- Hoặc tin nhắn gửi **trước** khi tap kịp nạp → gửi thêm 1 tin nhắn nữa
- Kiểm tra: `typeof __qsSave` → nếu `"undefined"` thì tap cũ/chưa nạp

### #2 `__qsSave is not defined`
Bạn đang ở bản tap cũ. Dùng **Cách B** ở Bước 5 (một dòng), hoặc paste lại file `scripts/phase0-ws-tap.js` (bản mới giữ nguyên frame đã ghi).

### #3 Frame ghi được nhưng toàn `text`, không có `binary`
- Bạn đang chat trong iframe/embed khác target → paste lại tap ở đúng frame
- Hoặc app chưa mở socket chat: bấm **+ New chat** rồi gửi lại

### #4 `copy()` trả `undefined`
Bình thường. `copy()` không trả giá trị. Dùng `__qsSave()` hoặc kiểm tra bằng Notepad.

### #5 Console báo `Refused to evaluate a string as JavaScript` / không có `[tap] armed`
CSP chặn paste. Dùng đường dự phòng **không cần code**:
1. DevTools → **Network** → filter **WS**
2. Click dòng `ChatBidirectionalStream` (status 101)
3. Tab **Messages** → gửi 1 tin nhắn
4. Các frame hiện theo thời gian thực; chụp màn hình hoặc chuột phải từng frame → *Copy message*
5. Gửi tôi ảnh/nội dung đó (frame nhị phân sẽ hiện `Binary Message (N bytes)` — chụp cả danh sách là đủ để tôi đọc cấu trúc)

### #6 `npm run phase0:ws` báo `2 candidate files found`
Có cả `qs-frames.json` và `qs-frames.sanitized.json` trong Downloads. Xoá bản `.sanitized.json` cũ, hoặc chỉ định rõ:

```powershell
npm run phase0:ws -- "$env:USERPROFILE\Downloads\qs-frames.json"
```

### #7 Không thấy file tải về
Kiểm tra `chrome://downloads`; nếu bị chặn nhiều file, dùng **Cách C** rồi Save As thủ công.

---

# Sau khi tôi nhận được 2 artifact

1. Đọc field number CBOR của frame `out` (câu hỏi) và `in` (delta / done / error)
2. Thêm `framing: "websocket"` + decoder `rpc-v2-cbor` vào `src/quick-wire/protocol-profile.mjs`
3. Viết `createWebSocketFetch()`: mở `wss://…/ChatBidirectionalStream?wsproxy-protocol=rpc-v2-cbor`, gửi frame, giải mã frame → stream về `QuickProvider` (giữ 2 KB prefix-hold, failover, telemetry)
4. Encode header thật: `cookie` + `x-amzn-csrf-token` + `x-amzn-target` + `x-amzn-web-client-version`
5. Sinh `protocol.json` thật, thêm fixture vào test suite
6. Bật `upstreamMode: "live"` và chạy 1 turn thật qua `POST /v1/chat/completions`
