
/*
 * HISTORY.JS
 * Chức năng: Lịch sử đặt sân, đổi lịch, hủy sân, biên nhận.
 * Sử dụng API, App và CourtRules từ các file dùng chung.
 */

(() => {
  if (document.body.dataset.view !== 'history') return;

  const $ = id => document.getElementById(id);
  const E = App.escape;
  const M = App.money;

  let bookings = [];

  const names = {
    holding: 'Đang giữ chỗ',
    pending: 'Chờ thanh toán',
    pending_payment: 'Chờ thanh toán',
    booked: 'Đã đặt',
    completed: 'Đã hoàn tất',
    cancelled: 'Đã hủy',
    expired: 'Hết hạn',
    refunded: 'Đã hoàn tiền'
  };

  const state = value => E(names[value] || value || '—');

  const key = () => crypto.randomUUID();

  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  };

  // Kiểm tra dữ liệu danh sách từ máy chủ.
  const list = data => {
    if (!Array.isArray(data)) {
      throw new Error('Danh sách máy chủ trả về chưa đúng định dạng.');
    }
    return data;
  };

  // Tạo bảng lịch sử.
  const table = (headers, rows) => {
    if (!rows.length) {
      return '<p class="empty">Chưa có dữ liệu.</p>';
    }

    return `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              ${headers.map(h => `<th scope="col">${E(h)}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${rows.map(row =>
              '<tr>' + row.map(cell => `<td>${cell}</td>`).join('') + '</tr>'
            ).join('')}
          </tbody>
        </table>
      </div>
    `;
  };

  // Hiển thị lỗi và yêu cầu đăng nhập nếu chưa xác thực.
  function errorIn(node, error) {
    node.replaceChildren();

    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = error.message;
    node.append(p);

    if (error.status === 401) {
      const a = document.createElement('a');
      a.href = 'login.html?next=' +
        encodeURIComponent(location.pathname.split('/').pop());
      a.textContent = 'Đăng nhập';
      node.append(a);
    }
  }

  // Tải dữ liệu và xử lý trạng thái loading.
  async function load(id, fn) {
    const node = $(id);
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

  // Gắn sự kiện submit cho form.
  function bind(id, fn) {
    const form = $(id);
    if (!form) return;

    form.addEventListener('input', () => {
      if (!form.dataset.busy) {
        delete form.dataset.requestId;
      }
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();

      if (form.dataset.busy) return;

      const button = form.querySelector('[type="submit"]');
      const error = form.querySelector('[data-error]');
      const result = form.querySelector('[data-result]');

      error.textContent = '';
      result.textContent = '';

      form.dataset.busy = '1';
      button.disabled = true;
      form.dataset.requestId ||= key();

      try {
        const data = Object.fromEntries(new FormData(form));
        await fn(data, form, result);
        delete form.dataset.requestId;
      } catch (err) {
        error.textContent = err.message;

        if (err.status === 401) {
          App.notify('Vui lòng đăng nhập để tiếp tục.');
        }
      } finally {
        delete form.dataset.busy;
        button.disabled = false;
      }
    });
  }

  // Xử lý thao tác trên các nút.
  async function action(button, fn) {
    button.disabled = true;

    try {
      await fn();
    } catch (error) {
      App.notify(error.message);
    } finally {
      button.disabled = false;
    }
  }

  // In biên nhận.
  function printReceipt(html, title) {
    const win = window.open('', '_blank', 'width=900,height=700');

    if (!win) {
      throw new Error('Cho phép mở cửa sổ để in chứng từ.');
    }

    win.document.write(`
      <!doctype html>
      <html lang="vi">
      <head>
        <meta charset="utf-8">
        <title>${E(title)}</title>
        <style>
          body {
            font: 15px Arial, sans-serif;
            padding: 25px;
            color: #111;
          }
          table {
            width: 100%;
            border-collapse: collapse;
          }
          td, th {
            padding: 10px;
            border-bottom: 1px solid #bbb;
            text-align: left;
          }
          h1 { font-size: 25px; }
          .error, button { display: none; }
        </style>
      </head>
      <body>
        <h1>Sân Nhà · ${E(title)}</h1>
        ${html}
      </body>
      </html>
    `);

    win.document.close();
    win.focus();
    win.print();
  }

  // Đóng các hộp thoại.
  document.querySelectorAll('[data-close]').forEach(button => {
    button.addEventListener('click', () => {
      $(button.dataset.close).close();
    });
  });

  // Tạo HTML biên nhận.
  function receiptHTML(receipt) {
    return `
      <p>
        Mã chứng từ: ${E(receipt.id)}
        · ${App.date(receipt.createdAt)}
      </p>
      <p>Khách: ${E(receipt.customerName)}</p>

      ${table(
        ['Nội dung', 'Số lượng', 'Đơn giá', 'Thành tiền'],
        list(receipt.lines).map(line => [
          E(line.name),
          E(line.quantity),
          M(line.unitPrice),
          M(line.total)
        ])
      )}

      <p>
        Tổng thanh toán:
        <strong>${M(receipt.total)}</strong>
      </p>
      <p>
        Đã nhận: ${M(receipt.paidAmount)}
        · Còn lại: ${M(receipt.balance)}
      </p>
    `;
  }

  // Hiển thị danh sách lịch sử.
  function render() {
    const status = $('history-status').value;

    const filtered = bookings.filter(booking =>
      !status || booking.status === status
    );

    $('history-list').innerHTML = table(
      ['Mã lịch', 'Sân / giờ chơi', 'Thanh toán', 'Trạng thái', 'Thao tác'],

      filtered.map(booking => [
        E(booking.id),

        E(booking.courtName) +
          '<br>' +
          E(App.date(booking.start)) +
          ' · ' +
          E(App.time(booking.start)) +
          '–' +
          E(App.time(booking.end)),

        M(booking.total),

        state(booking.status),

        (
          booking.status === 'holding'
            ? '<a href="booking.html">Tiếp tục thanh toán</a>'
            : ''
        ) +

        (
          booking.status === 'booked' &&
          new Date(booking.start).getTime() > Date.now()
            ? `
              <button class="text-button"
                data-reschedule="${E(booking.id)}">
                Đổi giờ
              </button>

              <button class="text-button"
                data-cancel="${E(booking.id)}">
                Hủy sân
              </button>
            `
            : ''
        ) +

        (
          ['booked', 'completed'].includes(booking.status)
            ? `
              <button class="text-button"
                data-receipt="${E(booking.id)}">
                Biên nhận
              </button>
            `
            : ''
        )
      ])
    );
  }

  // Lấy lịch sử đặt sân từ backend.
  async function refresh() {
    await load('history-list', async () => {
      bookings = list(await API.mine());
      render();
    });
  }

  // Lọc trạng thái và làm mới.
  $('history-status').onchange = render;

  document.querySelector('[data-reload]').onclick = refresh;

  // Xử lý các thao tác trên lịch sử.
  $('history-list').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;

    action(button, async () => {

      // Đổi lịch.
      if (button.dataset.reschedule) {
        const form = $('reschedule-form');

        form.reset();
        form.elements.id.value = button.dataset.reschedule;
        form.elements.day.min = today();

        $('reschedule-dialog').showModal();
      }

      // Hủy sân và lấy thông tin hoàn cọc.
      if (button.dataset.cancel) {
        const id = button.dataset.cancel;

        const quote = await API.request(
          '/bookings/' +
          encodeURIComponent(id) +
          '/cancellation-quote'
        );

        const form = $('cancel-form');

        form.reset();
        form.elements.id.value = id;

        $('cancel-preview').textContent =
          'Tiền cọc hoàn / bảo lưu: ' +
          M(quote.refundAmount) +
          '. ' +
          quote.reason;

        $('cancel-dialog').showModal();
      }

      // Lấy và in biên nhận.
      if (button.dataset.receipt) {
        const receipt = await API.request(
          '/bookings/' +
          encodeURIComponent(button.dataset.receipt) +
          '/receipt'
        );

        printReceipt(receiptHTML(receipt), 'Biên nhận');
      }
    });
  };

  // Gửi yêu cầu đổi lịch.
  bind('reschedule-form', async (data, form, result) => {
    CourtRules.parseSlot(
      data.day,
      data.startTime,
      data.endTime
    );

    const response = await API.post(
      '/bookings/' + encodeURIComponent(data.id) + '/reschedule',
      {
        day: data.day,
        startTime: data.startTime,
        endTime: data.endTime,
        requestId: form.dataset.requestId
      }
    );

    result.textContent =
      response.message || 'Đã cập nhật lịch chơi.';

    await refresh();
  });

  // Gửi yêu cầu hủy sân.
  bind('cancel-form', async (data, form, result) => {

    if (
      data.refundMethod === 'bank' &&
      !data.bankDetails.trim()
    ) {
      throw new Error('Nhập tài khoản ngân hàng nhận hoàn.');
    }

    const response = await API.post(
      '/bookings/' + encodeURIComponent(data.id) + '/cancel',
      {
        reason: data.reason,
        refundMethod: data.refundMethod,
        bankDetails: data.bankDetails,
        requestId: form.dataset.requestId
      }
    );

    result.textContent =
      response.message ||
      'Đã hủy sân. Khoản hoàn đang được xử lý theo chính sách.';

    await refresh();
  });

  // Tải dữ liệu lần đầu.
  refresh();

})();
