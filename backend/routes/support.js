const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { sql, getPool, withTransaction } = require('../db');
const {
  HttpError,
  asyncHandler,
  rateLimit,
  requireAuth
} = require('../middleware');
const { parsePositiveId } = require('../helpers');
const { detectImageType, mapComplaintStatus } = require('../rules');

const router = express.Router();
const UPLOADS_DIR = path.join(__dirname, '..', '..', 'uploads');
const VALID_CATEGORIES = new Set(['court', 'service', 'payment', 'other']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 }
});

router.post(
  '/contacts',
  rateLimit(10, 15 * 60 * 1000),
  asyncHandler(async (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const message = String(req.body?.message || '').trim();

    if (fullName.length < 2 || fullName.length > 80) {
      throw new HttpError(400, 'Họ và tên phải từ 2 đến 80 ký tự.');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new HttpError(400, 'Email chưa đúng định dạng.');
    }
    if (!/^[0-9+ ()-]{9,16}$/.test(phone)) {
      throw new HttpError(400, 'Số điện thoại chưa hợp lệ.');
    }
    if (message.length < 10 || message.length > 3000) {
      throw new HttpError(400, 'Nội dung liên hệ phải từ 10 đến 3000 ký tự.');
    }

    const pool = await getPool();
    await pool
      .request()
      .input('fullName', sql.NVarChar(100), fullName)
      .input('email', sql.VarChar(254), email)
      .input('phone', sql.VarChar(20), phone)
      .input('message', sql.NVarChar(sql.MAX), message)
      .query(`
        INSERT INTO dbo.LienHe (HoTen, Email, SoDienThoai, NoiDung)
        VALUES (@fullName, @email, @phone, @message)
      `);

    res.status(201).json({
      message: 'Đã gửi lời nhắn. Nhân viên sẽ liên hệ theo thông tin bạn cung cấp.'
    });
  })
);

router.post(
  '/uploads',
  requireAuth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
      throw new HttpError(400, 'Vui lòng chọn tệp ảnh hợp lệ.');
    }

    const detected = detectImageType(req.file.buffer);
    if (!detected) {
      throw new HttpError(400, 'Ảnh cần có định dạng JPG, PNG hoặc WebP.');
    }

    await fs.mkdir(UPLOADS_DIR, { recursive: true });
    const fileId = crypto.randomUUID();
    const storedName = `${fileId}${detected.ext}`;
    const fullPath = path.join(UPLOADS_DIR, storedName);

    await fs.writeFile(fullPath, req.file.buffer);

    const pool = await getPool();
    await pool
      .request()
      .input('id', sql.VarChar(64), fileId)
      .input('userId', sql.Int, req.user.maNguoiDung)
      .input('fileName', sql.VarChar(120), storedName)
      .input('mime', sql.VarChar(50), detected.mime)
      .input('size', sql.Int, req.file.buffer.length)
      .query(`
        INSERT INTO dbo.TepTaiLen (MaTep, MaNguoiDung, TenTepLuu, MimeType, KichThuoc)
        VALUES (@id, @userId, @fileName, @mime, @size)
      `);

    res.status(201).json({ id: fileId });
  })
);

router.post(
  '/complaints',
  requireAuth,
  asyncHandler(async (req, res) => {
    const category = VALID_CATEGORIES.has(req.body?.category) ? req.body.category : 'other';
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();
    const rawBookingId = req.body?.bookingId ? parsePositiveId(req.body.bookingId, 'Mã lịch đặt sân') : null;
    const rawAttachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];

    if (!subject || subject.length > 150) {
      throw new HttpError(400, 'Tiêu đề phải từ 1 đến 150 ký tự.');
    }
    if (message.length < 10 || message.length > 5000) {
      throw new HttpError(400, 'Nội dung phản ánh phải từ 10 đến 5000 ký tự.');
    }
    if (rawAttachments.length > 3) {
      throw new HttpError(400, 'Chỉ đính kèm tối đa 3 ảnh.');
    }

    const attachments = [...new Set(rawAttachments.map(id => String(id || '').trim()).filter(Boolean))];
    if (attachments.length !== rawAttachments.length) {
      throw new HttpError(400, 'Danh sách ảnh đính kèm không hợp lệ.');
    }

    const created = await withTransaction(async tx => {
      if (rawBookingId) {
        const bookingRes = await new sql.Request(tx)
          .input('bookingId', sql.Int, rawBookingId)
          .input('userId', sql.Int, req.user.maNguoiDung)
          .query('SELECT 1 FROM dbo.PhieuDatSan WHERE MaDatSan = @bookingId AND MaKhachHang = @userId');
        if (bookingRes.recordset.length === 0) {
          throw new HttpError(400, 'Lịch đặt sân liên quan không hợp lệ.');
        }
      }

      if (attachments.length > 0) {
        const attReq = new sql.Request(tx).input('userId', sql.Int, req.user.maNguoiDung);
        const placeholders = attachments.map((attId, idx) => {
          attReq.input(`a${idx}`, sql.VarChar(64), attId);
          return `@a${idx}`;
        });

        const attResult = await attReq.query(`
          SELECT MaTep
          FROM dbo.TepTaiLen WITH (UPDLOCK, HOLDLOCK)
          WHERE MaTep IN (${placeholders.join(',')})
            AND MaNguoiDung = @userId
            AND MaKhieuNai IS NULL
        `);
        if (attResult.recordset.length !== attachments.length) {
          throw new HttpError(400, 'Ảnh đính kèm không tồn tại hoặc không thuộc quyền sở hữu của bạn.');
        }
      }

      const insertResult = await new sql.Request(tx)
        .input('userId', sql.Int, req.user.maNguoiDung)
        .input('subject', sql.NVarChar(200), subject)
        .input('message', sql.NVarChar(sql.MAX), message)
        .input('bookingId', sql.Int, rawBookingId)
        .input('category', sql.VarChar(30), category)
        .query(`
          INSERT INTO dbo.KhieuNai (MaKhachHang, TieuDe, NoiDung, MaDatSan, NhomVanDe)
          OUTPUT INSERTED.MaKhieuNai
          VALUES (@userId, @subject, @message, @bookingId, @category)
        `);

      const maKhieuNai = insertResult.recordset[0].MaKhieuNai;

      if (attachments.length > 0) {
        const linkReq = new sql.Request(tx).input('complaintId', sql.Int, maKhieuNai);
        const placeholders = attachments.map((attId, idx) => {
          linkReq.input(`l${idx}`, sql.VarChar(64), attId);
          return `@l${idx}`;
        });
        await linkReq.query(`
          UPDATE dbo.TepTaiLen
          SET MaKhieuNai = @complaintId
          WHERE MaTep IN (${placeholders.join(',')})
        `);
      }

      return { id: String(maKhieuNai), status: 'open' };
    });

    res.status(201).json(created);
  })
);

router.get(
  '/complaints/mine',
  requireAuth,
  asyncHandler(async (req, res) => {
    const pool = await getPool();
    const result = await pool
      .request()
      .input('userId', sql.Int, req.user.maNguoiDung)
      .query(`
        SELECT MaKhieuNai, TieuDe, NoiDung, TrangThai, PhanHoiCuaSan, NgayGui, NhomVanDe
        FROM dbo.KhieuNai
        WHERE MaKhachHang = @userId
        ORDER BY NgayGui DESC, MaKhieuNai DESC
      `);

    res.json(
      result.recordset.map(row => ({
        id: String(row.MaKhieuNai),
        category: row.NhomVanDe || 'other',
        subject: row.TieuDe,
        message: row.NoiDung,
        status: mapComplaintStatus(row.TrangThai),
        createdAt: new Date(row.NgayGui).getTime(),
        reply: row.PhanHoiCuaSan || undefined
      }))
    );
  })
);

module.exports = router;
