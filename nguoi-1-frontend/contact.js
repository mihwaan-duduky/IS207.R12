(() => {
  if (document.body.dataset.view !== 'contact') return;

  const $ = id => document.getElementById(id);
  const E = App.escape;

  async function loadVenueInfo() {
    const node = $('contact-info');
    node.setAttribute('aria-busy', 'true');
    node.textContent = 'Đang tải thông tin liên hệ…';

    try {
      const venue = await API.request('/venue');
      const telHref = 'tel:' + String(venue.phone || '').replace(/[^+0-9]/g, '');

      node.innerHTML = `
        <article class="contact-card">
          <span class="contact-card-label">ĐỊA ĐIỂM</span>
          <h2>Đến sân cầu lông</h2>
          <p>${E(venue.address)}</p>
          <p class="subtle">Giờ mở cửa: ${E(venue.openingHours)} · ${E(venue.courtCount)} sân hoạt động</p>
        </article>

        <article class="contact-card">
          <span class="contact-card-label">HOTLINE &amp; EMAIL</span>
          <h2>Gọi hoặc gửi thư</h2>
          <div class="contact-line">
            <a href="${E(telHref)}"><strong>${E(venue.phone)}</strong></a>
            <button type="button" class="contact-copy-btn" data-copy="${E(venue.phone)}">Sao chép SĐT</button>
          </div>
          <div class="contact-line">
            <a href="mailto:${E(venue.email)}">${E(venue.email)}</a>
            <button type="button" class="contact-copy-btn" data-copy="${E(venue.email)}">Sao chép Email</button>
          </div>
        </article>

        <article class="contact-card">
          <span class="contact-card-label">MẠNG XÃ HỘI</span>
          <h2>Kết nối trực tuyến</h2>
          <p><a id="facebook-link" target="_blank" rel="noopener noreferrer">Facebook Sân Nhà</a></p>
          <p class="subtle">Cần phản ánh dịch vụ? <a href="complaint.html">Gửi báo cáo khiếu nại</a></p>
        </article>
      `;

      try {
        const url = new URL(venue.facebookUrl);
        if (url.protocol === 'https:' && /(^|\.)facebook\.com$/.test(url.hostname)) {
          $('facebook-link').href = url.href;
        }
      } catch {
        // Leave link without href when venue facebookUrl is invalid.
      }
    } catch (error) {
      node.replaceChildren();
      const p = document.createElement('p');
      p.className = 'error';
      p.textContent = error.message;
      node.append(p);
    } finally {
      node.removeAttribute('aria-busy');
    }
  }

  $('contact-info').addEventListener('click', async event => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      App.notify('Đã sao chép: ' + button.dataset.copy);
    } catch {
      App.notify('Không thể tự động sao chép.');
    }
  });

  const form = $('contact-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.dataset.busy) return;

    const submitBtn = form.querySelector('[type="submit"]');
    const errorEl = form.querySelector('[data-error]');
    const resultEl = form.querySelector('[data-result]');
    errorEl.textContent = '';
    resultEl.textContent = '';
    form.dataset.busy = '1';
    submitBtn.disabled = true;

    try {
      const payload = Object.fromEntries(new FormData(form));
      const response = await API.post('/contacts', payload);
      form.reset();
      resultEl.textContent = response.message || 'Đã gửi lời nhắn. Nhân viên sẽ liên hệ theo thông tin bạn cung cấp.';
    } catch (error) {
      errorEl.textContent = error.message;
    } finally {
      delete form.dataset.busy;
      submitBtn.disabled = false;
    }
  });

  loadVenueInfo();
})();
