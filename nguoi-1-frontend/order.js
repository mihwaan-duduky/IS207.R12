(() => {
  if (document.body.dataset.view !== 'order') return;

  const $ = id => document.getElementById(id);
  const E = App.escape;
  const M = App.money;

  const typeNames = {
    food: 'Đồ ăn & nước',
    rental: 'Cho thuê',
    sale: 'Dụng cụ bán'
  };
  const statusNames = {
    pending: 'Chờ thanh toán',
    pending_payment: 'Chờ thanh toán',
    paid: 'Đã thanh toán',
    completed: 'Hoàn tất',
    cancelled: 'Đã hủy',
    expired: 'Hết hạn'
  };

  let products = [];
  let cart = {};
  let quoteVersion = 0;
  let activeTransaction = null;
  let timerInterval = null;

  const key = () => crypto.randomUUID();
  const list = data => {
    if (!Array.isArray(data)) throw new Error('Danh sách máy chủ trả về chưa đúng định dạng.');
    return data;
  };

  function errorIn(node, error) {
    node.replaceChildren();
    const p = document.createElement('p');
    p.className = 'error';
    p.textContent = error.message;
    node.append(p);
    if (error.status === 401) {
      const a = document.createElement('a');
      a.href = 'login.html?next=' + encodeURIComponent(location.pathname.split('/').pop());
      a.textContent = 'Đăng nhập';
      node.append(a);
    }
  }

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

  function syncCategoryTabs(selectedType) {
    document.querySelectorAll('#order-category-tabs [data-type-tab]').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.typeTab === selectedType);
    });
  }

  function renderCatalog() {
    const search = $('product-search').value.trim().toLocaleLowerCase('vi');
    const selectedType = $('product-type').value;
    syncCategoryTabs(selectedType);

    const filtered = products.filter(
      p => p.name.toLocaleLowerCase('vi').includes(search) && (!selectedType || p.type === selectedType)
    );

    $('product-list').innerHTML = filtered.length
      ? filtered
          .map(p => {
            const inCart = cart[p.id] || 0;
            const outOfStock = p.stock <= 0;
            const maxReached = inCart >= p.stock;
            return `
              <article class="order-card">
                <div class="order-card-top">
                  <strong>${E(p.name)}</strong>
                  <span class="order-type-badge ${E(p.type)}">${E(typeNames[p.type] || p.type)}</span>
                </div>
                <div class="order-card-bottom">
                  <div>
                    <div class="order-price">${M(p.price)}</div>
                    <div class="order-stock ${outOfStock ? 'out' : ''}">
                      ${outOfStock ? 'Hết hàng' : `Còn ${E(p.stock)}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    class="primary"
                    data-add="${E(p.id)}"
                    ${outOfStock || maxReached ? 'disabled' : ''}>
                    ${inCart > 0 ? `Thêm (${inCart})` : 'Thêm vào đơn'}
                  </button>
                </div>
              </article>
            `;
          })
          .join('')
      : '<p class="empty">Không có sản phẩm phù hợp.</p>';
  }

  function renderCart() {
    const entries = Object.entries(cart).filter(([, q]) => q > 0);
    const totalCount = entries.reduce((sum, [, q]) => sum + q, 0);
    $('cart-count').textContent = String(totalCount);
    $('cart-clear').hidden = totalCount === 0;

    $('cart-lines').innerHTML = entries.length
      ? entries
          .map(([id, quantity]) => {
            const product = products.find(p => p.id === id);
            if (!product) return '';
            return `
              <div class="order-cart-row">
                <div>
                  <strong>${E(product.name)}</strong>
                  <div class="subtle">${M(product.price)} × ${quantity} = ${M(quantity * product.price)}</div>
                </div>
                <div class="order-cart-controls">
                  <button type="button" class="order-qty-btn" data-remove="${E(id)}" aria-label="Bớt ${E(product.name)}">−</button>
                  <span>${quantity}</span>
                  <button type="button" class="order-qty-btn" data-plus="${E(id)}" aria-label="Thêm ${E(product.name)}" ${quantity >= product.stock ? 'disabled' : ''}>+</button>
                </div>
              </div>
            `;
          })
          .join('')
      : '<p class="empty">Chọn sản phẩm hoặc dịch vụ để thêm vào đơn.</p>';

    const totalAmount = entries.reduce((sum, [id, q]) => {
      const product = products.find(p => p.id === id);
      return sum + (product ? q * product.price : 0);
    }, 0);
    $('cart-total').textContent = M(totalAmount);
    quoteVersion += 1;
  }

  function renderAll() {
    renderCatalog();
    renderCart();
  }

  function updatePaymentTimer() {
    if (!activeTransaction || !activeTransaction.expiresAt) return;
    const remainingSec = Math.max(0, Math.ceil((activeTransaction.expiresAt - Date.now()) / 1000));
    const minutes = String(Math.floor(remainingSec / 60)).padStart(2, '0');
    const seconds = String(remainingSec % 60).padStart(2, '0');
    $('order-timer').textContent = remainingSec > 0 ? `${minutes}:${seconds}` : 'Hết hạn';
  }

  function showPayment(transaction) {
    activeTransaction = transaction;
    const section = $('order-payment');
    const detail = $('order-transfer');
    const checkBtn = $('order-check');
    $('order-error').textContent = '';

    section.hidden = false;
    Payment.render($('order-qr'), transaction);
    detail.textContent =
      `TRAN THE ANH · 36819113688229 · ${M(transaction.total)} · Nội dung: ${transaction.transferContent || transaction.id}`;

    clearInterval(timerInterval);
    updatePaymentTimer();
    timerInterval = setInterval(updatePaymentTimer, 1000);

    checkBtn.hidden = false;
    checkBtn.onclick = () =>
      action(checkBtn, async () => {
        const fresh = await API.post(`/orders/${encodeURIComponent(transaction.id)}/payment-check`);
        if (['paid', 'active', 'booked', 'completed'].includes(fresh.status)) {
          clearInterval(timerInterval);
          $('order-timer').textContent = 'Đã xong';
          detail.textContent = `Đã ghi nhận thanh toán. ${M(fresh.total ?? transaction.total)}`;
          checkBtn.hidden = true;
          await refreshOrders();
          App.notify('Thanh toán đơn hàng thành công.');
        } else {
          App.notify('Đang chờ đối soát giao dịch. Vui lòng kiểm tra lại sau.');
        }
      });

    section.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function refreshOrders() {
    await load('order-list', async node => {
      const orders = list(await API.request('/orders/mine'));
      if (!orders.length) {
        node.innerHTML = '<p class="empty">Bạn chưa có đơn hàng nào.</p>';
        return;
      }
      node.innerHTML = `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Mã đơn</th>
                <th scope="col">Ngày tạo</th>
                <th scope="col">Tổng tiền</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              ${orders
                .map(
                  o => `
                <tr>
                  <td>#${E(o.id)}</td>
                  <td>${E(App.date(o.createdAt))}</td>
                  <td>${M(o.total)}</td>
                  <td><span class="order-status-badge ${E(o.status)}">${E(statusNames[o.status] || o.status)}</span></td>
                  <td>${
                    ['pending', 'pending_payment'].includes(o.status)
                      ? `<button type="button" class="text-button" data-order-pay="${E(o.id)}">Thanh toán</button>`
                      : '—'
                  }</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    });
  }

  async function loadBookingOptions() {
    const select = $('order-booking');
    try {
      const bookings = list(await API.mine());
      bookings
        .filter(b => ['holding', 'booked', 'Đang chơi'].includes(b.status))
        .forEach(b => {
          const option = document.createElement('option');
          option.value = b.id;
          option.textContent = `#${b.id} · ${b.courtName} · ${App.date(b.start)}`;
          select.append(option);
        });
    } catch {
      // Guest users can browse products before logging in.
    }
  }

  $('order-category-tabs').addEventListener('click', event => {
    const tab = event.target.closest('[data-type-tab]');
    if (!tab) return;
    $('product-type').value = tab.dataset.typeTab;
    renderCatalog();
  });

  $('product-search').addEventListener('input', renderCatalog);
  $('product-type').addEventListener('change', renderCatalog);

  $('product-list').addEventListener('click', event => {
    const button = event.target.closest('[data-add]');
    if (!button) return;
    const product = products.find(p => p.id === button.dataset.add);
    if (product && (cart[product.id] || 0) < product.stock) {
      cart[product.id] = (cart[product.id] || 0) + 1;
      renderAll();
    }
  });

  $('cart-lines').addEventListener('click', event => {
    const removeBtn = event.target.closest('[data-remove]');
    if (removeBtn) {
      const id = removeBtn.dataset.remove;
      cart[id] = Math.max(0, (cart[id] || 0) - 1);
      renderAll();
      return;
    }
    const plusBtn = event.target.closest('[data-plus]');
    if (plusBtn) {
      const id = plusBtn.dataset.plus;
      const product = products.find(p => p.id === id);
      if (product && (cart[id] || 0) < product.stock) {
        cart[id] = (cart[id] || 0) + 1;
        renderAll();
      }
    }
  });

  $('cart-clear').addEventListener('click', () => {
    cart = {};
    renderAll();
  });

  const orderForm = $('order-form');
  orderForm.addEventListener('input', () => {
    if (!orderForm.dataset.busy) delete orderForm.dataset.requestId;
  });
  orderForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (orderForm.dataset.busy) return;

    const submitBtn = orderForm.querySelector('[type="submit"]');
    const errorEl = orderForm.querySelector('[data-error]');
    const resultEl = orderForm.querySelector('[data-result]');
    errorEl.textContent = '';
    resultEl.textContent = '';
    orderForm.dataset.busy = '1';
    submitBtn.disabled = true;
    orderForm.dataset.requestId ||= key();

    try {
      const items = Object.entries(cart)
        .filter(([, q]) => q > 0)
        .map(([id, quantity]) => ({ id, quantity }));
      if (!items.length) throw new Error('Vui lòng chọn ít nhất một sản phẩm.');

      const data = Object.fromEntries(new FormData(orderForm));
      const version = quoteVersion;
      const transaction = await API.post('/orders', {
        items,
        bookingId: data.bookingId || null,
        note: data.note,
        requestId: orderForm.dataset.requestId
      });

      delete orderForm.dataset.requestId;
      if (quoteVersion === version) cart = {};
      renderAll();
      resultEl.textContent = `Đã tạo đơn #${transaction.id}.`;
      await refreshOrders();
      showPayment(transaction);
    } catch (error) {
      errorEl.textContent = error.message;
      if (error.status === 401) App.notify('Vui lòng đăng nhập để đặt hàng.');
    } finally {
      delete orderForm.dataset.busy;
      submitBtn.disabled = false;
    }
  });

  $('order-list').addEventListener('click', event => {
    const button = event.target.closest('[data-order-pay]');
    if (!button) return;
    action(button, async () => {
      const order = await API.request(`/orders/${encodeURIComponent(button.dataset.orderPay)}`);
      showPayment(order);
    });
  });

  $('order-copy-content').addEventListener('click', async () => {
    if (!activeTransaction?.transferContent) return;
    try {
      await navigator.clipboard.writeText(activeTransaction.transferContent);
      App.notify('Đã sao chép nội dung chuyển khoản.');
    } catch {
      App.notify('Không thể tự động sao chép. Vui lòng copy thủ công.');
    }
  });

  $('order-refresh').addEventListener('click', refreshOrders);

  load('product-list', async () => {
    products = list(await API.request('/products'));
    renderAll();
  });
  refreshOrders();
  loadBookingOptions();
})();
