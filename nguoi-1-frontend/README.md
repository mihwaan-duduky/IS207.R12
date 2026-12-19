# Sân Nhà — giao diện đặt sân cầu lông

HTML, CSS và JavaScript thuần, không cần npm hoặc bước build. Có trang chủ, đặt sân/ghép sân, đăng ký, đăng nhập, tài khoản, lịch sử, hội viên, đơn hàng, liên hệ, phản ánh và quản lý tại quầy. CSS chia theo từng khu vực, dùng font Barlow lưu trong dự án, hỗ trợ điện thoại và giao diện sáng/tối.

## Chạy giao diện

Trong thư mục chứa index.html, chạy:

```powershell
python -m http.server 8092 --bind 127.0.0.1
```

Mở http://127.0.0.1:8092/index.html. Đây là máy chủ phục vụ file tĩnh; các giao dịch cần API thật. Khi API chưa kết nối, giao diện hiển thị lỗi kết nối và không tạo giao dịch thành công.

## Ghép với backend của thành viên phụ trách dữ liệu

Mặc định mọi yêu cầu đi tới `/api` trên cùng máy chủ. Backend có thể phục vụ luôn thư mục này hoặc reverse proxy `/api` đến ứng dụng của nhóm. Đọc API-CONTRACT.md để triển khai đúng đường dẫn, request và response.

Nếu backend ở URL khác, đặt đoạn này trước thẻ script api.js trong các trang:

```html
<script>window.COURT_CONFIG = {apiBaseUrl: 'https://API-CUA-NHOM/api'};</script>
```

Cần cấu hình HTTPS, CORS theo đúng origin frontend, cookie phiên và CSRF khi triển khai. Mật khẩu, quyền nhân viên, giá, tồn kho, khóa lịch sân và đối soát tiền do backend kiểm tra. Giao diện không lưu tài khoản, mật khẩu, lịch đặt hoặc đơn hàng vào localStorage. Chỉ lựa chọn giao diện sáng/tối được lưu trên thiết bị.

## Thanh toán

payment.js dùng dữ liệu QR người nhận cung cấp. Chủ tài khoản hiển thị TRAN THE ANH, số tài khoản hiển thị 36819113688229. Định danh nhận tiền bên trong QR gốc là VQRQACZFK3540; giữ nguyên định danh này, không thay bằng số tài khoản hiển thị khi tạo QR.

Backend cấp `total`, `transferContent`, thời hạn và mã giao dịch cho từng yêu cầu. Có thể trả `paymentQrPayload` đã tạo trên server; frontend kiểm tra CRC, tài khoản nhận và số tiền. Khi không có payload, frontend tạo QR từ mẫu gốc, chèn số tiền và nội dung backend cấp, tính lại CRC. Không tạo QR nếu thiếu nội dung đối soát.

Nút kiểm tra thanh toán chỉ gọi API kiểm tra giao dịch. Backend xác minh tiền thực nhận, số tiền, nội dung và mã giao dịch ngân hàng trước khi trả trạng thái paid/booked/active. Không có thao tác tự đánh dấu đã thanh toán từ trình duyệt. Ngân hàng có thể có quy tắc riêng với QR định danh; cần kiểm tra QR bằng ứng dụng ngân hàng và môi trường đối soát của nhóm trước vận hành.

## Các trang

| File | Nghiệp vụ |
|---|---|
| index.html | Trang chủ, thông tin sân từ API, liên kết nghiệp vụ |
| booking.html | Tìm giờ, trạng thái sân, giữ chỗ, ghép sân, đặt trước dịch vụ, QR cọc |
| login.html / register.html | Đăng nhập, đăng ký tài khoản khách |
| account.html | Cập nhật thông tin, đổi mật khẩu, đăng xuất |
| history.html | Lịch sử, đổi giờ, xem khoản hoàn trước khi hủy, in biên nhận |
| membership.html | Gói tháng/quý, quyền lợi từ API, đăng ký và kiểm tra thanh toán |
| order.html | Danh mục, lọc, giỏ hàng, đơn hàng và QR thanh toán |
| contact.html | Địa chỉ, điện thoại, email, Facebook và gửi liên hệ |
| complaint.html | Phản ánh, tải tối đa 3 ảnh, theo dõi phản hồi |
| staff.html | Lịch sân, nhận sân, đặt tại quầy, dịch vụ, quyết toán, trả dụng cụ, bán hàng nhiều mặt hàng, nhập kho, doanh thu, trả lời phản ánh |
| policy.html | Chính sách đặt, hủy và hỗ trợ |

## Kiểm tra

```powershell
node checks.cjs
```

Kiểm tra biên tiền cọc, ngày giờ, QR/CRC/người nhận/số tiền, cookie/CSRF, upload, lỗi API, liên kết nội bộ và ID HTML. Các kiểm tra độc lập không ghi dữ liệu nghiệp vụ. Đã xem giao diện trang chủ, đặt sân, đăng ký và kiểm tra chặn trang nhân viên khi chưa kết nối được tài khoản.

Chưa kiểm thử tích hợp dữ liệu thật hoặc chuyển khoản thực tế vì backend của nhóm chưa được cung cấp. Không kèm database hoặc tài khoản tạo sẵn.

## Tài nguyên

- Font Barlow: giấy phép OFL trong assets/fonts/OFL.txt.
- QRCode.js: MIT, tác giả davidshimjs, giữ nguyên thông tin bản quyền trong vendor/qrcode.js.
- assets/court-hero.jpg là ảnh minh họa không gian sân; thay bằng ảnh chụp địa điểm khi có tài nguyên thực tế.
