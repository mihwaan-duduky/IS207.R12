const crypto = require('crypto');
const { sql, getPool } = require('./db');
const { hashPayload, mapRole } = require('./rules');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const key = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }
  return cookies;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function attachUser(req, res, next) {
  req.cookies = parseCookies(req);
  req.user = null;
  req.sessionHash = null;
  req.sessionCsrf = null;

  const sid = req.cookies.sid;
  if (!sid) return next();

  try {
    const pool = await getPool();
    const sessionHash = hashToken(sid);
    const result = await pool
      .request()
      .input('sessionHash', sql.VarChar(64), sessionHash)
      .query(`
        SELECT p.MaPhien, p.CsrfToken, p.HanPhien,
               u.MaNguoiDung, u.HoTen, u.Email, u.SoDienThoai, u.TrangThai,
               v.TenVaiTro
        FROM dbo.PhienDangNhap p
        INNER JOIN dbo.NguoiDung u ON p.MaNguoiDung = u.MaNguoiDung
        INNER JOIN dbo.VaiTro v ON u.MaVaiTro = v.MaVaiTro
        WHERE p.MaPhien = @sessionHash AND p.HanPhien > SYSUTCDATETIME()
      `);

    const row = result.recordset[0];
    if (row && row.TrangThai) {
      req.user = {
        id: String(row.MaNguoiDung),
        maNguoiDung: row.MaNguoiDung,
        fullName: row.HoTen,
        email: row.Email,
        phone: row.SoDienThoai,
        role: mapRole(row.TenVaiTro)
      };
      req.sessionHash = row.MaPhien;
      req.sessionCsrf = row.CsrfToken;
    }
  } catch (error) {
    return next(error);
  }

  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    return next(new HttpError(401, 'Bạn cần đăng nhập để tiếp tục.'));
  }
  next();
}

function requireStaff(req, res, next) {
  if (!req.user) {
    return next(new HttpError(401, 'Bạn cần đăng nhập để tiếp tục.'));
  }
  if (!['staff', 'admin'].includes(req.user.role)) {
    return next(new HttpError(403, 'Tài khoản không có quyền nhân viên.'));
  }
  next();
}

function verifyCsrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path.startsWith('/webhooks/')) return next();
  if (!req.cookies || !req.cookies.sid || !req.sessionCsrf) return next();

  const headerToken = req.headers['x-xsrf-token'];
  if (!headerToken || headerToken !== req.sessionCsrf) {
    return next(new HttpError(403, 'Phiên làm việc không hợp lệ (CSRF). Vui lòng tải lại trang.'));
  }
  next();
}

function rateLimit(maxRequests, windowMs) {
  const buckets = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.ip || 'local'}:${req.baseUrl}${req.path}`;
    const entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (entry.count >= maxRequests) {
      return next(new HttpError(429, 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.'));
    }
    entry.count += 1;
    next();
  };
}

async function handleIdempotency(req, res, actionType, bodyForHash, executor) {
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
  if (!requestId) {
    const result = await executor();
    return res.status(result.status || 200).json(result.body);
  }
  if (requestId.length > 100) {
    throw new HttpError(400, 'requestId không hợp lệ.');
  }

  const userId = req.user ? req.user.maNguoiDung : 0;
  const payloadHash = hashPayload(bodyForHash);
  const pool = await getPool();

  const existing = await pool
    .request()
    .input('userId', sql.Int, userId)
    .input('actionType', sql.VarChar(60), actionType)
    .input('requestId', sql.VarChar(100), requestId)
    .query(`
      SELECT PayloadHash, StatusCode, ResponseJson
      FROM dbo.IdempotencyLog
      WHERE MaNguoiDung = @userId AND LoaiThaoTac = @actionType AND RequestId = @requestId
    `);

  if (existing.recordset.length > 0) {
    const saved = existing.recordset[0];
    if (saved.PayloadHash !== payloadHash) {
      throw new HttpError(409, 'Yêu cầu trùng khóa nhưng nội dung đã thay đổi.');
    }
    return res.status(saved.StatusCode).json(JSON.parse(saved.ResponseJson));
  }

  const result = await executor();
  const statusCode = result.status || 200;
  const responseJson = JSON.stringify(result.body);

  try {
    await pool
      .request()
      .input('userId', sql.Int, userId)
      .input('actionType', sql.VarChar(60), actionType)
      .input('requestId', sql.VarChar(100), requestId)
      .input('payloadHash', sql.VarChar(64), payloadHash)
      .input('statusCode', sql.Int, statusCode)
      .input('responseJson', sql.NVarChar(sql.MAX), responseJson)
      .query(`
        INSERT INTO dbo.IdempotencyLog (MaNguoiDung, LoaiThaoTac, RequestId, PayloadHash, StatusCode, ResponseJson)
        VALUES (@userId, @actionType, @requestId, @payloadHash, @statusCode, @responseJson)
      `);
  } catch (error) {
    if (error.number === 2601 || error.number === 2627) {
      const retry = await pool
        .request()
        .input('userId', sql.Int, userId)
        .input('actionType', sql.VarChar(60), actionType)
        .input('requestId', sql.VarChar(100), requestId)
        .query(`
          SELECT PayloadHash, StatusCode, ResponseJson
          FROM dbo.IdempotencyLog
          WHERE MaNguoiDung = @userId AND LoaiThaoTac = @actionType AND RequestId = @requestId
        `);
      if (retry.recordset.length > 0) {
        const saved = retry.recordset[0];
        if (saved.PayloadHash !== payloadHash) {
          throw new HttpError(409, 'Yêu cầu trùng khóa nhưng nội dung đã thay đổi.');
        }
        return res.status(saved.StatusCode).json(JSON.parse(saved.ResponseJson));
      }
    }
    throw error;
  }

  return res.status(statusCode).json(result.body);
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof HttpError) {
    return res.status(err.status).json({ message: err.message });
  }
  if (err && err.name === 'MulterError') {
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Ảnh vượt quá giới hạn tối đa 5 MB.'
      : 'Tệp tải lên chưa đúng định dạng.';
    return res.status(400).json({ message });
  }

  console.error('[API Error]', err && err.message ? err.message : err);
  return res.status(500).json({ message: 'Máy chủ gặp sự cố. Vui lòng thử lại sau.' });
}

module.exports = {
  HttpError,
  asyncHandler,
  parseCookies,
  hashToken,
  attachUser,
  requireAuth,
  requireStaff,
  verifyCsrf,
  rateLimit,
  handleIdempotency,
  errorHandler
};
