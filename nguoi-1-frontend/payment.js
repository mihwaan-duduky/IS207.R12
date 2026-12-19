(() => {
  const BANK_CONFIG = {
    bankId: '970436', // BIN Vietcombank
    bankCode: 'VCB',
    accountNo: '9337042030',
    accountName: 'NGUYEN MINH QUAN',
    template: 'compact2'
  };

  function sanitizeAddInfo(raw) {
    return String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50);
  }

  function tlv(id, value) {
    const v = String(value);
    return id + String(v.length).padStart(2, '0') + v;
  }

  function crc16Ccitt(str) {
    let crc = 0xffff;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let b = 0; b < 8; b++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  // Tạo chuỗi VietQR EMVCo chuẩn để quét trực tiếp trên app ngân hàng
  function buildEmvQrPayload(transaction = {}) {
    const amount = Math.max(0, Math.round(Number(transaction?.total ?? 0)));
    const addInfo = sanitizeAddInfo(transaction?.transferContent || transaction?.id || '');

    const acquier = tlv('00', BANK_CONFIG.bankId);
    const consumer = tlv('01', BANK_CONFIG.accountNo);
    const merchantAccountInfo = tlv('38', tlv('00', '000201') + tlv('01', acquier + consumer) + tlv('02', 'QRIBFTTA'));

    const additionalData = addInfo ? tlv('62', tlv('08', addInfo)) : '';

    const body =
      tlv('00', '01') +
      tlv('01', amount > 0 ? '12' : '11') +
      merchantAccountInfo +
      tlv('53', '704') +
      (amount > 0 ? tlv('54', String(amount)) : '') +
      tlv('58', 'VN') +
      additionalData +
      '6304';

    return body + crc16Ccitt(body);
  }

  function buildVietQrUrl(transaction = {}) {
    const amount = Math.max(0, Math.round(Number(transaction?.total ?? 0)));
    const addInfo = sanitizeAddInfo(transaction?.transferContent || transaction?.id || '');
    const params = new URLSearchParams({
      amount: String(amount),
      addInfo,
      accountName: BANK_CONFIG.accountName
    });
    return `https://img.vietqr.io/image/${BANK_CONFIG.bankId}-${BANK_CONFIG.accountNo}-${BANK_CONFIG.template}.png?${params.toString()}`;
  }

  window.Payment = {
    config: BANK_CONFIG,
    buildVietQrUrl,
    payload(transaction = {}) {
      return transaction?.qrPayload || buildEmvQrPayload(transaction);
    },
    render(container, transaction = {}) {
      if (!container) return;
      container.replaceChildren();

      const img = document.createElement('img');
      img.src = buildVietQrUrl(transaction);
      img.alt = `QR Vietcombank ${BANK_CONFIG.accountNo}`;
      img.width = 220;
      img.height = 220;
      img.style.borderRadius = '8px';
      img.style.objectFit = 'contain';

      img.onerror = () => {
        if (typeof window.QRCode === 'function') {
          const holder = document.createElement('div');
          container.replaceChildren(holder);
          new window.QRCode(holder, {
            text: buildEmvQrPayload(transaction),
            width: 200,
            height: 200
          });
        }
      };

      container.append(img);
    }
  };
})();