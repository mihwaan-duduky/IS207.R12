IF DB_ID(N'QuanLySanCauLong') IS NULL
BEGIN
    CREATE DATABASE QuanLySanCauLong;
END
GO

USE QuanLySanCauLong;
GO

-- =============================================
-- 1. CÁC BẢNG CƠ BẢN (IDEMPOTENT)
-- =============================================
IF OBJECT_ID(N'dbo.VaiTro', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.VaiTro (
        MaVaiTro INT IDENTITY(1,1) PRIMARY KEY,
        TenVaiTro NVARCHAR(50) NOT NULL UNIQUE
    );
END
GO

IF OBJECT_ID(N'dbo.NguoiDung', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.NguoiDung (
        MaNguoiDung INT IDENTITY(1,1) PRIMARY KEY,
        HoTen NVARCHAR(100) NOT NULL,
        TenDangNhap VARCHAR(50) NOT NULL UNIQUE,
        MatKhauHash VARCHAR(255) NOT NULL,
        SoDienThoai VARCHAR(20) NOT NULL UNIQUE,
        Email VARCHAR(254) UNIQUE,
        MaVaiTro INT NOT NULL FOREIGN KEY REFERENCES dbo.VaiTro(MaVaiTro),
        ThemeGiaoDien VARCHAR(10) DEFAULT 'light' CHECK (ThemeGiaoDien IN ('light', 'dark')),
        TrangThai BIT DEFAULT 1,
        NgayTao DATETIME DEFAULT GETDATE()
    );
END
GO

IF OBJECT_ID(N'dbo.GoiMembership', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GoiMembership (
        MaGoi INT IDENTITY(1,1) PRIMARY KEY,
        TenGoi NVARCHAR(50) NOT NULL,
        GiaThang DECIMAL(18, 0) NOT NULL CHECK (GiaThang >= 0),
        GiaQuy DECIMAL(18, 0) NULL,
        PhanTramGiamSan DECIMAL(5, 2) DEFAULT 0,
        PhanTramGiamShop DECIMAL(5, 2) DEFAULT 0,
        MienPhiDatCoc BIT DEFAULT 0,
        MoTaQuyenLoi NVARCHAR(500)
    );
END
GO

IF OBJECT_ID(N'dbo.DangKyMembership', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DangKyMembership (
        MaDangKy INT IDENTITY(1,1) PRIMARY KEY,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        MaGoi INT NOT NULL FOREIGN KEY REFERENCES dbo.GoiMembership(MaGoi),
        NgayBatDau DATETIME NOT NULL DEFAULT GETDATE(),
        NgayKetThuc DATETIME NOT NULL,
        SoTienThanhToan DECIMAL(18, 0) NOT NULL,
        MaGiaoDichQR VARCHAR(100),
        TrangThai NVARCHAR(30) DEFAULT N'Chờ thanh toán',
        KyHan VARCHAR(15) DEFAULT 'month',
        NoiDungChuyenKhoan VARCHAR(50) NULL,
        HanThanhToan DATETIME NULL
    );
END
GO

IF OBJECT_ID(N'dbo.SanCauLong', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SanCauLong (
        MaSan INT IDENTITY(1,1) PRIMARY KEY,
        TenSan NVARCHAR(50) NOT NULL,
        LoaiSan NVARCHAR(50) DEFAULT N'Sân thảm tiêu chuẩn',
        Tang NVARCHAR(50) DEFAULT N'Tầng 1',
        GiaTheoGio DECIMAL(18, 0) NOT NULL CHECK (GiaTheoGio > 0),
        TrangThaiBaoTri BIT DEFAULT 0
    );
END
GO

IF OBJECT_ID(N'dbo.PhieuDatSan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PhieuDatSan (
        MaDatSan INT IDENTITY(1,1) PRIMARY KEY,
        MaKhachHang INT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        TenKhachVangLai NVARCHAR(100) NULL,
        SdtKhachVangLai VARCHAR(20) NULL,
        MaNhanVienTao INT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        MaSan INT NOT NULL FOREIGN KEY REFERENCES dbo.SanCauLong(MaSan),
        ThoiGianVao DATETIME NOT NULL,
        ThoiGianTra DATETIME NOT NULL,
        ChoPhepGhepSan BIT DEFAULT 0,
        SoNguoiCanGhep INT DEFAULT 0,
        TienCocSan DECIMAL(18, 0) DEFAULT 0,
        TienCocDichVu DECIMAL(18, 0) DEFAULT 0,
        TongTienSan DECIMAL(18, 0) NOT NULL,
        TienConLaiPhaiThu DECIMAL(18, 0) NOT NULL,
        TrangThai NVARCHAR(30) NOT NULL DEFAULT N'Chờ cọc',
        NgayTao DATETIME DEFAULT GETDATE(),
        HanGiuCho DATETIME NULL,
        ThoiGianHuy DATETIME NULL,
        LyDoHuy NVARCHAR(255) NULL,
        TrangThaiHoanCoc NVARCHAR(30) DEFAULT N'Không áp dụng'
            CHECK (TrangThaiHoanCoc IN (N'Không áp dụng', N'Chờ hoàn cọc', N'Đã hoàn cọc', N'Mất cọc')),
        CONSTRAINT CK_ThoiGianSan CHECK (ThoiGianTra > ThoiGianVao)
    );
END
GO

IF OBJECT_ID(N'dbo.ChiTietGhepSan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChiTietGhepSan (
        MaGhepSan INT IDENTITY(1,1) PRIMARY KEY,
        MaDatSan INT NOT NULL FOREIGN KEY REFERENCES dbo.PhieuDatSan(MaDatSan),
        MaNguoiThamGia INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        TienShare DECIMAL(18, 0) DEFAULT 0,
        TrangThai NVARCHAR(30) DEFAULT N'Đã tham gia',
        ThoiGianThamGia DATETIME DEFAULT GETDATE()
    );
END
GO

IF OBJECT_ID(N'dbo.DanhMucSanPham', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DanhMucSanPham (
        MaDanhMuc INT IDENTITY(1,1) PRIMARY KEY,
        TenDanhMuc NVARCHAR(100) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.SanPhamDichVu', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SanPhamDichVu (
        MaSP INT IDENTITY(1,1) PRIMARY KEY,
        MaDanhMuc INT NOT NULL FOREIGN KEY REFERENCES dbo.DanhMucSanPham(MaDanhMuc),
        TenSP NVARCHAR(150) NOT NULL,
        DonViTinh NVARCHAR(20) NOT NULL,
        GiaBan DECIMAL(18, 0) NOT NULL CHECK (GiaBan >= 0),
        GiaThue DECIMAL(18, 0) DEFAULT 0,
        SoLuongTon INT NOT NULL DEFAULT 0 CHECK (SoLuongTon >= 0),
        SoLuongDangChoThue INT NOT NULL DEFAULT 0 CHECK (SoLuongDangChoThue >= 0),
        LaDoChoThue BIT DEFAULT 0,
        LoaiSanPham VARCHAR(15) NULL,
        HinhAnhURL VARCHAR(255)
    );
END
GO

IF OBJECT_ID(N'dbo.ChiTietDichVuDatSan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChiTietDichVuDatSan (
        MaCTDV INT IDENTITY(1,1) PRIMARY KEY,
        MaDatSan INT NOT NULL FOREIGN KEY REFERENCES dbo.PhieuDatSan(MaDatSan),
        MaSP INT NOT NULL FOREIGN KEY REFERENCES dbo.SanPhamDichVu(MaSP),
        SoLuong INT NOT NULL CHECK (SoLuong > 0),
        DonGia DECIMAL(18, 0) NOT NULL,
        ThanhTien AS (SoLuong * DonGia),
        LaDatTruoc BIT DEFAULT 0,
        DaTraDungCu BIT DEFAULT 0
    );
END
GO

IF OBJECT_ID(N'dbo.DonHang', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DonHang (
        MaDonHang INT IDENTITY(1,1) PRIMARY KEY,
        MaKhachHang INT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        MaNhanVienBan INT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        NgayDat DATETIME DEFAULT GETDATE(),
        TongTien DECIMAL(18, 0) NOT NULL,
        PhuongThucThanhToan NVARCHAR(30) DEFAULT N'Chuyển khoản QR',
        TrangThai NVARCHAR(30) DEFAULT N'Chờ thanh toán'
    );
END
GO

IF OBJECT_ID(N'dbo.ChiTietDonHang', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChiTietDonHang (
        MaCTDH INT IDENTITY(1,1) PRIMARY KEY,
        MaDonHang INT NOT NULL FOREIGN KEY REFERENCES dbo.DonHang(MaDonHang),
        MaSP INT NOT NULL FOREIGN KEY REFERENCES dbo.SanPhamDichVu(MaSP),
        SoLuong INT NOT NULL CHECK (SoLuong > 0),
        DonGia DECIMAL(18, 0) NOT NULL,
        ThanhTien AS (SoLuong * DonGia)
    );
END
GO

IF OBJECT_ID(N'dbo.PhieuNhapHang', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PhieuNhapHang (
        MaPhieuNhap INT IDENTITY(1,1) PRIMARY KEY,
        MaNhanVien INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        NhaCungCap NVARCHAR(150),
        NgayNhap DATETIME DEFAULT GETDATE(),
        TongTienNhap DECIMAL(18, 0) NOT NULL,
        GhiChu NVARCHAR(255)
    );
END
GO

IF OBJECT_ID(N'dbo.ChiTietPhieuNhap', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChiTietPhieuNhap (
        MaCTPN INT IDENTITY(1,1) PRIMARY KEY,
        MaPhieuNhap INT NOT NULL FOREIGN KEY REFERENCES dbo.PhieuNhapHang(MaPhieuNhap),
        MaSP INT NOT NULL FOREIGN KEY REFERENCES dbo.SanPhamDichVu(MaSP),
        SoLuongNhap INT NOT NULL CHECK (SoLuongNhap > 0),
        GiaNhap DECIMAL(18, 0) NOT NULL
    );
END
GO

IF OBJECT_ID(N'dbo.GiaoDichThanhToan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GiaoDichThanhToan (
        MaGiaoDich INT IDENTITY(1,1) PRIMARY KEY,
        LoaiGiaoDich NVARCHAR(50) NOT NULL,
        MaThamChieu INT NOT NULL,
        SoTien DECIMAL(18, 0) NOT NULL,
        HinhThuc NVARCHAR(30) NOT NULL,
        NgayGiaoDich DATETIME DEFAULT GETDATE(),
        MaNhanVienXacNhan INT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung)
    );
END
GO

IF OBJECT_ID(N'dbo.KhieuNai', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.KhieuNai (
        MaKhieuNai INT IDENTITY(1,1) PRIMARY KEY,
        MaKhachHang INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        TieuDe NVARCHAR(200) NOT NULL,
        NoiDung NVARCHAR(MAX) NOT NULL,
        TrangThai NVARCHAR(30) DEFAULT N'Chờ xử lý',
        PhanHoiCuaSan NVARCHAR(MAX) NULL,
        NgayGui DATETIME DEFAULT GETDATE()
    );
END
GO

-- =============================================
-- 2. BỔ SUNG CỘT CHO DATABASE ĐÃ CHẠY SQLQuery1.sql
-- =============================================
IF COL_LENGTH(N'dbo.GoiMembership', N'GiaQuy') IS NULL
    ALTER TABLE dbo.GoiMembership ADD GiaQuy DECIMAL(18, 0) NULL;
GO

IF COL_LENGTH(N'dbo.DangKyMembership', N'KyHan') IS NULL
    ALTER TABLE dbo.DangKyMembership ADD KyHan VARCHAR(15) DEFAULT 'month';
IF COL_LENGTH(N'dbo.DangKyMembership', N'NoiDungChuyenKhoan') IS NULL
    ALTER TABLE dbo.DangKyMembership ADD NoiDungChuyenKhoan VARCHAR(50) NULL;
IF COL_LENGTH(N'dbo.DangKyMembership', N'HanThanhToan') IS NULL
    ALTER TABLE dbo.DangKyMembership ADD HanThanhToan DATETIME NULL;
GO

IF COL_LENGTH(N'dbo.SanCauLong', N'Tang') IS NULL
    ALTER TABLE dbo.SanCauLong ADD Tang NVARCHAR(50) DEFAULT N'Tầng 1';
GO

IF COL_LENGTH(N'dbo.PhieuDatSan', N'HanGiuCho') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD HanGiuCho DATETIME NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'ThoiGianHuy') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD ThoiGianHuy DATETIME NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'LyDoHuy') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD LyDoHuy NVARCHAR(255) NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'TrangThaiHoanCoc') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD TrangThaiHoanCoc NVARCHAR(30) DEFAULT N'Không áp dụng';
IF COL_LENGTH(N'dbo.PhieuDatSan', N'MaDatSanGoc') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD MaDatSanGoc INT NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'NoiDungChuyenKhoan') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD NoiDungChuyenKhoan VARCHAR(50) NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'HinhThucHoanCoc') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD HinhThucHoanCoc VARCHAR(20) NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'ThongTinHoanCoc') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD ThongTinHoanCoc NVARCHAR(300) NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'MaNhanVienCheckIn') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD MaNhanVienCheckIn INT NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'ThoiGianCheckIn') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD ThoiGianCheckIn DATETIME NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'TienQuyetToanQR') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD TienQuyetToanQR DECIMAL(18, 0) NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'NoiDungQuyetToanQR') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD NoiDungQuyetToanQR VARCHAR(50) NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'HanQuyetToanQR') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD HanQuyetToanQR DATETIME NULL;
IF COL_LENGTH(N'dbo.PhieuDatSan', N'TrangThaiQuyetToan') IS NULL
    ALTER TABLE dbo.PhieuDatSan ADD TrangThaiQuyetToan VARCHAR(20) NULL;
GO

IF COL_LENGTH(N'dbo.SanPhamDichVu', N'LoaiSanPham') IS NULL
    ALTER TABLE dbo.SanPhamDichVu ADD LoaiSanPham VARCHAR(15) NULL;
GO

IF COL_LENGTH(N'dbo.ChiTietDichVuDatSan', N'SoLuongDaTra') IS NULL
    ALTER TABLE dbo.ChiTietDichVuDatSan ADD SoLuongDaTra INT NOT NULL DEFAULT 0;
IF COL_LENGTH(N'dbo.ChiTietDichVuDatSan', N'SoLuongHong') IS NULL
    ALTER TABLE dbo.ChiTietDichVuDatSan ADD SoLuongHong INT NOT NULL DEFAULT 0;
IF COL_LENGTH(N'dbo.ChiTietDichVuDatSan', N'GhiChuTra') IS NULL
    ALTER TABLE dbo.ChiTietDichVuDatSan ADD GhiChuTra NVARCHAR(500) NULL;
IF COL_LENGTH(N'dbo.ChiTietDichVuDatSan', N'DaThanhToan') IS NULL
    ALTER TABLE dbo.ChiTietDichVuDatSan ADD DaThanhToan BIT NOT NULL DEFAULT 0;
GO

IF COL_LENGTH(N'dbo.DonHang', N'MaDatSan') IS NULL
    ALTER TABLE dbo.DonHang ADD MaDatSan INT NULL;
IF COL_LENGTH(N'dbo.DonHang', N'TenKhachHang') IS NULL
    ALTER TABLE dbo.DonHang ADD TenKhachHang NVARCHAR(100) NULL;
IF COL_LENGTH(N'dbo.DonHang', N'GhiChu') IS NULL
    ALTER TABLE dbo.DonHang ADD GhiChu NVARCHAR(500) NULL;
IF COL_LENGTH(N'dbo.DonHang', N'NoiDungChuyenKhoan') IS NULL
    ALTER TABLE dbo.DonHang ADD NoiDungChuyenKhoan VARCHAR(50) NULL;
IF COL_LENGTH(N'dbo.DonHang', N'HanThanhToan') IS NULL
    ALTER TABLE dbo.DonHang ADD HanThanhToan DATETIME NULL;
GO

IF COL_LENGTH(N'dbo.PhieuNhapHang', N'MaThamChieu') IS NULL
    ALTER TABLE dbo.PhieuNhapHang ADD MaThamChieu VARCHAR(100) NULL;
GO

IF COL_LENGTH(N'dbo.KhieuNai', N'MaDatSan') IS NULL
    ALTER TABLE dbo.KhieuNai ADD MaDatSan INT NULL;
IF COL_LENGTH(N'dbo.KhieuNai', N'NhomVanDe') IS NULL
    ALTER TABLE dbo.KhieuNai ADD NhomVanDe VARCHAR(30) DEFAULT 'other';
GO

-- =============================================
-- 3. CÁC BẢNG MỞ RỘNG THEO API-CONTRACT.md
-- =============================================
IF OBJECT_ID(N'dbo.CauHinhSan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.CauHinhSan (
        MaCauHinh INT PRIMARY KEY DEFAULT 1,
        TenSanCauLong NVARCHAR(120) NOT NULL,
        DiaChi NVARCHAR(255) NOT NULL,
        SoDienThoai VARCHAR(30) NOT NULL,
        Email VARCHAR(120) NOT NULL,
        FacebookUrl VARCHAR(255) NOT NULL,
        GioMoCua VARCHAR(30) NOT NULL,
        GioBatDau INT NOT NULL DEFAULT 5,
        GioKetThuc INT NOT NULL DEFAULT 23
    );
END
GO

IF OBJECT_ID(N'dbo.PhienDangNhap', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PhienDangNhap (
        MaPhien VARCHAR(64) PRIMARY KEY,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        CsrfToken VARCHAR(64) NOT NULL,
        HanPhien DATETIME2 NOT NULL,
        NgayTao DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID(N'dbo.IdempotencyLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.IdempotencyLog (
        Id BIGINT IDENTITY(1,1) PRIMARY KEY,
        MaNguoiDung INT NOT NULL DEFAULT 0,
        LoaiThaoTac VARCHAR(60) NOT NULL,
        RequestId VARCHAR(100) NOT NULL,
        PayloadHash VARCHAR(64) NOT NULL,
        StatusCode INT NOT NULL,
        ResponseJson NVARCHAR(MAX) NOT NULL,
        NgayTao DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
    CREATE UNIQUE INDEX IX_IdempotencyLog_Key
        ON dbo.IdempotencyLog (MaNguoiDung, LoaiThaoTac, RequestId);
END
GO

IF OBJECT_ID(N'dbo.LienHe', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.LienHe (
        MaLienHe INT IDENTITY(1,1) PRIMARY KEY,
        HoTen NVARCHAR(100) NOT NULL,
        Email VARCHAR(254) NOT NULL,
        SoDienThoai VARCHAR(20) NOT NULL,
        NoiDung NVARCHAR(MAX) NOT NULL,
        TrangThai NVARCHAR(30) DEFAULT N'Mới',
        NgayGui DATETIME DEFAULT GETDATE()
    );
END
GO

IF OBJECT_ID(N'dbo.TepTaiLen', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.TepTaiLen (
        MaTep VARCHAR(64) PRIMARY KEY,
        MaNguoiDung INT NOT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        TenTepLuu VARCHAR(120) NOT NULL,
        MimeType VARCHAR(50) NOT NULL,
        KichThuoc INT NOT NULL,
        MaKhieuNai INT NULL FOREIGN KEY REFERENCES dbo.KhieuNai(MaKhieuNai),
        NgayTao DATETIME DEFAULT GETDATE()
    );
END
GO

IF OBJECT_ID(N'dbo.BaoGiaQuyetToan', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.BaoGiaQuyetToan (
        MaBaoGia VARCHAR(64) PRIMARY KEY,
        MaDatSan INT NOT NULL FOREIGN KEY REFERENCES dbo.PhieuDatSan(MaDatSan),
        TongTien DECIMAL(18, 0) NOT NULL,
        DaThanhToan DECIMAL(18, 0) NOT NULL,
        ConPhaiThu DECIMAL(18, 0) NOT NULL,
        ServiceCount INT NOT NULL DEFAULT 0,
        ServiceSum DECIMAL(18, 0) NOT NULL DEFAULT 0,
        HanHieuLuc DATETIME2 NOT NULL,
        DaSuDung BIT NOT NULL DEFAULT 0,
        NgayTao DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
GO

IF OBJECT_ID(N'dbo.GiaoDichNganHang', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.GiaoDichNganHang (
        MaGiaoDichNH INT IDENTITY(1,1) PRIMARY KEY,
        MaThamChieuNH VARCHAR(100) NOT NULL UNIQUE,
        NoiDungChuyenKhoan VARCHAR(100) NOT NULL,
        SoTien DECIMAL(18, 0) NOT NULL,
        LoaiMucTieu VARCHAR(30) NULL,
        MaMucTieu INT NULL,
        TrangThaiDoiSoat VARCHAR(30) NOT NULL DEFAULT 'matched',
        MaNhanVienDuyet INT NULL FOREIGN KEY REFERENCES dbo.NguoiDung(MaNguoiDung),
        NgayNhan DATETIME DEFAULT GETDATE()
    );
END
GO

-- =============================================
-- 4. FUNCTION, TRIGGERS & STORED PROCEDURES
-- =============================================
CREATE OR ALTER FUNCTION dbo.fn_TinhTienCocSan (
    @ThoiGianVao DATETIME,
    @ThoiGianTra DATETIME
)
RETURNS DECIMAL(18, 0)
AS
BEGIN
    DECLARE @TongPhut INT = DATEDIFF(MINUTE, @ThoiGianVao, @ThoiGianTra);
    IF @TongPhut <= 120
        RETURN 50000;

    DECLARE @PhanVuot INT = @TongPhut - 120;
    DECLARE @GioVuot INT = @PhanVuot / 60;
    DECLARE @PhutLe INT = @PhanVuot % 60;
    IF @PhutLe >= 31
        SET @GioVuot = @GioVuot + 1;

    RETURN 50000 + (@GioVuot * 50000);
END;
GO

CREATE OR ALTER TRIGGER dbo.trg_NhapHang_CongTonKho
ON dbo.ChiTietPhieuNhap
AFTER INSERT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon + i.SoLuongNhap
    FROM dbo.SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP;
END;
GO

CREATE OR ALTER TRIGGER dbo.trg_BanHang_TruTonKho
ON dbo.ChiTietDonHang
AFTER INSERT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon - i.SoLuong
    FROM dbo.SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP;
END;
GO

CREATE OR ALTER TRIGGER dbo.trg_DichVuDatSan_XuLyKho
ON dbo.ChiTietDichVuDatSan
AFTER INSERT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon - i.SoLuong
    FROM dbo.SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP
    WHERE sp.LaDoChoThue = 0;

    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon - i.SoLuong,
        sp.SoLuongDangChoThue = sp.SoLuongDangChoThue + i.SoLuong
    FROM dbo.SanPhamDichVu sp
    INNER JOIN inserted i ON sp.MaSP = i.MaSP
    WHERE sp.LaDoChoThue = 1;
END;
GO

-- Hỗ trợ trả từng phần (tốt hoàn kho, hỏng trừ đang thuê nhưng không cộng lại tồn khả dụng).
CREATE OR ALTER TRIGGER dbo.trg_TraDungCuThue_HoanKho
ON dbo.ChiTietDichVuDatSan
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon + delta.GoodDelta,
        sp.SoLuongDangChoThue = CASE
            WHEN sp.SoLuongDangChoThue >= (delta.GoodDelta + delta.DamagedDelta)
                THEN sp.SoLuongDangChoThue - (delta.GoodDelta + delta.DamagedDelta)
            ELSE 0
        END
    FROM dbo.SanPhamDichVu sp
    INNER JOIN (
        SELECT
            i.MaSP,
            SUM(CASE
                WHEN (i.SoLuongDaTra > d.SoLuongDaTra OR i.SoLuongHong > d.SoLuongHong)
                    THEN (i.SoLuongDaTra - d.SoLuongDaTra)
                WHEN (d.DaTraDungCu = 0 AND i.DaTraDungCu = 1)
                    THEN CASE WHEN i.SoLuong > (i.SoLuongDaTra + i.SoLuongHong)
                              THEN i.SoLuong - (i.SoLuongDaTra + i.SoLuongHong)
                              ELSE 0 END
                ELSE 0
            END) AS GoodDelta,
            SUM(CASE
                WHEN (i.SoLuongDaTra > d.SoLuongDaTra OR i.SoLuongHong > d.SoLuongHong)
                    THEN (i.SoLuongHong - d.SoLuongHong)
                ELSE 0
            END) AS DamagedDelta
        FROM inserted i
        INNER JOIN deleted d ON i.MaCTDV = d.MaCTDV
        GROUP BY i.MaSP
    ) delta ON sp.MaSP = delta.MaSP
    WHERE sp.LaDoChoThue = 1 AND (delta.GoodDelta > 0 OR delta.DamagedDelta > 0);
END;
GO

CREATE OR ALTER TRIGGER dbo.trg_PhieuDatSan_SetHanGiuCho
ON dbo.PhieuDatSan
AFTER INSERT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE p
    SET p.HanGiuCho = ISNULL(p.HanGiuCho, DATEADD(MINUTE, 15, i.NgayTao))
    FROM dbo.PhieuDatSan p
    INNER JOIN inserted i ON p.MaDatSan = i.MaDatSan
    WHERE i.TrangThai = N'Chờ cọc';
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_HuyDatSan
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
        FROM dbo.PhieuDatSan
        WHERE MaDatSan = @MaDatSan;

        IF @TrangThaiHienTai NOT IN (N'Chờ cọc', N'Đã đặt')
        BEGIN
            RAISERROR(N'Không thể hủy phiếu đặt sân ở trạng thái hiện tại.', 16, 1);
            ROLLBACK TRANSACTION;
            RETURN;
        END

        DECLARE @SoPhutTruocGioChoi INT = DATEDIFF(MINUTE, GETDATE(), @ThoiGianVao);
        DECLARE @TrangThaiHoan NVARCHAR(30) = N'Không áp dụng';

        IF @TrangThaiHienTai = N'Đã đặt' AND @TongTienCoc > 0
        BEGIN
            IF @SoPhutTruocGioChoi >= 120
            BEGIN
                SET @TrangThaiHoan = N'Đã hoàn cọc';
                INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, NgayGiaoDich)
                VALUES (N'HoanCocDatSan', @MaDatSan, -@TongTienCoc, N'QR', GETDATE());
            END
            ELSE
            BEGIN
                SET @TrangThaiHoan = N'Mất cọc';
            END
        END

        UPDATE dbo.PhieuDatSan
        SET TrangThai = N'Đã hủy',
            ThoiGianHuy = GETDATE(),
            LyDoHuy = @LyDoHuy,
            TrangThaiHoanCoc = @TrangThaiHoan
        WHERE MaDatSan = @MaDatSan;

        UPDATE sp
        SET sp.SoLuongTon = sp.SoLuongTon + ct.SoLuong,
            sp.SoLuongDangChoThue = CASE
                WHEN sp.LaDoChoThue = 1 AND sp.SoLuongDangChoThue >= ct.SoLuong
                    THEN sp.SoLuongDangChoThue - ct.SoLuong
                WHEN sp.LaDoChoThue = 1 THEN 0
                ELSE sp.SoLuongDangChoThue
            END
        FROM dbo.SanPhamDichVu sp
        INNER JOIN dbo.ChiTietDichVuDatSan ct ON sp.MaSP = ct.MaSP
        WHERE ct.MaDatSan = @MaDatSan;

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
        THROW;
    END CATCH
END;
GO

CREATE OR ALTER PROCEDURE dbo.sp_GiaiPhongSanHetHanGiuCho
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon + ct.SoLuong,
        sp.SoLuongDangChoThue = CASE
            WHEN sp.LaDoChoThue = 1 AND sp.SoLuongDangChoThue >= ct.SoLuong
                THEN sp.SoLuongDangChoThue - ct.SoLuong
            WHEN sp.LaDoChoThue = 1 THEN 0
            ELSE sp.SoLuongDangChoThue
        END
    FROM dbo.SanPhamDichVu sp
    INNER JOIN dbo.ChiTietDichVuDatSan ct ON sp.MaSP = ct.MaSP
    INNER JOIN dbo.PhieuDatSan p ON ct.MaDatSan = p.MaDatSan
    WHERE p.TrangThai = N'Chờ cọc' AND p.HanGiuCho < GETDATE();

    UPDATE dbo.PhieuDatSan
    SET TrangThai = N'Đã hủy',
        ThoiGianHuy = GETDATE(),
        LyDoHuy = N'Hết thời gian giữ chỗ 15 phút (chưa thanh toán cọc)'
    WHERE TrangThai = N'Chờ cọc' AND HanGiuCho < GETDATE();

    -- Hoàn tồn kho cho đơn hàng chưa thanh toán quá hạn 15 phút
    UPDATE sp
    SET sp.SoLuongTon = sp.SoLuongTon + ct.SoLuong
    FROM dbo.SanPhamDichVu sp
    INNER JOIN dbo.ChiTietDonHang ct ON sp.MaSP = ct.MaSP
    INNER JOIN dbo.DonHang dh ON ct.MaDonHang = dh.MaDonHang
    WHERE dh.TrangThai = N'Chờ thanh toán' AND dh.HanThanhToan IS NOT NULL AND dh.HanThanhToan < GETDATE();

    UPDATE dbo.DonHang
    SET TrangThai = N'Hết hạn'
    WHERE TrangThai = N'Chờ thanh toán' AND HanThanhToan IS NOT NULL AND HanThanhToan < GETDATE();
END;
GO

-- =============================================
-- 5. DỮ LIỆU MẪU KHỞI TẠO
-- =============================================
IF NOT EXISTS (SELECT 1 FROM dbo.VaiTro WHERE TenVaiTro = 'KhachHang')
    INSERT INTO dbo.VaiTro (TenVaiTro) VALUES ('KhachHang');
IF NOT EXISTS (SELECT 1 FROM dbo.VaiTro WHERE TenVaiTro = 'NhanVien')
    INSERT INTO dbo.VaiTro (TenVaiTro) VALUES ('NhanVien');
IF NOT EXISTS (SELECT 1 FROM dbo.VaiTro WHERE TenVaiTro = 'QuanLy')
    INSERT INTO dbo.VaiTro (TenVaiTro) VALUES ('QuanLy');
GO

IF NOT EXISTS (SELECT 1 FROM dbo.CauHinhSan WHERE MaCauHinh = 1)
BEGIN
    INSERT INTO dbo.CauHinhSan (MaCauHinh, TenSanCauLong, DiaChi, SoDienThoai, Email, FacebookUrl, GioMoCua, GioBatDau, GioKetThuc)
    VALUES (
        1,
        N'Sân Nhà Badminton Club',
        N'128 Đường Hàn Thuyên, Khu phố 6, Phường Linh Trung, TP. Thủ Đức, TP.HCM',
        '0901 234 567',
        'lienhe@sannha.vn',
        'https://www.facebook.com/sannhabadminton',
        '05:00–23:00',
        5,
        23
    );
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.GoiMembership)
BEGIN
    INSERT INTO dbo.GoiMembership (TenGoi, GiaThang, GiaQuy, PhanTramGiamSan, PhanTramGiamShop, MienPhiDatCoc, MoTaQuyenLoi)
    VALUES
    (N'Gói Cơ Bản (Basic)', 199000, 507000, 10, 0, 0, N'Giảm 10% giá thuê sân, tặng 1 nước suối/lượt chơi'),
    (N'Gói VIP (Gold)', 399000, 1017000, 15, 5, 1, N'Giảm 15% giá thuê sân, miễn phí đặt cọc, miễn phí thuê vợt tập luyện, ưu tiên giờ vàng'),
    (N'Gói Pro (VVIP)', 699000, 1782000, 20, 10, 1, N'Giảm 20% giá thuê sân, miễn phí đặt cọc, tặng nước + khăn lạnh, ghim đầu danh sách ghép sân');
END
ELSE
BEGIN
    UPDATE dbo.GoiMembership
    SET GiaQuy = ROUND(GiaThang * 3 * 0.85, -3)
    WHERE GiaQuy IS NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SanCauLong)
BEGIN
    INSERT INTO dbo.SanCauLong (TenSan, LoaiSan, Tang, GiaTheoGio)
    VALUES
    (N'Sân 1', N'Sân thảm tiêu chuẩn', N'Tầng 1', 80000),
    (N'Sân 2', N'Sân thảm tiêu chuẩn', N'Tầng 1', 80000),
    (N'Sân 3', N'Sân thảm Yonex', N'Tầng 1', 90000),
    (N'Sân 4', N'Sân thảm Yonex', N'Tầng 1', 90000),
    (N'Sân 5', N'Sân thi đấu VIP', N'Tầng 2', 100000),
    (N'Sân 6', N'Sân thi đấu VIP', N'Tầng 2', 100000);
END
ELSE
BEGIN
    UPDATE dbo.SanCauLong SET Tang = N'Tầng 1' WHERE Tang IS NULL;
    IF NOT EXISTS (SELECT 1 FROM dbo.SanCauLong WHERE TenSan = N'Sân 5')
        INSERT INTO dbo.SanCauLong (TenSan, LoaiSan, Tang, GiaTheoGio) VALUES (N'Sân 5', N'Sân thi đấu VIP', N'Tầng 2', 100000);
    IF NOT EXISTS (SELECT 1 FROM dbo.SanCauLong WHERE TenSan = N'Sân 6')
        INSERT INTO dbo.SanCauLong (TenSan, LoaiSan, Tang, GiaTheoGio) VALUES (N'Sân 6', N'Sân thi đấu VIP', N'Tầng 2', 100000);
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.DanhMucSanPham)
BEGIN
    INSERT INTO dbo.DanhMucSanPham (TenDanhMuc) VALUES
    (N'Giải khát'),
    (N'Ăn nhẹ'),
    (N'Dụng cụ cho thuê'),
    (N'Dụng cụ cầu lông (Bán)');
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.SanPhamDichVu)
BEGIN
    INSERT INTO dbo.SanPhamDichVu (MaDanhMuc, TenSP, DonViTinh, GiaBan, GiaThue, SoLuongTon, LaDoChoThue, LoaiSanPham) VALUES
    (1, N'Nước suối Aquafina', N'Chai', 10000, 0, 100, 0, 'food'),
    (1, N'Nước tăng lực Sting', N'Chai', 15000, 0, 80, 0, 'food'),
    (1, N'Nước điện giải Pocari Sweat', N'Chai', 20000, 0, 60, 0, 'food'),
    (2, N'Bánh mì ngọt Kinh Đô', N'Cái', 15000, 0, 40, 0, 'food'),
    (2, N'Mì ly Hảo Hảo', N'Ly', 18000, 0, 50, 0, 'food'),
    (3, N'Thuê vợt Yonex Astrox', N'Cây', 0, 30000, 15, 1, 'rental'),
    (3, N'Thuê giày cầu lông Kawasaki', N'Đôi', 0, 35000, 12, 1, 'rental'),
    (4, N'Ống cầu lông Hải Yến (12 quả)', N'Ống', 260000, 0, 50, 0, 'sale'),
    (4, N'Quấn cán vợt Yonex', N'Cái', 25000, 0, 120, 0, 'sale'),
    (4, N'Áo thi đấu cầu lông Sân Nhà', N'Chiếc', 185000, 0, 40, 0, 'sale'),
    (4, N'Vợt cầu lông Victor Thruster', N'Cây', 1450000, 0, 10, 0, 'sale'),
    (4, N'Vớ thể thao cổ cao Yonex', N'Đôi', 45000, 0, 80, 0, 'sale');
END
ELSE
BEGIN
    UPDATE sp
    SET sp.LoaiSanPham = CASE
        WHEN sp.LaDoChoThue = 1 THEN 'rental'
        WHEN dm.TenDanhMuc LIKE N'%Bán%' THEN 'sale'
        ELSE 'food'
    END
    FROM dbo.SanPhamDichVu sp
    INNER JOIN dbo.DanhMucSanPham dm ON sp.MaDanhMuc = dm.MaDanhMuc
    WHERE sp.LoaiSanPham IS NULL;
END
GO

-- Tài khoản mẫu (Mật khẩu: Khach1234 / NhanVien1234 / Admin1234)
DECLARE @RoleKhach INT = (SELECT MaVaiTro FROM dbo.VaiTro WHERE TenVaiTro = 'KhachHang');
DECLARE @RoleNhanVien INT = (SELECT MaVaiTro FROM dbo.VaiTro WHERE TenVaiTro = 'NhanVien');
DECLARE @RoleQuanLy INT = (SELECT MaVaiTro FROM dbo.VaiTro WHERE TenVaiTro = 'QuanLy');

IF NOT EXISTS (SELECT 1 FROM dbo.NguoiDung WHERE Email = 'khach@sannha.vn')
BEGIN
    INSERT INTO dbo.NguoiDung (HoTen, TenDangNhap, MatKhauHash, SoDienThoai, Email, MaVaiTro)
    VALUES (
        N'Nguyễn Minh Khách',
        'khach@sannha.vn',
        'scrypt$5a0da2c8e07c16a59955715037843365$0e32962da44bf764861641bac430121a5aa5a1faf9e5935db0860951a360059493e46311bde0a7d93b5a2d4e8f1bb915737633febdcb7333f2bd932c517ebffa',
        '0901000001',
        'khach@sannha.vn',
        @RoleKhach
    );
END

IF NOT EXISTS (SELECT 1 FROM dbo.NguoiDung WHERE Email = 'nhanvien@sannha.vn')
BEGIN
    INSERT INTO dbo.NguoiDung (HoTen, TenDangNhap, MatKhauHash, SoDienThoai, Email, MaVaiTro)
    VALUES (
        N'Trần Quầy Nhân Viên',
        'nhanvien@sannha.vn',
        'scrypt$7c5274081a53d397cf851d892c864380$80dc90c6e21cf8eacd0458229d47eb875a96b18d428cc7f131205a661a9eb9bff9e8310232d19d48c93563420a274ade792548420ea5d877f9c29b6b67809a03',
        '0901000002',
        'nhanvien@sannha.vn',
        @RoleNhanVien
    );
END

IF NOT EXISTS (SELECT 1 FROM dbo.NguoiDung WHERE Email = 'admin@sannha.vn')
BEGIN
    INSERT INTO dbo.NguoiDung (HoTen, TenDangNhap, MatKhauHash, SoDienThoai, Email, MaVaiTro)
    VALUES (
        N'Lê Quản Lý',
        'admin@sannha.vn',
        'scrypt$cc3fa14cc9ece200c6784ba981ce9e40$96b4e9a9234a793b67bdfc96554f6a8fbb68d9a8269067ba965c7eab216ca58a9ae62d1f07c734e24e11e28e529c63e4a4996bd71bd12dcd7a78ed1e250ad566',
        '0901000003',
        'admin@sannha.vn',
        @RoleQuanLy
    );
END
GO

SELECT*FROM dbo.NguoiDung;
SELECT*FROM dbo.SanCauLong;
SELECT
    r.session_id,
    r.blocking_session_id,
    r.status,
    r.wait_type,
    r.wait_time,
    r.wait_resource,
    DB_NAME(r.database_id) AS db_name,
    t.text AS current_sql
FROM sys.dm_exec_requests r
OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) t
WHERE r.session_id > 50
  AND r.session_id <> @@SPID;

  SELECT session_id, blocking_session_id, status, wait_type, wait_time, DB_NAME(database_id) AS db_name
FROM sys.dm_exec_requests
WHERE session_id > 50 AND session_id <> @@SPID;

INSERT INTO NguoiDung (HoTen, TenDangNhap, MatKhauHash, SoDienThoai, Email, MaVaiTro)
VALUES (
    N'Vân Hạnh',
    N'vanhanhyeah1@sannha.vn',
    N'scrypt$258e061427b4ce235735026986453dde$427a40ec91736d37c9dc8e7bddb8e393a1e5402f12349e48af476036f23166beb62bb864fe9da1bdc908ddc64c8a884838b422967194771376959d9d38fd7bd2',
    N'0897887675',
    N'vanhanhyeah1@sannha.vn',
    N'2'
);