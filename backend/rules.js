const crypto = require('crypto');

const VIETQR_TEMPLATE =
  '00020101021138570010A000000727012700069704220113VQRQACZFK35400208QRIBFTTA53037045802VN62150107NPS686908006304BCA7';

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function calculateDeposit(minutes) {
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new Error('Thời lượng đặt sân không hợp lệ.');
  }
  const extraMinutes = Math.max(0, minutes - 120);
  const extraHours = Math.floor(extraMinutes / 60) + (extraMinutes % 60 > 30 ? 1 : 0);
  return 50000 + extraHours * 50000;
}

function parseSlot(day, startTime, endTime, options = {}) {
  const { allowNow = false, openHour = 5, closeHour = 23, now = Date.now() } = options;

  if (
    typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    typeof startTime !== 'string' || !/^\d{2}:\d{2}$/.test(startTime) ||
    typeof endTime !== 'string' || !/^\d{2}:\d{2}$/.test(endTime)
  ) {
    throw new Error('Hãy chọn đủ ngày, giờ vào và giờ trả sân.');
  }

  const [startHour, startMinute] = startTime.split(':').map(Number);
  const [endHour, endMinute] = endTime.split(':').map(Number);
  if (startHour > 23 || startMinute > 59 || endHour > 23 || endMinute > 59) {
    throw new Error('Giờ chưa hợp lệ.');
  }

  const startDate = new Date(`${day}T${startTime}:00+07:00`);
  const endDate = new Date(`${day}T${endTime}:00+07:00`);
  const start = startDate.getTime();
  const end = endDate.getTime();

  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    throw new Error('Ngày hoặc giờ chưa hợp lệ.');
  }

  // Shift by +07:00 and read UTC parts so calendar checks stay independent of host OS timezone.
  const vnStart = new Date(start + VN_OFFSET_MS);
  const actualDay = vnStart.toISOString().slice(0, 10);
  if (actualDay !== day || vnStart.getUTCHours() !== startHour || vnStart.getUTCMinutes() !== startMinute) {
    throw new Error('Ngày hoặc giờ không tồn tại.');
  }

  if (end <= start) {
    throw new Error('Giờ trả sân phải sau giờ vào sân trong cùng ngày.');
  }

  const startMinutesOfDay = startHour * 60 + startMinute;
  const endMinutesOfDay = endHour * 60 + endMinute;
  if (startMinutesOfDay < openHour * 60 || endMinutesOfDay > closeHour * 60) {
    throw new Error(`Sân chỉ hoạt động từ ${String(openHour).padStart(2, '0')}:00 đến ${String(closeHour).padStart(2, '0')}:00.`);
  }

  const earliestAllowed = allowNow ? now - 15 * 60 * 1000 : now;
  if (start <= earliestAllowed) {
    throw new Error('Giờ vào sân phải nằm trong tương lai.');
  }

  return {
    start,
    end,
    minutes: Math.round((end - start) / 60000),
    startDate,
    endDate
  };
}

function hasOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

function formatVietnamDay(timestampMs) {
  return new Date(timestampMs + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function parseTlvFields(rawText) {
  const fields = [];
  for (let index = 0; index < rawText.length;) {
    const id = rawText.slice(index, index + 2);
    const sizeText = rawText.slice(index + 2, index + 4);
    const size = Number(sizeText);
    if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(sizeText) || index + 4 + size > rawText.length) {
      throw new Error('Mẫu VietQR không hợp lệ.');
    }
    fields.push([id, rawText.slice(index + 4, index + 4 + size)]);
    index += 4 + size;
  }
  return fields;
}

function encodeTlvFields(fields) {
  return fields
    .map(([id, value]) => {
      if (value.length > 99) {
        throw new Error('Nội dung chuyển khoản quá dài.');
      }
      return id + String(value.length).padStart(2, '0') + value;
    })
    .join('');
}

function crc16Ccitt(text) {
  let result = 0xffff;
  for (const char of text) {
    result ^= char.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) {
      result = ((result << 1) ^ (result & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  return result.toString(16).toUpperCase().padStart(4, '0');
}

function buildVietQrPayload(amount, transferContent) {
  const numericAmount = Number(amount);
  if (!Number.isSafeInteger(numericAmount) || numericAmount <= 0) {
    throw new Error('Số tiền QR không hợp lệ.');
  }
  if (!transferContent || !/^[A-Za-z0-9 ._-]{1,50}$/.test(transferContent)) {
    throw new Error('Nội dung chuyển khoản QR không hợp lệ.');
  }

  const fields = parseTlvFields(VIETQR_TEMPLATE).filter(([id]) => id !== '63' && id !== '54');
  fields.find(([id]) => id === '01')[1] = '12';

  const field62 = fields.find(([id]) => id === '62');
  const additional = parseTlvFields(field62[1]).filter(([id]) => id !== '08');
  additional.push(['08', transferContent]);
  field62[1] = encodeTlvFields(additional);

  const countryIndex = fields.findIndex(([id]) => id === '58');
  fields.splice(countryIndex, 0, ['54', String(numericAmount)]);

  const rawWithoutCrc = encodeTlvFields(fields) + '6304';
  return rawWithoutCrc + crc16Ccitt(rawWithoutCrc);
}

function makeTransferContent(prefix, numericId) {
  const cleanPrefix = String(prefix || 'SN').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${cleanPrefix}${numericId}${suffix}`.slice(0, 50);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }

  return null;
}

function calculateCancellationRefund(startMs, depositAmount, serviceFee, nowMs = Date.now()) {
  const minutesBeforeStart = Math.floor((startMs - nowMs) / 60000);
  const totalPaidDeposit = Number(depositAmount || 0) + Number(serviceFee || 0);

  if (minutesBeforeStart >= 120) {
    return {
      refundAmount: totalPaidDeposit,
      lostDeposit: false,
      reason: 'Hủy trước giờ chơi từ 2 tiếng trở lên: được hoàn hoặc bảo lưu 100% tiền cọc.'
    };
  }

  return {
    refundAmount: 0,
    lostDeposit: true,
    reason: 'Hủy sát giờ chơi (dưới 2 tiếng): mất 100% tiền cọc theo quy định.'
  };
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']';
  }
  const sortedKeys = Object.keys(value).sort();
  return '{' + sortedKeys.map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

function hashPayload(payload) {
  return crypto.createHash('sha256').update(stableStringify(payload)).digest('hex');
}

function mapRole(dbRoleName) {
  if (dbRoleName === 'QuanLy') return 'admin';
  if (dbRoleName === 'NhanVien') return 'staff';
  return 'customer';
}

function mapBookingStatus(dbStatus, cancelReason) {
  if (dbStatus === 'Chờ cọc') return 'holding';
  if (dbStatus === 'Đã đặt') return 'booked';
  if (dbStatus === 'Đang chơi') return 'Đang chơi';
  if (dbStatus === 'Hoàn thành') return 'completed';
  if (dbStatus === 'Đã hủy') {
    return cancelReason && cancelReason.includes('Hết thời gian giữ chỗ') ? 'expired' : 'cancelled';
  }
  return dbStatus || 'holding';
}

function mapOrderStatus(dbStatus) {
  if (dbStatus === 'Chờ thanh toán' || dbStatus === 'Chờ xác nhận') return 'pending_payment';
  if (dbStatus === 'Hoàn thành') return 'paid';
  if (dbStatus === 'Hết hạn') return 'expired';
  if (dbStatus === 'Đã hủy') return 'cancelled';
  return dbStatus || 'pending_payment';
}

function mapMembershipStatus(dbStatus) {
  if (dbStatus === 'Chờ thanh toán') return 'pending_payment';
  if (dbStatus === 'Đang hiệu lực') return 'active';
  if (dbStatus === 'Hết hạn') return 'expired';
  if (dbStatus === 'Đã hủy') return 'cancelled';
  return dbStatus || 'pending_payment';
}

function mapComplaintStatus(dbStatus) {
  if (dbStatus === 'Chờ xử lý') return 'open';
  if (dbStatus === 'Đang xử lý') return 'processing';
  if (dbStatus === 'Đã giải quyết') return 'resolved';
  return dbStatus || 'open';
}

module.exports = {
  VIETQR_TEMPLATE,
  calculateDeposit,
  parseSlot,
  hasOverlap,
  formatVietnamDay,
  crc16Ccitt,
  buildVietQrPayload,
  makeTransferContent,
  hashPassword,
  verifyPassword,
  detectImageType,
  calculateCancellationRefund,
  hashPayload,
  mapRole,
  mapBookingStatus,
  mapOrderStatus,
  mapMembershipStatus,
  mapComplaintStatus
};
