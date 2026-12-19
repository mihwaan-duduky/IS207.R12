const crypto = require('crypto');
const { sql, getPool } = require('./db');
const { HttpError } = require('./middleware');
const {
  buildVietQrPayload,
  makeTransferContent,
  mapBookingStatus,
  mapOrderStatus
} = require('./rules');

async function releaseExpiredHolds(poolOrTx) {
  const request = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  await request.query('EXEC dbo.sp_GiaiPhongSanHetHanGiuCho');
}

async function getVenueConfig(poolOrTx) {
  const request = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const result = await request.query(`
    SELECT TOP 1
      c.DiaChi, c.SoDienThoai, c.Email, c.FacebookUrl, c.GioMoCua, c.GioBatDau, c.GioKetThuc,
      (SELECT COUNT(*) FROM dbo.SanCauLong WHERE TrangThaiBaoTri = 0) AS CourtCount,
      (SELECT ISNULL(MIN(GiaTheoGio), 0) FROM dbo.SanCauLong WHERE TrangThaiBaoTri = 0) AS MinHourlyRate
    FROM dbo.CauHinhSan c
  `);

  const row = result.recordset[0] || {};
  return {
    address: row.DiaChi || '128 Đường Hàn Thuyên, Linh Trung, TP. Thủ Đức, TP.HCM',
    phone: row.SoDienThoai || '0901 234 567',
    email: row.Email || 'lienhe@sannha.vn',
    facebookUrl: row.FacebookUrl || 'https://www.facebook.com/sannhabadminton',
    openingHours: row.GioMoCua || '05:00–23:00',
    openHour: Number(row.GioBatDau ?? 5),
    closeHour: Number(row.GioKetThuc ?? 23),
    courtCount: Number(row.CourtCount || 0),
    minHourlyRate: Number(row.MinHourlyRate || 0)
  };
}

async function getActiveMembership(poolOrTx, maNguoiDung) {
  if (!maNguoiDung) return null;
  const request = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const result = await request
    .input('maNguoiDung', sql.Int, maNguoiDung)
    .query(`
      SELECT TOP 1 d.MaDangKy, d.MaGoi, d.NgayKetThuc, g.TenGoi, g.PhanTramGiamSan, g.PhanTramGiamShop, g.MienPhiDatCoc
      FROM dbo.DangKyMembership d
      INNER JOIN dbo.GoiMembership g ON d.MaGoi = g.MaGoi
      WHERE d.MaNguoiDung = @maNguoiDung
        AND d.TrangThai = N'Đang hiệu lực'
        AND d.NgayKetThuc > GETDATE()
      ORDER BY d.NgayKetThuc DESC
    `);
  return result.recordset[0] || null;
}

function parsePositiveId(rawId, label = 'Mã định danh') {
  const numeric = Number(rawId);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    throw new HttpError(400, `${label} không hợp lệ.`);
  }
  return numeric;
}

function formatProduct(row) {
  const isRental = Boolean(row.LaDoChoThue);
  return {
    id: String(row.MaSP),
    name: row.TenSP,
    type: row.LoaiSanPham || (isRental ? 'rental' : 'food'),
    price: Number(isRental ? row.GiaThue : row.GiaBan),
    stock: Number(row.SoLuongTon)
  };
}

function safeQrPayload(amount, transferContent) {
  if (!Number.isSafeInteger(amount) || amount <= 0 || !transferContent) {
    return undefined;
  }
  return buildVietQrPayload(amount, transferContent);
}

async function reconcilePayment(tx, { targetType, targetId, transferContent, expectedAmount, expiresAtMs }) {
  if (!expectedAmount || expectedAmount <= 0) {
    return { matched: true, via: 'zero' };
  }

  const existing = await new sql.Request(tx)
    .input('transferContent', sql.VarChar(100), transferContent)
    .input('expectedAmount', sql.Decimal(18, 0), expectedAmount)
    .input('targetType', sql.VarChar(30), targetType)
    .input('targetId', sql.Int, targetId)
    .query(`
      SELECT TOP 1 MaGiaoDichNH, MaThamChieuNH, LoaiMucTieu, MaMucTieu
      FROM dbo.GiaoDichNganHang WITH (UPDLOCK, HOLDLOCK)
      WHERE NoiDungChuyenKhoan = @transferContent
        AND SoTien >= @expectedAmount
        AND TrangThaiDoiSoat = 'matched'
        AND (LoaiMucTieu IS NULL OR (LoaiMucTieu = @targetType AND MaMucTieu = @targetId))
      ORDER BY MaGiaoDichNH ASC
    `);

  if (existing.recordset.length > 0) {
    const row = existing.recordset[0];
    if (!row.LoaiMucTieu) {
      await new sql.Request(tx)
        .input('id', sql.Int, row.MaGiaoDichNH)
        .input('targetType', sql.VarChar(30), targetType)
        .input('targetId', sql.Int, targetId)
        .query(`
          UPDATE dbo.GiaoDichNganHang
          SET LoaiMucTieu = @targetType, MaMucTieu = @targetId
          WHERE MaGiaoDichNH = @id
        `);
    }
    return { matched: true, via: 'bank', reference: row.MaThamChieuNH };
  }

  const notExpired = !expiresAtMs || expiresAtMs > Date.now();
  if (process.env.DEV_AUTO_CONFIRM_PAYMENT === 'true' && notExpired) {
    const devRef = `DEV-${targetType}-${targetId}-${crypto.randomBytes(4).toString('hex')}`;
    await new sql.Request(tx)
      .input('ref', sql.VarChar(100), devRef)
      .input('content', sql.VarChar(100), transferContent)
      .input('amount', sql.Decimal(18, 0), expectedAmount)
      .input('targetType', sql.VarChar(30), targetType)
      .input('targetId', sql.Int, targetId)
      .query(`
        INSERT INTO dbo.GiaoDichNganHang (MaThamChieuNH, NoiDungChuyenKhoan, SoTien, LoaiMucTieu, MaMucTieu, TrangThaiDoiSoat)
        VALUES (@ref, @content, @amount, @targetType, @targetId, 'matched')
      `);
    return { matched: true, via: 'dev', reference: devRef };
  }

  return { matched: false };
}

function formatBookingRow(row, services = []) {
  const start = new Date(row.ThoiGianVao).getTime();
  const end = new Date(row.ThoiGianTra).getTime();
  const createdAt = new Date(row.NgayTao).getTime();
  const expiresAt = row.HanGiuCho ? new Date(row.HanGiuCho).getTime() : createdAt + 15 * 60 * 1000;
  const deposit = Number(row.TienCocSan || 0);
  const serviceFee = Number(row.TienCocDichVu || 0);
  const total = deposit + serviceFee;
  const status = mapBookingStatus(row.TrangThai, row.LyDoHuy);
  const transferContent = row.NoiDungChuyenKhoan || `SNBK${row.MaDatSan}`;

  const booking = {
    id: String(row.MaDatSan),
    courtId: String(row.MaSan),
    courtName: row.TenSan,
    start,
    end,
    minutes: Math.round((end - start) / 60000),
    deposit,
    serviceFee,
    rentalFee: Number(row.TongTienSan || 0),
    total,
    status,
    transferContent,
    expiresAt,
    allowJoin: Boolean(row.ChoPhepGhepSan),
    parentId: row.MaDatSanGoc ? String(row.MaDatSanGoc) : null,
    createdAt,
    services
  };

  if (row.CustomerName || row.HoTen || row.TenKhachVangLai) {
    booking.customerName = row.CustomerName || row.HoTen || row.TenKhachVangLai;
  }

  if (status === 'holding' && total > 0) {
    booking.paymentQrPayload = safeQrPayload(total, transferContent);
  }

  return booking;
}

async function fetchBookingServicesMap(poolOrTx, bookingIds) {
  const map = new Map();
  if (!bookingIds.length) return map;

  const request = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const placeholders = bookingIds.map((_, index) => {
    request.input(`b${index}`, sql.Int, bookingIds[index]);
    return `@b${index}`;
  });

  const result = await request.query(`
    SELECT ct.MaDatSan, ct.MaSP, ct.SoLuong, ct.DonGia, sp.TenSP, sp.LaDoChoThue, sp.LoaiSanPham, sp.SoLuongTon
    FROM dbo.ChiTietDichVuDatSan ct
    INNER JOIN dbo.SanPhamDichVu sp ON ct.MaSP = sp.MaSP
    WHERE ct.MaDatSan IN (${placeholders.join(',')})
    ORDER BY ct.MaCTDV ASC
  `);

  for (const row of result.recordset) {
    if (!map.has(row.MaDatSan)) map.set(row.MaDatSan, []);
    map.get(row.MaDatSan).push({
      id: String(row.MaSP),
      name: row.TenSP,
      type: row.LoaiSanPham || (row.LaDoChoThue ? 'rental' : 'food'),
      price: Number(row.DonGia),
      stock: Number(row.SoLuongTon),
      quantity: Number(row.SoLuong)
    });
  }

  return map;
}

async function buildBookingReceipt(poolOrTx, maDatSan) {
  const request = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const bookingResult = await request
    .input('id', sql.Int, maDatSan)
    .query(`
      SELECT p.*, s.TenSan, u.HoTen
      FROM dbo.PhieuDatSan p
      INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
      LEFT JOIN dbo.NguoiDung u ON p.MaKhachHang = u.MaNguoiDung
      WHERE p.MaDatSan = @id
    `);

  const row = bookingResult.recordset[0];
  if (!row) {
    throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');
  }

  const serviceReq = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const servicesResult = await serviceReq
    .input('id', sql.Int, maDatSan)
    .query(`
      SELECT ct.SoLuong, ct.DonGia, ct.ThanhTien, sp.TenSP
      FROM dbo.ChiTietDichVuDatSan ct
      INNER JOIN dbo.SanPhamDichVu sp ON ct.MaSP = sp.MaSP
      WHERE ct.MaDatSan = @id
      ORDER BY ct.MaCTDV ASC
    `);

  const payReq = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const paidResult = await payReq
    .input('id', sql.Int, maDatSan)
    .query(`
      SELECT ISNULL(SUM(SoTien), 0) AS PaidAmount
      FROM dbo.GiaoDichThanhToan
      WHERE MaThamChieu = @id
        AND LoaiGiaoDich IN (N'CocDatSan', N'DichVuDatTruoc', N'ThanhToanSan', N'DichVuTaiQuay')
    `);

  const startMs = new Date(row.ThoiGianVao).getTime();
  const endMs = new Date(row.ThoiGianTra).getTime();
  const minutes = Math.round((endMs - startMs) / 60000);
  const courtFee = Number(row.TongTienSan || 0);

  const lines = [
    {
      name: `Thuê ${row.TenSan} (${minutes} phút)`,
      quantity: 1,
      unitPrice: courtFee,
      total: courtFee
    }
  ];

  let serviceTotal = 0;
  for (const svc of servicesResult.recordset) {
    const lineTotal = Number(svc.ThanhTien);
    serviceTotal += lineTotal;
    lines.push({
      name: svc.TenSP,
      quantity: Number(svc.SoLuong),
      unitPrice: Number(svc.DonGia),
      total: lineTotal
    });
  }

  const total = courtFee + serviceTotal;
  let paidAmount = Number(paidResult.recordset[0]?.PaidAmount || 0);
  if (paidAmount === 0 && ['Đã đặt', 'Đang chơi', 'Hoàn thành'].includes(row.TrangThai)) {
    paidAmount = Number(row.TienCocSan || 0) + Number(row.TienCocDichVu || 0);
  }
  const balance = Math.max(0, total - paidAmount);

  const receipt = {
    id: String(row.MaDatSan),
    status: row.TrangThaiQuyetToan === 'pending_payment'
      ? 'pending_payment'
      : mapBookingStatus(row.TrangThai, row.LyDoHuy),
    total,
    createdAt: new Date(row.NgayTao).getTime(),
    customerName: row.HoTen || row.TenKhachVangLai || 'Khách vãng lai',
    paidAmount,
    balance,
    lines
  };

  if (row.TrangThaiQuyetToan === 'pending_payment' && Number(row.TienQuyetToanQR) > 0) {
    const qrAmount = Number(row.TienQuyetToanQR);
    const transferContent = row.NoiDungQuyetToanQR || makeTransferContent('SNQT', row.MaDatSan);
    receipt.payment = {
      id: `SET-${row.MaDatSan}`,
      total: qrAmount,
      status: 'pending_payment',
      transferContent,
      expiresAt: row.HanQuyetToanQR ? new Date(row.HanQuyetToanQR).getTime() : Date.now() + 15 * 60 * 1000,
      paymentQrPayload: safeQrPayload(qrAmount, transferContent)
    };
  }

  return receipt;
}

function formatPaymentRecord({ id, total, status, transferContent, expiresAt, createdAt }) {
  const numericTotal = Number(total);
  const payment = {
    id: String(id),
    total: numericTotal,
    status,
    transferContent,
    expiresAt: new Date(expiresAt).getTime()
  };
  if (createdAt !== undefined) {
    payment.createdAt = new Date(createdAt).getTime();
  }
  if (['pending', 'pending_payment'].includes(status) && numericTotal > 0) {
    payment.paymentQrPayload = safeQrPayload(numericTotal, transferContent);
  }
  return payment;
}

function formatOrderPayment(row) {
  const expiresAt = row.HanThanhToan
    ? new Date(row.HanThanhToan).getTime()
    : new Date(row.NgayDat).getTime() + 15 * 60 * 1000;
  return formatPaymentRecord({
    id: row.MaDonHang,
    total: row.TongTien,
    status: mapOrderStatus(row.TrangThai),
    transferContent: row.NoiDungChuyenKhoan || `SNOD${row.MaDonHang}`,
    expiresAt,
    createdAt: row.NgayDat
  });
}

async function applyBookingDepositConfirmation(tx, row, staffId = null) {
  const deposit = Number(row.TienCocSan || 0);
  const serviceFee = Number(row.TienCocDichVu || 0);

  await new sql.Request(tx)
    .input('id', sql.Int, row.MaDatSan)
    .query(`
      UPDATE dbo.PhieuDatSan SET TrangThai = N'Đã đặt' WHERE MaDatSan = @id;
      UPDATE dbo.ChiTietDichVuDatSan SET DaThanhToan = 1 WHERE MaDatSan = @id AND LaDatTruoc = 1;
    `);

  if (deposit > 0) {
    await new sql.Request(tx)
      .input('refId', sql.Int, row.MaDatSan)
      .input('amount', sql.Decimal(18, 0), deposit)
      .input('staffId', sql.Int, staffId)
      .query(`
        INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, MaNhanVienXacNhan)
        VALUES (N'CocDatSan', @refId, @amount, N'QR', @staffId)
      `);
  }
  if (serviceFee > 0) {
    await new sql.Request(tx)
      .input('refId', sql.Int, row.MaDatSan)
      .input('amount', sql.Decimal(18, 0), serviceFee)
      .input('staffId', sql.Int, staffId)
      .query(`
        INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, MaNhanVienXacNhan)
        VALUES (N'DichVuDatTruoc', @refId, @amount, N'QR', @staffId)
      `);
  }
  if (row.MaDatSanGoc && row.MaKhachHang) {
    await new sql.Request(tx)
      .input('parentId', sql.Int, row.MaDatSanGoc)
      .input('userId', sql.Int, row.MaKhachHang)
      .input('share', sql.Decimal(18, 0), Number(row.TongTienSan || 0))
      .query(`
        INSERT INTO dbo.ChiTietGhepSan (MaDatSan, MaNguoiThamGia, TienShare)
        VALUES (@parentId, @userId, @share)
      `);
  }
}

async function applyMembershipConfirmation(tx, row, reference) {
  const days = row.KyHan === 'quarter' ? 90 : 30;
  await new sql.Request(tx)
    .input('userId', sql.Int, row.MaNguoiDung)
    .input('id', sql.Int, row.MaDangKy)
    .query(`
      UPDATE dbo.DangKyMembership
      SET TrangThai = N'Hết hạn'
      WHERE MaNguoiDung = @userId AND MaDangKy <> @id AND TrangThai = N'Đang hiệu lực'
    `);

  await new sql.Request(tx)
    .input('id', sql.Int, row.MaDangKy)
    .input('days', sql.Int, days)
    .input('ref', sql.VarChar(100), reference)
    .query(`
      UPDATE dbo.DangKyMembership
      SET TrangThai = N'Đang hiệu lực',
          NgayBatDau = GETDATE(),
          NgayKetThuc = DATEADD(DAY, @days, GETDATE()),
          MaGiaoDichQR = @ref
      WHERE MaDangKy = @id
    `);

  await new sql.Request(tx)
    .input('refId', sql.Int, row.MaDangKy)
    .input('amount', sql.Decimal(18, 0), Number(row.SoTienThanhToan))
    .query(`
      INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc)
      VALUES (N'Membership', @refId, @amount, N'QR')
    `);
}

async function applyOrderConfirmation(tx, row, staffId = null) {
  await new sql.Request(tx)
    .input('id', sql.Int, row.MaDonHang)
    .query("UPDATE dbo.DonHang SET TrangThai = N'Hoàn thành' WHERE MaDonHang = @id");

  await new sql.Request(tx)
    .input('refId', sql.Int, row.MaDonHang)
    .input('amount', sql.Decimal(18, 0), Number(row.TongTien))
    .input('staffId', sql.Int, staffId)
    .query(`
      INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, MaNhanVienXacNhan)
      VALUES (N'BanHang', @refId, @amount, N'QR', @staffId)
    `);
}

async function finalizeBookingSettlement(tx, maDatSan, paymentMethodLabel, staffId = null) {
  const bookingRes = await new sql.Request(tx)
    .input('id', sql.Int, maDatSan)
    .query('SELECT TongTienSan FROM dbo.PhieuDatSan WHERE MaDatSan = @id');
  const booking = bookingRes.recordset[0];
  const courtFee = Number(booking.TongTienSan || 0);

  const paidRes = await new sql.Request(tx)
    .input('id', sql.Int, maDatSan)
    .query(`
      SELECT ISNULL(SUM(CASE WHEN LoaiGiaoDich IN (N'CocDatSan', N'ThanhToanSan') THEN SoTien ELSE 0 END), 0) AS CourtPaid
      FROM dbo.GiaoDichThanhToan
      WHERE MaThamChieu = @id
    `);
  const courtPaid = Number(paidRes.recordset[0]?.CourtPaid || 0);
  const receipt = await buildBookingReceipt(tx, maDatSan);
  const balance = receipt.balance;

  if (balance > 0) {
    const courtBalancePart = Math.min(balance, Math.max(0, courtFee - courtPaid));
    const serviceBalancePart = balance - courtBalancePart;

    if (courtBalancePart > 0) {
      await new sql.Request(tx)
        .input('refId', sql.Int, maDatSan)
        .input('amount', sql.Decimal(18, 0), courtBalancePart)
        .input('method', sql.NVarChar(30), paymentMethodLabel)
        .input('staffId', sql.Int, staffId)
        .query(`
          INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, MaNhanVienXacNhan)
          VALUES (N'ThanhToanSan', @refId, @amount, @method, @staffId)
        `);
    }
    if (serviceBalancePart > 0) {
      await new sql.Request(tx)
        .input('refId', sql.Int, maDatSan)
        .input('amount', sql.Decimal(18, 0), serviceBalancePart)
        .input('method', sql.NVarChar(30), paymentMethodLabel)
        .input('staffId', sql.Int, staffId)
        .query(`
          INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, MaNhanVienXacNhan)
          VALUES (N'DichVuTaiQuay', @refId, @amount, @method, @staffId)
        `);
    }
  }

  await new sql.Request(tx)
    .input('id', sql.Int, maDatSan)
    .query(`
      UPDATE dbo.PhieuDatSan
      SET TrangThai = N'Hoàn thành',
          TienConLaiPhaiThu = 0,
          TrangThaiQuyetToan = 'paid'
      WHERE MaDatSan = @id;

      UPDATE dbo.ChiTietDichVuDatSan
      SET DaThanhToan = 1
      WHERE MaDatSan = @id;
    `);
}

module.exports = {
  releaseExpiredHolds,
  getVenueConfig,
  getActiveMembership,
  parsePositiveId,
  formatProduct,
  safeQrPayload,
  reconcilePayment,
  formatBookingRow,
  fetchBookingServicesMap,
  buildBookingReceipt,
  formatPaymentRecord,
  formatOrderPayment,
  applyBookingDepositConfirmation,
  applyMembershipConfirmation,
  applyOrderConfirmation,
  finalizeBookingSettlement
};
