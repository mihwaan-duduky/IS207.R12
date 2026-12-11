CREATE DATABASE QuanLySanCauLong;
GO
USE QuanLySanCauLong;
GO

-- =============================================
-- 1. QUẢN LÝ TÀI KHOẢN & MEMBERSHIP
-- =============================================
CREATE TABLE VaiTro (
    MaVaiTro INT IDENTITY(1,1) PRIMARY KEY,
    TenVaiTro NVARCHAR(50) NOT NULL UNIQUE -- 'KhachHang', 'NhanVien', 'QuanLy'
);

CREATE TABLE NguoiDung (
    MaNguoiDung INT IDENTITY(1,1) PRIMARY KEY,
    HoTen NVARCHAR(100) NOT NULL,
    TenDangNhap VARCHAR(50) NOT NULL UNIQUE,
    MatKhauHash VARCHAR(255) NOT NULL,
    SoDienThoai VARCHAR(15) NOT NULL UNIQUE,
    Email VARCHAR(100) UNIQUE,
    MaVaiTro INT NOT NULL FOREIGN KEY REFERENCES VaiTro(MaVaiTro),
    ThemeGiaoDien VARCHAR(10) DEFAULT 'light' CHECK (ThemeGiaoDien IN ('light', 'dark')),
    TrangThai BIT DEFAULT 1, -- 1: Hoạt động, 0: Khóa
    NgayTao DATETIME DEFAULT GETDATE()
);

CREATE TABLE GoiMembership (
    MaGoi INT IDENTITY(1,1) PRIMARY KEY,
    TenGoi NVARCHAR(50) NOT NULL, -- Silver, Gold, Diamond
    GiaThang DECIMAL(18, 0) NOT NULL CHECK (GiaThang >= 0),
    PhanTramGiamSan DECIMAL(5, 2) DEFAULT 0,
    PhanTramGiamShop DECIMAL(5, 2) DEFAULT 0,
    MienPhiDatCoc BIT DEFAULT 0,
    MoTaQuyenLoi NVARCHAR(500)
);

CREATE TABLE DangKyMembership (
    MaDangKy INT IDENTITY(1,1) PRIMARY KEY,
    MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
    MaGoi INT NOT NULL FOREIGN KEY REFERENCES GoiMembership(MaGoi),
    NgayBatDau DATETIME NOT NULL DEFAULT GETDATE(),
    NgayKetThuc DATETIME NOT NULL,
    SoTienThanhToan DECIMAL(18, 0) NOT NULL,
    MaGiaoDichQR VARCHAR(100),
    TrangThai NVARCHAR(30) DEFAULT N'Đang hiệu lực' -- 'Chờ thanh toán', 'Đang hiệu lực', 'Hết hạn'
);

-- =============================================
-- 2. QUẢN LÝ SÂN & ĐẶT SÂN (BAO GỒM GHÉP SÂN)
-- =============================================
CREATE TABLE SanCauLong (
    MaSan INT IDENTITY(1,1) PRIMARY KEY,
    TenSan NVARCHAR(50) NOT NULL, -- Sân 1, Sân 2...
    LoaiSan NVARCHAR(50) DEFAULT N'Sân thảm tiêu chuẩn',
    GiaTheoGio DECIMAL(18, 0) NOT NULL CHECK (GiaTheoGio > 0),
    TrangThaiBaoTri BIT DEFAULT 0 -- 0: Bình thường, 1: Đang bảo trì
);

CREATE TABLE PhieuDatSan (
    MaDatSan INT IDENTITY(1,1) PRIMARY KEY,
    MaKhachHang INT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung), -- NULL nếu khách vãng lai không tạo tài khoản
    TenKhachVangLai NVARCHAR(100) NULL,
    SdtKhachVangLai VARCHAR(15) NULL,
    MaNhanVienTao INT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung), -- Nhân viên đặt hộ tại quầy
    MaSan INT NOT NULL FOREIGN KEY REFERENCES SanCauLong(MaSan),
    ThoiGianVao DATETIME NOT NULL,
    ThoiGianTra DATETIME NOT NULL,
    ChoPhepGhepSan BIT DEFAULT 0, -- 1: Hiển thị màu xanh cho người lạ ghép sân
    SoNguoiCanGhep INT DEFAULT 0,
    TienCocSan DECIMAL(18, 0) DEFAULT 0, -- Tính theo rule: 2h đầu 50k, từ giờ 3 +50k (>30p lẻ tính 1h)
    TienCocDichVu DECIMAL(18, 0) DEFAULT 0, -- 100% giá dịch vụ đặt trước
    TongTienSan DECIMAL(18, 0) NOT NULL,
    TienConLaiPhaiThu DECIMAL(18, 0) NOT NULL, -- Thu tại quầy
    -- Trạng thái hiển thị màu: 'Chờ cọc' (Vàng), 'Đã đặt' (Đỏ), 'Đang chơi' (Đỏ), 'Hoàn thành', 'Đã hủy'
    TrangThai NVARCHAR(30) NOT NULL DEFAULT N'Chờ cọc',
    NgayTao DATETIME DEFAULT GETDATE(),
    CONSTRAINT CK_ThoiGianSan CHECK (ThoiGianTra > ThoiGianVao)
);

CREATE TABLE ChiTietGhepSan (
    MaGhepSan INT IDENTITY(1,1) PRIMARY KEY,
    MaDatSan INT NOT NULL FOREIGN KEY REFERENCES PhieuDatSan(MaDatSan),
    MaNguoiThamGia INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
    TienShare DECIMAL(18, 0) DEFAULT 0,
    TrangThai NVARCHAR(30) DEFAULT N'Đã tham gia',
    ThoiGianThamGia DATETIME DEFAULT GETDATE()
);

-- =============================================
-- 3. DỊCH VỤ, SẢN PHẨM BÁN & QUẢN LÝ TỒN KHO
-- =============================================
CREATE TABLE DanhMucSanPham (
    MaDanhMuc INT IDENTITY(1,1) PRIMARY KEY,
    TenDanhMuc NVARCHAR(100) NOT NULL -- 'Đồ uống', 'Ăn nhẹ', 'Dụng cụ cho thuê', 'Dụng cụ bán'
);

CREATE TABLE SanPhamDichVu (
    MaSP INT IDENTITY(1,1) PRIMARY KEY,
    MaDanhMuc INT NOT NULL FOREIGN KEY REFERENCES DanhMucSanPham(MaDanhMuc),
    TenSP NVARCHAR(150) NOT NULL,
    DonViTinh NVARCHAR(20) NOT NULL, -- Chai, Lon, Cái, Đôi, Ống
    GiaBan DECIMAL(18, 0) NOT NULL CHECK (GiaBan >= 0),
    GiaThue DECIMAL(18, 0) DEFAULT 0, -- Dùng cho dụng cụ cho thuê (vợt, giày...)
    SoLuongTon INT NOT NULL DEFAULT 0 CHECK (SoLuongTon >= 0),
    SoLuongDangChoThue INT NOT NULL DEFAULT 0 CHECK (SoLuongDangChoThue >= 0), -- Trừ tạm thời khi cho thuê
    LaDoChoThue BIT DEFAULT 0, -- 1: Dụng cụ thuê (hoàn trả lại kho khi trả sân), 0: Bán đứt/ăn uống
    HinhAnhURL VARCHAR(255)
);

-- Dịch vụ đi kèm lượt đặt sân (đặt trước online hoặc gọi thêm tại quầy)
CREATE TABLE ChiTietDichVuDatSan (
    MaCTDV INT IDENTITY(1,1) PRIMARY KEY,
    MaDatSan INT NOT NULL FOREIGN KEY REFERENCES PhieuDatSan(MaDatSan),
    MaSP INT NOT NULL FOREIGN KEY REFERENCES SanPhamDichVu(MaSP),
    SoLuong INT NOT NULL CHECK (SoLuong > 0),
    DonGia DECIMAL(18, 0) NOT NULL,
    ThanhTien AS (SoLuong * DonGia),
    LaDatTruoc BIT DEFAULT 0, -- 1: Cộng 100% vào tiền cọc
    DaTraDungCu BIT DEFAULT 0 -- Áp dụng cho đồ thuê: 0 = Đang thuê, 1 = Đã trả lại quầy
);

-- Đơn hàng mua dụng cụ (Khách đặt tab Đặt hàng hoặc Nhân viên bán tại quầy)
CREATE TABLE DonHang (
    MaDonHang INT IDENTITY(1,1) PRIMARY KEY,
    MaKhachHang INT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
    MaNhanVienBan INT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
    NgayDat DATETIME DEFAULT GETDATE(),
    TongTien DECIMAL(18, 0) NOT NULL,
    PhuongThucThanhToan NVARCHAR(30) DEFAULT N'Chuyển khoản QR', -- 'Tiền mặt', 'Chuyển khoản QR'
    TrangThai NVARCHAR(30) DEFAULT N'Hoàn thành' -- 'Chờ xác nhận', 'Hoàn thành', 'Đã hủy'
);

CREATE TABLE ChiTietDonHang (
    MaCTDH INT IDENTITY(1,1) PRIMARY KEY,
    MaDonHang INT NOT NULL FOREIGN KEY REFERENCES DonHang(MaDonHang),
    MaSP INT NOT NULL FOREIGN KEY REFERENCES SanPhamDichVu(MaSP),
    SoLuong INT NOT NULL CHECK (SoLuong > 0),
    DonGia DECIMAL(18, 0) NOT NULL,
    ThanhTien AS (SoLuong * DonGia)
);

-- Phiếu nhập hàng (Nhân viên nhập kho)
CREATE TABLE PhieuNhapHang (
    MaPhieuNhap INT IDENTITY(1,1) PRIMARY KEY,
    MaNhanVien INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
    NhaCungCap NVARCHAR(150),
    NgayNhap DATETIME DEFAULT GETDATE(),
    TongTienNhap DECIMAL(18, 0) NOT NULL,
    GhiChu NVARCHAR(255)
);

CREATE TABLE ChiTietPhieuNhap (
    MaCTPN INT IDENTITY(1,1) PRIMARY KEY,
    MaPhieuNhap INT NOT NULL FOREIGN KEY REFERENCES PhieuNhapHang(MaPhieuNhap),
    MaSP INT NOT NULL FOREIGN KEY REFERENCES SanPhamDichVu(MaSP),
    SoLuongNhap INT NOT NULL CHECK (SoLuongNhap > 0),
    GiaNhap DECIMAL(18, 0) NOT NULL
);

-- =============================================
-- 4. DOANH THU & KHIẾU NẠI
-- =============================================
CREATE TABLE GiaoDichThanhToan (
    MaGiaoDich INT IDENTITY(1,1) PRIMARY KEY,
    LoaiGiaoDich NVARCHAR(50) NOT NULL, -- 'CocDatSan', 'ThanhToanSan', 'BanHang', 'Membership'
    MaThamChieu INT NOT NULL, -- ID của PhieuDatSan, DonHang hoặc DangKyMembership
    SoTien DECIMAL(18, 0) NOT NULL,
    HinhThuc NVARCHAR(30) NOT NULL, -- 'QR', 'TienMat'
    NgayGiaoDich DATETIME DEFAULT GETDATE(), -- Dùng để thống kê doanh thu chính xác theo ngày thu tiền
    MaNhanVienXacNhan INT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung)
);

CREATE TABLE KhieuNai (
    MaKhieuNai INT IDENTITY(1,1) PRIMARY KEY,
    MaKhachHang INT NOT NULL FOREIGN KEY REFERENCES NguoiDung(MaNguoiDung),
    TieuDe NVARCHAR(200) NOT NULL,
    NoiDung NVARCHAR(MAX) NOT NULL,
    TrangThai NVARCHAR(30) DEFAULT N'Chờ xử lý', -- 'Chờ xử lý', 'Đang xử lý', 'Đã giải quyết'
    PhanHoiCuaSan NVARCHAR(MAX) NULL,
    NgayGui DATETIME DEFAULT GETDATE()
);
GO

-- =============================================
-- 5. FUNCTION TÍNH TIỀN CỌC SÂN TỰ ĐỘNG
-- =============================================
CREATE FUNCTION fn_TinhTienCocSan (
    @ThoiGianVao DATETIME,
    @ThoiGianTra DATETIME
)
RETURNS DECIMAL(18, 0)
AS
BEGIN
    DECLARE @TongPhut INT = DATEDIFF(MINUTE, @ThoiGianVao, @ThoiGianTra);
    DECLARE @SoGioTron INT = @TongPhut / 60;
    DECLARE @PhutLe INT = @TongPhut % 60;
    DECLARE @TienCoc DECIMAL(18, 0) = 50000; -- Mặc định tối thiểu 50k cho 2 tiếng đầu

    IF @TongPhut <= 120
        RETURN 50000;

    -- Tính số giờ vượt quá 2 tiếng đầu
    DECLARE @GioVuot INT = @SoGioTron - 2;
    IF @PhutLe >= 31
        SET @GioVuot = @GioVuot + 1;

    SET @TienCoc = 50000 + (@GioVuot * 50000);
    RETURN @TienCoc;
END;
GO

-- =============================================
-- 6. TRIGGER TỰ ĐỘNG CẬP NHẬT TỒN KHO
-- =============================================
-- Trigger 1: Cộng tồn kho khi nhân viên lập phiếu nhập hàng
CREATE TRIGGER trg_NhapHang_CongTonKho
ON ChiTietPhieuNhap
AFTER INSERT
AS
BEGIN
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon + i.SoLuongNhap
    FROM SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP;
END;
GO

-- Trigger 2: Trừ tồn kho vĩnh viễn khi bán dụng cụ
CREATE TRIGGER trg_BanHang_TruTonKho
ON ChiTietDonHang
AFTER INSERT
AS
BEGIN
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon - i.SoLuong
    FROM SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP;
END;
GO

-- Trigger 3: Trừ kho vĩnh viễn (ăn uống) hoặc trừ tạm thời (dụng cụ thuê) khi đặt dịch vụ
CREATE TRIGGER trg_DichVuDatSan_XuLyKho
ON ChiTietDichVuDatSan
AFTER INSERT
AS
BEGIN
    -- Nếu là đồ ăn/uống (LaDoChoThue = 0) -> Trừ thẳng SoLuongTon
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon - i.SoLuong
    FROM SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP
    WHERE sp.LaDoChoThue = 0;

    -- Nếu là dụng cụ thuê (LaDoChoThue = 1) -> Trừ tồn khả dụng và tăng số lượng đang cho thuê
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon - i.SoLuong,
        sp.SoLuongDangChoThue = sp.SoLuongDangChoThue + i.SoLuong
    FROM SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP
    WHERE sp.LaDoChoThue = 1;
END;
GO

-- Trigger 4: Hoàn trả dụng cụ thuê vào kho khi nhân viên xác nhận khách trả đồ
CREATE TRIGGER trg_TraDungCuThue_HoanKho
ON ChiTietDichVuDatSan
AFTER UPDATE
AS
BEGIN
    IF UPDATE(DaTraDungCu)
    BEGIN
        UPDATE sp
        SET sp.SoLuongTon = sp.SoLuongTon + i.SoLuong,
            sp.SoLuongDangChoThue = sp.SoLuongDangChoThue - i.SoLuong
        FROM SanPhamDichVu sp
        INNER JOIN inserted i ON sp.MaSP = i.MaSP
        INNER JOIN deleted d ON i.MaCTDV = d.MaCTDV
        WHERE sp.LaDoChoThue = 1 AND d.DaTraDungCu = 0 AND i.DaTraDungCu = 1;
    END
END;
GO

-- =============================================
-- 7. DỮ LIỆU MẪU KHỞI TẠO
-- =============================================
INSERT INTO VaiTro (TenVaiTro) VALUES ('KhachHang'), ('NhanVien'), ('QuanLy');

INSERT INTO GoiMembership (TenGoi, GiaThang, PhanTramGiamSan, PhanTramGiamShop, MienPhiDatCoc, MoTaQuyenLoi)
VALUES 
(N'Gói Cơ Bản (Silver)', 199000, 10, 0, 0, N'Giảm 10% giá thuê sân, tặng 1 nước suối/lượt chơi'),
(N'Gói VIP (Gold)', 399000, 20, 5, 1, N'Giảm 20% giá thuê sân, miễn phí đặt cọc, miễn phí thuê vợt/cầu tập luyện, ưu tiên giờ vàng'),
(N'Gói Pro (Diamond)', 699000, 30, 10, 1, N'Giảm 30% giá thuê sân, miễn phí đặt cọc, tặng nước + khăn lạnh, ghim đầu danh sách ghép sân');

INSERT INTO SanCauLong (TenSan, GiaTheoGio) VALUES 
(N'Sân 1', 80000), (N'Sân 2', 80000), (N'Sân 3', 90000), (N'Sân 4', 90000);

INSERT INTO DanhMucSanPham (TenDanhMuc) VALUES 
(N'Giải khát'), (N'Ăn nhẹ'), (N'Dụng cụ cho thuê'), (N'Dụng cụ cầu lông (Bán)');

INSERT INTO SanPhamDichVu (MaDanhMuc, TenSP, DonViTinh, GiaBan, GiaThue, SoLuongTon, LaDoChoThue) VALUES
(1, N'Nước suối Aquafina', N'Chai', 10000, 0, 100, 0),
(1, N'Nước tăng lực Sting', N'Chai', 15000, 0, 80, 0),
(2, N'Bánh mì ngọt Kinh Đô', N'Cái', 15000, 0, 40, 0),
(3, N'Thuê vợt Yonex Astrox', N'Cây', 0, 30000, 15, 1),
(4, N'Ống cầu lông Hải Yến (12 quả)', N'Ống', 260000, 0, 50, 0),
(4, N'Quấn cán vợt Yonex', N'Cái', 25000, 0, 120, 0);
GO

USE QuanLySanCauLong;
GO

-- =============================================
-- 1. CẬP NHẬT BẢNG PhieuDatSan (THÊM GIỮ CHỖ 15P & HỦY SÂN)
-- =============================================
ALTER TABLE PhieuDatSan
ADD HanGiuCho DATETIME NULL, -- Mặc định cộng thêm 15 phút khi tạo phiếu trạng thái 'Chờ cọc'
    ThoiGianHuy DATETIME NULL,
    LyDoHuy NVARCHAR(255) NULL,
    TrangThaiHoanCoc NVARCHAR(30) DEFAULT N'Không áp dụng' 
        CHECK (TrangThaiHoanCoc IN (N'Không áp dụng', N'Chờ hoàn cọc', N'Đã hoàn cọc', N'Mất cọc'));
GO

-- Cập nhật Trigger tự động set HanGiuCho = NgayTao + 15 phút khi tạo phiếu đặt sân mới
CREATE TRIGGER trg_PhieuDatSan_SetHanGiuCho
ON PhieuDatSan
AFTER INSERT
AS
BEGIN
    UPDATE p
    SET p.HanGiuCho = DATEADD(MINUTE, 15, i.NgayTao)
    FROM PhieuDatSan p
    INNER JOIN inserted i ON p.MaDatSan = i.MaDatSan
    WHERE i.TrangThai = N'Chờ cọc';
END;
GO

-- =============================================
-- 2. STORED PROCEDURE XỬ LÝ HỦY SÂN (RULE 2 TIẾNG)
-- =============================================
CREATE PROCEDURE sp_HuyDatSan
    @MaDatSan INT,
    @LyDoHuy NVARCHAR(255) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRY
        BEGIN TRANSACTION;

        DECLARE @ThoiGianVao DATETIME;
        DECLARE @TrangThaiHienTai NVARCHAR(30);
        DECLARE @TongTienCoc DECIMAL(18, 0);

        SELECT 
            @ThoiGianVao = ThoiGianVao,
            @TrangThaiHienTai = TrangThai,
            @TongTienCoc = ISNULL(TienCocSan, 0) + ISNULL(TienCocDichVu, 0)
        FROM PhieuDatSan
        WHERE MaDatSan = @MaDatSan;

        -- Chỉ cho phép hủy khi phiếu đang 'Chờ cọc' hoặc 'Đã đặt'
        IF @TrangThaiHienTai NOT IN (N'Chờ cọc', N'Đã đặt')
        BEGIN
            RAISERROR(N'Không thể hủy phiếu đặt sân ở trạng thái hiện tại.', 16, 1);
            ROLLBACK TRANSACTION;
            RETURN;
        END

        -- Tính số phút còn lại trước giờ vào sân
        DECLARE @SoPhutTruocGioChoi INT = DATEDIFF(MINUTE, GETDATE(), @ThoiGianVao);
        DECLARE @TrangThaiHoan NVARCHAR(30) = N'Không áp dụng';

        IF @TrangThaiHienTai = N'Đã đặt' AND @TongTienCoc > 0
        BEGIN
            IF @SoPhutTruocGioChoi >= 120 -- Hủy trước từ 2 tiếng trở lên -> Hoàn 100% cọc
            BEGIN
                SET @TrangThaiHoan = N'Đã hoàn cọc';

                -- Ghi nhận giao dịch hoàn cọc (số âm) để trừ khỏi doanh thu thực nhận trong ngày
                INSERT INTO GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, NgayGiaoDich)
                VALUES (N'HoanCocDatSan', @MaDatSan, -@TongTienCoc, N'QR', GETDATE());
            END
            ELSE -- Hủy sát giờ (< 2 tiếng) -> Mất cọc (giữ nguyên tiền cọc trong doanh thu ngày)
            BEGIN
                SET @TrangThaiHoan = N'Mất cọc';
            END
        END

        -- Cập nhật trạng thái phiếu đặt sân sang 'Đã hủy' (Sân tự động chuyển về màu xanh)
        UPDATE PhieuDatSan
        SET TrangThai = N'Đã hủy',
            ThoiGianHuy = GETDATE(),
            LyDoHuy = @LyDoHuy,
            TrangThaiHoanCoc = @TrangThaiHoan
        WHERE MaDatSan = @MaDatSan;

        -- Hoàn trả tồn kho cho các dịch vụ / dụng cụ đã đặt trước kèm theo phiếu này
        UPDATE sp
        SET sp.SoLuongTon = sp.SoLuongTon + ct.SoLuong,
            sp.SoLuongDangChoThue = CASE 
                WHEN sp.LaDoChoThue = 1 THEN sp.SoLuongDangChoThue - ct.SoLuong 
                ELSE sp.SoLuongDangChoThue 
            END
        FROM SanPhamDichVu sp
        INNER JOIN ChiTietDichVuDatSan ct ON sp.MaSP = ct.MaSP
        WHERE ct.MaDatSan = @MaDatSan;

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

-- =============================================
-- 3. STORED PROCEDURE GIẢI PHÓNG SÂN MÀU VÀNG QUÁ 15 PHÚT
-- =============================================
CREATE PROCEDURE sp_GiaiPhongSanHetHanGiuCho
AS
BEGIN
    SET NOCOUNT ON;

    -- Hoàn kho dịch vụ (nếu khách có chọn trước khi hết hạn giữ chỗ)
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon + ct.SoLuong,
        sp.SoLuongDangChoThue = CASE 
            WHEN sp.LaDoChoThue = 1 THEN sp.SoLuongDangChoThue - ct.SoLuong 
            ELSE sp.SoLuongDangChoThue 
        END
    FROM SanPhamDichVu sp
    INNER JOIN ChiTietDichVuDatSan ct ON sp.MaSP = ct.MaSP
    INNER JOIN PhieuDatSan p ON ct.MaDatSan = p.MaDatSan
    WHERE p.TrangThai = N'Chờ cọc' AND p.HanGiuCho < GETDATE();

    -- Chuyển các phiếu quá 15 phút chưa cọc sang 'Đã hủy' để sân về màu xanh
    UPDATE PhieuDatSan
    SET TrangThai = N'Đã hủy',
        ThoiGianHuy = GETDATE(),
        LyDoHuy = N'Hết thời gian giữ chỗ 15 phút (chưa thanh toán cọc)'
    WHERE TrangThai = N'Chờ cọc' AND HanGiuCho < GETDATE();
END;
GO