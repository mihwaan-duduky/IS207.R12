# Backend & Database — Sân Nhà (Task 3)

Tài liệu cài đặt và chạy backend Node.js + SQL Server cho hệ thống đặt sân cầu lông **Sân Nhà**, triển khai đầy đủ theo `nguoi-1-frontend/API-CONTRACT.md`.

## 1. Khởi tạo cơ sở dữ liệu SQL Server

Mở **SQL Server Management Studio (SSMS)** hoặc dùng `sqlcmd` để chạy file `database/setup.sql` (script hỗ trợ chạy lại nhiều lần, tự tạo database `QuanLySanCauLong` hoặc nâng cấp từ `SQLQuery1.sql`):

```powershell
sqlcmd -S localhost -U sa -P YourStrongPassword123 -C -i database\setup.sql
```

*(Nếu dùng Windows Authentication: `sqlcmd -S localhost -E -C -i database\setup.sql`)*

## 2. Cấu hình môi trường (`.env`)

Sao chép `.env.example` thành `.env` (nếu chưa có) và chỉnh thông tin kết nối SQL Server:

```env
PORT=3000
DB_SERVER=localhost
DB_PORT=1433
DB_DATABASE=QuanLySanCauLong
DB_USER=sa
DB_PASSWORD=YourStrongPassword123
DB_ENCRYPT=false
DB_TRUST_SERVER_CERTIFICATE=true
BANK_WEBHOOK_SECRET=sannha-webhook-secret
DEV_AUTO_CONFIRM_PAYMENT=true
```

- `DEV_AUTO_CONFIRM_PAYMENT=true`: hỗ trợ bấm nút **Kiểm tra thanh toán** để xác nhận nhanh khi test/chấm đồ án mà chưa nối webhook ngân hàng thật.
- Đặt `DEV_AUTO_CONFIRM_PAYMENT=false` khi kiểm thử webhook ngân hàng (`POST /api/webhooks/bank` kèm header `X-Webhook-Secret`) hoặc xác nhận thủ công từ nhân viên (`POST /api/staff/payments/confirm-transfer`).

## 3. Cài đặt thư viện & chạy server

```powershell
npm.cmd install
node server.js
```

Mở trình duyệt tại: `http://localhost:3000`

## 4. Tài khoản mặc định (trong `database/setup.sql`)

| Vai trò | Email | Mật khẩu |
|---|---|---|
| Khách hàng | `khach@sannha.vn` | `Khach1234` |
| Nhân viên | `nhanvien@sannha.vn` | `NhanVien1234` |
| Quản lý | `admin@sannha.vn` | `Admin1234` |

## 5. Kiểm thử tự động

```powershell
node nguoi-1-frontend/checks.cjs
node tests/verify.cjs
```
