# Kiến trúc Điện toán Đám mây & Triển khai PaaS — VKU Canteen & Dorm Delivery

Tài liệu này mô tả chi tiết thiết kế kiến trúc **Multi-Cloud / Hybrid PaaS**, các nguyên lý **Cloud-Native (12-Factor App)** được áp dụng, cơ chế **Observability (Health Check)**, **Chịu lỗi (Fault Tolerance)** và quy trình triển khai lên **Render / Railway**.

---

## 1. Tổng quan Mô hình Multi-Cloud / Hybrid PaaS

Thay vì gom toàn bộ ứng dụng, cơ sở dữ liệu, hàng đợi pub/sub và tệp tĩnh lên một máy chủ đơn lẻ (monolithic VPS), hệ thống tách bạch từng tầng theo đúng mô hình dịch vụ đám mây chuyên biệt:

| Tầng hệ thống | Dịch vụ Cloud | Mô hình dịch vụ | Lý do lựa chọn |
| :--- | :--- | :--- | :--- |
| **Compute & Web Runtime** | **Render** (hoặc **Railway**) | **PaaS** (Platform as a Service) | Tự động build từ GitHub/Dockerfile, cấp HTTPS TLS tự động, hỗ trợ Health Check Probe và auto-restart khi gặp sự cố |
| **Database** | **MongoDB Atlas** | **DBaaS** (Database as a Service) | Replica Set sẵn sàng cao, tách dữ liệu ra khỏi container ứng dụng, kết nối bảo mật qua TLS (`MONGO_URI`) |
| **Pub/Sub & Realtime Backbone** | **Redis Cloud** | **Managed In-Memory Cache / Pub/Sub** | Đồng bộ sự kiện Socket.io giữa nhiều container/instance thông qua `@socket.io/redis-adapter` |
| **Static Media Storage** | **Cloudinary** | **Cloud Object Storage + CDN** | Lưu ảnh món ăn tách khỏi hệ thống tệp cục bộ của container, tránh mất ảnh khi PaaS restart hoặc scale |
| **CI/CD Automation** | **GitHub Actions** | **CI SaaS** | Chạy `node --check` và `npm test` tự động trước khi merge code vào nhánh `main` |

```mermaid
flowchart TB
    User["Clients (Sinh viên / Căn-tin / Shipper / Admin)"]
    User -->|"HTTPS / WSS"| LB["Cloud PaaS Edge & TLS Termination"]

    subgraph Compute["PaaS Compute Container (Stateless)"]
        Express["Express 5 REST API + Static UI"]
        Socket["Socket.io Server"]
        Health["GET /api/status (Health Probe)"]
    end

    LB --> Express
    LB --> Socket
    LB -.->|"Kiểm tra định kỳ HTTP 200"| Health

    Express -->|"Mongoose ODM"| Atlas[("MongoDB Atlas\nUsers, Canteens, Foods, Orders")]
    Socket <-->|"Redis Pub/Sub Adapter\n(Fallback: In-memory)"| Redis[("Redis Cloud")]
    Express -->|"Upload / CDN URL (res.cloudinary.com)"| Cloud[("Cloudinary Object Storage")]
```

---

## 2. Nguyên lý Cloud-Native & Stateless Application

### 2.1. Tách biệt State khỏi Compute Container (12-Factor App)
Các nền tảng PaaS như Render hoặc Railway sử dụng **ephemeral filesystem** (hệ thống tệp tạm thời): mỗi lần redeploy, restart container hoặc scale lên nhiều instance, dữ liệu ghi trên ổ cứng cục bộ (`backend/uploads/`) sẽ bị xóa hoặc không đồng bộ giữa các instance.
- **Dữ liệu có cấu trúc:** Toàn bộ lưu trên **MongoDB Atlas**.
- **Trạng thái kết nối Real-time (Socket Rooms):** Khi scale ngang nhiều container, kết nối WebSocket của Sinh viên có thể nằm ở Instance A trong khi Chủ Căn-tin gọi API tới Instance B. Nhờ **Redis Cloud Adapter** (`@socket.io/redis-adapter`), sự kiện phát ra từ Instance B sẽ được publish qua Redis Pub/Sub tới Instance A để đẩy xuống đúng trình duyệt của Sinh viên.
- **Tệp ảnh món ăn:** Đã chuyển toàn bộ upload từ `multer.diskStorage` sang **Cloudinary Object Storage** (`multer-storage-cloudinary`) để container hoàn toàn phi trạng thái (Stateless).
- **Trạng thái phiên phía Client:** Giao diện sử dụng `sessionStorage` ưu tiên theo từng tab trình duyệt (fallback `localStorage`), cho phép kiểm thử đa vai trò song song mà không xung đột phiên đăng nhập.

### 2.2. Xử lý Tranh chấp & Tính toàn vẹn dữ liệu trên Cloud
- **Chống tranh chấp nhận đơn (Race Condition):** Trong `shipperController.js`, thao tác nhận đơn sử dụng `Order.findOneAndUpdate({ _id, status: 'Sẵn sàng giao' }, { $set: { status: 'Đang giao', shipper: req.user._id } })`. Chỉ 1 Shipper đầu tiên cập nhật thành công; Shipper bấm trùng nhận mã `409 Conflict`.
- **Chống thao tác đơn không hợp lệ phía Căn-tin:** `canteenOrderController.js` dùng `Order.findOneAndUpdate` kèm điều kiện trạng thái hiện tại trước khi chuyển `Chờ xác nhận` → `Đang chế biến` → `Sẵn sàng giao`.
- **Chống giả mạo giá (Tamper-proof Pricing):** `orderController.js` không tin `totalAmount` hoặc `price` từ client gửi lên mà truy vấn giá gốc từ collection `Food` trong MongoDB Atlas để tính tổng tiền.

---

## 3. Thiết kế Observability & Health Check Probe (`/api/status`)

Endpoint `GET /api/status` được thiết kế dành riêng cho **Cloud Load Balancer / PaaS Health Check Probe** và **Admin Dashboard** theo dõi sức khỏe hạ tầng theo thời gian thực.

### Các chỉ số được kiểm tra
1. **MongoDB Atlas (`services.mongodb`):**
   - Đọc `mongoose.connection.readyState` (`0: disconnected`, `1: connected`, `2: connecting`, `3: disconnecting`).
2. **Redis Cloud Adapter (`services.redis`):**
   - Kiểm tra sự tồn tại của `io.of('/').adapter.pubClient`.
   - Nếu Redis Adapter đang gắn kết, gửi lệnh `PING` với timeout bảo vệ `1500ms` (tránh treo healthcheck nếu Redis nghẽn mạng). Trả về `status: "connected"`, `ping: "PONG"`.
   - Nếu không có Redis Adapter (chạy ở chế độ dự phòng), trả về `status: "in-memory"`, `mode: "in-memory-fallback"`.
3. **Thông số Runtime:**
   - `uptimeSeconds` và `uptime` định dạng dễ đọc (`0h 5m 12s`).
   - `memory.rssMB` và `memory.heapUsedMB` từ `process.memoryUsage()`.
   - `cloud.storage` (`cloudinary` khi có `CLOUDINARY_CLOUD_NAME`, ngược lại `local-uploads`) và `cloud.realtimeAdapter`.

### Mẫu JSON phản hồi `GET /api/status` (HTTP 200)
```json
{
  "success": true,
  "status": "healthy",
  "service": "VKU Canteen & Dorm Delivery API",
  "environment": "production",
  "uptimeSeconds": 312.45,
  "uptime": "5m 12s",
  "timestamp": "2026-12-19T14:30:00.000Z",
  "services": {
    "mongodb": {
      "status": "connected",
      "connected": true,
      "readyState": 1
    },
    "redis": {
      "status": "connected",
      "connected": true,
      "mode": "redis-adapter",
      "ping": "PONG",
      "clientStatus": "ready"
    }
  },
  "cloud": {
    "storage": "cloudinary",
    "realtimeAdapter": "redis-adapter"
  },
  "memory": {
    "rssMB": 78.4,
    "heapUsedMB": 42.15
  }
}
```

### Bảo mật Endpoint Admin Overview (`GET /api/status/admin/overview`)
- Bảo vệ bằng middleware `protect` (JWT) + `authorize('admin')`.
- Tổng hợp bằng MongoDB Aggregation Pipeline: tổng số đơn, đơn theo từng trạng thái (`Chờ xác nhận`, `Đang chế biến`, `Sẵn sàng giao`, `Đang giao`, `Hoàn thành`, `Đã hủy`), đơn hôm nay, doanh thu hoàn thành toàn hệ thống và hôm nay, cùng 8 đơn mới nhất.

---

## 4. Hướng dẫn Triển khai lên Render / Railway

### Bước 1: Chuẩn bị các dịch vụ Cloud phụ trợ
1. **MongoDB Atlas:**
   - Tạo Cluster (M0 Free Tier).
   - Tại **Network Access**, thêm `0.0.0.0/0` (cho phép dải IP động của Render/Railway kết nối).
   - Lấy Connection String và gán vào `MONGO_URI`.
2. **Redis Cloud:**
   - Tạo Free Subscription trên Redis Cloud, lấy `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`.
3. **Cloudinary:** *(đã tích hợp qua PR #20 `feat/cloud-storage-cloudinary`)*
   - Lấy `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

### Bước 2: Tạo Web Service trên Render
1. Đăng nhập [Render Dashboard](https://dashboard.render.com) → **New +** → **Web Service**.
2. Kết nối repository GitHub `hanhhanh0508/vku-canteen-dorm`, chọn nhánh `main`.
3. Điền thông số cấu hình:
   - **Runtime:** `Node` (hoặc `Docker` sử dụng `backend/Dockerfile` sau khi merge nhánh Docker).
   - **Root Directory:** `backend`
   - **Build Command:** `npm ci`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/status`
4. Khai báo đầy đủ **Environment Variables**:
   - `NODE_ENV` = `production`
   - `PORT` = `5000` (hoặc để Render tự cấp qua `process.env.PORT`)
   - `MONGO_URI` = `<mongodb-atlas-uri>`
   - `JWT_SECRET` = `<random-strong-secret>`
   - `REDIS_HOST` = `<redis-cloud-host>`
   - `REDIS_PORT` = `<redis-cloud-port>`
   - `REDIS_PASSWORD` = `<redis-cloud-password>`
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
5. Nhấn **Deploy Web Service** và kiểm tra logs:
   - `✅ Kết nối Redis Adapter THÀNH CÔNG`
   - `✅ 1. Kết nối MongoDB Atlas THÀNH CÔNG!`
   - Mở `https://<your-app>.onrender.com/api/status` xác nhận trả về HTTP `200`, `mongodb.status: "connected"`, `redis.status: "connected"`.

### Bước 3: Thứ tự Merge nhánh an toàn trước khi Deploy
1. Merge `feat/cloud-storage-cloudinary` (Hưng) → cập nhật Cloudinary & `.env.example`.
2. Merge `feat/docker-canteen-ui` (Huyền) & `feat/cicd-student-cancel` (Lệ) → Docker + CI + UI Căn-tin/Sinh viên.
3. Merge `feat/cloud-deploy-docs` (Hạnh) → Healthcheck `/api/status`, Admin Dashboard nâng cao & Tài liệu kiến trúc/bảo vệ → Kích hoạt Auto-Deploy lên Render.
