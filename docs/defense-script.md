# Kịch bản Thuyết trình, Demo 3 Tab & Kiểm thử Chịu lỗi — VKU Canteen & Dorm Delivery

Tài liệu phục vụ buổi bảo vệ đồ án môn **Điện toán Đám mây**, bao gồm:
1. Đề cương Slide thuyết trình (9 slide).
2. Kịch bản Demo End-to-End 3 tab + Cloud Dashboard.
3. Kịch bản Kiểm thử Chịu lỗi (Fault Tolerance) & Tranh chấp đồng thời.
4. Bộ câu hỏi Vấn đáp thường gặp và hướng trả lời ăn điểm.

---

## 1. Đề cương Slide Thuyết trình (9 Slides)

| Slide | Tiêu đề | Nội dung trọng tâm |
| :--- | :--- | :--- |
| **1** | **Giới thiệu đề tài & Nhóm thực hiện** | Tên đề tài: *VKU Canteen & Dorm Delivery*; Bối cảnh đặt món KTX tại VKU; Phân công 4 thành viên (25% mỗi người). |
| **2** | **Bài toán & Yêu cầu Cloud-Native** | Giờ cao điểm nhiều sinh viên đặt món cùng lúc, nhiều shipper tranh đơn, cần đồng bộ trạng thái real-time và không mất dữ liệu khi container khởi động lại. |
| **3** | **Kiến trúc Multi-Cloud / Hybrid PaaS** | Trình chiếu sơ đồ kiến trúc: Render/Railway (PaaS Compute) + MongoDB Atlas (DBaaS) + Redis Cloud (Pub/Sub Cache) + Cloudinary (Object Storage) + GitHub Actions (CI). |
| **4** | **Thiết kế Stateless & Containerization** | Nguyên lý 12-Factor App: tách ảnh sang Object Storage, tách Socket state sang Redis Adapter; tối ưu Docker image Alpine & non-root `USER node`. |
| **5** | **Đồng bộ Real-time & Chống tranh chấp (Concurrency)** | Luồng Socket.io 3 chặng (`order_created` → `order_ready` → `order_completed`); Atomic update `findOneAndUpdate` chống 2 shipper nhận cùng 1 đơn; tính giá từ DB. |
| **6** | **Observability & Cơ chế Tự phục hồi (Fault Tolerance)** | Endpoint `GET /api/status` đo trạng thái MongoDB Atlas, Redis `PING`, uptime; cơ chế Graceful Fallback từ Redis sang In-memory Socket khi Redis gặp sự cố. |
| **7** | **CI/CD & Kiểm thử tự động** | Pipeline GitHub Actions (`node --check`, `npm test`) chặn lỗi cú pháp và lỗi nghiệp vụ trước khi deploy lên Cloud Production. |
| **8** | **Demo trực tiếp trên Public URL** | Trình diễn luồng đặt/hủy đơn – chế biến – giao hàng real-time trên URL Cloud kết hợp theo dõi MongoDB Atlas, Redis Cloud & `/api/status`. |
| **9** | **Tổng kết & Hướng phát triển** | Kết quả đạt được; hướng mở rộng: Auto-scaling đa instance, thanh toán QR/VNPay webhook, thông báo đẩy PWA. |

---

## 2. Kịch bản Demo 3 Tab Song song & Cloud Observability

### Chuẩn bị trước giờ bảo vệ (Checklist 5 phút)
1. Mở Public URL Cloud (`https://<ten-app>.onrender.com`) hoặc local `http://localhost:5000`.
2. Kiểm tra `GET /api/status` trả về `200 OK`, `mongodb.status = "connected"`, `redis.status = "connected"`.
3. Chuẩn bị **4 cửa sổ/thiết bị** theo phân vai nhóm:
   - **Thiết bị/Tab 1 (Lệ — Sinh viên):** Đăng nhập role `student` tại `/student.html`.
   - **Thiết bị/Tab 2 (Huyền — Chủ Căn-tin):** Đăng nhập role `canteen_owner` tại `/canteen.html`.
   - **Thiết bị/Tab 3 (Hạnh — Shipper & Admin):** Mở 2 tab: 1 tab đăng nhập `shipper`, 1 tab đăng nhập `admin` tại `/admin-shipper.html` *(nhờ cô lập phiên qua `sessionStorage`, mỗi tab giữ nguyên vai trò riêng)*.
   - **Thiết bị 4 (Hưng — Cloud Monitor):** Mở sẵn Dashboard của **Render/Railway**, **MongoDB Atlas**, **Redis Cloud** và **Cloudinary** để đối chiếu dữ liệu trực tiếp.

### Các bước diễn tập Live Demo (3–4 phút)
1. **Bước 1 — Quan sát Health Check & Admin Dashboard (Hạnh):**
   - Mở Tab `admin` tại `/admin-shipper.html`.
   - Chỉ vào thanh **☁️ Cloud Health** hiển thị `MongoDB: connected`, `Redis: connected (PONG)`, `Uptime`, đồng thời bấm **Check `/api/status`** để chứng minh hệ thống đang nối thật tới dịch vụ Cloud.
   - Chỉ vào mục **System-wide order overview** và **Bộ lọc trạng thái tài khoản** (`All / Pending / Active / Locked`) — thử lọc tài khoản `Pending` hoặc duyệt/khóa một tài khoản mẫu.
2. **Bước 2 — Sinh viên đặt đơn (Lệ):**
   - Trên Tab `student.html`, chọn Căn-tin đang mở cửa, thêm món vào giỏ, nhập `Khu A`, phòng `P.302`, SĐT hợp lệ và bấm **Đặt hàng**.
   - **Điểm nhấn quan sát:** Ngay lập tức Tab `canteen.html` (Huyền) nhận thông báo đơn mới (`Chờ xác nhận`) không cần tải lại trang.
3. **Bước 3 — Căn-tin chế biến & sẵn sàng giao (Huyền):**
   - Trên Tab `canteen.html`, chuyển đơn từ `Chờ xác nhận` → `Đang chế biến` → `Sẵn sàng giao`.
   - *(Có thể demo thêm nút gạt đóng/mở quán để Tab Sinh viên tự khóa nút đặt hàng tức thì).*
   - **Điểm nhấn quan sát:** Tab Sinh viên nhảy trạng thái xanh real-time; Tab Shipper (Hạnh) lập tức hiện thông báo có đơn mới sẵn sàng giao.
4. **Bước 4 — Shipper nhận đơn & hoàn tất giao hàng (Hạnh):**
   - Trên Tab `shipper`, bấm **Accept order** (`Đang giao`), sau đó bấm **Complete delivery** (`Hoàn thành`).
   - **Điểm nhấn quan sát:** Tab Sinh viên chuyển sang `Hoàn thành`; Tab Admin bấm Refresh thấy tổng số đơn hoàn thành và doanh thu hệ thống tăng tương ứng; Hưng mở MongoDB Atlas xác nhận bản ghi `Order` đã cập nhật `status: "Hoàn thành"`.

---

## 3. Kịch bản Kiểm thử Chịu lỗi (Fault Tolerance Scenarios)

| Kịch bản sự cố | Cách kích hoạt khi demo / kiểm thử | Hành vi kỳ vọng của hệ thống | Cơ chế kỹ thuật bảo vệ |
| :--- | :--- | :--- | :--- |
| **FT-01: Redis Cloud gián đoạn / sai mật khẩu** | Khởi động server với `REDIS_PASSWORD` sai hoặc ngắt kết nối Redis | Server **không crash**, ghi cảnh báo và tự chuyển sang Socket.io In-memory; `/api/status` trả `200` với `redis.status: "in-memory"` | `lazyConnect: true`, `retryStrategy: () => null`, `.catch()` fallback trong `server.js` |
| **FT-02: Hai Shipper bấm nhận cùng 1 đơn** | Hai tab Shipper cùng mở danh sách đơn `Sẵn sàng giao` và bấm **Accept order** đồng thời | Shipper 1 nhận thành công (`200`), Shipper 2 nhận thông báo xung đột (`409 Conflict`: *"Đơn hàng vừa được Shipper khác nhận!"*) | `Order.findOneAndUpdate({ _id, status: 'Sẵn sàng giao' }, ...)` (Atomic Update ở MongoDB) |
| **FT-03: Sinh viên hủy đơn ngay sau khi Căn-tin đã xác nhận** | Tab Sinh viên chưa kịp F5, bấm **Hủy đơn** sau khi Căn-tin đã bấm `Đang chế biến` | Backend từ chối với mã `400`, giữ nguyên đơn đang chế biến | Kiểm tra `order.status !== 'Chờ xác nhận'` tại `orderController.cancelOrder` |
| **FT-04: Container Cloud khởi động lại (Restart)** | Trigger Manual Restart trên Render Dashboard | Dữ liệu đơn hàng, tài khoản vẫn còn nguyên trên MongoDB Atlas; ảnh món ăn từ Cloudinary không bị mất | Kiến trúc **Stateless Container** tách State ra DBaaS & Object Storage |
| **FT-05: Client sửa giá món ở Frontend** | Dùng Postman/DevTools sửa `price: 1` trong payload `POST /api/orders` | Tổng tiền đơn hàng vẫn tính đúng theo giá gốc trong MongoDB Atlas | Server-side calculation trong `orderController.createOrder` |

---

## 4. Bộ Câu hỏi Vấn đáp Dự kiến (Q&A)

1. **Hỏi:** *Tại sao không lưu ảnh trực tiếp vào thư mục `uploads/` trên Render mà phải dùng Cloudinary?*
   - **Đáp:** Container trên Cloud PaaS (Render/Railway) dùng hệ thống tệp tạm thời (ephemeral disk). Khi container restart, redeploy hoặc scale thành nhiều instance, file ghi cục bộ sẽ bị xóa hoặc không đồng bộ giữa các máy. Chuyển ảnh sang Cloudinary (Object Storage) đảm bảo ứng dụng tuân thủ nguyên lý **Stateless** của 12-Factor App.
2. **Hỏi:** *Redis Cloud trong hệ thống này dùng để làm gì? Nếu Redis sập thì ứng dụng có chết không?*
   - **Đáp:** Redis Cloud đóng vai trò làm Pub/Sub Backbone cho `@socket.io/redis-adapter`, giúp nhiều instance Node.js có thể phát sự kiện Socket.io tới đúng phòng của sinh viên/căn-tin/shipper. Khi Redis mất kết nối lúc khởi động, hệ thống có cơ chế **Graceful Fallback** tự chuyển về Socket.io In-memory mặc định và báo rõ trạng thái qua `/api/status` để dịch vụ vẫn vận hành liên tục.
3. **Hỏi:** *Làm sao Cloud Hosting biết container đang sống thật chứ không bị treo kết nối Database?*
   - **Đáp:** Chúng em cấu hình Health Check Probe trỏ vào `GET /api/status`. Endpoint này kiểm tra trực tiếp `mongoose.connection.readyState` của MongoDB Atlas và thực hiện lệnh `PING` (kèm timeout `1500ms`) tới `pubClient` của Redis Adapter, đồng thời trả về `uptime` và bộ nhớ tiến trình.
4. **Hỏi:** *Vì sao nhóm chạy được demo 3–4 vai trò trên cùng một trình duyệt mà không bị ghi đè đăng nhập?*
   - **Đáp:** Tầng frontend ưu tiên lưu và đọc token theo từng tab bằng `sessionStorage` (kết hợp `portal.js`), nhờ đó Tab Sinh viên, Tab Căn-tin và Tab Admin/Shipper giữ phiên độc lập trong cùng một trình duyệt.
