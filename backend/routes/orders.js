const express = require('express');
const { sql, getPool, withTransaction } = require('../db');
const {
  HttpError,
  asyncHandler,
  handleIdempotency,
  requireAuth
} = require('../middleware');
const {
  applyOrderConfirmation,
  formatOrderPayment,
  formatProduct,
  getActiveMembership,
  parsePositiveId,
  reconcilePayment,
  releaseExpiredHolds
} = require('../helpers');
const { makeTransferContent } = require('../rules');

const router = express.Router();

function normalizeOrderItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new HttpError(400, 'Vui lòng chọn ít nhất một sản phẩm hoặc dịch vụ.');
  }
  const merged = new Map();
  for (const item of rawItems) {
    const id = parsePositiveId(item?.id, 'Mã sản phẩm');
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new HttpError(400, 'Số lượng đặt hàng không hợp lệ.');
    }
    merged.set(id, (merged.get(id) || 0) + quantity);
  }
  return [...merged.entries()].map(([id, quantity]) => ({ id, quantity }));
}

router.get(
  '/products',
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

router.post(
  '/orders',
  requireAuth,
  asyncHandler(async (req, res) => {
    const items = normalizeOrderItems(req.body?.items);
    const bookingId = req.body?.bookingId ? parsePositiveId(req.body.bookingId, 'Mã lịch đặt sân') : null;
    const note = String(req.body?.note || '').trim().slice(0, 500);

    await handleIdempotency(req, res, 'order_create', { items, bookingId, note }, async () => {
      const payment = await withTransaction(async tx => {
        await releaseExpiredHolds(tx);

        if (bookingId) {
          const bookingCheck = await new sql.Request(tx)
            .input('bookingId', sql.Int, bookingId)
            .input('userId', sql.Int, req.user.maNguoiDung)
            .query(`
              SELECT MaDatSan
              FROM dbo.PhieuDatSan
              WHERE MaDatSan = @bookingId
                AND MaKhachHang = @userId
                AND TrangThai IN (N'Chờ cọc', N'Đã đặt', N'Đang chơi')
            `);
          if (bookingCheck.recordset.length === 0) {
            throw new HttpError(400, 'Lịch đặt sân đính kèm không hợp lệ hoặc không còn hiệu lực.');
          }
        }

        const productReq = new sql.Request(tx);
        const placeholders = items.map((item, idx) => {
          productReq.input(`p${idx}`, sql.Int, item.id);
          return `@p${idx}`;
        });

        const productsResult = await productReq.query(`
          SELECT MaSP, TenSP, GiaBan, GiaThue, SoLuongTon, LaDoChoThue, LoaiSanPham
          FROM dbo.SanPhamDichVu WITH (UPDLOCK, HOLDLOCK)
          WHERE MaSP IN (${placeholders.join(',')})
        `);

        const byId = new Map(productsResult.recordset.map(r => [r.MaSP, r]));
        const membership = await getActiveMembership(tx, req.user.maNguoiDung);
        const shopDiscountPct = membership ? Number(membership.PhanTramGiamShop || 0) : 0;

        let total = 0;
        const lines = [];
        for (const item of items) {
          const product = byId.get(item.id);
          if (!product) {
            throw new HttpError(404, `Không tìm thấy sản phẩm mã ${item.id}.`);
          }
          if (product.SoLuongTon < item.quantity) {
            throw new HttpError(409, `${product.TenSP} chỉ còn ${product.SoLuongTon} sản phẩm.`);
          }
          const basePrice = Number(product.LaDoChoThue ? product.GiaThue : product.GiaBan);
          const isSale = (product.LoaiSanPham || '') === 'sale';
          const unitPrice = isSale && shopDiscountPct > 0
            ? Math.round(basePrice * (1 - shopDiscountPct / 100))
            : basePrice;
          total += unitPrice * item.quantity;
          lines.push({ maSP: product.MaSP, quantity: item.quantity, unitPrice });
        }

        const insertOrder = await new sql.Request(tx)
          .input('userId', sql.Int, req.user.maNguoiDung)
          .input('total', sql.Decimal(18, 0), total)
          .input('bookingId', sql.Int, bookingId)
          .input('customerName', sql.NVarChar(100), req.user.fullName)
          .input('note', sql.NVarChar(500), note || null)
          .query(`
            INSERT INTO dbo.DonHang (
              MaKhachHang, TongTien, PhuongThucThanhToan, TrangThai, MaDatSan, TenKhachHang, GhiChu, HanThanhToan
            )
            OUTPUT INSERTED.*
            VALUES (
              @userId, @total, N'Chuyển khoản QR', N'Chờ thanh toán', @bookingId, @customerName, @note,
              DATEADD(MINUTE, 15, GETDATE())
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
            .query(`
              INSERT INTO dbo.ChiTietDonHang (MaDonHang, MaSP, SoLuong, DonGia)
              VALUES (@orderId, @spId, @qty, @price)
            `);
        }

        orderRow.NoiDungChuyenKhoan = transferContent;
        return formatOrderPayment(orderRow);
      });

      return { status: 201, body: payment };
    });
  })
);

router.get(
  '/orders/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const pool = await getPool();
    const result = await pool
      .request()
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query(`
        SELECT *
        FROM dbo.DonHang
        WHERE MaKhachHang = @userId
        ORDER BY NgayDat DESC, MaDonHang DESC
      `);
    res.json(result.recordset.map(formatOrderPayment));
  })
);

router.get(
  '/orders/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    await releaseExpiredHolds();
    const orderId = parsePositiveId(req.params.id, 'Mã đơn hàng');
    const pool = await getPool();
    const result = await pool
      .request()
      .input('id', sql.Int, orderId)
      .query('SELECT * FROM dbo.DonHang WHERE MaDonHang = @id');

    const row = result.recordset[0];
    if (!row) {
      throw new HttpError(404, 'Không tìm thấy đơn hàng.');
    }
    if (row.MaKhachHang !== req.user.maNguoiDung && !['staff', 'admin'].includes(req.user.role)) {
      throw new HttpError(403, 'Bạn không có quyền xem đơn hàng này.');
    }
    res.json(formatOrderPayment(row));
  })
);

router.post(
  '/orders/:id/payment-check',
  requireAuth,
  asyncHandler(async (req, res) => {
    const orderId = parsePositiveId(req.params.id, 'Mã đơn hàng');

    const payment = await withTransaction(async tx => {
      await releaseExpiredHolds(tx);

      const result = await new sql.Request(tx)
        .input('id', sql.Int, orderId)
        .query('SELECT * FROM dbo.DonHang WITH (UPDLOCK, HOLDLOCK) WHERE MaDonHang = @id');

      const row = result.recordset[0];
      if (!row) {
        throw new HttpError(404, 'Không tìm thấy đơn hàng.');
      }
      if (row.MaKhachHang !== req.user.maNguoiDung && !['staff', 'admin'].includes(req.user.role)) {
        throw new HttpError(403, 'Bạn không có quyền kiểm tra đơn hàng này.');
      }

      if (row.TrangThai === 'Chờ thanh toán') {
        const transferContent = row.NoiDungChuyenKhoan || `SNOD${row.MaDonHang}`;
        const expiresAtMs = row.HanThanhToan ? new Date(row.HanThanhToan).getTime() : 0;
        const check = await reconcilePayment(tx, {
          targetType: 'order',
          targetId: row.MaDonHang,
          transferContent,
          expectedAmount: Number(row.TongTien),
          expiresAtMs
        });

        if (check.matched) {
          await applyOrderConfirmation(tx, row);
          row.TrangThai = 'Hoàn thành';
        }
      }

      return formatOrderPayment(row);
    });

    res.json(payment);
  })
);

module.exports = router;
