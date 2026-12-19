/* Chức năng Nhân viên tại quầy — bám sát đặc tả Google Doc (Người 4) và API-CONTRACT.md */
(async () => {
  if (document.body.dataset.view !== 'staff') return;

  const $ = id => document.getElementById(id);
  const E = App.escape;
  const M = App.money;

  const BANK_LABEL = 'NGUYEN MINH QUAN · 9337042030';
  const STATUS_NAMES = {
    holding: 'Đang giữ chỗ',
    pending: 'Chờ thanh toán',
    pending_payment: 'Chờ thanh toán',
    booked: 'Đã đặt',
    'Đang chơi': 'Đang chơi',
    playing: 'Đang chơi',
    paid: 'Đã thanh toán',
    completed: 'Hoàn tất',
    cancelled: 'Đã hủy',
    expired: 'Hết hạn',
    active: 'Đang hoạt động',
    open: 'Đã tiếp nhận',
    processing: 'Đang xử lý',
    resolved: 'Đã giải quyết',
    good: 'Bình thường',
    damaged: 'Hư hỏng'
  };
  const TYPE_NAMES = {
    food: 'Đồ ăn & nước (trừ kho ngay)',
    rental: 'Dụng cụ thuê (hoàn kho khi trả)',
    sale: 'Dụng cụ bán'
  };

  const stateBadge = value => {
    const cssKey = value === 'Đang chơi' ? 'playing' : String(value || '');
    return `<span class="staff-status ${E(cssKey)}">${E(STATUS_NAMES[value] || value || '—')}</span>`;
  };
  const key = () => crypto.randomUUID();
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const shiftDays = days => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const values = form => Object.fromEntries(new FormData(form));
  const ensureList = data => {
    if (!Array.isArray(data)) throw new Error('Danh sách máy chủ trả về chưa đúng định dạng.');
    return data;
  };
  const renderTable = (headers, rows, emptyText = 'Chưa có dữ liệu.') =>
    rows.length
      ? `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th scope="col">${E(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      : `<p class="empty">${E(emptyText)}</p>`;

  function errorIn(node, error) {
    node.replaceChildren();
    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = error.message;
    node.append(p);
    if (error.status === 401) {
      const a = document.createElement('a');
      a.href = 'login.html?next=staff.html';
      a.textContent = 'Đăng nhập';
      node.append(a);
    }
  }

  async function load(nodeOrId, fn) {
    const node = typeof nodeOrId === 'string' ? $(nodeOrId) : nodeOrId;
    if (!node) return;
    node.setAttribute('aria-busy', 'true');
    node.textContent = 'Đang tải…';
    try {
      await fn(node);
    } catch (error) {
      errorIn(node, error);
    } finally {
      node.removeAttribute('aria-busy');
    }
  }

  async function runAction(button, fn) {
    button.disabled = true;
    try {
      await fn();
    } catch (error) {
      App.notify(error.message);
    } finally {
      button.disabled = false;
    }
  }

  function bindForm(id, fn) {
    const form = $(id);
    if (!form) return;
    form.addEventListener('input', () => {
      if (!form.dataset.busy) delete form.dataset.requestId;
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (form.dataset.busy) return;
      const submitBtn = form.querySelector('[type="submit"]');
      const errorEl = form.querySelector('[data-error]');
      const resultEl = form.querySelector('[data-result]');
      if (errorEl) errorEl.textContent = '';
      if (resultEl) resultEl.textContent = '';
      form.dataset.busy = '1';
      if (submitBtn) submitBtn.disabled = true;
      form.dataset.requestId ||= key();
      try {
        await fn(values(form), form, resultEl);
        delete form.dataset.requestId;
      } catch (err) {
        if (errorEl) errorEl.textContent = err.message;
        else App.notify(err.message);
        if (err.status === 401) App.notify('Vui lòng đăng nhập để tiếp tục.');
      } finally {
        delete form.dataset.busy;
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  function printDocument(bodyHtml, title) {
    const win = window.open('', '_blank', 'width=920,height=720');
    if (!win) {
      App.notify('Hãy cho phép mở cửa sổ bật lên (popup) để in chứng từ.');
      return;
    }
    const printedAt = `${App.date(Date.now())} ${App.time(Date.now())}`;
    win.document.write(`<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>${E(title)}</title>
  <style>
    body { font: 14px/1.55 Arial, sans-serif; padding: 28px; color: #111; }
    .doc-head { border-bottom: 2px solid #183f42; padding-bottom: 12px; margin-bottom: 18px; }
    .doc-head h1 { margin: 0 0 4px; font-size: 22px; color: #183f42; }
    .doc-meta { font-size: 13px; color: #444; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; }
    th, td { padding: 9px 10px; border-bottom: 1px solid #ccc; text-align: left; }
    th { background: #f2f4f3; font-weight: 600; }
    .summary { margin-top: 12px; font-size: 15px; }
    .qr-print { margin-top: 18px; padding: 14px; border: 1px dashed #666; display: inline-block; text-align: center; }
    .qr-print img { width: 200px; height: 200px; display: block; margin: 0 auto 8px; }
    .sign-row { display: flex; justify-content: space-between; margin-top: 40px; font-size: 13px; text-align: center; }
    .sign-row div { width: 40%; }
    button, .error { display: none !important; }
  </style>
</head>
<body>
  <div class="doc-head">
    <h1>SÂN NHÀ BADMINTON CLUB · ${E(title)}</h1>
    <div class="doc-meta">Ngày in: ${E(printedAt)} · Nhân viên: ${E(currentUser?.fullName || '—')}</div>
  </div>
  ${bodyHtml}
  <div class="sign-row">
    <div><strong>Khách hàng / Người giao</strong><br><br><br>(Ký, ghi rõ họ tên)</div>
    <div><strong>Nhân viên thực hiện</strong><br><br><br>${E(currentUser?.fullName || '')}</div>
  </div>
</body>
</html>`);
    win.document.close();
    win.focus();
    win.print();
  }

  function extractQrDataUrl(container) {
    const img = container.querySelector('img');
    if (img && img.src && img.src.startsWith('data:')) return img.src;
    const canvas = container.querySelector('canvas');
    if (canvas && typeof canvas.toDataURL === 'function') {
      try {
        return canvas.toDataURL('image/png');
      } catch {
        return '';
      }
    }
    return img?.src || '';
  }

  function buildQrPrintHtml(transaction, qrDataUrl, extraTitle = 'Mã QR chuyển khoản thanh toán') {
    const imgTag = qrDataUrl ? `<img src="${E(qrDataUrl)}" alt="Mã QR chuyển khoản">` : '';
    return `
      <p><strong>${E(extraTitle)}</strong></p>
      <div class="qr-print">
        ${imgTag}
        <div><strong>${M(transaction.total)}</strong></div>
        <div>Ngân hàng: <strong>${E(BANK_LABEL)}</strong></div>
        <div>Nội dung CK: <strong>${E(transaction.transferContent || transaction.id)}</strong></div>
      </div>
    `;
  }

  function receiptHTML(receipt) {
    const lines = ensureList(receipt.lines || []);
    return `
      <p><strong>Mã chứng từ:</strong> #${E(receipt.id)} · <strong>Ngày:</strong> ${E(App.date(receipt.createdAt))} ${E(App.time(receipt.createdAt))}</p>
      <p><strong>Khách hàng:</strong> ${E(receipt.customerName)} · <strong>Trạng thái:</strong> ${stateBadge(receipt.status)}</p>
      ${renderTable(
        ['Nội dung', 'SL', 'Đơn giá', 'Thành tiền'],
        lines.map(l => [E(l.name), E(l.quantity), M(l.unitPrice), M(l.total)])
      )}
      <div class="summary">
        <p><strong>Tổng hóa đơn:</strong> ${M(receipt.total)}</p>
        <p>Đã nhận: ${M(receipt.paidAmount)} · <strong>Còn phải thu: ${M(receipt.balance)}</strong></p>
      </div>
    `;
  }

  function stockReceiptHTML(receipt) {
    const items = ensureList(receipt.items || []);
    return `
      <p><strong>Mã phiếu nhập:</strong> #${E(receipt.id)} · <strong>Số chứng từ:</strong> ${E(receipt.reference)}</p>
      <p><strong>Nhà cung cấp:</strong> ${E(receipt.supplier)} · <strong>Ngày nhập:</strong> ${E(App.date(receipt.createdAt))} ${E(App.time(receipt.createdAt))}</p>
      <p><strong>Nhân viên lập phiếu:</strong> ${E(receipt.staffName || currentUser?.fullName || '—')}</p>
      ${renderTable(
        ['Mặt hàng', 'Số lượng nhập', 'Đơn giá nhập', 'Thành tiền'],
        items.map(i => [E(i.name), E(i.quantity), M(i.unitCost), M(i.total)])
      )}
      <div class="summary">
        <p><strong>Tổng tiền nhập:</strong> ${M(receipt.totalCost)}</p>
      </div>
    `;
  }

  // Quản lý timer để dọn sạch khi tạo QR mới hoặc rời tab
  const paymentTimers = new Map();
  function clearPaymentTimer(containerId) {
    if (paymentTimers.has(containerId)) {
      clearInterval(paymentTimers.get(containerId));
      paymentTimers.delete(containerId);
    }
  }

  function renderStaffPayment(containerId, transaction, checkPath, options = {}) {
    const box = $(containerId);
    if (!box) return;
    if (!transaction) {
      box.hidden = true;
      return;
    }

    clearPaymentTimer(containerId);
    box.hidden = false;
    box.innerHTML = `
      <div class="staff-actions-inline" style="justify-content: space-between;">
        <strong>Thanh toán VietQR · ${M(transaction.total)}</strong>
        <span class="staff-timer" data-timer></span>
      </div>
      <div class="staff-payment-grid">
        <div class="transaction-qr" data-qr></div>
        <div>
          <p><strong>Người nhận:</strong> ${E(BANK_LABEL)}</p>
          <p><strong>Số tiền cần chuyển:</strong> ${M(transaction.total)}</p>
          <p><strong>Nội dung CK:</strong> <code id="${E(containerId)}-ref">${E(transaction.transferContent || transaction.id)}</code></p>
          <p class="staff-note-muted" data-status>Quét mã QR hoặc chuyển khoản đúng số tiền &amp; nội dung để đối soát.</p>
          <div class="staff-print-actions">
            <button type="button" class="primary" data-check>Kiểm tra chuyển khoản</button>
            <button type="button" class="staff-mini-btn" data-copy>Sao chép nội dung CK</button>
            <button type="button" class="staff-mini-btn" data-print-qr>In mã QR</button>
          </div>
        </div>
      </div>
    `;

    const qrEl = box.querySelector('[data-qr]');
    const timerEl = box.querySelector('[data-timer]');
    const statusEl = box.querySelector('[data-status]');
    const checkBtn = box.querySelector('[data-check]');
    const copyBtn = box.querySelector('[data-copy]');
    const printQrBtn = box.querySelector('[data-print-qr]');

    try {
      Payment.render(qrEl, transaction);
    } catch (err) {
      statusEl.textContent = err.message;
    }

    const updateTimer = () => {
      if (!transaction.expiresAt) return;
      const sec = Math.max(0, Math.ceil((transaction.expiresAt - Date.now()) / 1000));
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      timerEl.textContent = sec > 0 ? `${mm}:${ss}` : 'Hết hạn';
      if (sec === 0) clearPaymentTimer(containerId);
    };
    updateTimer();
    if (transaction.expiresAt) {
      paymentTimers.set(containerId, setInterval(updateTimer, 1000));
    }

    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(transaction.transferContent || transaction.id);
        App.notify('Đã sao chép nội dung chuyển khoản.');
      } catch {
        App.notify('Không thể tự động sao chép.');
      }
    };

    printQrBtn.onclick = () => {
      const qrDataUrl = extractQrDataUrl(qrEl);
      const prefixHtml = options.printHeaderHtml || '';
      printDocument(prefixHtml + buildQrPrintHtml(transaction, qrDataUrl, options.qrTitle || 'Mã QR chuyển khoản thanh toán'), options.printTitle || 'Mã QR thanh toán');
    };

    checkBtn.onclick = () =>
      runAction(checkBtn, async () => {
        const fresh = await API.post(checkPath);
        if (['paid', 'booked', 'completed', 'active'].includes(fresh.status)) {
          clearPaymentTimer(containerId);
          timerEl.textContent = 'Đã nhận tiền';
          statusEl.textContent = `Đã xác nhận thanh toán ${M(fresh.total ?? transaction.total)}.`;
          checkBtn.hidden = true;
          App.notify('Đã ghi nhận thanh toán thành công.');
          await options.onPaid?.(fresh);
        } else {
          App.notify('Chưa có giao dịch khớp. Vui lòng kiểm tra lại sau.');
        }
      });
  }

  // ===== KIỂM TRA QUYỀN ĐĂNG NHẬP =====
  let currentUser = null;
  try {
    currentUser = await API.request('/auth/me');
    if (!['staff', 'admin'].includes(currentUser.role)) {
      throw new Error('Trang này chỉ dành cho tài khoản nhân viên hoặc quản lý.');
    }
    $('staff-access').hidden = true;
    $('staff-identity').textContent = `${currentUser.role === 'admin' ? 'Quản lý' : 'Nhân viên'}: ${currentUser.fullName}`;
    $('staff-content').hidden = false;
  } catch (error) {
    errorIn($('staff-access'), error);
    return;
  }

  // ===== DỮ LIỆU DÙNG CHUNG =====
  let allProducts = [];
  let currentBookings = [];
  let walkinCourts = [];
  let settlementQuote = null;
  let stockReceiptsCache = [];
  let lastRevenueHtml = '';
  let lastRevenueTitle = 'Báo cáo doanh thu';

  async function refreshProducts() {
    allProducts = ensureList(await API.request('/staff/products'));
    const svcSelect = $('staff-service-id');
    svcSelect.innerHTML =
      '<option value="">Chọn dịch vụ</option>' +
      allProducts
        .map(
          p =>
            `<option value="${E(p.id)}" ${p.stock <= 0 ? 'disabled' : ''}>${E(p.name)} · ${E(
              p.type === 'rental' ? 'Thuê' : p.type === 'sale' ? 'Bán' : 'Ăn/uống'
            )} · ${M(p.price)} · Còn ${E(p.stock)}</option>`
        )
        .join('');
    updateServicePreview();
    saleEditor.refreshOptions();
    stockEditor.refreshOptions();
  }

  // ===== TAB 1: LỊCH SÂN & CHECK-IN =====
  function renderBookingKpis(bookings) {
    const playing = bookings.filter(b => b.status === 'Đang chơi' || b.status === 'playing').length;
    const booked = bookings.filter(b => b.status === 'booked').length;
    const holding = bookings.filter(b => b.status === 'holding').length;
    $('staff-kpi').innerHTML = `
      <div class="staff-kpi-card accent"><span>Tổng lượt đặt</span><strong>${bookings.length}</strong></div>
      <div class="staff-kpi-card red"><span>Đang chơi trên sân</span><strong>${playing}</strong></div>
      <div class="staff-kpi-card green"><span>Đã đặt cọc</span><strong>${booked}</strong></div>
      <div class="staff-kpi-card amber"><span>Đang giữ chỗ 15p</span><strong>${holding}</strong></div>
    `;
  }

  function renderQuickBookingPicker(bookings) {
    const picker = $('settlement-quick-pick');
    const active = bookings.filter(b => ['booked', 'Đang chơi', 'playing'].includes(b.status));
    picker.innerHTML =
      '<option value="">— Chọn lịch đang hoạt động —</option>' +
      active
        .map(b => `<option value="${E(b.id)}">#${E(b.id)} · ${E(b.courtName)} · ${E(b.customerName)} (${App.time(b.start)}–${App.time(b.end)})</option>`)
        .join('');
  }

  function renderBookingsTable() {
    const statusFilter = $('staff-status-filter').value;
    const keyword = $('staff-booking-search').value.trim().toLocaleLowerCase('vi');
    const filtered = currentBookings.filter(b => {
      if (statusFilter && b.status !== statusFilter) return false;
      if (!keyword) return true;
      return `${b.id} ${b.courtName} ${b.customerName || ''}`.toLocaleLowerCase('vi').includes(keyword);
    });

    $('staff-bookings').innerHTML = renderTable(
      ['Mã', 'Sân', 'Khách hàng', 'Khung giờ', 'Tiền cọc', 'Trạng thái', 'Thao tác'],
      filtered.map(b => {
        const actions = [];
        if (b.status === 'booked') {
          actions.push(`<button type="button" class="staff-mini-btn primary-soft" data-checkin="${E(b.id)}">Nhận sân</button>`);
        }
        if (b.status === 'holding') {
          actions.push(`<button type="button" class="staff-mini-btn" data-show-qr="${E(b.id)}">QR đặt cọc</button>`);
        }
        if (['booked', 'Đang chơi', 'playing', 'completed'].includes(b.status)) {
          actions.push(`<button type="button" class="staff-mini-btn" data-open-service="${E(b.id)}">Dịch vụ / Tính tiền</button>`);
        }
        return [
          `#${E(b.id)}`,
          E(b.courtName),
          E(b.customerName || 'Khách vãng lai'),
          `${App.time(b.start)}–${App.time(b.end)}`,
          M(b.total),
          stateBadge(b.status),
          actions.length ? `<div class="staff-actions-inline">${actions.join('')}</div>` : '—'
        ];
      }),
      'Không có lịch đặt sân phù hợp trong ngày này.'
    );
  }

  async function loadBookings(day) {
    $('staff-bookings-error').textContent = '';
    await load('staff-bookings', async () => {
      currentBookings = ensureList(await API.request('/staff/bookings?' + new URLSearchParams({ day })));
      renderBookingKpis(currentBookings);
      renderQuickBookingPicker(currentBookings);
      renderBookingsTable();
    });
  }

  const bookingsFilterForm = $('staff-bookings-filter');
  bookingsFilterForm.elements.day.value = today();
  bookingsFilterForm.addEventListener('submit', event => {
    event.preventDefault();
    loadBookings(bookingsFilterForm.elements.day.value);
  });
  $('staff-status-filter').addEventListener('change', renderBookingsTable);
  $('staff-booking-search').addEventListener('input', renderBookingsTable);
  $('staff-bookings-reload').addEventListener('click', () => loadBookings(bookingsFilterForm.elements.day.value));

  $('staff-bookings').addEventListener('click', event => {
    const checkinBtn = event.target.closest('[data-checkin]');
    if (checkinBtn) {
      runAction(checkinBtn, async () => {
        await API.post(`/staff/bookings/${encodeURIComponent(checkinBtn.dataset.checkin)}/check-in`, { requestId: key() });
        App.notify(`Đã nhận sân cho lịch #${checkinBtn.dataset.checkin}.`);
        await loadBookings(bookingsFilterForm.elements.day.value);
      });
      return;
    }

    const qrBtn = event.target.closest('[data-show-qr]');
    if (qrBtn) {
      const booking = currentBookings.find(b => b.id === qrBtn.dataset.showQr);
      if (booking) {
        renderStaffPayment('staff-booking-payment', booking, `/staff/bookings/${encodeURIComponent(booking.id)}/payment-check`, {
          printTitle: `Mã QR đặt cọc sân #${booking.id}`,
          qrTitle: `Cọc giữ sân #${booking.id} · ${booking.courtName}`,
          onPaid: () => loadBookings(bookingsFilterForm.elements.day.value)
        });
        $('staff-booking-payment').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    const svcBtn = event.target.closest('[data-open-service]');
    if (svcBtn) {
      const id = svcBtn.dataset.openService;
      location.hash = '#services';
      openSettlementBooking(id);
    }
  });

  // ===== TAB 2: ĐẶT SÂN TẠI QUẦY (SƠ ĐỒ XANH / ĐỎ / VÀNG) =====
  const walkinForm = $('walkin-form');
  $('walkin-day').value = today();

  function clearWalkinSelection() {
    walkinCourts = [];
    $('walkin-court').innerHTML = '<option value="">Kiểm tra lại sân trống</option>';
    $('walkin-court-grid').innerHTML = '';
    $('walkin-grid-status').textContent = 'Bạn đã đổi khung giờ. Hãy bấm “Kiểm tra sân trống”.';
    updateWalkinEstimate();
  }

  for (const id of ['walkin-day', 'walkin-start', 'walkin-end']) {
    $(id).addEventListener('change', clearWalkinSelection);
  }

  function updateWalkinEstimate() {
    const courtId = $('walkin-court').value;
    const startTime = $('walkin-start').value;
    const endTime = $('walkin-end').value;
    const arrival = $('walkin-arrival').value;
    const court = walkinCourts.find(c => c.id === courtId);
    const box = $('walkin-estimate');
    if (!court || !startTime || !endTime || endTime <= startTime) {
      box.innerHTML = '';
      return;
    }

    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    const minutes = (eh * 60 + em) - (sh * 60 + sm);
    const rentalFee = Math.round((minutes / 60) * court.hourlyRate);
    const deposit = arrival === 'now' ? 0 : CourtRules.deposit(minutes);

    box.innerHTML = `
      <div><strong>${E(court.name)}</strong> (${E(court.floor)}) · ${minutes} phút</div>
      <div>Giá sân dự kiến: <strong>${M(rentalFee)}</strong> (${M(court.hourlyRate)}/giờ)</div>
      <div>${arrival === 'now'
        ? 'Trạng thái tạo: <strong>Đang chơi</strong> · Thu đủ khi khách trả sân.'
        : `Trạng thái tạo: <strong>Chờ cọc (giữ 15 phút)</strong> · Tiền cọc QR: <strong>${M(deposit)}</strong>`}</div>
    `;
  }

  function renderWalkinCourtGrid() {
    const selectedId = $('walkin-court').value;
    const grid = $('walkin-court-grid');
    if (!walkinCourts.length) {
      grid.innerHTML = '<p class="empty">Không có dữ liệu sân.</p>';
      return;
    }

    grid.innerHTML = walkinCourts
      .map(court => {
        const isAvailable = court.status === 'available';
        const isSelected = court.id === selectedId && isAvailable;
        let statusLabel = 'Còn trống';
        let detailText = `${M(court.hourlyRate)}/giờ · ${E(court.floor)}`;

        if (court.status === 'booked') {
          statusLabel = 'Đang chơi / Đã đặt';
          detailText = court.end ? `Giờ trả sân: ${App.time(court.end)}` : 'Đã có người đặt';
        } else if (court.status === 'holding') {
          statusLabel = 'Đang giữ chỗ';
          detailText = court.expiresAt ? `Giữ đến: ${App.time(court.expiresAt)}` : 'Chờ đặt cọc 15p';
        } else if (court.status === 'disabled') {
          statusLabel = 'Bảo trì';
          detailText = 'Tạm ngừng sử dụng';
        }

        return `
          <button
            type="button"
            class="court ${E(court.status)} ${isSelected ? 'selected' : ''}"
            data-court-card="${E(court.id)}"
            ${isAvailable ? '' : 'disabled'}>
            <span class="status">${E(statusLabel)}</span>
            <strong>${E(court.name)}</strong>
            <div class="court-lines" aria-hidden="true"></div>
            <span class="small">${detailText}</span>
          </button>
        `;
      })
      .join('');
  }

  async function searchWalkinCourts() {
    const day = $('walkin-day').value;
    const startTime = $('walkin-start').value;
    const endTime = $('walkin-end').value;
    if (!day || !startTime || !endTime || endTime <= startTime) {
      throw new Error('Chọn ngày và khung giờ hợp lệ (giờ trả sau giờ vào).');
    }

    await load('walkin-court-grid', async () => {
      walkinCourts = ensureList(
        await API.request('/staff/courts/availability?' + new URLSearchParams({ day, startTime, endTime }))
      );
      const available = walkinCourts.filter(c => c.status === 'available');
      $('walkin-court').innerHTML =
        '<option value="">Chọn sân trống</option>' +
        available.map(c => `<option value="${E(c.id)}">${E(c.name)} (${M(c.hourlyRate)}/giờ)</option>`).join('');
      $('walkin-grid-status').textContent = `Khung ${startTime}–${endTime} ngày ${day}: ${available.length}/${walkinCourts.length} sân trống.`;
      renderWalkinCourtGrid();
      updateWalkinEstimate();
    });
  }

  $('walkin-search-form').addEventListener('submit', event => {
    event.preventDefault();
    searchWalkinCourts().catch(err => App.notify(err.message));
  });

  $('walkin-court-grid').addEventListener('click', event => {
    const card = event.target.closest('[data-court-card]');
    if (!card || card.disabled) return;
    $('walkin-court').value = card.dataset.courtCard;
    delete walkinForm.dataset.requestId;
    renderWalkinCourtGrid();
    updateWalkinEstimate();
  });

  $('walkin-court').addEventListener('change', () => {
    renderWalkinCourtGrid();
    updateWalkinEstimate();
  });
  $('walkin-arrival').addEventListener('change', updateWalkinEstimate);

  bindForm('walkin-form', async (data, form, resultEl) => {
    const day = $('walkin-day').value;
    const startTime = $('walkin-start').value;
    const endTime = $('walkin-end').value;
    if (!day || !startTime || !endTime || endTime <= startTime) {
      throw new Error('Vui lòng chọn ngày và khung giờ hợp lệ trước khi tạo lịch.');
    }

    const booking = await API.post('/staff/bookings', {
      customerName: data.customerName,
      phone: data.phone,
      day,
      startTime,
      endTime,
      courtId: data.courtId,
      arrival: data.arrival,
      requestId: form.dataset.requestId
    });

    resultEl.textContent = `Đã tạo lịch #${booking.id} (${booking.courtName}) · Trạng thái: ${STATUS_NAMES[booking.status] || booking.status}.`;
    form.reset();
    if (['holding', 'pending_payment'].includes(booking.status)) {
      renderStaffPayment('walkin-payment', booking, `/staff/bookings/${encodeURIComponent(booking.id)}/payment-check`, {
        printTitle: `Mã QR đặt cọc sân #${booking.id}`,
        qrTitle: `Cọc giữ sân #${booking.id} · ${booking.courtName}`,
        onPaid: async () => {
          await loadBookings(bookingsFilterForm.elements.day.value);
          await searchWalkinCourts();
        }
      });
    } else {
      clearPaymentTimer('walkin-payment');
      $('walkin-payment').hidden = true;
    }

    await searchWalkinCourts();
    if (day === bookingsFilterForm.elements.day.value) {
      await loadBookings(day);
    }
  });

  // ===== TAB 3: DỊCH VỤ & QUYẾT TOÁN =====
  function updateServicePreview() {
    const sp = allProducts.find(p => p.id === $('staff-service-id').value);
    const qty = Number($('staff-service-qty').value || 0);
    const box = $('staff-service-preview');
    if (!sp) {
      box.innerHTML = '';
      return;
    }
    const subtotal = qty > 0 ? qty * sp.price : 0;
    box.innerHTML = `
      <div><strong>${E(sp.name)}</strong> · ${E(TYPE_NAMES[sp.type] || sp.type)}</div>
      <div>Đơn giá: <strong>${M(sp.price)}</strong> · Tồn khả dụng: <strong>${E(sp.stock)}</strong></div>
      <div>Tạm tính: <strong>${M(subtotal)}</strong></div>
    `;
  }
  $('staff-service-id').addEventListener('change', updateServicePreview);
  $('staff-service-qty').addEventListener('input', updateServicePreview);

  async function openSettlementBooking(bookingId) {
    if (!bookingId) return;
    $('settlement-find-id').value = bookingId;
    $('staff-service-booking-id').value = bookingId;
    $('settlement-booking-id').value = bookingId;
    settlementQuote = null;
    $('settlement-preview').textContent = '';
    clearPaymentTimer('settlement-payment');
    $('settlement-payment').hidden = true;

    await load('settlement-detail', async node => {
      const receipt = await API.request(`/staff/bookings/${encodeURIComponent(bookingId)}/details`);
      node.innerHTML = receiptHTML(receipt);
    });
  }

  $('settlement-quick-pick').addEventListener('change', event => {
    if (event.target.value) openSettlementBooking(event.target.value);
  });

  bindForm('settlement-find', async data => {
    await openSettlementBooking(data.bookingId.trim());
  });

  bindForm('staff-service-form', async (data, form, resultEl) => {
    await API.post(`/staff/bookings/${encodeURIComponent(data.bookingId.trim())}/services`, {
      serviceId: data.serviceId,
      quantity: Number(data.quantity),
      requestId: form.dataset.requestId
    });
    settlementQuote = null;
    $('settlement-preview').textContent = '';
    resultEl.textContent = 'Đã thêm dịch vụ và cập nhật tồn kho. Bấm “Tính tiền trước khi thu” khi quyết toán.';
    await refreshProducts();
    await openSettlementBooking(data.bookingId.trim());
  });

  $('settlement-booking-id').addEventListener('input', () => {
    settlementQuote = null;
    $('settlement-preview').textContent = '';
  });

  $('settlement-quote').addEventListener('click', event =>
    runAction(event.currentTarget, async () => {
      const id = $('settlement-booking-id').value.trim();
      if (!id) throw new Error('Nhập hoặc chọn mã đặt sân trước khi tính tiền.');
      settlementQuote = await API.post(`/staff/bookings/${encodeURIComponent(id)}/settlement-quote`);
      settlementQuote.bookingId = id;
      $('settlement-preview').innerHTML = `
        <div>Tổng phát sinh: <strong>${M(settlementQuote.total)}</strong></div>
        <div>Đã thanh toán trước (cọc &amp; dịch vụ): <strong>${M(settlementQuote.paidAmount)}</strong></div>
        <div>Còn phải thu tại quầy: <strong style="color: var(--accent);">${M(settlementQuote.balance)}</strong></div>
      `;
    })
  );

  bindForm('settlement-form', async (data, form, resultEl) => {
    const id = data.bookingId.trim();
    if (!settlementQuote || settlementQuote.bookingId !== id) {
      throw new Error('Hãy bấm “Tính tiền trước khi thu” để lấy số tiền mới nhất.');
    }

    const receipt = await API.post(`/staff/bookings/${encodeURIComponent(id)}/settle`, {
      quoteId: settlementQuote.id,
      paymentMethod: data.paymentMethod,
      requestId: form.dataset.requestId
    });

    resultEl.textContent =
      receipt.status === 'pending_payment'
        ? 'Đã tạo mã QR quyết toán. Đang chờ đối soát chuyển khoản.'
        : 'Đã hoàn tất quyết toán.';

    const html = receiptHTML(receipt);
    const detailEl = $('settlement-detail');
    detailEl.innerHTML = html;

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'staff-mini-btn';
    printBtn.textContent = 'In biên nhận quyết toán';
    printBtn.style.marginTop = '12px';
    printBtn.onclick = () => printDocument(html, `Biên nhận quyết toán #${receipt.id}`);
    detailEl.append(printBtn);

    if (receipt.status === 'pending_payment' && receipt.payment) {
      renderStaffPayment('settlement-payment', receipt.payment, `/staff/payments/${encodeURIComponent(receipt.payment.id)}/payment-check`, {
        printTitle: `Biên nhận & QR quyết toán #${receipt.id}`,
        printHeaderHtml: html,
        qrTitle: `Quyết toán sân #${receipt.id}`,
        onPaid: async () => {
          await openSettlementBooking(id);
          await loadBookings(bookingsFilterForm.elements.day.value);
        }
      });
    } else {
      clearPaymentTimer('settlement-payment');
      $('settlement-payment').hidden = true;
      await loadBookings(bookingsFilterForm.elements.day.value);
    }
    settlementQuote = null;
  });

  // ===== TAB 4: TRẢ DỤNG CỤ THUÊ =====
  async function loadRentals() {
    await load('rental-list', async node => {
      const rentals = ensureList(await API.request('/staff/rentals?status=outstanding'));
      node.innerHTML = renderTable(
        ['Mã phiếu', 'Mã lịch', 'Dụng cụ thuê', 'Chưa trả', ''],
        rentals.map(r => [
          `#${E(r.id)}`,
          `#${E(r.bookingId)}`,
          E(r.name),
          `<strong>${E(r.outstandingQuantity)}</strong>`,
          `<button type="button" class="staff-mini-btn" data-pick-rental="${E(r.id)}" data-max="${E(r.outstandingQuantity)}">Chọn trả</button>`
        ]),
        'Không có dụng cụ thuê nào đang chờ trả.'
      );
    });
  }

  $('returns-reload').addEventListener('click', loadRentals);
  $('rental-list').addEventListener('click', event => {
    const btn = event.target.closest('[data-pick-rental]');
    if (!btn) return;
    $('return-rental-id').value = btn.dataset.pickRental;
    $('return-quantity').value = btn.dataset.max;
    $('return-quantity').max = btn.dataset.max;
    $('return-quantity').focus();
  });

  bindForm('return-form', async (data, form, resultEl) => {
    await API.post(`/staff/rentals/${encodeURIComponent(data.rentalId.trim())}/returns`, {
      quantity: Number(data.quantity),
      condition: data.condition,
      note: data.note,
      requestId: form.dataset.requestId
    });
    resultEl.textContent =
      data.condition === 'good'
        ? 'Đã ghi nhận trả bình thường và cộng lại tồn kho khả dụng.'
        : 'Đã ghi nhận dụng cụ hư hỏng (không cộng lại tồn kho khả dụng).';
    form.reset();
    $('return-quantity').removeAttribute('max');
    await Promise.all([loadRentals(), refreshProducts()]);
  });

  // ===== TRÌNH SOẠN DÒNG HÀNG CHO BÁN DỤNG CỤ & NHẬP HÀNG =====
  function createLineEditor({ containerId, addBtnId, totalId, formId, filterFn, includeCost }) {
    const container = $(containerId);
    const totalEl = $(totalId);
    const form = $(formId);

    const buildOptions = selectedId => {
      const items = allProducts.filter(filterFn);
      return (
        '<option value="">Chọn mặt hàng</option>' +
        items
          .map(
            p =>
              `<option value="${E(p.id)}" ${p.id === selectedId ? 'selected' : ''}>${E(p.name)} · ${M(p.price)} · Tồn ${E(
                p.stock
              )}</option>`
          )
          .join('')
      );
    };

    const recalc = () => {
      let grand = 0;
      container.querySelectorAll('.staff-line-row').forEach(row => {
        const sp = allProducts.find(p => p.id === row.querySelector('select').value);
        const qty = Number(row.querySelector('[data-qty]').value || 0);
        const unit = includeCost ? Number(row.querySelector('[data-cost]').value || 0) : sp ? sp.price : 0;
        const sub = qty > 0 && unit >= 0 ? qty * unit : 0;
        grand += sub;
        const subEl = row.querySelector('[data-subtotal]');
        subEl.textContent = sub > 0 ? M(sub) : '0 ₫';
      });
      totalEl.textContent = M(grand);
    };

    const resetRequestId = () => {
      if (form && !form.dataset.busy) delete form.dataset.requestId;
    };

    const addRow = () => {
      const row = document.createElement('div');
      row.className = includeCost ? 'staff-line-row' : 'staff-line-row no-cost';
      row.innerHTML = `
        <label>Mặt hàng<select data-product required>${buildOptions('')}</select></label>
        <label>SL<input data-qty type="number" min="1" step="1" value="1" required></label>
        ${includeCost ? '<label>Đơn giá nhập (₫)<input data-cost type="number" min="0" step="1" value="0" required></label>' : ''}
        <button type="button" class="staff-mini-btn" data-remove-row>Bỏ</button>
        <div class="staff-line-subtotal"><span>Thành tiền dòng</span><strong data-subtotal>0 ₫</strong></div>
      `;
      row.addEventListener('input', () => {
        resetRequestId();
        recalc();
      });
      row.addEventListener('change', () => {
        resetRequestId();
        recalc();
      });
      row.querySelector('[data-remove-row]').onclick = () => {
        if (container.querySelectorAll('.staff-line-row').length > 1) {
          row.remove();
          resetRequestId();
          recalc();
        } else {
          App.notify('Cần ít nhất một mặt hàng trên chứng từ.');
        }
      };
      container.append(row);
      recalc();
    };

    $(addBtnId).addEventListener('click', addRow);
    addRow();

    return {
      refreshOptions() {
        container.querySelectorAll('.staff-line-row select').forEach(select => {
          const prev = select.value;
          select.innerHTML = buildOptions(prev);
        });
        recalc();
      },
      reset() {
        container.innerHTML = '';
        addRow();
      },
      getItems() {
        const items = [...container.querySelectorAll('.staff-line-row')].map(row => {
          const id = row.querySelector('[data-product]').value;
          const quantity = Number(row.querySelector('[data-qty]').value);
          const item = { id, quantity };
          if (includeCost) {
            item.unitCost = Number(row.querySelector('[data-cost]').value);
          }
          return item;
        });

        if (
          items.some(
            i =>
              !i.id ||
              !Number.isInteger(i.quantity) ||
              i.quantity < 1 ||
              (includeCost && (!Number.isFinite(i.unitCost) || i.unitCost < 0))
          )
        ) {
          throw new Error('Kiểm tra mặt hàng, số lượng và đơn giá trên từng dòng.');
        }
        if (new Set(items.map(i => i.id)).size !== items.length) {
          throw new Error('Có mặt hàng bị trùng. Vui lòng gộp số lượng vào một dòng.');
        }
        if (!includeCost) {
          for (const item of items) {
            const sp = allProducts.find(p => p.id === item.id);
            if (sp && sp.stock < item.quantity) {
              throw new Error(`${sp.name} chỉ còn ${sp.stock} trong kho.`);
            }
          }
        }
        return items;
      }
    };
  }

  const saleEditor = createLineEditor({
    containerId: 'sale-items',
    addBtnId: 'sale-add-row',
    totalId: 'sale-total',
    formId: 'sale-form',
    filterFn: p => p.type === 'sale',
    includeCost: false
  });

  const stockEditor = createLineEditor({
    containerId: 'stock-items',
    addBtnId: 'stock-add-row',
    totalId: 'stock-total',
    formId: 'stock-form',
    filterFn: () => true,
    includeCost: true
  });

  // ===== TAB 5: BÁN DỤNG CỤ =====
  bindForm('sale-form', async (data, form, resultEl) => {
    const items = saleEditor.getItems();
    const receipt = await API.post('/staff/sales', {
      customerName: data.customerName,
      items,
      paymentMethod: data.paymentMethod,
      requestId: form.dataset.requestId
    });

    resultEl.textContent = `Đã tạo hóa đơn #${receipt.id} và trừ tồn kho.`;
    const html = receiptHTML(receipt);
    const detailEl = $('sale-detail');
    detailEl.innerHTML = html;

    const actions = document.createElement('div');
    actions.className = 'staff-print-actions';
    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'primary';
    printBtn.textContent = 'In hóa đơn bán hàng';
    printBtn.onclick = () => {
      const qrBox = $('sale-payment');
      const extraQr =
        receipt.status === 'pending_payment' && receipt.payment && !qrBox.hidden
          ? buildQrPrintHtml(receipt.payment, extractQrDataUrl(qrBox), `QR thanh toán hóa đơn #${receipt.id}`)
          : '';
      printDocument(html + extraQr, `Hóa đơn bán hàng #${receipt.id}`);
    };
    actions.append(printBtn);
    detailEl.append(actions);

    if (receipt.status === 'pending_payment' && receipt.payment) {
      renderStaffPayment('sale-payment', receipt.payment, `/staff/payments/${encodeURIComponent(receipt.payment.id)}/payment-check`, {
        printTitle: `Mã QR hóa đơn bán hàng #${receipt.id}`,
        printHeaderHtml: html,
        qrTitle: `Thanh toán hóa đơn #${receipt.id}`
      });
    } else {
      clearPaymentTimer('sale-payment');
      $('sale-payment').hidden = true;
    }

    form.reset();
    saleEditor.reset();
    await refreshProducts();
  });

  // ===== TAB 6: NHẬP HÀNG & TỒN KHO =====
  function showStockReceipt(receipt) {
    const html = stockReceiptHTML(receipt);
    const box = $('stock-receipt-detail');
    box.innerHTML = html;
    const actions = document.createElement('div');
    actions.className = 'staff-print-actions';
    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'primary';
    printBtn.textContent = 'In phiếu nhập hàng';
    printBtn.onclick = () => printDocument(html, `Phiếu nhập hàng #${receipt.id}`);
    actions.append(printBtn);
    box.append(actions);
  }

  async function loadInventoryAndReceipts() {
    await Promise.all([
      load('inventory-list', async node => {
        const rows = ensureList(await API.request('/staff/inventory'));
        node.innerHTML = renderTable(
          ['Mặt hàng', 'Tồn khả dụng', 'Đang cho thuê', 'Tình trạng'],
          rows.map(p => {
            let statusHtml = '<span class="staff-status available">Ổn định</span>';
            if (p.available <= 0) statusHtml = '<span class="staff-status out">Hết hàng</span>';
            else if (p.available <= 10) statusHtml = '<span class="staff-status low">Sắp hết</span>';
            return [E(p.name), `<strong>${E(p.available)}</strong>`, E(p.rented), statusHtml];
          })
        );
      }),
      load('stock-receipts-history', async node => {
        stockReceiptsCache = ensureList(await API.request('/staff/stock-receipts'));
        node.innerHTML = renderTable(
          ['Mã phiếu', 'Số chứng từ', 'Nhà cung cấp', 'Ngày nhập', 'Tổng tiền', ''],
          stockReceiptsCache.map(r => [
            `#${E(r.id)}`,
            E(r.reference),
            E(r.supplier),
            `${App.date(r.createdAt)} ${App.time(r.createdAt)}`,
            M(r.totalCost),
            `<button type="button" class="staff-mini-btn" data-view-receipt="${E(r.id)}">Xem / In</button>`
          ]),
          'Chưa có phiếu nhập hàng nào.'
        );
      })
    ]);
  }

  $('stock-reload').addEventListener('click', () => {
    loadInventoryAndReceipts();
    refreshProducts().catch(err => App.notify(err.message));
  });

  $('stock-receipts-history').addEventListener('click', event => {
    const btn = event.target.closest('[data-view-receipt]');
    if (!btn) return;
    const found = stockReceiptsCache.find(r => r.id === btn.dataset.viewReceipt);
    if (found) {
      showStockReceipt(found);
      $('stock-receipt-detail').scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  bindForm('stock-form', async (data, form, resultEl) => {
    const items = stockEditor.getItems();
    const receipt = await API.post('/staff/stock-receipts', {
      supplier: data.supplier,
      reference: data.reference,
      items,
      requestId: form.dataset.requestId
    });
    resultEl.textContent = `Đã lưu phiếu nhập #${receipt.id} và cộng tồn kho thành công.`;
    if (receipt.items) {
      showStockReceipt(receipt);
    }
    form.reset();
    stockEditor.reset();
    await Promise.all([refreshProducts(), loadInventoryAndReceipts()]);
  });

  // ===== TAB 7: DOANH THU =====
  const revenueForm = $('revenue-form');
  revenueForm.elements.from.value = today();
  revenueForm.elements.to.value = today();

  document.querySelectorAll('[data-range]').forEach(btn => {
    btn.addEventListener('click', () => {
      const now = today();
      if (btn.dataset.range === 'today') {
        revenueForm.elements.from.value = now;
        revenueForm.elements.to.value = now;
      } else if (btn.dataset.range === '7days') {
        revenueForm.elements.from.value = shiftDays(-6);
        revenueForm.elements.to.value = now;
      } else if (btn.dataset.range === 'month') {
        const d = new Date();
        revenueForm.elements.from.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
        revenueForm.elements.to.value = now;
      }
      loadRevenueReport(revenueForm.elements.from.value, revenueForm.elements.to.value);
    });
  });

  async function loadRevenueReport(from, to) {
    if (!from || !to || to < from) {
      App.notify('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
      return;
    }

    await load('revenue-report', async node => {
      const report = await API.request('/staff/revenue?' + new URLSearchParams({ from, to }));
      $('revenue-kpis').innerHTML = `
        <div class="staff-kpi-card accent"><span>Tổng thực thu</span><strong>${M(report.total)}</strong></div>
        <div class="staff-kpi-card green"><span>Cọc sân trong kỳ</span><strong>${M(report.deposits)}</strong></div>
        <div class="staff-kpi-card"><span>Tiền sân còn lại</span><strong>${M(report.courtBalance)}</strong></div>
        <div class="staff-kpi-card amber"><span>Dịch vụ &amp; bán hàng</span><strong>${M(Number(report.services || 0) + Number(report.sales || 0))}</strong></div>
      `;

      lastRevenueTitle = `Phiếu doanh thu (${from} đến ${to})`;
      lastRevenueHtml = `
        <p><strong>Kỳ báo cáo:</strong> ${E(from)} đến ${E(to)}</p>
        ${renderTable(
          ['Khoản mục thu / chi', 'Số tiền'],
          [
            ['Tiền cọc sân thực nhận', M(report.deposits)],
            ['Tiền sân còn lại sau khi chơi', M(report.courtBalance)],
            ['Tiền dịch vụ (ăn uống, thuê dụng cụ)', M(report.services)],
            ['Doanh thu bán dụng cụ', M(report.sales)],
            ['Đăng ký gói hội viên (Membership)', M(report.memberships)],
            ['Hoàn tiền cọc', M(-Math.abs(Number(report.refunds || 0)))],
            ['<strong>TỔNG THỰC THU</strong>', `<strong>${M(report.total)}</strong>`]
          ]
        )}
        <h3>Chi tiết theo ngày</h3>
        ${renderTable(
          ['Ngày giao dịch', 'Thực thu'],
          ensureList(report.daily).map(d => [E(d.day), M(d.total)]),
          'Không có giao dịch trong khoảng ngày đã chọn.'
        )}
      `;
      node.innerHTML = lastRevenueHtml;
      $('print-report').disabled = false;
    });
  }

  revenueForm.addEventListener('submit', event => {
    event.preventDefault();
    loadRevenueReport(revenueForm.elements.from.value, revenueForm.elements.to.value);
  });
  $('print-report').addEventListener('click', () => {
    if (lastRevenueHtml) printDocument(lastRevenueHtml, lastRevenueTitle);
  });

  // ===== TAB 8: PHẢN ÁNH KHÁCH HÀNG =====
  async function loadComplaints() {
    await load('staff-complaints', async node => {
      const complaints = ensureList(await API.request('/staff/complaints'));
      node.innerHTML = renderTable(
        ['Mã', 'Khách hàng', 'Tiêu đề', 'Nội dung', 'Trạng thái', ''],
        complaints.map(c => [
          `#${E(c.id)}`,
          E(c.customerName),
          E(c.subject),
          `<span class="preserve-lines">${E(c.message)}</span>`,
          stateBadge(c.status),
          `<button type="button" class="staff-mini-btn" data-reply-id="${E(c.id)}">Phản hồi</button>`
        ]),
        'Chưa có phản ánh nào từ khách hàng.'
      );
    });
  }

  $('complaints-reload').addEventListener('click', loadComplaints);
  $('staff-complaints').addEventListener('click', event => {
    const btn = event.target.closest('[data-reply-id]');
    if (!btn) return;
    $('reply-complaint-id').value = btn.dataset.replyId;
    $('reply-message').focus();
  });

  bindForm('reply-form', async (data, form, resultEl) => {
    await API.post(`/staff/complaints/${encodeURIComponent(data.id.trim())}/reply`, {
      reply: data.reply,
      status: data.status
    });
    resultEl.textContent = `Đã lưu phản hồi cho phản ánh #${data.id.trim()}.`;
    form.reset();
    await loadComplaints();
  });

  // ===== ĐIỀU HƯỚNG TAB =====
  const validTabs = new Set(['bookings', 'walkin', 'services', 'returns', 'sales', 'stock', 'revenue', 'complaints']);
  function syncStaffTab() {
    const rawHash = location.hash.slice(1) || 'bookings';
    const tab = validTabs.has(rawHash) ? rawHash : 'bookings';
    document.querySelectorAll('[data-staff]').forEach(section => {
      section.hidden = section.dataset.staff !== tab;
    });
    document.querySelectorAll('.staff-tabs a').forEach(link => {
      if (link.hash === `#${tab}`) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    if (tab === 'returns') loadRentals();
    if (tab === 'stock') loadInventoryAndReceipts();
    if (tab === 'complaints') loadComplaints();
    if (tab === 'revenue' && !lastRevenueHtml) {
      loadRevenueReport(revenueForm.elements.from.value, revenueForm.elements.to.value);
    }
  }

  window.addEventListener('hashchange', syncStaffTab);

  // Khởi tạo dữ liệu ban đầu
  await Promise.allSettled([refreshProducts(), loadBookings(today())]);
  syncStaffTab();
})();
