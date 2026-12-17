
/*
 * MEMBERSHIP.JS
 * Chức năng: Gói hội viên, đăng ký và thanh toán.
 * Sử dụng API, App và Payment từ các file dùng chung.
 */

(() => {
  if (document.body.dataset.view !== 'membership') return;

  const $ = id => document.getElementById(id);
  const E = App.escape;
  const M = App.money;

  let plans = [];

  const names = {
    pending: 'Chờ thanh toán',
    pending_payment: 'Chờ thanh toán',
    active: 'Đang hoạt động',
    expired: 'Hết hạn',
    cancelled: 'Đã hủy',
    completed: 'Hoàn tất'
  };

  const stateText = value => names[value] || value || '—';

  const key = () => crypto.randomUUID();

  // Kiểm tra dữ liệu danh sách từ backend.
  const list = data => {
    if (!Array.isArray(data)) {
      throw new Error('Danh sách gói hội viên chưa đúng định dạng.');
    }

    return data;
  };

  // Hiển thị lỗi và liên kết đăng nhập.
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

  // Tải dữ liệu từ backend.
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

  // Xử lý thao tác và trạng thái nút.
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

  // Hiển thị gói hội viên hiện tại.
  async function refreshCurrent() {
    await load('current-membership', async node => {
      const current = await API.request('/memberships/mine');

      if (!current) {
        node.textContent =
          'Bạn chưa có gói hội viên đang hoạt động.';
        return;
      }

      node.textContent =
        current.planName +
        ' · ' +
        stateText(current.status) +
        ' · Hết hạn ' +
        App.date(current.expiresAt);
    });
  }

  // Render danh sách gói theo kỳ hạn được chọn.
  function renderPlans() {
    const period = $('membership-period').value;

    $('membership-plans').innerHTML = plans.map(plan => {
      const price = plan.prices?.[period];

      return `
        <article class="plan">
          <h2>${E(plan.name)}</h2>

          <p class="plan-price">
            ${M(price)}
            /
            ${period === 'month' ? 'tháng' : 'quý'}
          </p>

          <ul>
            ${plan.benefits.map(item =>
              `<li>${E(item)}</li>`
            ).join('')}
          </ul>

          <button
            class="primary"
            type="button"
            data-plan="${E(plan.id)}">
            Đăng ký ${E(plan.name)}
          </button>
        </article>
      `;
    }).join('');
  }

  // Lấy danh sách gói hội viên.
  async function refreshPlans() {
    await load('membership-plans', async () => {
      plans = list(
        await API.request('/memberships/plans')
      );

      renderPlans();
    });
  }

  // Hiển thị giao diện thanh toán QR.
  function paymentUI(transaction) {
    const section = $('membership-payment');
    const detail = $('membership-transfer');
    const qr = $('membership-qr');
    const button = $('membership-check');
    const error = $('membership-error');

    section.hidden = false;
    error.textContent = '';

    // Render QR từ thư viện Payment của người 1.
    Payment.render(qr, transaction);

    detail.textContent =
      'TRAN THE ANH · 36819113688229 · ' +
      M(transaction.total) +
      ' · Nội dung: ' +
      (transaction.transferContent || transaction.id);

    button.hidden = false;

    // Kiểm tra giao dịch thanh toán.
    button.onclick = () => action(button, async () => {
      error.textContent = '';

      const fresh = await API.post(
        '/memberships/purchases/' +
        encodeURIComponent(transaction.id) +
        '/payment-check'
      );

      if (['paid', 'active', 'booked', 'completed'].includes(fresh.status)) {
        detail.textContent =
          'Đã ghi nhận thanh toán. ' +
          M(fresh.total ?? transaction.total);

        button.hidden = true;

        // Cập nhật thông tin hội viên sau thanh toán.
        await refreshCurrent();

        App.notify('Thanh toán gói hội viên thành công.');
      } else {
        App.notify(
          'Đang chờ đối soát giao dịch. Vui lòng kiểm tra lại sau.'
        );
      }
    });

    section.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });
  }

  // Chọn kỳ hạn tháng/quý.
  $('membership-period').onchange = renderPlans;

  // Xử lý đăng ký gói hội viên.
  $('membership-plans').onclick = event => {
    const button = event.target.closest('[data-plan]');

    if (!button) return;

    action(button, async () => {
      const transaction = await API.post(
        '/memberships/purchases',
        {
          planId: button.dataset.plan,
          period: $('membership-period').value,
          requestId: button.dataset.requestId ||= key()
        }
      );

      // Chuyển sang giao diện thanh toán.
      paymentUI(transaction);
    });
  };

  // Khởi tạo trang.
  refreshPlans();
  refreshCurrent();

})();
