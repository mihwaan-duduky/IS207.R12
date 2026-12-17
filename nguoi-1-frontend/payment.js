/* Mẫu VietQR được giải mã trực tiếp từ ảnh người nhận cung cấp.
 * Giữ nguyên định danh nhận tiền VQR của ngân hàng trong trường 38.
 * Số tài khoản hiển thị trên ảnh không thay thế định danh này.
 */
const Payment = (() => {
  const original = '00020101021138570010A000000727012700069704220113VQRQACZFK35400208QRIBFTTA53037045802VN62150107NPS686908006304BCA7';
  function parse(text) {
    const fields = [];
    for (let i = 0; i < text.length;) {
      const id = text.slice(i, i + 2), size = Number(text.slice(i + 2, i + 4));
      if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(text.slice(i + 2, i + 4)) || i + 4 + size > text.length) throw new Error('Mẫu QR không hợp lệ.');
      fields.push([id, text.slice(i + 4, i + 4 + size)]); i += 4 + size;
    }
    return fields;
  }
  const encode = fields => fields.map(([id, value]) => {
    if (value.length > 99) throw new Error('Nội dung chuyển khoản quá dài.');
    return id + String(value.length).padStart(2, '0') + value;
  }).join('');
  function crc(text) {
    let result = 0xFFFF;
    for (const char of text) {
      result ^= char.charCodeAt(0) << 8;
      for (let j = 0; j < 8; j++) result = ((result << 1) ^ ((result & 0x8000) ? 0x1021 : 0)) & 0xFFFF;
    }
    return result.toString(16).toUpperCase().padStart(4, '0');
  }
  function payload(payment) {
    // Ưu tiên QR giao dịch do backend trả về để đối soát chính xác từng đơn.
    if (payment.paymentQrPayload) {
      const fields = parse(payment.paymentQrPayload);
      const raw = payment.paymentQrPayload;
      if (fields.at(-1)?.[0] !== '63' || crc(raw.slice(0, -4)) !== raw.slice(-4)) throw new Error('Máy chủ trả về QR sai mã kiểm tra.');
      if (fields.find(x => x[0] === '38')?.[1] !== parse(original).find(x => x[0] === '38')?.[1]) throw new Error('QR không khớp tài khoản nhận tiền đã cấu hình.');
      if (Number(fields.find(x => x[0] === '54')?.[1]) !== Number(payment.total)) throw new Error('Số tiền QR không khớp yêu cầu thanh toán.');
      return raw;
    }
    const amount = Number(payment.total);
    const reference = payment.transferContent;
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Máy chủ chưa cung cấp số tiền thanh toán hợp lệ.');
    if (!reference || !/^[A-Za-z0-9 ._-]{1,50}$/.test(reference)) throw new Error('Máy chủ chưa cung cấp nội dung chuyển khoản hợp lệ.');
    const fields = parse(original).filter(([id]) => !['63', '54'].includes(id));
    fields.find(x => x[0] === '01')[1] = '12';
    const additional = parse(fields.find(x => x[0] === '62')[1]).filter(([id]) => id !== '08');
    additional.push(['08', reference]);
    fields.find(x => x[0] === '62')[1] = encode(additional);
    fields.splice(fields.findIndex(x => x[0] === '58'), 0, ['54', String(amount)]);
    const raw = encode(fields) + '6304';
    return raw + crc(raw);
  }
  function render(element, transaction) {
    const text = payload(transaction);
    element.replaceChildren();
    new QRCode(element, {text, width: 220, height: 220, correctLevel: QRCode.CorrectLevel.M});
    const img = element.querySelector('img');
    if (img) img.alt = 'Mã QR chuyển khoản thanh toán';
  }
  return {payload, render, crc, original};
})();
if (typeof module !== 'undefined') module.exports = Payment;
