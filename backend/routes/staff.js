const crypto = require('crypto');
const express = require('express');
const { sql, getPool, withTransaction } = require('../db');
const {
  HttpError,
  asyncHandler,
  handleIdempotency,
  requireStaff
} = require('../middleware');
const {
  applyBookingDepositConfirmation,
  applyOrderConfirmation,
  buildBookingReceipt,
  fetchBookingServicesMap,
  finalizeBookingSettlement,
  formatBookingRow,
  formatProduct,
  getVenueConfig,
  parsePositiveId,
  reconcilePayment,
  releaseExpiredHolds,
  safeQrPayload
} = require('../helpers');
const {
  calculateDeposit,
  formatVietnamDay,
  makeTransferContent,
  mapComplaintStatus,
  parseSlot
} = require('../rules');

const router = express.Router();
router.use('/staff', requireStaff);

router.get(
  '/staff/products',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT MaSP, TenSP, GiaBan, GiaThue, SoLuongTon, LaDoChoThue, LoaiSanPham
      FROM dbo.SanPhamDichVu
      ORDER BY MaSP ASC
    `);
    res.json(result.recordset.map(formatProduct));
  })
);

router.get(
  '/staff/bookings',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const day = String(req.query.day || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      throw new HttpError(400, 'Ngày xem lịch chưa đúng định dạng YYYY-MM-DD.');
    }

    const dayStart = new Date(`${day}T00:00:00+07:00`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

    const pool = await getPool();
    const result = await pool
      .request()
      .input('dayStart', sql.DateTime, dayStart)
      .input('dayEnd', sql.DateTime, dayEnd)
      .query(`
        SELECT p.*, s.TenSan, ISNULL(u.HoTen, ISNULL(p.TenKhachVangLai, N'Khách vãng lai')) AS CustomerName
        FROM dbo.PhieuDatSan p
        INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
        LEFT JOIN dbo.NguoiDung u ON p.MaKhachHang = u.MaNguoiDung
        WHERE p.ThoiGianVao >= @dayStart AND p.ThoiGianVao < @dayEnd
        ORDER BY p.ThoiGianVao ASC, p.MaSan ASC
      `);

    const ids = result.recordset.map(r => r.MaDatSan);
    const servicesMap = await fetchBookingServicesMap(pool, ids);
    res.json(result.recordset.map(row => formatBookingRow(row, servicesMap.get(row.MaDatSan) || [])));
  })
);

router.post(
  '/staff/bookings/:id/check-in',
  asyncHandler(async (req, res) => {
    const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');

    await handleIdempotency(req, res, 'staff_checkin', { maDatSan }, async () => {
      const booking = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);

        const resLock = await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .query(`
            SELECT p.*, s.TenSan, ISNULL(u.HoTen, ISNULL(p.TenKhachVangLai, N'Khách vãng lai')) AS CustomerName
            FROM dbo.PhieuDatSan p WITH (UPDLOCK, HOLDLOCK)
            INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
            LEFT JOIN dbo.NguoiDung u ON p.MaKhachHang = u.MaNguoiDung
            WHERE p.MaDatSan = @id
          `);

        const row = resLock.recordset[0];
        if (!row) throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');
        if (row.TrangThai !== 'Đã đặt') {
          throw new HttpError(409, 'Chỉ có thể nhận sân cho lịch đang ở trạng thái Đã đặt.');
        }

        await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .input('staffId', sql.Int, req.user.maNguoiDung)
          .query(`
            UPDATE dbo.PhieuDatSan
            SET TrangThai = N'Đang chơi', MaNhanVienCheckIn = @staffId, ThoiGianCheckIn = GETDATE()
            WHERE MaDatSan = @id
          `);

        row.TrangThai = 'Đang chơi';
        const servicesMap = await fetchBookingServicesMap(tx, [maDatSan]);
        return formatBookingRow(row, servicesMap.get(maDatSan) || []);
      });

      return { status: 200, body: booking };
    });
  })
);

router.get(
  '/staff/courts/availability',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const venue = await getVenueConfig();

    let slot;
    try {
      slot = parseSlot(String(req.query.day || ''), String(req.query.startTime || ''), String(req.query.endTime || ''), {
        allowNow: true,
        openHour: venue.openHour,
        closeHour: venue.closeHour
      });
    } catch (error) {
      throw new HttpError(400, error.message);
    }

    const pool = await getPool();
    const [courtsRes, bookingsRes] = await Promise.all([
      pool.request().query('SELECT MaSan, TenSan, Tang, GiaTheoGio, TrangThaiBaoTri FROM dbo.SanCauLong ORDER BY MaSan ASC'),
      pool
        .request()
        .input('startDate', sql.DateTime, slot.startDate)
        .input('endDate', sql.DateTime, slot.endDate)
        .query(`
          SELECT MaSan, ThoiGianTra, HanGiuCho, TrangThai
          FROM dbo.PhieuDatSan
          WHERE TrangThai IN (N'Chờ cọc', N'Đã đặt', N'Đang chơi')
            AND ThoiGianVao < @endDate
            AND ThoiGianTra > @startDate
        `)
    ]);

    const byCourt = new Map();
    for (const row of bookingsRes.recordset) {
      if (!byCourt.has(row.MaSan)) byCourt.set(row.MaSan, []);
      byCourt.get(row.MaSan).push(row);
    }

    res.json(
      courtsRes.recordset.map(court => {
        const base = {
          id: String(court.MaSan),
          name: court.TenSan,
          hourlyRate: Number(court.GiaTheoGio),
          floor: court.Tang || 'Tầng 1'
        };
        if (court.TrangThaiBaoTri) return { ...base, status: 'disabled' };
        const active = byCourt.get(court.MaSan) || [];
        const booked = active.filter(b => ['Đã đặt', 'Đang chơi'].includes(b.TrangThai));
        if (booked.length > 0) {
          return { ...base, status: 'booked', end: Math.max(...booked.map(b => new Date(b.ThoiGianTra).getTime())) };
        }
        const holding = active.filter(b => b.TrangThai === 'Chờ cọc');
        if (holding.length > 0) {
          return {
            ...base,
            status: 'holding',
            expiresAt: Math.max(...holding.map(b => new Date(b.HanGiuCho || b.ThoiGianTra).getTime()))
          };
        }
        return { ...base, status: 'available' };
      })
    );
  })
);

router.post(
  '/staff/bookings',
  asyncHandler(async (req, res) => {
    const customerName = String(req.body?.customerName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const courtId = parsePositiveId(req.body?.courtId, 'Mã sân');
    const arrival = req.body?.arrival === 'reservation' ? 'reservation' : 'now';

    if (customerName.length < 2 || customerName.length > 80) {
      throw new HttpError(400, 'Tên khách hàng không hợp lệ.');
    }
    if (!/^[0-9+ ()-]{9,16}$/.test(phone)) {
      throw new HttpError(400, 'Số điện thoại không hợp lệ.');
    }

    const bodyForHash = { customerName, phone, day: req.body?.day, startTime: req.body?.startTime, endTime: req.body?.endTime, courtId, arrival };

    await handleIdempotency(req, res, 'staff_walkin', bodyForHash, async () => {
      const venue = await getVenueConfig();
      let slot;
      try {
        slot = parseSlot(req.body?.day, req.body?.startTime, req.body?.endTime, {
          allowNow: true,
          openHour: venue.openHour,
          closeHour: venue.closeHour
        });
      } catch (error) {
        throw new HttpError(400, error.message);
      }

      const created = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);

        const courtRes = await new sql.Request(tx)
          .input('courtId', sql.Int, courtId)
          .query('SELECT MaSan, TenSan, GiaTheoGio, TrangThaiBaoTri FROM dbo.SanCauLong WHERE MaSan = @courtId');
        const court = courtRes.recordset[0];
        if (!court || court.TrangThaiBaoTri) {
          throw new HttpError(404, 'Sân không tồn tại hoặc đang bảo trì.');
        }

        const overlap = await new sql.Request(tx)
          .input('courtId', sql.Int, courtId)
          .input('startDate', sql.DateTime, slot.startDate)
          .input('endDate', sql.DateTime, slot.endDate)
          .query(`
            SELECT 1
            FROM dbo.PhieuDatSan WITH (UPDLOCK, HOLDLOCK)
            WHERE MaSan = @courtId
              AND TrangThai IN (N'Chờ cọc', N'Đã đặt', N'Đang chơi')
              AND ThoiGianVao < @endDate
              AND ThoiGianTra > @startDate
          `);
        if (overlap.recordset.length > 0) {
          throw new HttpError(409, 'Sân đã có người đặt hoặc giữ chỗ trong khung giờ này.');
        }

        const rentalFee = Math.round((slot.minutes / 60) * Number(court.GiaTheoGio));
        const isPlayNow = arrival === 'now';
        const deposit = isPlayNow ? 0 : calculateDeposit(slot.minutes);
        const remaining = Math.max(0, rentalFee - deposit);
        const status = isPlayNow ? 'Đang chơi' : 'Chờ cọc';

        const insertRes = await new sql.Request(tx)
          .input('name', sql.NVarChar(100), customerName)
          .input('phone', sql.VarChar(20), phone)
          .input('staffId', sql.Int, req.user.maNguoiDung)
          .input('courtId', sql.Int, courtId)
          .input('startDate', sql.DateTime, slot.startDate)
          .input('endDate', sql.DateTime, slot.endDate)
          .input('deposit', sql.Decimal(18, 0), deposit)
          .input('rentalFee', sql.Decimal(18, 0), rentalFee)
          .input('remaining', sql.Decimal(18, 0), remaining)
          .input('status', sql.NVarChar(30), status)
          .input('checkinStaff', sql.Int, isPlayNow ? req.user.maNguoiDung : null)
          .input('checkinTime', sql.DateTime, isPlayNow ? new Date() : null)
          .query(`
            DECLARE @Out TABLE (MaDatSan INT);
            INSERT INTO dbo.PhieuDatSan (
              TenKhachVangLai, SdtKhachVangLai, MaNhanVienTao, MaSan,
              ThoiGianVao, ThoiGianTra, TienCocSan, TienCocDichVu, TongTienSan, TienConLaiPhaiThu,
              TrangThai, MaNhanVienCheckIn, ThoiGianCheckIn
            )
            OUTPUT INSERTED.MaDatSan INTO @Out(MaDatSan)
            VALUES (
              @name, @phone, @staffId, @courtId,
              @startDate, @endDate, @deposit, 0, @rentalFee, @remaining,
              @status, @checkinStaff, @checkinTime
            )
            SELECT MaDatSan FROM @Out;
          `);

        const maDatSan = insertRes.recordset[0].MaDatSan;
        const transferContent = makeTransferContent('SNBK', maDatSan);
        await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .input('content', sql.VarChar(50), transferContent)
          .query('UPDATE dbo.PhieuDatSan SET NoiDungChuyenKhoan = @content WHERE MaDatSan = @id');

        const fresh = await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .query(`
            SELECT p.*, s.TenSan, p.TenKhachVangLai AS CustomerName
            FROM dbo.PhieuDatSan p
            INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
            WHERE p.MaDatSan = @id
          `);
        return formatBookingRow(fresh.recordset[0], []);
      });

      return { status: 201, body: created };
    });
  })
);

router.post(
  '/staff/bookings/:id/payment-check',
  asyncHandler(async (req, res) => {
    const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');

    const booking = await withTransaction(async tx => {
      await releaseExpiredHolds(tx);
      const lockRes = await new sql.Request(tx)
        .input('id', sql.Int, maDatSan)
        .query(`
          SELECT p.*, s.TenSan, ISNULL(u.HoTen, ISNULL(p.TenKhachVangLai, N'Khách vãng lai')) AS CustomerName
          FROM dbo.PhieuDatSan p WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
          LEFT JOIN dbo.NguoiDung u ON p.MaKhachHang = u.MaNguoiDung
          WHERE p.MaDatSan = @id
        `);
      const row = lockRes.recordset[0];
      if (!row) throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');

      if (row.TrangThai === 'Chờ cọc') {
        const deposit = Number(row.TienCocSan || 0);
        const serviceFee = Number(row.TienCocDichVu || 0);
        const total = deposit + serviceFee;
        const transferContent = row.NoiDungChuyenKhoan || `SNBK${row.MaDatSan}`;
        const expiresAtMs = row.HanGiuCho ? new Date(row.HanGiuCho).getTime() : 0;

        const check = await reconcilePayment(tx, {
          targetType: 'booking',
          targetId: row.MaDatSan,
          transferContent,
          expectedAmount: total,
          expiresAtMs
        });

        if (check.matched) {
          await applyBookingDepositConfirmation(tx, row, req.user.maNguoiDung);
          row.TrangThai = 'Đã đặt';
        }
      }

      const servicesMap = await fetchBookingServicesMap(tx, [row.MaDatSan]);
      return formatBookingRow(row, servicesMap.get(row.MaDatSan) || []);
    });

    res.json(booking);
  })
);

router.get(
  '/staff/bookings/:id/details',
  asyncHandler(async (req, res) => {
    const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');
    const pool = await getPool();
    const receipt = await buildBookingReceipt(pool, maDatSan);
    res.json(receipt);
  })
);

router.post(
  '/staff/bookings/:id/services',
  asyncHandler(async (req, res) => {
    const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');
    const serviceId = parsePositiveId(req.body?.serviceId, 'Mã dịch vụ');
    const quantity = Number(req.body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new HttpError(400, 'Số lượng dịch vụ không hợp lệ.');
    }

    await handleIdempotency(req, res, 'staff_add_service', { maDatSan, serviceId, quantity }, async () => {
      await withTransaction(async tx => {
        const bookingRes = await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .query('SELECT TrangThai FROM dbo.PhieuDatSan WITH (UPDLOCK, HOLDLOCK) WHERE MaDatSan = @id');
        const booking = bookingRes.recordset[0];
        if (!booking) throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');
        if (!['Đã đặt', 'Đang chơi'].includes(booking.TrangThai)) {
          throw new HttpError(409, 'Chỉ có thể thêm dịch vụ cho lịch Đã đặt hoặc Đang chơi.');
        }

        const spRes = await new sql.Request(tx)
          .input('spId', sql.Int, serviceId)
          .query(`
            SELECT MaSP, TenSP, GiaBan, GiaThue, SoLuongTon, LaDoChoThue
            FROM dbo.SanPhamDichVu WITH (UPDLOCK, HOLDLOCK)
            WHERE MaSP = @spId
          `);
        const sp = spRes.recordset[0];
        if (!sp) throw new HttpError(404, 'Không tìm thấy dịch vụ.');
        if (sp.SoLuongTon < quantity) {
          throw new HttpError(409, `${sp.TenSP} chỉ còn ${sp.SoLuongTon} trong kho.`);
        }

        const unitPrice = Number(sp.LaDoChoThue ? sp.GiaThue : sp.GiaBan);
        await new sql.Request(tx)
          .input('bookingId', sql.Int, maDatSan)
          .input('spId', sql.Int, serviceId)
          .input('qty', sql.Int, quantity)
          .input('price', sql.Decimal(18, 0), unitPrice)
          .query(`
            INSERT INTO dbo.ChiTietDichVuDatSan (MaDatSan, MaSP, SoLuong, DonGia, LaDatTruoc, DaThanhToan)
            VALUES (@bookingId, @spId, @qty, @price, 0, 0)
          `);
      });

      return { status: 201, body: { message: 'Đã thêm dịch vụ.' } };
    });
  })
);

router.post(
  '/staff/bookings/:id/settlement-quote',
  asyncHandler(async (req, res) => {
    const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');

    const quote = await withTransaction(async tx => {
      const bookingRes = await new sql.Request(tx)
        .input('id', sql.Int, maDatSan)
        .query('SELECT TrangThai FROM dbo.PhieuDatSan WHERE MaDatSan = @id');
      const booking = bookingRes.recordset[0];
      if (!booking) throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');
      if (!['Đã đặt', 'Đang chơi'].includes(booking.TrangThai)) {
        throw new HttpError(409, 'Lịch đặt sân không ở trạng thái có thể quyết toán.');
      }

      const receipt = await buildBookingReceipt(tx, maDatSan);
      const serviceLines = receipt.lines.slice(1);
      const serviceCount = serviceLines.length;
      const serviceSum = serviceLines.reduce((sum, l) => sum + Number(l.total), 0);
      const quoteId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      await new sql.Request(tx)
        .input('quoteId', sql.VarChar(64), quoteId)
        .input('bookingId', sql.Int, maDatSan)
        .input('total', sql.Decimal(18, 0), receipt.total)
        .input('paidAmount', sql.Decimal(18, 0), receipt.paidAmount)
        .input('balance', sql.Decimal(18, 0), receipt.balance)
        .input('serviceCount', sql.Int, serviceCount)
        .input('serviceSum', sql.Decimal(18, 0), serviceSum)
        .input('expiresAt', sql.DateTime2, expiresAt)
        .query(`
          INSERT INTO dbo.BaoGiaQuyetToan (
            MaBaoGia, MaDatSan, TongTien, DaThanhToan, ConPhaiThu, ServiceCount, ServiceSum, HanHieuLuc
          )
          VALUES (@quoteId, @bookingId, @total, @paidAmount, @balance, @serviceCount, @serviceSum, @expiresAt)
        `);

      return {
        id: quoteId,
        total: receipt.total,
        paidAmount: receipt.paidAmount,
        balance: receipt.balance
      };
    });

    res.json(quote);
  })
);

router.post(
  '/staff/bookings/:id/settle',
  asyncHandler(async (req, res) => {
    const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');
    const quoteId = String(req.body?.quoteId || '').trim();
    const paymentMethod = req.body?.paymentMethod === 'transfer' ? 'transfer' : req.body?.paymentMethod === 'cash' ? 'cash' : null;

    if (!quoteId || !paymentMethod) {
      throw new HttpError(400, 'Thiếu mã báo giá hoặc hình thức thanh toán.');
    }

    await handleIdempotency(req, res, 'staff_settle', { maDatSan, quoteId, paymentMethod }, async () => {
      const receipt = await withTransaction(async tx => {
        const quoteRes = await new sql.Request(tx)
          .input('quoteId', sql.VarChar(64), quoteId)
          .input('bookingId', sql.Int, maDatSan)
          .query(`
            SELECT *
            FROM dbo.BaoGiaQuyetToan WITH (UPDLOCK, HOLDLOCK)
            WHERE MaBaoGia = @quoteId AND MaDatSan = @bookingId
          `);
        const quote = quoteRes.recordset[0];
        if (!quote) throw new HttpError(404, 'Không tìm thấy báo giá quyết toán.');
        if (quote.DaSuDung) throw new HttpError(409, 'Báo giá quyết toán đã được sử dụng.');
        if (new Date(quote.HanHieuLuc).getTime() <= Date.now()) {
          throw new HttpError(409, 'Báo giá đã hết hiệu lực. Vui lòng bấm Tính tiền trước khi thu lại.');
        }

        const currentReceipt = await buildBookingReceipt(tx, maDatSan);
        const currentServiceLines = currentReceipt.lines.slice(1);
        const currentServiceSum = currentServiceLines.reduce((sum, l) => sum + Number(l.total), 0);

        if (
          currentServiceLines.length !== quote.ServiceCount ||
          currentServiceSum !== Number(quote.ServiceSum) ||
          currentReceipt.balance !== Number(quote.ConPhaiThu)
        ) {
          throw new HttpError(409, 'Dịch vụ hoặc số tiền phát sinh đã thay đổi. Vui lòng tính lại tiền trước khi thu.');
        }

        await new sql.Request(tx)
          .input('quoteId', sql.VarChar(64), quoteId)
          .query('UPDATE dbo.BaoGiaQuyetToan SET DaSuDung = 1 WHERE MaBaoGia = @quoteId');

        if (paymentMethod === 'cash' || currentReceipt.balance === 0) {
          await finalizeBookingSettlement(tx, maDatSan, 'TienMat', req.user.maNguoiDung);
        } else {
          const transferContent = makeTransferContent('SNQT', maDatSan);
          await new sql.Request(tx)
            .input('id', sql.Int, maDatSan)
            .input('amount', sql.Decimal(18, 0), currentReceipt.balance)
            .input('content', sql.VarChar(50), transferContent)
            .query(`
              UPDATE dbo.PhieuDatSan
              SET TienQuyetToanQR = @amount,
                  NoiDungQuyetToanQR = @content,
                  HanQuyetToanQR = DATEADD(MINUTE, 15, GETDATE()),
                  TrangThaiQuyetToan = 'pending_payment'
              WHERE MaDatSan = @id
            `);
        }

        return buildBookingReceipt(tx, maDatSan);
      });

      return { status: 200, body: receipt };
    });
  })
);

router.get(
  '/staff/rentals',
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        ct.MaCTDV,
        ct.MaDatSan,
        sp.TenSP,
        (ct.SoLuong - ct.SoLuongDaTra - ct.SoLuongHong) AS OutstandingQuantity
      FROM dbo.ChiTietDichVuDatSan ct
      INNER JOIN dbo.SanPhamDichVu sp ON ct.MaSP = sp.MaSP
      INNER JOIN dbo.PhieuDatSan p ON ct.MaDatSan = p.MaDatSan
      WHERE sp.LaDoChoThue = 1
        AND p.TrangThai IN (N'Đã đặt', N'Đang chơi', N'Hoàn thành')
        AND (ct.SoLuong - ct.SoLuongDaTra - ct.SoLuongHong) > 0
      ORDER BY ct.MaCTDV DESC
    `);

    res.json(
      result.recordset.map(r => ({
        id: String(r.MaCTDV),
        bookingId: String(r.MaDatSan),
        name: r.TenSP,
        outstandingQuantity: Number(r.OutstandingQuantity)
      }))
    );
  })
);

router.post(
  '/staff/rentals/:id/returns',
  asyncHandler(async (req, res) => {
    const maCTDV = parsePositiveId(req.params.id, 'Mã phiếu thuê');
    const quantity = Number(req.body?.quantity);
    const condition = req.body?.condition === 'damaged' ? 'damaged' : req.body?.condition === 'good' ? 'good' : null;
    const note = String(req.body?.note || '').trim().slice(0, 500);

    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new HttpError(400, 'Số lượng trả không hợp lệ.');
    }
    if (!condition) {
      throw new HttpError(400, 'Tình trạng dụng cụ không hợp lệ.');
    }

    await handleIdempotency(req, res, 'staff_return', { maCTDV, quantity, condition, note }, async () => {
      await withTransaction(async tx => {
        const rentalRes = await new sql.Request(tx)
          .input('id', sql.Int, maCTDV)
          .query(`
            SELECT ct.*, sp.LaDoChoThue
            FROM dbo.ChiTietDichVuDatSan ct WITH (UPDLOCK, HOLDLOCK)
            INNER JOIN dbo.SanPhamDichVu sp ON ct.MaSP = sp.MaSP
            WHERE ct.MaCTDV = @id
          `);

        const row = rentalRes.recordset[0];
        if (!row || !row.LaDoChoThue) {
          throw new HttpError(404, 'Không tìm thấy phiếu thuê dụng cụ.');
        }

        const outstanding = row.SoLuong - row.SoLuongDaTra - row.SoLuongHong;
        if (quantity > outstanding) {
          throw new HttpError(409, `Chỉ còn ${outstanding} dụng cụ chưa trả.`);
        }

        const newGood = row.SoLuongDaTra + (condition === 'good' ? quantity : 0);
        const newDamaged = row.SoLuongHong + (condition === 'damaged' ? quantity : 0);
        const fullyReturned = newGood + newDamaged >= row.SoLuong ? 1 : 0;

        await new sql.Request(tx)
          .input('id', sql.Int, maCTDV)
          .input('good', sql.Int, newGood)
          .input('damaged', sql.Int, newDamaged)
          .input('done', sql.Bit, fullyReturned)
          .input('note', sql.NVarChar(500), note || row.GhiChuTra || null)
          .query(`
            UPDATE dbo.ChiTietDichVuDatSan
            SET SoLuongDaTra = @good,
                SoLuongHong = @damaged,
                DaTraDungCu = @done,
                GhiChuTra = @note
            WHERE MaCTDV = @id
          `);
      });

      return { status: 200, body: { message: 'Đã ghi nhận trả dụng cụ.' } };
    });
  })
);

router.post(
  '/staff/sales',
  asyncHandler(async (req, res) => {
    const customerName = String(req.body?.customerName || '').trim();
    const paymentMethod = req.body?.paymentMethod === 'transfer' ? 'transfer' : req.body?.paymentMethod === 'cash' ? 'cash' : null;
    const rawItems = req.body?.items;

    if (!customerName || customerName.length > 80) {
      throw new HttpError(400, 'Vui lòng nhập tên khách hàng hợp lệ.');
    }
    if (!paymentMethod) {
      throw new HttpError(400, 'Hình thức thanh toán không hợp lệ.');
    }
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new HttpError(400, 'Vui lòng chọn ít nhất một sản phẩm.');
    }

    const items = rawItems.map(item => {
      const id = parsePositiveId(item?.id, 'Mã sản phẩm');
      const quantity = Number(item?.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new HttpError(400, 'Số lượng bán không hợp lệ.');
      }
      return { id, quantity };
    });
    if (new Set(items.map(i => i.id)).size !== items.length) {
      throw new HttpError(400, 'Sản phẩm bị trùng. Vui lòng gộp số lượng vào một dòng.');
    }

    await handleIdempotency(req, res, 'staff_sale', { customerName, items, paymentMethod }, async () => {
      const receipt = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);

        const prodReq = new sql.Request(tx);
        const placeholders = items.map((item, idx) => {
          prodReq.input(`s${idx}`, sql.Int, item.id);
          return `@s${idx}`;
        });
        const prodRes = await prodReq.query(`
          SELECT MaSP, TenSP, GiaBan, SoLuongTon, LaDoChoThue
          FROM dbo.SanPhamDichVu WITH (UPDLOCK, HOLDLOCK)
          WHERE MaSP IN (${placeholders.join(',')})
        `);
        const byId = new Map(prodRes.recordset.map(r => [r.MaSP, r]));

        let total = 0;
        const lines = [];
        for (const item of items) {
          const sp = byId.get(item.id);
          if (!sp) throw new HttpError(404, `Không tìm thấy sản phẩm mã ${item.id}.`);
          if (sp.LaDoChoThue) throw new HttpError(400, `${sp.TenSP} là dụng cụ cho thuê, không phải hàng bán.`);
          if (sp.SoLuongTon < item.quantity) {
            throw new HttpError(409, `${sp.TenSP} chỉ còn ${sp.SoLuongTon} trong kho.`);
          }
          const unitPrice = Number(sp.GiaBan);
          const lineTotal = unitPrice * item.quantity;
          total += lineTotal;
          lines.push({ maSP: sp.MaSP, name: sp.TenSP, quantity: item.quantity, unitPrice, total: lineTotal });
        }

        const isCash = paymentMethod === 'cash';
        const insertOrder = await new sql.Request(tx)
          .input('staffId', sql.Int, req.user.maNguoiDung)
          .input('total', sql.Decimal(18, 0), total)
          .input('method', sql.NVarChar(30), isCash ? 'Tiền mặt' : 'Chuyển khoản QR')
          .input('status', sql.NVarChar(30), isCash ? 'Hoàn thành' : 'Chờ thanh toán')
          .input('customerName', sql.NVarChar(100), customerName)
          .query(`
            INSERT INTO dbo.DonHang (
              MaNhanVienBan, TongTien, PhuongThucThanhToan, TrangThai, TenKhachHang, HanThanhToan
            )
            OUTPUT INSERTED.MaDonHang, INSERTED.NgayDat, INSERTED.HanThanhToan
            VALUES (
              @staffId, @total, @method, @status, @customerName,
              ${isCash ? 'NULL' : 'DATEADD(MINUTE, 15, GETDATE())'}
            )
          `);

        const orderRow = insertOrder.recordset[0];
        const transferContent = makeTransferContent('SNOD', orderRow.MaDonHang);

        await new sql.Request(tx)
          .input('id', sql.Int, orderRow.MaDonHang)
          .input('content', sql.VarChar(50), transferContent)
          .query('UPDATE dbo.DonHang SET NoiDungChuyenKhoan = @content WHERE MaDonHang = @id');

        for (const line of lines) {
          await new sql.Request(tx)
            .input('orderId', sql.Int, orderRow.MaDonHang)
            .input('spId', sql.Int, line.maSP)
            .input('qty', sql.Int, line.quantity)
            .input('price', sql.Decimal(18, 0), line.unitPrice)
            .query('INSERT INTO dbo.ChiTietDonHang (MaDonHang, MaSP, SoLuong, DonGia) VALUES (@orderId, @spId, @qty, @price)');
        }

        if (isCash && total > 0) {
          await new sql.Request(tx)
            .input('refId', sql.Int, orderRow.MaDonHang)
            .input('amount', sql.Decimal(18, 0), total)
            .input('staffId', sql.Int, req.user.maNguoiDung)
            .query(`
              INSERT INTO dbo.GiaoDichThanhToan (LoaiGiaoDich, MaThamChieu, SoTien, HinhThuc, MaNhanVienXacNhan)
              VALUES (N'BanHang', @refId, @amount, N'TienMat', @staffId)
            `);
        }

        const outReceipt = {
          id: String(orderRow.MaDonHang),
          status: isCash ? 'paid' : 'pending_payment',
          total,
          createdAt: new Date(orderRow.NgayDat).getTime(),
          customerName,
          paidAmount: isCash ? total : 0,
          balance: isCash ? 0 : total,
          lines: lines.map(({ name, quantity, unitPrice, total: lineTotal }) => ({ name, quantity, unitPrice, total: lineTotal }))
        };

        if (!isCash && total > 0) {
          outReceipt.payment = {
            id: `ORD-${orderRow.MaDonHang}`,
            total,
            status: 'pending_payment',
            transferContent,
            expiresAt: new Date(orderRow.HanThanhToan).getTime(),
            paymentQrPayload: safeQrPayload(total, transferContent)
          };
        }

        return outReceipt;
      });

      return { status: 201, body: receipt };
    });
  })
);

router.post(
  '/staff/payments/:id/payment-check',
  asyncHandler(async (req, res) => {
    const rawId = String(req.params.id || '');

    const result = await withTransaction(async tx => {
      await releaseExpiredHolds(tx);

      if (rawId.startsWith('SET-')) {
        const maDatSan = parsePositiveId(rawId.slice(4), 'Mã thanh toán quyết toán');
        const resBooking = await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .query('SELECT * FROM dbo.PhieuDatSan WITH (UPDLOCK, HOLDLOCK) WHERE MaDatSan = @id');
        const row = resBooking.recordset[0];
        if (!row) throw new HttpError(404, 'Không tìm thấy giao dịch quyết toán.');

        if (row.TrangThaiQuyetToan === 'paid' || row.TrangThai === 'Hoàn thành') {
          return { status: 'paid', total: Number(row.TienQuyetToanQR || 0) };
        }

        const amount = Number(row.TienQuyetToanQR || 0);
        const content = row.NoiDungQuyetToanQR || makeTransferContent('SNQT', maDatSan);
        const expiresAtMs = row.HanQuyetToanQR ? new Date(row.HanQuyetToanQR).getTime() : 0;

        const check = await reconcilePayment(tx, {
          targetType: 'settlement',
          targetId: maDatSan,
          transferContent: content,
          expectedAmount: amount,
          expiresAtMs
        });

        if (check.matched) {
          await finalizeBookingSettlement(tx, maDatSan, 'QR', req.user.maNguoiDung);
          return { status: 'paid', total: amount };
        }
        return { status: 'pending_payment', total: amount };
      }

      const maDonHang = parsePositiveId(rawId.startsWith('ORD-') ? rawId.slice(4) : rawId, 'Mã thanh toán đơn hàng');
      const orderRes = await new sql.Request(tx)
        .input('id', sql.Int, maDonHang)
        .query('SELECT * FROM dbo.DonHang WITH (UPDLOCK, HOLDLOCK) WHERE MaDonHang = @id');
      const orderRow = orderRes.recordset[0];
      if (!orderRow) throw new HttpError(404, 'Không tìm thấy hóa đơn bán hàng.');

      if (orderRow.TrangThai === 'Hoàn thành') {
        return { status: 'paid', total: Number(orderRow.TongTien) };
      }

      if (orderRow.TrangThai === 'Chờ thanh toán') {
        const content = orderRow.NoiDungChuyenKhoan || `SNOD${orderRow.MaDonHang}`;
        const expiresAtMs = orderRow.HanThanhToan ? new Date(orderRow.HanThanhToan).getTime() : 0;
        const check = await reconcilePayment(tx, {
          targetType: 'order',
          targetId: maDonHang,
          transferContent: content,
          expectedAmount: Number(orderRow.TongTien),
          expiresAtMs
        });

        if (check.matched) {
          await applyOrderConfirmation(tx, orderRow, req.user.maNguoiDung);
          return { status: 'paid', total: Number(orderRow.TongTien) };
        }
      }

      return { status: 'pending_payment', total: Number(orderRow.TongTien) };
    });

    res.json(result);
  })
);

router.get(
  '/staff/inventory',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT MaSP, TenSP, SoLuongTon, SoLuongDangChoThue
      FROM dbo.SanPhamDichVu
      ORDER BY MaSP ASC
    `);
    res.json(
      result.recordset.map(r => ({
        id: String(r.MaSP),
        name: r.TenSP,
        available: Number(r.SoLuongTon),
        rented: Number(r.SoLuongDangChoThue)
      }))
    );
  })
);

router.get(
  '/staff/stock-receipts',
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const headRes = await pool.request().query(`
      SELECT TOP 20 p.MaPhieuNhap, p.NhaCungCap, p.MaThamChieu, p.NgayNhap, p.TongTienNhap,
             u.HoTen AS StaffName
      FROM dbo.PhieuNhapHang p
      INNER JOIN dbo.NguoiDung u ON p.MaNhanVien = u.MaNguoiDung
      ORDER BY p.NgayNhap DESC, p.MaPhieuNhap DESC
    `);

    const receipts = headRes.recordset;
    if (receipts.length === 0) {
      return res.json([]);
    }

    const linesReq = pool.request();
    const placeholders = receipts.map((r, idx) => {
      linesReq.input(`r${idx}`, sql.Int, r.MaPhieuNhap);
      return `@r${idx}`;
    });
    const linesRes = await linesReq.query(`
      SELECT ct.MaPhieuNhap, ct.MaSP, ct.SoLuongNhap, ct.GiaNhap, sp.TenSP
      FROM dbo.ChiTietPhieuNhap ct
      INNER JOIN dbo.SanPhamDichVu sp ON ct.MaSP = sp.MaSP
      WHERE ct.MaPhieuNhap IN (${placeholders.join(',')})
      ORDER BY ct.MaCTPN ASC
    `);

    const byReceipt = new Map();
    for (const row of linesRes.recordset) {
      if (!byReceipt.has(row.MaPhieuNhap)) byReceipt.set(row.MaPhieuNhap, []);
      const qty = Number(row.SoLuongNhap);
      const cost = Number(row.GiaNhap);
      byReceipt.get(row.MaPhieuNhap).push({
        id: String(row.MaSP),
        name: row.TenSP,
        quantity: qty,
        unitCost: cost,
        total: qty * cost
      });
    }

    res.json(
      receipts.map(r => ({
        id: String(r.MaPhieuNhap),
        supplier: r.NhaCungCap || '',
        reference: r.MaThamChieu || '',
        staffName: r.StaffName,
        totalCost: Number(r.TongTienNhap),
        createdAt: new Date(r.NgayNhap).getTime(),
        items: byReceipt.get(r.MaPhieuNhap) || []
      }))
    );
  })
);

router.post(
  '/staff/stock-receipts',
  asyncHandler(async (req, res) => {
    const supplier = String(req.body?.supplier || '').trim();
    const reference = String(req.body?.reference || '').trim();
    const rawItems = req.body?.items;

    if (!supplier || supplier.length > 150 || !reference || reference.length > 100) {
      throw new HttpError(400, 'Vui lòng nhập đầy đủ nhà cung cấp và số chứng từ.');
    }
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new HttpError(400, 'Phiếu nhập phải có ít nhất một mặt hàng.');
    }

    const items = rawItems.map(item => {
      const id = parsePositiveId(item?.id, 'Mã mặt hàng');
      const quantity = Number(item?.quantity);
      const unitCost = Number(item?.unitCost);
      if (!Number.isInteger(quantity) || quantity < 1 || !Number.isFinite(unitCost) || unitCost < 0) {
        throw new HttpError(400, 'Số lượng hoặc đơn giá nhập không hợp lệ.');
      }
      return { id, quantity, unitCost: Math.round(unitCost) };
    });
    if (new Set(items.map(i => i.id)).size !== items.length) {
      throw new HttpError(400, 'Mặt hàng bị trùng. Vui lòng gộp số lượng vào một dòng.');
    }

    await handleIdempotency(req, res, 'staff_stock_receipt', { supplier, reference, items }, async () => {
      const receipt = await withTransaction(async tx => {
        const totalCost = items.reduce((sum, i) => sum + i.quantity * i.unitCost, 0);

        const insertHead = await new sql.Request(tx)
          .input('staffId', sql.Int, req.user.maNguoiDung)
          .input('supplier', sql.NVarChar(150), supplier)
          .input('reference', sql.VarChar(100), reference)
          .input('total', sql.Decimal(18, 0), totalCost)
          .query(`
            INSERT INTO dbo.PhieuNhapHang (MaNhanVien, NhaCungCap, MaThamChieu, TongTienNhap)
            OUTPUT INSERTED.MaPhieuNhap, INSERTED.NgayNhap
            VALUES (@staffId, @supplier, @reference, @total)
          `);
        const maPhieuNhap = insertHead.recordset[0].MaPhieuNhap;
        const createdAt = new Date(insertHead.recordset[0].NgayNhap).getTime();

        const lines = [];
        for (const item of items) {
          const checkSp = await new sql.Request(tx)
            .input('spId', sql.Int, item.id)
            .query('SELECT TenSP FROM dbo.SanPhamDichVu WHERE MaSP = @spId');
          if (checkSp.recordset.length === 0) {
            throw new HttpError(404, `Không tìm thấy mặt hàng mã ${item.id}.`);
          }

          await new sql.Request(tx)
            .input('receiptId', sql.Int, maPhieuNhap)
            .input('spId', sql.Int, item.id)
            .input('qty', sql.Int, item.quantity)
            .input('cost', sql.Decimal(18, 0), item.unitCost)
            .query(`
              INSERT INTO dbo.ChiTietPhieuNhap (MaPhieuNhap, MaSP, SoLuongNhap, GiaNhap)
              VALUES (@receiptId, @spId, @qty, @cost)
            `);

          lines.push({
            id: String(item.id),
            name: checkSp.recordset[0].TenSP,
            quantity: item.quantity,
            unitCost: item.unitCost,
            total: item.quantity * item.unitCost
          });
        }

        return {
          id: String(maPhieuNhap),
          supplier,
          reference,
          staffName: req.user.fullName,
          totalCost,
          createdAt,
          items: lines
        };
      });

      return { status: 201, body: receipt };
    });
  })
);

router.get(
  '/staff/revenue',
  asyncHandler(async (req, res) => {
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) {
      throw new HttpError(400, 'Khoảng ngày báo cáo chưa hợp lệ.');
    }

    const fromDate = new Date(`${from}T00:00:00+07:00`);
    const toExclusive = new Date(new Date(`${to}T00:00:00+07:00`).getTime() + 24 * 60 * 60 * 1000);
    if (toExclusive.getTime() - fromDate.getTime() > 366 * 24 * 60 * 60 * 1000) {
      throw new HttpError(400, 'Chỉ được tra cứu tối đa 366 ngày mỗi lần.');
    }

    const pool = await getPool();
    const [summaryRes, dailyRes] = await Promise.all([
      pool
        .request()
        .input('fromDate', sql.DateTime, fromDate)
        .input('toDate', sql.DateTime, toExclusive)
        .query(`
          SELECT
            ISNULL(SUM(CASE WHEN LoaiGiaoDich = N'CocDatSan' THEN SoTien ELSE 0 END), 0) AS Deposits,
            ISNULL(SUM(CASE WHEN LoaiGiaoDich = N'ThanhToanSan' THEN SoTien ELSE 0 END), 0) AS CourtBalance,
            ISNULL(SUM(CASE WHEN LoaiGiaoDich IN (N'DichVuDatTruoc', N'DichVuTaiQuay') THEN SoTien ELSE 0 END), 0) AS Services,
            ISNULL(SUM(CASE WHEN LoaiGiaoDich = N'BanHang' THEN SoTien ELSE 0 END), 0) AS Sales,
            ISNULL(SUM(CASE WHEN LoaiGiaoDich = N'Membership' THEN SoTien ELSE 0 END), 0) AS Memberships,
            ISNULL(SUM(CASE WHEN LoaiGiaoDich = N'HoanCocDatSan' THEN ABS(SoTien) ELSE 0 END), 0) AS Refunds
          FROM dbo.GiaoDichThanhToan
          WHERE NgayGiaoDich >= @fromDate AND NgayGiaoDich < @toDate
        `),
      pool
        .request()
        .input('fromDate', sql.DateTime, fromDate)
        .input('toDate', sql.DateTime, toExclusive)
        .query(`
          SELECT CAST(NgayGiaoDich AS DATE) AS Ngay, ISNULL(SUM(SoTien), 0) AS Total
          FROM dbo.GiaoDichThanhToan
          WHERE NgayGiaoDich >= @fromDate AND NgayGiaoDich < @toDate
          GROUP BY CAST(NgayGiaoDich AS DATE)
          ORDER BY Ngay ASC
        `)
    ]);

    const row = summaryRes.recordset[0] || {};
    const deposits = Number(row.Deposits || 0);
    const courtBalance = Number(row.CourtBalance || 0);
    const services = Number(row.Services || 0);
    const sales = Number(row.Sales || 0);
    const memberships = Number(row.Memberships || 0);
    const refunds = Number(row.Refunds || 0);
    const total = deposits + courtBalance + services + sales + memberships - refunds;

    res.json({
      deposits,
      courtBalance,
      services,
      sales,
      memberships,
      refunds,
      total,
      daily: dailyRes.recordset.map(d => ({
        day: d.Ngay instanceof Date ? formatVietnamDay(d.Ngay.getTime()) : String(d.Ngay).slice(0, 10),
        total: Number(d.Total || 0)
      }))
    });
  })
);

router.get(
  '/staff/complaints',
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT k.MaKhieuNai, u.HoTen AS CustomerName, k.TieuDe, k.NoiDung, k.TrangThai
      FROM dbo.KhieuNai k
      INNER JOIN dbo.NguoiDung u ON k.MaKhachHang = u.MaNguoiDung
      ORDER BY k.NgayGui DESC, k.MaKhieuNai DESC
    `);

    res.json(
      result.recordset.map(row => ({
        id: String(row.MaKhieuNai),
        customerName: row.CustomerName,
        subject: row.TieuDe,
        message: row.NoiDung,
        status: mapComplaintStatus(row.TrangThai)
      }))
    );
  })
);

router.post(
  '/staff/complaints/:id/reply',
  asyncHandler(async (req, res) => {
    const maKhieuNai = parsePositiveId(req.params.id, 'Mã phản ánh');
    const reply = String(req.body?.reply || '').trim();
    const statusMap = { processing: 'Đang xử lý', resolved: 'Đã giải quyết' };
    const dbStatus = statusMap[req.body?.status];

    if (!reply || reply.length > 5000 || !dbStatus) {
      throw new HttpError(400, 'Nội dung phản hồi hoặc trạng thái xử lý không hợp lệ.');
    }

    const pool = await getPool();
    const updated = await pool
      .request()
      .input('id', sql.Int, maKhieuNai)
      .input('reply', sql.NVarChar(sql.MAX), reply)
      .input('status', sql.NVarChar(30), dbStatus)
      .query(`
        UPDATE dbo.KhieuNai
        SET PhanHoiCuaSan = @reply, TrangThai = @status
        WHERE MaKhieuNai = @id
      `);

    if (updated.rowsAffected[0] === 0) {
      throw new HttpError(404, 'Không tìm thấy phản ánh.');
    }

    res.json({ message: 'Đã lưu phản hồi.' });
  })
);

router.post(
  '/staff/payments/confirm-transfer',
  asyncHandler(async (req, res) => {
    const transferContent = String(req.body?.transferContent || '').trim();
    const amount = Number(req.body?.amount);
    const bankRef = String(req.body?.bankTransactionId || `STAFF-${crypto.randomBytes(4).toString('hex')}`).trim();

    if (!transferContent || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new HttpError(400, 'Nội dung chuyển khoản hoặc số tiền không hợp lệ.');
    }

    const pool = await getPool();
    await pool
      .request()
      .input('ref', sql.VarChar(100), bankRef)
      .input('content', sql.VarChar(100), transferContent)
      .input('amount', sql.Decimal(18, 0), amount)
      .input('staffId', sql.Int, req.user.maNguoiDung)
      .query(`
        INSERT INTO dbo.GiaoDichNganHang (MaThamChieuNH, NoiDungChuyenKhoan, SoTien, TrangThaiDoiSoat, MaNhanVienDuyet)
        VALUES (@ref, @content, @amount, 'matched', @staffId)
      `);

    res.status(201).json({ message: 'Đã ghi nhận giao dịch chuyển khoản vào hệ thống đối soát.', reference: bankRef });
  })
);

module.exports = router;
