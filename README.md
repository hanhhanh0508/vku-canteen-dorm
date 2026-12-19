# VKU Canteen & Dorm Delivery

Hệ thống đặt đồ ăn trực tuyến và giao hàng nội khu Ký túc xá Trường Đại học Công nghệ Thông tin và Truyền thông Việt - Hàn (VKU), được thiết kế theo định hướng **Cloud-Native / Multi-Cloud Hybrid PaaS** với **Node.js + Express 5**, **MongoDB Atlas**, **Socket.io + Redis Cloud Adapter** và **RBAC 4 vai trò**.

---

## 1. Kiến trúc Cloud tổng quan (Multi-Cloud / Hybrid PaaS)

```mermaid
flowchart LR
    subgraph Clients["Người dùng (Browser / Mobile)"]
        ST["Sinh viên (/student.html)"]
        CT["Chủ Căn-tin (/canteen.html)"]
        SH["Shipper (/admin-shipper.html)"]
        AD["Admin (/admin-shipper.html)"]
    end

    subgraph CI["CI/CD & Source Control"]
        GH["GitHub Repo"] --> GHA["GitHub Actions CI\n(node --check + npm test)"]
        GHA -->|Deploy khi merge main| PAAS
    end

    subgraph PAAS["Compute Tier - Cloud PaaS (Render / Railway)"]
        APP["Node.js 20 + Express 5\nREST API + Static Portal + Socket.io\nHealth Check: GET /api/status"]
    end

    subgraph CloudServices["Managed Cloud Services"]
        MDB[("MongoDB Atlas\n(Database-as-a-Service)")]
        RDS[("Redis Cloud\n(Socket.io Pub/Sub Adapter\n+ In-memory Fallback)")]
        CLD[("Cloudinary\n(Object Storage - Ảnh món ăn)")]
    end

    Clients <-->|"HTTPS REST + WSS Socket.io"| APP
    APP <-->|"Mongoose TLS"| MDB
    APP <-->|"ioredis Pub/Sub"| RDS
    APP -->|"HTTPS Upload / CDN URL"| CLD
```

### 3 Trụ cột Cloud-Native của đồ án
1. **Stateless Container (Phi trạng thái):** Tách lưu trữ tệp ảnh món ăn lên Object Storage (Cloudinary) thay vì đĩa cục bộ, kết hợp đồng bộ Socket.io qua Redis Cloud Adapter để sẵn sàng restart container hoặc mở rộng ngang (Horizontal Scaling).
2. **Containerization & CI/CD:** Tích hợp GitHub Actions (`.github/workflows/ci.yml`) tự động kiểm tra cú pháp (`node --check`) và chạy bộ test tự động (`npm test`) trên mỗi Push/PR vào `main`, sẵn sàng đóng gói Docker khi ghép nhánh hạ tầng Container.
3. **Cloud PaaS & Observability:** Triển khai lên Cloud PaaS (Render/Railway) kết hợp endpoint giám sát `GET /api/status` kiểm tra trực tiếp `mongoose.connection.readyState`, `ping()` tới Redis Adapter, `uptime` và bộ nhớ tiến trình.

---

## 2. Công nghệ & Thành phần chính

| Tầng | Công nghệ sử dụng | Vai trò trong hệ thống |
| :--- | :--- | :--- |
| **Backend Runtime** | Node.js 20+, Express 5 (`express@^5.3.0`) | RESTful API, phục vụ static frontend (`backend/public/`), xác thực JWT |
| **Real-time** | Socket.io (`socket.io@^4.8.4`) + `@socket.io/redis-adapter` + `ioredis` | Cập nhật trạng thái đơn 3 chặng, trạng thái mở/đóng quán & hết món tức thì |
| **Database** | MongoDB Atlas + Mongoose (`mongoose@^9.11.2`) | Lưu trữ `User`, `Canteen`, `Category`, `Food`, `Order` với atomic update |
| **Auth & Security** | JWT (`jsonwebtoken`), `bcryptjs`, `cors`, RBAC middleware | Phân quyền 4 vai trò: `student`, `canteen_owner`, `shipper`, `admin` |
| **Frontend** | HTML5, CSS3, Bootstrap 5.3, Vanilla JS | 4 trang portal cô lập phiên qua `sessionStorage` phục vụ demo đa tab |
| **Testing & CI** | Node built-in Test Runner (`node --test`), GitHub Actions | Unit test validation, vòng đời đơn hàng, smoke test API & RBAC |

---

## 3. Luồng nghiệp vụ Real-time 3 chặng

```mermaid
sequenceDiagram
    actor SV as Sinh viên (student.html)
    participant API as Express API + Socket.io
    actor CT as Chủ Căn-tin (canteen.html)
    actor SH as Shipper (admin-shipper.html)

    SV->>API: POST /api/orders (tính tổng tiền từ DB)
    API-->>CT: Emit order:new & order_created (room canteen_<id>)
    CT->>API: PATCH /api/canteen-orders/:id/status (Chờ xác nhận -> Đang chế biến)
    API-->>SV: Emit order_status_updated (room student_<id>)
    CT->>API: PATCH /api/canteen-orders/:id/status (Đang chế biến -> Sẵn sàng giao)
    API-->>SV: Emit order_status_updated
    API-->>SH: Emit order_ready (room shippers_dorm_vku)
    SH->>API: PATCH /api/shipper/orders/:id/accept (Atomic findOneAndUpdate)
    API-->>SV: Emit order_status_updated (Đang giao)
    SH->>API: PATCH /api/shipper/orders/:id/complete
    API-->>SV: Emit order_completed & order_status_updated (Hoàn thành)
```

---

## 4. Danh sách API Endpoints chính

| Nhóm | Method & Endpoint | Quyền truy cập | Mô tả |
| :--- | :--- | :--- | :--- |
| **Observability** | `GET /api/status` | Public | Health check MongoDB Atlas, Redis Adapter (`PING`), `uptime`, memory |
| **Admin Overview** | `GET /api/status/admin/overview` | `admin` | Thống kê tổng quan đơn hàng, doanh thu và đơn gần nhất toàn hệ thống |
| **Realtime Status** | `PATCH /api/status/canteen`, `PATCH /api/status/food` | Public/Internal | Phát sự kiện real-time đóng/mở quán và hết món |
| **Auth** | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `PUT /api/auth/profile` | Public / Token | Đăng ký, đăng nhập, xem/cập nhật hồ sơ cá nhân |
| **Canteens & Menu** | `GET /api/canteens`, `GET /api/categories`, `GET /api/categories/search`, `GET /api/foods` | Public / Token | Tra cứu căn-tin, danh mục, tìm kiếm thực đơn |
| **Student Orders** | `POST /api/orders`, `GET /api/orders/my-orders`, `GET /api/orders/:id`, `PATCH /api/orders/:id/cancel` | `student` (và role liên quan khi xem chi tiết) | Đặt đơn KTX, xem lịch sử, hủy đơn khi còn `Chờ xác nhận` |
| **Canteen Orders** | `GET /api/canteen-orders`, `PATCH /api/canteen-orders/:id/status` | `canteen_owner` | Xem đơn theo quán, chuyển `Đang chế biến` / `Sẵn sàng giao` |
| **Shipper & Admin** | `GET /api/shipper/orders`, `PATCH /api/shipper/orders/:id/accept`, `PATCH /api/shipper/orders/:id/complete` | `shipper` / `admin` | Nhận đơn atomic (chống 2 shipper tranh đơn) & hoàn tất giao |
| **Admin Users** | `GET /api/shipper/admin/users`, `PATCH /api/shipper/admin/users/:id/status` | `admin` | Duyệt (`active`), khóa (`locked`) tài khoản người dùng |

---

## 5. Cài đặt & Chạy cục bộ (Local Development)

### Yêu cầu môi trường
- **Node.js >= 20** và **npm**
- Tài khoản **MongoDB Atlas** (hoặc MongoDB local)
- *(Tùy chọn)* **Redis Cloud** — nếu chưa cấu hình hoặc xác thực thất bại, server tự động chuyển sang **Socket.io In-memory Adapter** để không làm sập ứng dụng.

### Cấu hình biến môi trường (`backend/.env`)
Tạo file `backend/.env` (không commit file `.env` lên Git):

```env
PORT=5000
NODE_ENV=development
MONGO_URI=<your_mongodb_atlas_connection_string>
JWT_SECRET=<your_strong_jwt_secret>

# Redis Cloud (tùy chọn - fallback In-memory nếu thiếu/lỗi)
REDIS_HOST=<your_redis_host>
REDIS_PORT=<your_redis_port>
REDIS_PASSWORD=<your_redis_password>

# Cloudinary Object Storage (dành cho tích hợp lưu trữ ảnh đám mây)
CLOUDINARY_CLOUD_NAME=<your_cloud_name>
CLOUDINARY_API_KEY=<your_api_key>
CLOUDINARY_API_SECRET=<your_api_secret>
```

### Khởi chạy server & kiểm thử
```bash
cd backend
npm install
npm run dev
```

Mở trình duyệt tại `http://localhost:5000`:
- Cổng đăng nhập chung: `http://localhost:5000/index.html`
- Giao diện Sinh viên: `http://localhost:5000/student.html`
- Giao diện Chủ Căn-tin: `http://localhost:5000/canteen.html`
- Giao diện Admin & Shipper: `http://localhost:5000/admin-shipper.html`
- Endpoint kiểm tra sức khỏe hệ thống: `http://localhost:5000/api/status`

Chạy kiểm tra cú pháp và toàn bộ test suite:
```bash
cd backend
npm test
```

---

## 6. Triển khai Cloud PaaS (Render / Railway)

Xem hướng dẫn chi tiết kiến trúc và các bước deploy trên Cloud tại [docs/cloud-architecture.md](docs/cloud-architecture.md) và kịch bản demo bảo vệ tại [docs/defense-script.md](docs/defense-script.md).

**Cấu hình nhanh trên Render Web Service:**
- **Root Directory:** `backend` (hoặc build từ `backend/Dockerfile` sau khi merge nhánh Docker)
- **Build Command:** `npm ci`
- **Start Command:** `npm start` (`node src/server.js`)
- **Health Check Path:** `/api/status`
- **Environment Variables:** `NODE_ENV=production`, `MONGO_URI`, `JWT_SECRET`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `CLOUDINARY_*`

---

## 7. Phân công nhóm & Quy trình Git

| Thành viên | Nhánh Git | Phạm vi phụ trách |
| :--- | :--- | :--- |
| **Hạnh** | `feat/cloud-deploy-docs` | Cloud PaaS Deploy, Healthcheck `/api/status`, Dashboard Admin nâng cao (lọc trạng thái tài khoản & thống kê đơn hàng), Tài liệu kiến trúc & Kịch bản bảo vệ |
| **Hưng** | `feat/cloud-storage-cloudinary` | Stateless Storage với Cloudinary, Socket.io real-time đóng/mở quán, `.env.example` |
| **Huyền** | `feat/docker-canteen-ui` | Dockerization (`Dockerfile`, `docker-compose.yml`, `.dockerignore`), UI nút Đóng/Mở quán & Thống kê doanh thu Căn-tin |
| **Lệ** | `feat/cicd-student-cancel` | GitHub Actions CI (`.github/workflows/ci.yml`), bộ test tự động (`backend/tests/orderLifecycle.test.js`), UI Hủy đơn Sinh viên |
