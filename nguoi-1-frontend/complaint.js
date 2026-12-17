(() => {
  if (document.body.dataset.view !== 'complaint') return;

  const $ = id => document.getElementById(id);
  const E = App.escape;

  const statusNames = {
    open: 'Đã tiếp nhận',
    processing: 'Đang xử lý',
    resolved: 'Đã giải quyết'
  };
  const categoryNames = {
    court: 'Chất lượng sân',
    service: 'Dịch vụ',
    payment: 'Thanh toán',
    other: 'Vấn đề khác'
  };

  let complaints = [];
  let selectedFiles = [];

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

  function renderPreviews() {
    const container = $('complaint-previews');
    container.replaceChildren();
    if (!selectedFiles.length) {
      container.hidden = true;
      return;
    }

    container.hidden = false;
    selectedFiles.forEach((file, index) => {
      const card = document.createElement('div');
      card.className = 'complaint-preview-item';

      const img = document.createElement('img');
      const objectUrl = URL.createObjectURL(file);
      img.src = objectUrl;
      img.alt = file.name;
      img.onload = () => URL.revokeObjectURL(objectUrl);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'complaint-preview-remove';
      removeBtn.setAttribute('aria-label', `Xóa ảnh ${file.name}`);
      removeBtn.textContent = '×';
      removeBtn.onclick = () => {
        selectedFiles.splice(index, 1);
        renderPreviews();
      };

      card.append(img, removeBtn);
      container.append(card);
    });
  }

  function renderComplaints() {
    const statusFilter = $('complaint-filter').value;
    const filtered = complaints.filter(c => !statusFilter || c.status === statusFilter);
    const node = $('complaint-list');

    node.innerHTML = filtered.length
      ? filtered
          .map(
            c => `
          <article class="complaint-card">
            <div class="complaint-card-top">
              <div>
                <h3>${E(c.subject)}</h3>
                <div class="complaint-card-meta">
                  <span>#${E(c.id)}</span>
                  <span>·</span>
                  <span>${E(categoryNames[c.category] || 'Vấn đề khác')}</span>
                  <span>·</span>
                  <span>${E(App.date(c.createdAt))}</span>
                </div>
              </div>
              <span class="complaint-badge ${E(c.status)}">${E(statusNames[c.status] || c.status)}</span>
            </div>
            <p class="preserve-lines">${E(c.message)}</p>
            ${
              c.reply
                ? `<blockquote class="preserve-lines"><strong>Phản hồi của sân:</strong><br>${E(c.reply)}</blockquote>`
                : '<p class="hint">Đang chờ nhân viên phản hồi.</p>'
            }
          </article>
        `
          )
          .join('')
      : '<p class="empty">Chưa có phản ánh phù hợp.</p>';
  }

  async function refreshComplaints() {
    const node = $('complaint-list');
    node.setAttribute('aria-busy', 'true');
    node.textContent = 'Đang tải…';
    try {
      const data = await API.request('/complaints/mine');
      if (!Array.isArray(data)) throw new Error('Danh sách máy chủ trả về chưa đúng định dạng.');
      complaints = data;
      renderComplaints();
    } catch (error) {
      errorIn(node, error);
    } finally {
      node.removeAttribute('aria-busy');
    }
  }

  async function loadBookingOptions() {
    const select = $('complaint-booking');
    try {
      const bookings = await API.mine();
      if (!Array.isArray(bookings)) return;
      bookings.forEach(b => {
        const option = document.createElement('option');
        option.value = b.id;
        option.textContent = `#${b.id} · ${b.courtName} · ${App.date(b.start)}`;
        select.append(option);
      });
    } catch {
      // Login warning is shown in #complaint-list when unauthenticated.
    }
  }

  $('complaint-images').addEventListener('change', event => {
    const chosen = [...event.target.files];
    const errorEl = $('complaint-form').querySelector('[data-error]');
    errorEl.textContent = '';

    for (const file of chosen) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
        errorEl.textContent = 'Ảnh cần có định dạng JPG, PNG hoặc WebP, không quá 5 MB.';
        event.target.value = '';
        return;
      }
    }

    if (chosen.length > 3) {
      errorEl.textContent = 'Chỉ đính kèm tối đa 3 ảnh.';
      event.target.value = '';
      return;
    }

    selectedFiles = chosen;
    renderPreviews();
  });

  const form = $('complaint-form');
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
      if (selectedFiles.length > 3) throw new Error('Chỉ đính kèm tối đa 3 ảnh.');

      const attachments = [];
      for (const image of selectedFiles) {
        const uploadBody = new FormData();
        uploadBody.append('file', image);
        const uploaded = await API.request('/uploads', { method: 'POST', body: uploadBody });
        attachments.push(uploaded.id);
      }

      const data = Object.fromEntries(new FormData(form));
      const response = await API.post('/complaints', {
        bookingId: data.bookingId || null,
        category: data.category,
        subject: data.subject,
        message: data.message,
        attachments
      });

      form.reset();
      selectedFiles = [];
      renderPreviews();
      resultEl.textContent = `Đã tiếp nhận phản ánh #${response.id}.`;
      await refreshComplaints();
    } catch (error) {
      errorEl.textContent = error.message;
      if (error.status === 401) App.notify('Vui lòng đăng nhập để gửi phản ánh.');
    } finally {
      delete form.dataset.busy;
      submitBtn.disabled = false;
    }
  });

  $('complaint-filter').addEventListener('change', renderComplaints);
  $('complaint-refresh').addEventListener('click', refreshComplaints);

  loadBookingOptions();
  refreshComplaints();
})();
