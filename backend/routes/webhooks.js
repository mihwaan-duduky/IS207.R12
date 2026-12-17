const express = require('express');
const { sql, withTransaction } = require('../db');
const { HttpError, asyncHandler } = require('../middleware');
const {
  applyBookingDepositConfirmation,
  applyMembershipConfirmation,
  applyOrderConfirmation,
  finalizeBookingSettlement,
  releaseExpiredHolds
} = require('../helpers');

const router = express.Router();

async function matchPendingTarget(tx, transferContent, amount, bankRef) {
  const bookingRes = await new sql.Request(tx)
    .input('content', sql.VarChar(50), transferContent)
    .query(`
      SELECT TOP 1 *
      FROM dbo.PhieuDatSan WITH (UPDLOCK, HOLDLOCK)
      WHERE (NoiDungChuyenKhoan = @content AND TrangThai = N'Chờ cọc')
         OR (NoiDungQuyetToanQR = @content AND TrangThaiQuyetToan = 'pending_payment')
    `);

  const booking = bookingRes.recordset[0];
  if (booking) {
    if (booking.NoiDungQuyetToanQR === transferContent && booking.TrangThaiQuyetToan === 'pending_payment') {
      const expected = Number(booking.TienQuyetToanQR || 0);
      if (amount >= expected && (!booking.HanQuyetToanQR || new Date(booking.HanQuyetToanQR).getTime() > Date.now())) {
        await finalizeBookingSettlement(tx, booking.MaDatSan, 'QR', null);
        return { targetType: 'settlement', targetId: booking.MaDatSan };
      }
      return { targetType: null, targetId: null };
    }

    const expected = Number(booking.TienCocSan || 0) + Number(booking.TienCocDichVu || 0);
    if (amount >= expected && (!booking.HanGiuCho || new Date(booking.HanGiuCho).getTime() > Date.now())) {
      await applyBookingDepositConfirmation(tx, booking, null);
      return { targetType: 'booking', targetId: booking.MaDatSan };
    }
    return { targetType: null, targetId: null };
  }

  const orderRes = await new sql.Request(tx)
    .input('content', sql.VarChar(50), transferContent)
    .query(`
      SELECT TOP 1 *
      FROM dbo.DonHang WITH (UPDLOCK, HOLDLOCK)
      WHERE NoiDungChuyenKhoan = @content AND TrangThai = N'Chờ thanh toán'
    `);
  const order = orderRes.recordset[0];
  if (order) {
    if (amount >= Number(order.TongTien) && (!order.HanThanhToan || new Date(order.HanThanhToan).getTime() > Date.now())) {
      await applyOrderConfirmation(tx, order, null);
      return { targetType: 'order', targetId: order.MaDonHang };
    }
    return { targetType: null, targetId: null };
  }

  const memberRes = await new sql.Request(tx)
    .input('content', sql.VarChar(50), transferContent)
    .query(`
      SELECT TOP 1 *
      FROM dbo.DangKyMembership WITH (UPDLOCK, HOLDLOCK)
      WHERE NoiDungChuyenKhoan = @content AND TrangThai = N'Chờ thanh toán'
    `);
  const member = memberRes.recordset[0];
  if (member) {
    if (amount >= Number(member.SoTienThanhToan) && (!member.HanThanhToan || new Date(member.HanThanhToan).getTime() > Date.now())) {
      await applyMembershipConfirmation(tx, member, bankRef);
      return { targetType: 'membership', targetId: member.MaDangKy };
    }
  }

  return { targetType: null, targetId: null };
}

router.post(
  '/webhooks/bank',
  asyncHandler(async (req, res) => {
    const expectedSecret = process.env.BANK_WEBHOOK_SECRET;
    const providedSecret = req.headers['x-webhook-secret'];
    if (!expectedSecret || providedSecret !== expectedSecret) {
      throw new HttpError(401, 'Chữ ký webhook ngân hàng không hợp lệ.');
    }

    const transactionId = String(req.body?.bankTransactionId || req.body?.transactionId || '').trim();
    const transferContent = String(req.body?.transferContent || '').trim();
    const amount = Number(req.body?.amount);

    if (!transactionId || !transferContent || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new HttpError(400, 'Dữ liệu giao dịch webhook không hợp lệ.');
    }

    const result = await withTransaction(async tx => {
      await releaseExpiredHolds(tx);

      const duplicate = await new sql.Request(tx)
        .input('ref', sql.VarChar(100), transactionId)
        .query('SELECT 1 FROM dbo.GiaoDichNganHang WITH (UPDLOCK, HOLDLOCK) WHERE MaThamChieuNH = @ref');

      if (duplicate.recordset.length > 0) {
        return { duplicate: true, message: 'Giao dịch đã được ghi nhận trước đó.' };
      }

      const matched = await matchPendingTarget(tx, transferContent, amount, transactionId);

      await new sql.Request(tx)
        .input('ref', sql.VarChar(100), transactionId)
        .input('content', sql.VarChar(100), transferContent)
        .input('amount', sql.Decimal(18, 0), amount)
        .input('targetType', sql.VarChar(30), matched.targetType)
        .input('targetId', sql.Int, matched.targetId)
        .query(`
          INSERT INTO dbo.GiaoDichNganHang (MaThamChieuNH, NoiDungChuyenKhoan, SoTien, LoaiMucTieu, MaMucTieu, TrangThaiDoiSoat)
          VALUES (@ref, @content, @amount, @targetType, @targetId, 'matched')
        `);

      return {
        duplicate: false,
        matched: Boolean(matched.targetType),
        message: 'Đã ghi nhận giao dịch ngân hàng.'
      };
    });

    res.json(result);
  })
);

module.exports = router;
