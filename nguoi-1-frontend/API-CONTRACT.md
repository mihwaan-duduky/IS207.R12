# Hợp đồng API — giao diện Sân Nhà

Tài liệu bàn giao cho thành viên phụ trách backend/database. Frontend gọi trực tiếp các đường dẫn dưới đây, không có nguồn dữ liệu thay thế khi API lỗi. Tiền và trạng thái cuối cùng do server quyết định.

## 1. Quy ước

- Base URL `/api`, cấu hình qua window.COURT_CONFIG.apiBaseUrl trước khi tải api.js.
- Request/response JSON UTF-8; danh sách trả mảng trực tiếp, không bọc `{data: ...}`. Upload dùng multipart/form-data. POST/PUT/PATCH trả JSON hoặc 204 khi không có nội dung.
- Cookie phiên HttpOnly, Secure khi dùng HTTPS, SameSite phù hợp. `credentials: include`. Nếu dùng CSRF, server cấp cookie `XSRF-TOKEN`, frontend gửi header `X-XSRF-TOKEN` cho thao tác ghi.
- GET `/auth/me` trả người dùng trực tiếp, 401 khi chưa đăng nhập. Không trả 200 với HTML đăng nhập.
- Lỗi: HTTP 400/401/403/404/409/422/429/500 và `{message: string}`. Không tiết lộ stack/SQL. Tất cả API cá nhân kiểm tra chủ sở hữu; `/staff/*` bắt buộc quyền staff/admin.
- Ngày `YYYY-MM-DD`, giờ `HH:mm`, nghiệp vụ theo Asia/Ho_Chi_Minh. Timestamp trả Unix milliseconds hoặc ISO 8601 có offset; `start`, `end` và `expiresAt` ưu tiên milliseconds. Tiền nguyên VND, số lượng nguyên dương. Escape/validate ở server.
- Request có `requestId` là khóa chống ghi trùng. Server phải lưu kết quả theo người dùng + loại thao tác + khóa, xử lý atomic, trả lại cùng kết quả khi retry. Payload khác với cùng khóa trả 409.
- Giá, tiền cọc, tổng thanh toán, quyền lợi hội viên và tồn kho phải tính lại ở server. Không tin số tiền hoặc quyền gửi từ client.

## 2. Kiểu dữ liệu chung

```typescript
type User = {id:string, fullName:string, email:string, phone:string, role:'customer'|'staff'|'admin'};
type Product = {id:string, name:string, type:'food'|'rental'|'sale', price:number, stock:number};
type Payment = {
  id:string, total:number, status:string, transferContent:string,
  expiresAt:number, paymentQrPayload?:string
};
type Booking = Payment & {
  courtId:string, courtName:string, start:number, end:number,
  minutes:number, deposit:number, serviceFee:number, rentalFee:number,
  allowJoin:boolean, parentId:string|null, createdAt:number,
  services:Array<Product & {quantity:number}>
};
type Receipt = {
  id:string,status:string,total:number,createdAt:number, customerName:string, paidAmount:number, balance:number,
  payment?:Payment,
  lines:Array<{name:string,quantity:number,unitPrice:number,total:number}>
};
```

## 3. Thông tin sân và tài khoản

| Method | Đường dẫn | Request → response |
|---|---|---|
| GET | /venue | `{address,phone,email,facebookUrl,openingHours,courtCount,minHourlyRate}` |
| POST | /auth/register | `{fullName,email,phone,password,terms:true}` → `{message}`; chỉ tạo customer, lưu mật khẩu đã băm |
| POST | /auth/login | `{email,password}` → User, cấp cookie phiên |
| GET | /auth/me | User |
| PATCH | /auth/profile | `{fullName,phone}` → User |
| POST | /auth/change-password | `{currentPassword,newPassword}` → `{message}` hoặc 204 |
| POST | /auth/logout | Hủy phiên → 204 |

Không phân quyền bằng thông tin từ trình duyệt. Rate limit đăng nhập, đăng ký và liên hệ. Nếu quy trình của nhóm có xác minh email, /auth/register trả message hướng dẫn sau khi gửi email thật.

## 4. Đặt và ghép sân

| Method | Đường dẫn | Request → response |
|---|---|---|
| GET | /courts/availability?day=&startTime=&endTime=&join= | Array CourtAvailability bên dưới |
| GET | /services | Product[] dịch vụ được đặt trước |
| POST | /bookings/quote | BookingInput → Quote |
| POST | /bookings/holds | BookingInput + requestId → Booking |
| GET | /bookings/mine | Booking[] của phiên hiện tại, mới nhất trước |
| GET | /bookings/:id | Booking của người đặt |
| DELETE | /bookings/holds/:id | Giải phóng giữ chỗ và dịch vụ → Booking có status cancelled/expired |
| POST | /bookings/:id/payment-check | Kiểm tra đối soát → Booking mới nhất, không nhận status từ client |
| GET | /bookings/:id/cancellation-quote | `{refundAmount:number,reason:string}` |
| POST | /bookings/:id/cancel | `{reason,refundMethod:'bank'|'balance',bankDetails,requestId}` → `{message,status,refundAmount}` |
| POST | /bookings/:id/reschedule | `{day,startTime,endTime,requestId}` → `{message}` hoặc Booking |
| GET | /bookings/:id/receipt | Receipt |

```typescript
type BookingInput = {
  day:string, startTime:string, endTime:string, courtId:string,
  join:boolean, allowJoin:boolean, services:Array<{id:string,quantity:number}>
};
type Quote = {
  start:number,end:number,minutes:number,courtId:string,courtName:string,
  deposit:number,serviceFee:number,total:number,rentalFee:number,services:Product[],parentId:string|null
};
type CourtAvailability = {
  id:string,name:string,hourlyRate:number,floor:string,
  status:'available'|'booked'|'holding'|'can_join'|'disabled',
  end?:number,expiresAt?:number,parentId?:string,freePlaces?:number
};
```

Sân available/can_join được chọn; booked hiển thị giờ trả, holding hiển thị thời hạn, disabled không ghép được. Backend kiểm tra lịch giao nhau bằng khoảng nửa mở [start,end), sức chứa và khung ghép nằm trong lịch gốc. Số người ghép và cách chia tiền theo chính sách nhóm, không hard-code sức chứa trong frontend.

Tạo hold và giữ tồn kho trong transaction, chống hai người lấy cùng sân/dịch vụ. Thời hạn tối đa 15 phút, server tự giải phóng khi hết hạn; countdown trình duyệt chỉ hiển thị. Kiểm tra giờ hoạt động từ cấu hình backend.

Tiền cọc thường: 50.000 cho tối đa 120 phút; phần sau 120 phút, mỗi giờ thêm 50.000; phần lẻ đến 30 phút không tăng, từ 31 phút tăng 50.000. Hội viên có thể có ưu đãi backend trả trong quote. Dịch vụ thu 100% khi đặt; total = deposit + serviceFee. Quyết toán trừ đúng khoản đã nhận.

Hủy trước ít nhất 2 giờ được hoàn/bảo lưu cọc; dưới 2 giờ hoặc không đến mất cọc. Server quyết định khoản hoàn sau khi xét dịch vụ đã sử dụng. Đổi giờ phải khóa lịch mới và giải phóng lịch cũ atomic; trả 409 nếu không đủ điều kiện. Nếu đổi giờ phát sinh tiền, backend cần bổ sung quy trình thanh toán chênh lệch tương ứng trước khi vận hành chính sách này.

## 5. Thanh toán ngân hàng

QR gốc người nhận cung cấp:

```text
00020101021138570010A000000727012700069704220113VQRQACZFK35400208QRIBFTTA53037045802VN62150107NPS686908006304BCA7
```

Trường 38 chứa định danh nhận VQRQACZFK3540 và BIN 970422. Thông tin hiển thị trên ảnh: TRAN THE ANH, 36819113688229. Giữ nguyên người nhận. Mỗi Payment phải có total và transferContent duy nhất do backend tạo, nội dung ASCII 1–50 ký tự `[A-Za-z0-9 ._-]`. Backend có thể cấp paymentQrPayload; frontend kiểm tra CRC, người nhận và số tiền.

Đối soát webhook ngân hàng/cổng thu hoặc nhân viên có quyền kiểm tra sao kê ở hệ thống backend. Xác minh chữ ký, mã giao dịch duy nhất, số tiền và nội dung; chống xử lý webhook lặp. Không đưa khóa ngân hàng vào JavaScript. API payment-check chỉ đọc/kiểm tra giao dịch được xác minh, tuyệt đối không gán paid vì người dùng bấm nút. QR hết hạn cần đối soát trường hợp chuyển chậm, trả pending/expired và xử lý hoàn nếu lịch sân không còn.

## 6. Hội viên

| Method | Đường dẫn | Request → response |
|---|---|---|
| GET | /memberships/plans | Array `{id,name,prices:{month:number,quarter:number},benefits:string[]}` |
| GET | /memberships/mine | `{planName,status,expiresAt}` hoặc JSON null |
| POST | /memberships/purchases | `{planId,period:'month'|'quarter',requestId}` → Payment |
| POST | /memberships/purchases/:id/payment-check | Payment, active chỉ khi đối soát xong |

Basic/VIP/Pro/VVIP, giảm giá 5–15%, ưu tiên giờ cao điểm, miễn/giãn cọc và quyền lợi nước/vợt do bảng chính sách backend quản lý. Frontend hiển thị danh sách thực trả về; không gán gói hoặc quyền lợi tại client.

## 7. Đơn hàng, liên hệ và phản ánh

| Method | Đường dẫn | Request → response |
|---|---|---|
| GET | /products | Product[] |
| POST | /orders | `{items:[{id,quantity}],bookingId:string|null,note,requestId}` → Payment |
| GET | /orders/mine | Array Payment + createdAt |
| GET | /orders/:id | Payment |
| POST | /orders/:id/payment-check | Payment |
| POST | /contacts | `{fullName,email,phone,message}` → `{message}` |
| POST | /uploads | multipart field `file` → `{id:string}` |
| POST | /complaints | `{bookingId,category,subject,message,attachments:string[]}` → `{id,status}` |
| GET | /complaints/mine | Array `{id,subject,message,status,createdAt,reply?:string}` |

Ảnh upload JPG/PNG/WebP, tối đa 5 MB/ảnh, tối đa 3 ảnh/phản ánh. Backend kiểm tra nội dung thực, quyền sở hữu upload, kích thước, lưu ngoài thư mục thực thi. POST /complaints liên kết các id ảnh đã upload. Dọn upload chưa được liên kết. Danh mục dịch vụ phân biệt hàng tiêu hao và dụng cụ thuê.

## 8. Nhân viên

Tất cả endpoint mục này yêu cầu staff/admin, kiểm tra tại server cho mỗi request.

| Method | Đường dẫn | Request → response |
|---|---|---|
| GET | /staff/products | Product[] gồm cả hàng nhập kho |
| GET | /staff/bookings?day= | Array Booking + customerName |
| POST | /staff/bookings/:id/check-in | `{requestId}` → Booking |
| GET | /staff/courts/availability?day=&startTime=&endTime= | CourtAvailability[], hỗ trợ khách nhận sân ngay |
| POST | /staff/bookings | `{customerName,phone,day,startTime,endTime,courtId,arrival:'now'|'reservation',requestId}` → Booking |
| POST | /staff/bookings/:id/payment-check | Booking |
| GET | /staff/bookings/:id/details | Receipt |
| POST | /staff/bookings/:id/services | `{serviceId,quantity,requestId}` → `{message}` |
| POST | /staff/bookings/:id/settlement-quote | `{id,total,paidAmount,balance}`; id là mã báo giá ngắn hạn |
| POST | /staff/bookings/:id/settle | `{quoteId,paymentMethod:'cash'|'transfer',requestId}` → Receipt |
| GET | /staff/rentals?status=outstanding | Array `{id,bookingId,name,outstandingQuantity}` |
| POST | /staff/rentals/:id/returns | `{quantity,condition:'good'|'damaged',note,requestId}` → `{message}` |
| POST | /staff/sales | `{customerName,items:[{id,quantity}],paymentMethod,requestId}` → Receipt |
| POST | /staff/payments/:id/payment-check | Payment/Receipt |
| GET | /staff/inventory | Array `{id,name,available,rented}` |
| POST | /staff/stock-receipts | `{supplier,reference,items:[{id,quantity,unitCost}],requestId}` → `{id}` |
| GET | /staff/revenue?from=&to= | Revenue bên dưới |
| GET | /staff/complaints | Array `{id,customerName,subject,message,status}` |
| POST | /staff/complaints/:id/reply | `{reply,status:'processing'|'resolved'}` → `{message}` |

```typescript
type Revenue = {
  deposits:number,courtBalance:number,services:number,sales:number,
  memberships:number,refunds:number,total:number,
  daily:Array<{day:string,total:number}>
};
```

Quyết toán có báo giá ngắn hạn; từ chối nếu báo giá hết hiệu lực hoặc dịch vụ thay đổi. Cash cần quyền nhân viên và ghi nhật ký thu. Transfer trả Receipt status pending_payment và trường payment:Payment riêng cho số tiền cần thu. Receipt.total là toàn bộ hóa đơn; Receipt.payment.total là khoản thực sự cần chuyển sau khi trừ cọc/tiền đã nhận. QR dùng payment.total, tuyệt đối không dùng lại tổng hóa đơn để thu trùng cọc. Chỉ paid sau đối soát. Đơn thuê giảm số dụng cụ khả dụng theo phiếu giao, trả tốt tăng lại kho, hỏng chuyển kho chờ xử lý. Hàng tiêu hao trừ khi thanh toán; tránh trừ hai lần với phần đã đặt trước. Nhập kho cộng tồn và lưu chứng từ atomic.

Báo cáo các cột phải loại trừ nhau: deposits chỉ cọc sân, courtBalance chỉ phần còn lại, services gồm phần dịch vụ trả trước và tại quầy nhưng mỗi khoản một lần. Sales, memberships độc lập; total = deposits + courtBalance + services + sales + memberships - refunds. Giới hạn ngày lọc, phân trang khi cần bổ sung để không tải toàn bộ dữ liệu lớn.

## 9. Điều kiện kiểm thử tích hợp

1. Kết nối API và phiên đăng nhập thật trên cùng origin hoặc cấu hình CORS/cookie đúng.
2. Kiểm tra đăng ký trùng email, quyền khách/nhân viên, truy cập lịch/đơn của người khác bị chặn.
3. Hai thiết bị giữ cùng một sân chỉ một thiết bị thành công; hết hạn giải phóng cả sân và dịch vụ.
4. Quét QR kiểm tra người nhận, tiền, nội dung bằng ứng dụng ngân hàng. Đối soát cả giao dịch lặp, thiếu tiền, chậm và sai nội dung.
5. Hội viên kích hoạt sau thu tiền, hủy/hoàn và doanh thu không tính trùng khoản cọc.
6. Kiểm tra kho trước/sau đặt trước, bán, thuê, trả tốt, trả hỏng và nhập hàng.

Frontend đã có xử lý gửi/nhận các endpoint trên. Các API, database và tích hợp ngân hàng chưa được cung cấp trong bộ mã nguồn này và cần thành viên backend triển khai, kiểm thử cùng nhóm.
