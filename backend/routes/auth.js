const crypto = require('crypto');
const express = require('express');
const { sql, getPool } = require('../db');
const {
  HttpError,
  asyncHandler,
  rateLimit,
  requireAuth
} = require('../middleware');
const { getVenueConfig } = require('../helpers');
const { hashPassword, mapRole, verifyPassword } = require('../rules');

const router = express.Router();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function cookieOptions(req, httpOnly) {
  return {
    httpOnly,
    sameSite: 'lax',
    secure: Boolean(req.secure),
    path: '/',
    maxAge: SESSION_TTL_MS
  };
}

function formatUser(row) {
  return {
    id: String(row.MaNguoiDung),
    fullName: row.HoTen,
    email: row.Email,
    phone: row.SoDienThoai,
    role: mapRole(row.TenVaiTro)
  };
}

router.get(
  '/venue',
  asyncHandler(async (req, res) => {
    const venue = await getVenueConfig();
    res.json({
      address: venue.address,
      phone: venue.phone,
      email: venue.email,
      facebookUrl: venue.facebookUrl,
      openingHours: venue.openingHours,
      courtCount: venue.courtCount,
      minHourlyRate: venue.minHourlyRate
    });
  })
);

router.post(
  '/auth/register',
  rateLimit(10, 15 * 60 * 1000),
  asyncHandler(async (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    const terms = req.body?.terms === true;

    if (!terms) {
      throw new HttpError(400, 'Bạn cần đồng ý với điều khoản đặt sân.');
    }
    if (fullName.length < 2 || fullName.length > 80) {
      throw new HttpError(400, 'Họ và tên phải từ 2 đến 80 ký tự.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new HttpError(400, 'Email chưa đúng định dạng.');
    }
    if (!/^[0-9+ ()-]{9,16}$/.test(phone)) {
      throw new HttpError(400, 'Số điện thoại chưa hợp lệ.');
    }
    if (password.length < 8 || password.length > 128) {
      throw new HttpError(400, 'Mật khẩu phải từ 8 đến 128 ký tự.');
    }

    const pool = await getPool();
    const existing = await pool
      .request()
      .input('email', sql.VarChar(254), email)
      .input('phone', sql.VarChar(20), phone)
      .query(`
        SELECT TOP 1 MaNguoiDung
        FROM dbo.NguoiDung
        WHERE Email = @email OR SoDienThoai = @phone
      `);

    if (existing.recordset.length > 0) {
      throw new HttpError(409, 'Email hoặc số điện thoại đã được sử dụng.');
    }

    const baseUsername = email.slice(0, 42);
    const usernameCheck = await pool
      .request()
      .input('username', sql.VarChar(50), baseUsername)
      .query('SELECT 1 FROM dbo.NguoiDung WHERE TenDangNhap = @username');
    const username = usernameCheck.recordset.length > 0
      ? `${baseUsername.slice(0, 41)}_${crypto.randomBytes(3).toString('hex')}`
      : baseUsername;

    const passwordHash = hashPassword(password);

    await pool
      .request()
      .input('fullName', sql.NVarChar(100), fullName)
      .input('username', sql.VarChar(50), username)
      .input('passwordHash', sql.VarChar(255), passwordHash)
      .input('phone', sql.VarChar(20), phone)
      .input('email', sql.VarChar(254), email)
      .query(`
        INSERT INTO dbo.NguoiDung (HoTen, TenDangNhap, MatKhauHash, SoDienThoai, Email, MaVaiTro)
        SELECT @fullName, @username, @passwordHash, @phone, @email, MaVaiTro
        FROM dbo.VaiTro
        WHERE TenVaiTro = 'KhachHang'
      `);

    res.status(201).json({ message: 'Tạo tài khoản thành công. Bạn có thể đăng nhập.' });
  })
);

router.post(
  '/auth/login',
  rateLimit(15, 15 * 60 * 1000),
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      throw new HttpError(400, 'Vui lòng nhập đầy đủ email và mật khẩu.');
    }

    const pool = await getPool();
    const result = await pool
      .request()
      .input('email', sql.VarChar(254), email)
      .query(`
        SELECT TOP 1 u.MaNguoiDung, u.HoTen, u.Email, u.SoDienThoai, u.MatKhauHash, u.TrangThai, v.TenVaiTro
        FROM dbo.NguoiDung u
        INNER JOIN dbo.VaiTro v ON u.MaVaiTro = v.MaVaiTro
        WHERE u.Email = @email
      `);

    const userRow = result.recordset[0];
    if (!userRow || !verifyPassword(password, userRow.MatKhauHash)) {
      throw new HttpError(401, 'Email hoặc mật khẩu chưa đúng.');
    }
    if (!userRow.TrangThai) {
      throw new HttpError(403, 'Tài khoản của bạn đã bị khóa.');
    }

    const rawSessionId = crypto.randomBytes(32).toString('hex');
    const sessionHash = crypto.createHash('sha256').update(rawSessionId).digest('hex');
    const csrfToken = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

    await pool
      .request()
      .input('sessionHash', sql.VarChar(64), sessionHash)
      .input('userId', sql.Int, userRow.MaNguoiDung)
      .input('csrfToken', sql.VarChar(64), csrfToken)
      .input('expiresAt', sql.DateTime2, expiresAt)
      .query(`
        INSERT INTO dbo.PhienDangNhap (MaPhien, MaNguoiDung, CsrfToken, HanPhien)
        VALUES (@sessionHash, @userId, @csrfToken, @expiresAt)
      `);

    res.cookie('sid', rawSessionId, cookieOptions(req, true));
    res.cookie('XSRF-TOKEN', csrfToken, cookieOptions(req, false));
    res.json(formatUser(userRow));
  })
);

router.get(
  '/auth/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.cookies['XSRF-TOKEN'] !== req.sessionCsrf) {
      res.cookie('XSRF-TOKEN', req.sessionCsrf, cookieOptions(req, false));
    }
    res.json({
      id: req.user.id,
      fullName: req.user.fullName,
      email: req.user.email,
      phone: req.user.phone,
      role: req.user.role
    });
  })
);

router.patch(
  '/auth/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const phone = String(req.body?.phone || '').trim();

    if (fullName.length < 2 || fullName.length > 80) {
      throw new HttpError(400, 'Họ và tên phải từ 2 đến 80 ký tự.');
    }
    if (!/^[0-9+ ()-]{9,16}$/.test(phone)) {
      throw new HttpError(400, 'Số điện thoại chưa hợp lệ.');
    }

    const pool = await getPool();
    const conflict = await pool
      .request()
      .input('phone', sql.VarChar(20), phone)
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query('SELECT 1 FROM dbo.NguoiDung WHERE SoDienThoai = @phone AND MaNguoiDung <> @userId');

    if (conflict.recordset.length > 0) {
      throw new HttpError(409, 'Số điện thoại đã được tài khoản khác sử dụng.');
    }

    await pool
      .request()
      .input('fullName', sql.NVarChar(100), fullName)
      .input('phone', sql.VarChar(20), phone)
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query('UPDATE dbo.NguoiDung SET HoTen = @fullName, SoDienThoai = @phone WHERE MaNguoiDung = @userId');

    res.json({
      id: req.user.id,
      fullName,
      email: req.user.email,
      phone,
      role: req.user.role
    });
  })
);

router.post(
  '/auth/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (!currentPassword || newPassword.length < 8 || newPassword.length > 128) {
      throw new HttpError(400, 'Mật khẩu mới phải từ 8 đến 128 ký tự.');
    }

    const pool = await getPool();
    const result = await pool
      .request()
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query('SELECT MatKhauHash FROM dbo.NguoiDung WHERE MaNguoiDung = @userId');

    const row = result.recordset[0];
    if (!row || !verifyPassword(currentPassword, row.MatKhauHash)) {
      throw new HttpError(400, 'Mật khẩu hiện tại chưa đúng.');
    }

    await pool
      .request()
      .input('hash', sql.VarChar(255), hashPassword(newPassword))
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query('UPDATE dbo.NguoiDung SET MatKhauHash = @hash WHERE MaNguoiDung = @userId');

    res.json({ message: 'Đã đổi mật khẩu.' });
  })
);

router.post(
  '/auth/logout',
  asyncHandler(async (req, res) => {
    if (req.sessionHash) {
      const pool = await getPool();
      await pool
        .request()
        .input('sessionHash', sql.VarChar(64), req.sessionHash)
        .query('DELETE FROM dbo.PhienDangNhap WHERE MaPhien = @sessionHash');
    }
    res.clearCookie('sid', { path: '/' });
    res.clearCookie('XSRF-TOKEN', { path: '/' });
    res.status(204).end();
  })
);

module.exports = router;
