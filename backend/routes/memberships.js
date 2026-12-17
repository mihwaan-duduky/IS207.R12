const express = require('express');
const { sql, getPool, withTransaction } = require('../db');
const {
  HttpError,
  asyncHandler,
  handleIdempotency,
  requireAuth
} = require('../middleware');
const {
  applyMembershipConfirmation,
  formatPaymentRecord,
  getActiveMembership,
  parsePositiveId,
  reconcilePayment
} = require('../helpers');
const { makeTransferContent, mapMembershipStatus } = require('../rules');

const router = express.Router();

function splitBenefits(text) {
  return String(text || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

function getPlanPrice(planRow, period) {
  if (period === 'quarter') {
    return Number(planRow.GiaQuy || Math.round(Number(planRow.GiaThang) * 3 * 0.85));
  }
  return Number(planRow.GiaThang);
}

function formatMembershipPayment(row) {
  const expiresAt = row.HanThanhToan
    ? new Date(row.HanThanhToan).getTime()
    : new Date(row.NgayBatDau).getTime() + 15 * 60 * 1000;
  return formatPaymentRecord({
    id: row.MaDangKy,
    total: row.SoTienThanhToan,
    status: mapMembershipStatus(row.TrangThai),
    transferContent: row.NoiDungChuyenKhoan || `SNMB${row.MaDangKy}`,
    expiresAt
  });
}

router.get(
  '/memberships/plans',
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT MaGoi, TenGoi, GiaThang, GiaQuy, PhanTramGiamSan, PhanTramGiamShop, MienPhiDatCoc, MoTaQuyenLoi
      FROM dbo.GoiMembership
      ORDER BY GiaThang ASC
    `);

    res.json(
      result.recordset.map(plan => ({
        id: String(plan.MaGoi),
        name: plan.TenGoi,
        prices: {
          month: Number(plan.GiaThang),
          quarter: getPlanPrice(plan, 'quarter')
        },
        benefits: splitBenefits(plan.MoTaQuyenLoi)
      }))
    );
  })
);

router.get(
  '/memberships/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const active = await getActiveMembership(pool, req.user.maNguoiDung);
    if (!active) {
      return res.json(null);
    }
    res.json({
      planName: active.TenGoi,
      status: 'active',
      expiresAt: new Date(active.NgayKetThuc).getTime()
    });
  })
);

router.post(
  '/memberships/purchases',
  requireAuth,
  asyncHandler(async (req, res) => {
    const planId = parsePositiveId(req.body?.planId, 'Mã gói hội viên');
    const period = req.body?.period === 'quarter' ? 'quarter' : req.body?.period === 'month' ? 'month' : null;
    if (!period) {
      throw new HttpError(400, 'Kỳ hạn đăng ký không hợp lệ.');
    }

    await handleIdempotency(req, res, 'membership_purchase', { planId, period }, async () => {
      const payment = await withTransaction(async tx => {
        const planResult = await new sql.Request(tx)
          .input('planId', sql.Int, planId)
          .query('SELECT * FROM dbo.GoiMembership WHERE MaGoi = @planId');

        const plan = planResult.recordset[0];
        if (!plan) {
          throw new HttpError(404, 'Không tìm thấy gói hội viên.');
        }

        const amount = getPlanPrice(plan, period);
        const days = period === 'quarter' ? 90 : 30;

        const insertResult = await new sql.Request(tx)
          .input('userId', sql.Int, req.user.maNguoiDung)
          .input('planId', sql.Int, planId)
          .input('days', sql.Int, days)
          .input('amount', sql.Decimal(18, 0), amount)
          .input('period', sql.VarChar(15), period)
          .query(`
            INSERT INTO dbo.DangKyMembership (
              MaNguoiDung, MaGoi, NgayBatDau, NgayKetThuc, SoTienThanhToan, TrangThai, KyHan, HanThanhToan
            )
            OUTPUT INSERTED.*
            VALUES (
              @userId, @planId, GETDATE(), DATEADD(DAY, @days, GETDATE()), @amount,
              N'Chờ thanh toán', @period, DATEADD(MINUTE, 15, GETDATE())
            )
          `);

        const row = insertResult.recordset[0];
        const transferContent = makeTransferContent('SNMB', row.MaDangKy);
        await new sql.Request(tx)
          .input('id', sql.Int, row.MaDangKy)
          .input('content', sql.VarChar(50), transferContent)
          .query('UPDATE dbo.DangKyMembership SET NoiDungChuyenKhoan = @content WHERE MaDangKy = @id');

        row.NoiDungChuyenKhoan = transferContent;
        return formatMembershipPayment(row);
      });

      return { status: 201, body: payment };
    });
  })
);

router.post(
  '/memberships/purchases/:id/payment-check',
  requireAuth,
  asyncHandler(async (req, res) => {
    const purchaseId = parsePositiveId(req.params.id, 'Mã đăng ký hội viên');

    const payment = await withTransaction(async tx => {
      const result = await new sql.Request(tx)
        .input('id', sql.Int, purchaseId)
        .query(`
          SELECT *
          FROM dbo.DangKyMembership WITH (UPDLOCK, HOLDLOCK)
          WHERE MaDangKy = @id
        `);

      const row = result.recordset[0];
      if (!row) {
        throw new HttpError(404, 'Không tìm thấy giao dịch đăng ký hội viên.');
      }
      if (row.MaNguoiDung !== req.user.maNguoiDung && !['staff', 'admin'].includes(req.user.role)) {
        throw new HttpError(403, 'Bạn không có quyền kiểm tra giao dịch này.');
      }

      if (row.TrangThai === 'Chờ thanh toán') {
        const transferContent = row.NoiDungChuyenKhoan || `SNMB${row.MaDangKy}`;
        const expiresAtMs = row.HanThanhToan ? new Date(row.HanThanhToan).getTime() : 0;
        const check = await reconcilePayment(tx, {
          targetType: 'membership',
          targetId: row.MaDangKy,
          transferContent,
          expectedAmount: Number(row.SoTienThanhToan),
          expiresAtMs
        });

        if (check.matched) {
          await applyMembershipConfirmation(tx, row, check.reference || transferContent);
          row.TrangThai = 'Đang hiệu lực';
        } else if (expiresAtMs && expiresAtMs <= Date.now()) {
          await new sql.Request(tx)
            .input('id', sql.Int, row.MaDangKy)
            .query("UPDATE dbo.DangKyMembership SET TrangThai = N'Đã hủy' WHERE MaDangKy = @id");
          row.TrangThai = 'Đã hủy';
        }
      }

      return formatMembershipPayment(row);
    });

    res.json(payment);
  })
);

module.exports = router;
