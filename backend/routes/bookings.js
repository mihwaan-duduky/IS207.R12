const express = require('express');
const { sql, getPool, withTransaction } = require('../db');
const {
  HttpError,
  asyncHandler,
  handleIdempotency,
  requireAuth
} = require('../middleware');
const {
  applyBookingDepositConfirmation,
  buildBookingReceipt,
  fetchBookingServicesMap,
  formatBookingRow,
  formatProduct,
  getActiveMembership,
  getVenueConfig,
  parsePositiveId,
  reconcilePayment,
  releaseExpiredHolds
} = require('../helpers');
const {
  calculateCancellationRefund,
  calculateDeposit,
  makeTransferContent,
  parseSlot
} = require('../rules');

const router = express.Router();
const DEFAULT_JOIN_CAPACITY = 3;

function normalizeServiceItems(rawServices) {
  if (rawServices === undefined || rawServices === null) return [];
  if (!Array.isArray(rawServices)) {
    throw new HttpError(400, 'Danh sách dịch vụ chưa đúng định dạng.');
  }

  const merged = new Map();
  for (const item of rawServices) {
    const productId = parsePositiveId(item?.id, 'Mã dịch vụ');
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new HttpError(400, 'Số lượng dịch vụ không hợp lệ.');
    }
    merged.set(productId, (merged.get(productId) || 0) + quantity);
  }
  return [...merged.entries()].map(([id, quantity]) => ({ id, quantity }));
}

async function computeQuoteData(poolOrTx, input, maNguoiDung, lockForHold = false) {
  const venue = await getVenueConfig(poolOrTx);
  let slot;
  try {
    slot = parseSlot(input.day, input.startTime, input.endTime, {
      openHour: venue.openHour,
      closeHour: venue.closeHour
    });
  } catch (error) {
    throw new HttpError(400, error.message);
  }

  const courtId = parsePositiveId(input.courtId, 'Mã sân');
  const joinMode = Boolean(input.join);
  const requestedServices = normalizeServiceItems(input.services);

  const courtReq = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const courtResult = await courtReq
    .input('courtId', sql.Int, courtId)
    .query('SELECT MaSan, TenSan, Tang, GiaTheoGio, TrangThaiBaoTri FROM dbo.SanCauLong WHERE MaSan = @courtId');

  const court = courtResult.recordset[0];
  if (!court || court.TrangThaiBaoTri) {
    throw new HttpError(404, 'Sân không tồn tại hoặc đang bảo trì.');
  }

  const lockHint = lockForHold ? 'WITH (UPDLOCK, HOLDLOCK)' : '';
  const bookingReq = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const overlapResult = await bookingReq
    .input('courtId', sql.Int, courtId)
    .input('startDate', sql.DateTime, slot.startDate)
    .input('endDate', sql.DateTime, slot.endDate)
    .query(`
      SELECT MaDatSan, MaDatSanGoc, ThoiGianVao, ThoiGianTra, ChoPhepGhepSan, SoNguoiCanGhep, TrangThai
      FROM dbo.PhieuDatSan ${lockHint}
      WHERE MaSan = @courtId
        AND TrangThai IN (N'Chờ cọc', N'Đã đặt', N'Đang chơi')
        AND ThoiGianVao < @endDate
        AND ThoiGianTra > @startDate
    `);

  const overlapping = overlapResult.recordset;
  let parentId = null;

  if (joinMode) {
    const parent = overlapping.find(
      row =>
        !row.MaDatSanGoc &&
        row.ChoPhepGhepSan &&
        ['Đã đặt', 'Đang chơi'].includes(row.TrangThai) &&
        new Date(row.ThoiGianVao).getTime() <= slot.start &&
        new Date(row.ThoiGianTra).getTime() >= slot.end
    );

    if (!parent) {
      throw new HttpError(409, 'Sân này không mở ghép trong khung giờ bạn chọn.');
    }

    const capacity = parent.SoNguoiCanGhep > 0 ? parent.SoNguoiCanGhep : DEFAULT_JOIN_CAPACITY;
    const joinedCount = overlapping.filter(row => row.MaDatSanGoc === parent.MaDatSan).length;
    if (joinedCount >= capacity) {
      throw new HttpError(409, 'Sân ghép đã đủ người tham gia.');
    }
    parentId = parent.MaDatSan;
  } else if (overlapping.length > 0) {
    throw new HttpError(409, 'Sân đã có người đặt hoặc đang được giữ chỗ trong khung giờ này.');
  }

  const serviceRows = [];
  let serviceFee = 0;

  if (requestedServices.length > 0) {
    const svcReq = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
    const placeholders = requestedServices.map((item, idx) => {
      svcReq.input(`sp${idx}`, sql.Int, item.id);
      return `@sp${idx}`;
    });

    const productsResult = await svcReq.query(`
      SELECT MaSP, TenSP, GiaBan, GiaThue, SoLuongTon, LaDoChoThue, LoaiSanPham
      FROM dbo.SanPhamDichVu ${lockHint}
      WHERE MaSP IN (${placeholders.join(',')})
    `);

    const byId = new Map(productsResult.recordset.map(r => [r.MaSP, r]));
    for (const item of requestedServices) {
      const product = byId.get(item.id);
      if (!product) {
        throw new HttpError(404, `Không tìm thấy dịch vụ mã ${item.id}.`);
      }
      if (product.SoLuongTon < item.quantity) {
        throw new HttpError(409, `${product.TenSP} chỉ còn ${product.SoLuongTon} trong kho.`);
      }
      const unitPrice = Number(product.LaDoChoThue ? product.GiaThue : product.GiaBan);
      serviceFee += unitPrice * item.quantity;
      serviceRows.push({
        ...formatProduct(product),
        maSP: product.MaSP,
        unitPrice,
        quantity: item.quantity
      });
    }
  }

  const membership = await getActiveMembership(poolOrTx, maNguoiDung);
  const fullCourtFee = Math.round((slot.minutes / 60) * Number(court.GiaTheoGio));
  const rawRentalFee = joinMode ? Math.round(fullCourtFee / 2) : fullCourtFee;
  const discountPct = membership ? Number(membership.PhanTramGiamSan || 0) : 0;
  const rentalFee = Math.round(rawRentalFee * (1 - discountPct / 100));

  let deposit = calculateDeposit(slot.minutes);
  if (joinMode) {
    deposit = Math.min(deposit, rentalFee);
  }
  if (membership && membership.MienPhiDatCoc) {
    deposit = 0;
  }

  return {
    slot,
    court,
    parentId,
    joinMode,
    allowJoin: joinMode ? false : Boolean(input.allowJoin),
    rentalFee,
    deposit,
    serviceFee,
    total: deposit + serviceFee,
    serviceRows
  };
}

router.get(
  '/courts/availability',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const venue = await getVenueConfig();

    const day = String(req.query.day || '');
    const startTime = String(req.query.startTime || '');
    const endTime = String(req.query.endTime || '');
    const joinMode = req.query.join === 'true';

    let slot;
    try {
      slot = parseSlot(day, startTime, endTime, {
        openHour: venue.openHour,
        closeHour: venue.closeHour
      });
    } catch (error) {
      throw new HttpError(400, error.message);
    }

    const pool = await getPool();
    const [courtsResult, bookingsResult] = await Promise.all([
      pool.request().query('SELECT MaSan, TenSan, Tang, GiaTheoGio, TrangThaiBaoTri FROM dbo.SanCauLong ORDER BY MaSan ASC'),
      pool
        .request()
        .input('startDate', sql.DateTime, slot.startDate)
        .input('endDate', sql.DateTime, slot.endDate)
        .query(`
          SELECT MaDatSan, MaDatSanGoc, MaSan, ThoiGianVao, ThoiGianTra, HanGiuCho, ChoPhepGhepSan, SoNguoiCanGhep, TrangThai
          FROM dbo.PhieuDatSan
          WHERE TrangThai IN (N'Chờ cọc', N'Đã đặt', N'Đang chơi')
            AND ThoiGianVao < @endDate
            AND ThoiGianTra > @startDate
        `)
    ]);

    const bookingsByCourt = new Map();
    for (const row of bookingsResult.recordset) {
      if (!bookingsByCourt.has(row.MaSan)) bookingsByCourt.set(row.MaSan, []);
      bookingsByCourt.get(row.MaSan).push(row);
    }

    const courts = courtsResult.recordset.map(court => {
      const base = {
        id: String(court.MaSan),
        name: court.TenSan,
        hourlyRate: Number(court.GiaTheoGio),
        floor: court.Tang || 'Tầng 1'
      };

      if (court.TrangThaiBaoTri) {
        return { ...base, status: 'disabled' };
      }

      const active = bookingsByCourt.get(court.MaSan) || [];

      if (joinMode) {
        const parent = active.find(
          b =>
            !b.MaDatSanGoc &&
            b.ChoPhepGhepSan &&
            ['Đã đặt', 'Đang chơi'].includes(b.TrangThai) &&
            new Date(b.ThoiGianVao).getTime() <= slot.start &&
            new Date(b.ThoiGianTra).getTime() >= slot.end
        );
        if (!parent) {
          return { ...base, status: 'disabled' };
        }
        const capacity = parent.SoNguoiCanGhep > 0 ? parent.SoNguoiCanGhep : DEFAULT_JOIN_CAPACITY;
        const used = active.filter(b => b.MaDatSanGoc === parent.MaDatSan).length;
        const freePlaces = capacity - used;
        if (freePlaces <= 0) {
          return { ...base, status: 'disabled' };
        }
        return {
          ...base,
          status: 'can_join',
          parentId: String(parent.MaDatSan),
          freePlaces
        };
      }

      const booked = active.filter(b => ['Đã đặt', 'Đang chơi'].includes(b.TrangThai));
      if (booked.length > 0) {
        const latestEnd = Math.max(...booked.map(b => new Date(b.ThoiGianTra).getTime()));
        return { ...base, status: 'booked', end: latestEnd };
      }

      const holding = active.filter(b => b.TrangThai === 'Chờ cọc');
      if (holding.length > 0) {
        const expiresAt = Math.max(...holding.map(b => new Date(b.HanGiuCho || b.ThoiGianTra).getTime()));
        return { ...base, status: 'holding', expiresAt };
      }

      return { ...base, status: 'available' };
    });

    res.json(courts);
  })
);

router.get(
  '/services',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT MaSP, TenSP, GiaBan, GiaThue, SoLuongTon, LaDoChoThue, LoaiSanPham
      FROM dbo.SanPhamDichVu
      WHERE LoaiSanPham IN ('food', 'rental') OR LaDoChoThue = 1
      ORDER BY MaSP ASC
    `);
    res.json(result.recordset.map(formatProduct));
  })
);

router.post(
  '/bookings/quote',
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const quote = await computeQuoteData(null, req.body || {}, req.user?.maNguoiDung || null, false);
    res.json({
      start: quote.slot.start,
      end: quote.slot.end,
      minutes: quote.slot.minutes,
      courtId: String(quote.court.MaSan),
      courtName: quote.court.TenSan,
      deposit: quote.deposit,
      serviceFee: quote.serviceFee,
      total: quote.total,
      rentalFee: quote.rentalFee,
      services: quote.serviceRows.map(({ id, name, type, price, stock, quantity }) => ({
        id,
        name,
        type,
        price,
        stock,
        quantity
      })),
      parentId: quote.parentId ? String(quote.parentId) : null
    });
  })
);

router.post(
  '/bookings/holds',
  requireAuth,
  asyncHandler(async (req, res) => {
    const bodyForHash = {
      day: req.body?.day,
      startTime: req.body?.startTime,
      endTime: req.body?.endTime,
      courtId: req.body?.courtId,
      join: Boolean(req.body?.join),
      allowJoin: Boolean(req.body?.allowJoin),
      services: req.body?.services || []
    };

    await handleIdempotency(req, res, 'booking_hold', bodyForHash, async () => {
      const createdBooking = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);
        const quote = await computeQuoteData(tx, req.body || {}, req.user.maNguoiDung, true);
        const initialStatus = quote.total === 0 ? 'Đã đặt' : 'Chờ cọc';
        const remainingCourt = Math.max(0, quote.rentalFee - quote.deposit);
        const joinCapacity = quote.allowJoin ? DEFAULT_JOIN_CAPACITY : 0;

        const insertResult = await new sql.Request(tx)
          .input('userId', sql.Int, req.user.maNguoiDung)
          .input('courtId', sql.Int, quote.court.MaSan)
          .input('startDate', sql.DateTime, quote.slot.startDate)
          .input('endDate', sql.DateTime, quote.slot.endDate)
          .input('allowJoin', sql.Bit, quote.allowJoin ? 1 : 0)
          .input('joinCap', sql.Int, joinCapacity)
          .input('deposit', sql.Decimal(18, 0), quote.deposit)
          .input('serviceFee', sql.Decimal(18, 0), quote.serviceFee)
          .input('rentalFee', sql.Decimal(18, 0), quote.rentalFee)
          .input('remaining', sql.Decimal(18, 0), remainingCourt)
          .input('status', sql.NVarChar(30), initialStatus)
          .input('parentId', sql.Int, quote.parentId)
          .query(`
            DECLARE @Out TABLE (MaDatSan INT);
            INSERT INTO dbo.PhieuDatSan (
              MaKhachHang, MaSan, ThoiGianVao, ThoiGianTra, ChoPhepGhepSan, SoNguoiCanGhep,
              TienCocSan, TienCocDichVu, TongTienSan, TienConLaiPhaiThu, TrangThai, MaDatSanGoc
            )
            OUTPUT INSERTED.MaDatSan INTO @Out(MaDatSan)
            VALUES (
              @userId, @courtId, @startDate, @endDate, @allowJoin, @joinCap,
              @deposit, @serviceFee, @rentalFee, @remaining, @status, @parentId
            )
            SELECT MaDatSan FROM @Out;
          `);

        const maDatSan = insertResult.recordset[0].MaDatSan;
        const transferContent = makeTransferContent('SNBK', maDatSan);

        await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .input('content', sql.VarChar(50), transferContent)
          .query('UPDATE dbo.PhieuDatSan SET NoiDungChuyenKhoan = @content WHERE MaDatSan = @id');

        for (const svc of quote.serviceRows) {
          await new sql.Request(tx)
            .input('bookingId', sql.Int, maDatSan)
            .input('spId', sql.Int, svc.maSP)
            .input('qty', sql.Int, svc.quantity)
            .input('price', sql.Decimal(18, 0), svc.unitPrice)
            .input('paid', sql.Bit, initialStatus === 'Đã đặt' ? 1 : 0)
            .query(`
              INSERT INTO dbo.ChiTietDichVuDatSan (MaDatSan, MaSP, SoLuong, DonGia, LaDatTruoc, DaThanhToan)
              VALUES (@bookingId, @spId, @qty, @price, 1, @paid)
            `);
        }

        if (initialStatus === 'Đã đặt' && quote.parentId) {
          await new sql.Request(tx)
            .input('parentId', sql.Int, quote.parentId)
            .input('userId', sql.Int, req.user.maNguoiDung)
            .input('share', sql.Decimal(18, 0), quote.rentalFee)
            .query(`
              INSERT INTO dbo.ChiTietGhepSan (MaDatSan, MaNguoiThamGia, TienShare)
              VALUES (@parentId, @userId, @share)
            `);
        }

        const fresh = await new sql.Request(tx)
          .input('id', sql.Int, maDatSan)
          .query(`
            SELECT p.*, s.TenSan
            FROM dbo.PhieuDatSan p
            INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
            WHERE p.MaDatSan = @id
          `);

        const servicesMap = await fetchBookingServicesMap(tx, [maDatSan]);
        return formatBookingRow(fresh.recordset[0], servicesMap.get(maDatSan) || []);
      });

      return { status: 201, body: createdBooking };
    });
  })
);

router.get(
  '/bookings/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const result = await pool
      .request()
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query(`
        SELECT p.*, s.TenSan
        FROM dbo.PhieuDatSan p
        INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
        WHERE p.MaKhachHang = @userId
        ORDER BY p.NgayTao DESC, p.MaDatSan DESC
      `);

    const ids = result.recordset.map(r => r.MaDatSan);
    const servicesMap = await fetchBookingServicesMap(pool, ids);
    res.json(result.recordset.map(row => formatBookingRow(row, servicesMap.get(row.MaDatSan) || [])));
  })
);

async function loadOwnedBooking(poolOrTx, rawId, user) {
  const maDatSan = parsePositiveId(rawId, 'Mã đặt sân');
  const request = poolOrTx ? new sql.Request(poolOrTx) : (await getPool()).request();
  const result = await request
    .input('id', sql.Int, maDatSan)
    .query(`
      SELECT p.*, s.TenSan
      FROM dbo.PhieuDatSan p
      INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
      WHERE p.MaDatSan = @id
    `);

  const row = result.recordset[0];
  if (!row) {
    throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');
  }
  const isStaff = ['staff', 'admin'].includes(user.role);
  if (!isStaff && row.MaKhachHang !== user.maNguoiDung) {
    throw new HttpError(403, 'Bạn không có quyền truy cập lịch đặt sân này.');
  }
  return row;
}

router.get(
  '/bookings/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const row = await loadOwnedBooking(pool, req.params.id, req.user);
    const servicesMap = await fetchBookingServicesMap(pool, [row.MaDatSan]);
    res.json(formatBookingRow(row, servicesMap.get(row.MaDatSan) || []));
  })
);

router.delete(
  '/bookings/holds/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const booking = await withTransaction(async tx => {
      await releaseExpiredHolds(tx);
      const row = await loadOwnedBooking(tx, req.params.id, req.user);
      if (row.TrangThai === 'Chờ cọc') {
        await new sql.Request(tx)
          .input('id', sql.Int, row.MaDatSan)
          .input('reason', sql.NVarChar(255), 'Khách hủy giữ chỗ trước khi đặt cọc')
          .query('EXEC dbo.sp_HuyDatSan @MaDatSan = @id, @LyDoHuy = @reason');
      }
      const updated = await loadOwnedBooking(tx, row.MaDatSan, req.user);
      const servicesMap = await fetchBookingServicesMap(tx, [updated.MaDatSan]);
      return formatBookingRow(updated, servicesMap.get(updated.MaDatSan) || []);
    });

    res.json(booking);
  })
);

router.post(
  '/bookings/:id/payment-check',
  requireAuth,
  asyncHandler(async (req, res) => {
    const booking = await withTransaction(async tx => {
      await releaseExpiredHolds(tx);
      const maDatSan = parsePositiveId(req.params.id, 'Mã đặt sân');

      const lockRes = await new sql.Request(tx)
        .input('id', sql.Int, maDatSan)
        .query(`
          SELECT p.*, s.TenSan
          FROM dbo.PhieuDatSan p WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.SanCauLong s ON p.MaSan = s.MaSan
          WHERE p.MaDatSan = @id
        `);
      const row = lockRes.recordset[0];
      if (!row) throw new HttpError(404, 'Không tìm thấy lịch đặt sân.');
      if (row.MaKhachHang !== req.user.maNguoiDung && !['staff', 'admin'].includes(req.user.role)) {
        throw new HttpError(403, 'Bạn không có quyền kiểm tra lịch đặt sân này.');
      }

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
          await applyBookingDepositConfirmation(tx, row);
        }
      }

      const fresh = await loadOwnedBooking(tx, maDatSan, req.user);
      const servicesMap = await fetchBookingServicesMap(tx, [fresh.MaDatSan]);
      return formatBookingRow(fresh, servicesMap.get(fresh.MaDatSan) || []);
    });

    res.json(booking);
  })
);

router.get(
  '/bookings/:id/cancellation-quote',
  requireAuth,
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const row = await loadOwnedBooking(pool, req.params.id, req.user);

    if (!['Chờ cọc', 'Đã đặt'].includes(row.TrangThai)) {
      throw new HttpError(409, 'Lịch đặt sân này không thể hủy.');
    }
    if (row.TrangThai === 'Chờ cọc') {
      return res.json({
        refundAmount: 0,
        reason: 'Lịch đang giữ chỗ chưa đặt cọc. Hủy sẽ giải phóng sân ngay.'
      });
    }

    const quote = calculateCancellationRefund(
      new Date(row.ThoiGianVao).getTime(),
      row.TienCocSan,
      row.TienCocDichVu
    );
    res.json({ refundAmount: quote.refundAmount, reason: quote.reason });
  })
);

router.post(
  '/bookings/:id/cancel',
  requireAuth,
  asyncHandler(async (req, res) => {
    const bodyForHash = {
      id: req.params.id,
      reason: req.body?.reason,
      refundMethod: req.body?.refundMethod,
      bankDetails: req.body?.bankDetails
    };

    await handleIdempotency(req, res, 'booking_cancel', bodyForHash, async () => {
      const reason = String(req.body?.reason || '').trim().slice(0, 255);
      const refundMethod = req.body?.refundMethod === 'bank' ? 'bank' : 'balance';
      const bankDetails = String(req.body?.bankDetails || '').trim().slice(0, 300);

      if (!reason) {
        throw new HttpError(400, 'Vui lòng nhập lý do hủy sân.');
      }
      if (refundMethod === 'bank' && !bankDetails) {
        throw new HttpError(400, 'Vui lòng nhập thông tin tài khoản ngân hàng nhận hoàn.');
      }

      const result = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);
        const row = await loadOwnedBooking(tx, req.params.id, req.user);

        if (!['Chờ cọc', 'Đã đặt'].includes(row.TrangThai)) {
          throw new HttpError(409, 'Không thể hủy lịch đặt sân ở trạng thái hiện tại.');
        }
        if (new Date(row.ThoiGianVao).getTime() <= Date.now()) {
          throw new HttpError(409, 'Chỉ có thể hủy lịch trước giờ vào sân.');
        }

        const refund = row.TrangThai === 'Đã đặt'
          ? calculateCancellationRefund(new Date(row.ThoiGianVao).getTime(), row.TienCocSan, row.TienCocDichVu)
          : { refundAmount: 0, reason: 'Đã hủy giữ chỗ.' };

        await new sql.Request(tx)
          .input('id', sql.Int, row.MaDatSan)
          .input('method', sql.VarChar(20), refundMethod)
          .input('bank', sql.NVarChar(300), bankDetails || null)
          .query(`
            UPDATE dbo.PhieuDatSan
            SET HinhThucHoanCoc = @method, ThongTinHoanCoc = @bank
            WHERE MaDatSan = @id
          `);

        await new sql.Request(tx)
          .input('id', sql.Int, row.MaDatSan)
          .input('reason', sql.NVarChar(255), reason)
          .query('EXEC dbo.sp_HuyDatSan @MaDatSan = @id, @LyDoHuy = @reason');

        return {
          message: refund.refundAmount > 0
            ? `Đã hủy sân. Khoản hoàn ${refund.refundAmount.toLocaleString('vi-VN')} ₫ sẽ được xử lý theo phương thức bạn chọn.`
            : 'Đã hủy sân. Tiền cọc không được hoàn theo quy định hủy dưới 2 tiếng.',
          status: 'cancelled',
          refundAmount: refund.refundAmount
        };
      });

      return { status: 200, body: result };
    });
  })
);

router.post(
  '/bookings/:id/reschedule',
  requireAuth,
  asyncHandler(async (req, res) => {
    const bodyForHash = {
      id: req.params.id,
      day: req.body?.day,
      startTime: req.body?.startTime,
      endTime: req.body?.endTime
    };

    await handleIdempotency(req, res, 'booking_reschedule', bodyForHash, async () => {
      const venue = await getVenueConfig();
      let newSlot;
      try {
        newSlot = parseSlot(req.body?.day, req.body?.startTime, req.body?.endTime, {
          openHour: venue.openHour,
          closeHour: venue.closeHour
        });
      } catch (error) {
        throw new HttpError(400, error.message);
      }

      const updatedBooking = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);
        const row = await loadOwnedBooking(tx, req.params.id, req.user);

        if (row.TrangThai !== 'Đã đặt') {
          throw new HttpError(409, 'Chỉ lịch đã xác nhận đặt cọc mới có thể đổi giờ.');
        }
        if (row.MaDatSanGoc) {
          throw new HttpError(409, 'Lịch ghép sân không thể tự đổi giờ riêng lẻ.');
        }
        if (new Date(row.ThoiGianVao).getTime() <= Date.now()) {
          throw new HttpError(409, 'Không thể đổi giờ khi đã quá giờ vào sân.');
        }

        const oldMinutes = Math.round(
          (new Date(row.ThoiGianTra).getTime() - new Date(row.ThoiGianVao).getTime()) / 60000
        );
        if (newSlot.minutes > oldMinutes) {
          throw new HttpError(
            409,
            'Khung giờ mới dài hơn khung giờ cũ làm phát sinh thêm phí. Vui lòng hủy lịch và đặt lại.'
          );
        }

        const conflict = await new sql.Request(tx)
          .input('courtId', sql.Int, row.MaSan)
          .input('bookingId', sql.Int, row.MaDatSan)
          .input('startDate', sql.DateTime, newSlot.startDate)
          .input('endDate', sql.DateTime, newSlot.endDate)
          .query(`
            SELECT 1
            FROM dbo.PhieuDatSan WITH (UPDLOCK, HOLDLOCK)
            WHERE MaSan = @courtId
              AND MaDatSan <> @bookingId
              AND TrangThai IN (N'Chờ cọc', N'Đã đặt', N'Đang chơi')
              AND ThoiGianVao < @endDate
              AND ThoiGianTra > @startDate
          `);

        if (conflict.recordset.length > 0) {
          throw new HttpError(409, 'Khung giờ mới đã có người đặt hoặc giữ chỗ.');
        }

        await new sql.Request(tx)
          .input('id', sql.Int, row.MaDatSan)
          .input('startDate', sql.DateTime, newSlot.startDate)
          .input('endDate', sql.DateTime, newSlot.endDate)
          .query(`
            UPDATE dbo.PhieuDatSan
            SET ThoiGianVao = @startDate, ThoiGianTra = @endDate
            WHERE MaDatSan = @id
          `);

        const fresh = await loadOwnedBooking(tx, row.MaDatSan, req.user);
        const servicesMap = await fetchBookingServicesMap(tx, [fresh.MaDatSan]);
        return {
          ...formatBookingRow(fresh, servicesMap.get(fresh.MaDatSan) || []),
          message: 'Đã cập nhật lịch chơi.'
        };
      });

      return { status: 200, body: updatedBooking };
    });
  })
);

router.get(
  '/bookings/:id/receipt',
  requireAuth,
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const row = await loadOwnedBooking(pool, req.params.id, req.user);
    const receipt = await buildBookingReceipt(pool, row.MaDatSan);
    res.json(receipt);
  })
);

module.exports = router;
