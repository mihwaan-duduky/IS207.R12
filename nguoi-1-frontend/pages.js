/* Các trang nghiệp vụ dùng chung API; máy chủ quyết định giá, quyền và trạng thái. */
(async () => {
  const $ = id => document.getElementById(id);
  const E = App.escape, M = App.money;
  const view = document.body.dataset.view;
  const names = {holding:'Đang giữ chỗ', pending:'Chờ thanh toán', pending_payment:'Chờ thanh toán', booked:'Đã đặt', paid:'Đã thanh toán', completed:'Hoàn tất', cancelled:'Đã hủy', expired:'Hết hạn', active:'Đang hoạt động', open:'Đã tiếp nhận', processing:'Đang xử lý', resolved:'Đã giải quyết', refunded:'Đã hoàn tiền', good:'Bình thường', damaged:'Hư hỏng'};
  const state = x => E(names[x] || x || '—');
  const key = () => crypto.randomUUID();
  const today = () => {const d = new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');};
  const values = form => Object.fromEntries(new FormData(form));
  const list = data => {if (!Array.isArray(data)) throw new Error('Danh sách máy chủ trả về chưa đúng định dạng.'); return data;};
  const table = (headers, rows) => rows.length ? '<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+E(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>' : '<p class="empty">Chưa có dữ liệu.</p>';
  function errorIn(node, error) {
    node.replaceChildren();
    const p = document.createElement('p'); p.className = 'error'; p.textContent = error.message; node.append(p);
    if (error.status === 401) {
      const a = document.createElement('a'); a.href = 'login.html?next='+encodeURIComponent(location.pathname.split('/').pop()); a.textContent = 'Đăng nhập'; node.append(a);
    }
  }
  async function load(id, fn) {
    const node = $(id); if (!node) return;
    node.setAttribute('aria-busy','true'); node.textContent = 'Đang tải…';
    try { await fn(node); } catch (error) {errorIn(node,error);} finally {node.removeAttribute('aria-busy');}
  }
  function bind(id, fn) {
    const form = $(id); if (!form) return;
    form.addEventListener('input', () => {if (!form.dataset.busy) delete form.dataset.requestId;});
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (form.dataset.busy) return;
      const button = form.querySelector('[type="submit"]'), error = form.querySelector('[data-error]'), result = form.querySelector('[data-result]');
      error.textContent = ''; result.textContent = ''; form.dataset.busy = '1'; button.disabled = true;
      form.dataset.requestId ||= key();
      try {await fn(values(form), form, result); delete form.dataset.requestId;} catch (err) {error.textContent = err.message; if (err.status === 401) App.notify('Vui lòng đăng nhập để tiếp tục.');}
      finally {delete form.dataset.busy; button.disabled = false;}
    });
  }
  async function action(button, fn) {
    button.disabled = true;
    try {await fn();} catch (error) {App.notify(error.message);} finally {button.disabled = false;}
  }
  function print(html, title) {
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) throw new Error('Cho phép mở cửa sổ để in chứng từ.');
    win.document.write('<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>'+E(title)+'</title><style>body{font:15px Arial,sans-serif;padding:25px;color:#111}table{width:100%;border-collapse:collapse}td,th{padding:10px;border-bottom:1px solid #bbb;text-align:left}h1{font-size:25px}.error,button{display:none}</style></head><body><h1>Sân Nhà · '+E(title)+'</h1>'+html+'</body></html>');
    win.document.close(); win.focus(); win.print();
  }
  document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>$(button.dataset.close).close()));
  function paymentUI(prefix, transaction, path, after) {
    const section = $(prefix+'-payment'), detail = $(prefix+'-transfer'), button = $(prefix+'-check');
    section.hidden = false;
    Payment.render($(prefix+'-qr'), transaction);
    detail.textContent = 'TRAN THE ANH · 36819113688229 · '+M(transaction.total)+' · Nội dung: '+(transaction.transferContent || transaction.id);
    button.onclick = () => action(button, async () => {
      const fresh = await API.post(path);
      if (['paid','active','booked','completed'].includes(fresh.status)) {
        detail.textContent = 'Đã ghi nhận thanh toán. '+M(fresh.total ?? transaction.total); button.hidden = true; await after?.();
      } else {App.notify('Đang chờ đối soát giao dịch. Vui lòng kiểm tra lại sau.');}
    });
    button.hidden = false; section.scrollIntoView({behavior:'smooth',block:'center'});
  }
  async function bookingOptions(id) {
    const select = $(id); if (!select) return;
    try {
      const bookings = list(await API.mine());
      bookings.filter(b=>['holding','booked'].includes(b.status)).forEach(b=>{
        const option = document.createElement('option'); option.value = b.id; option.textContent = b.id+' · '+b.courtName+' · '+App.date(b.start); select.append(option);
      });
    } catch (error) {select.title = error.message;}
  }

  if (view === 'home') {
    try {
      const venue = await API.request('/venue');
      $('venue-hours').textContent = venue.openingHours;
      $('venue-courts').textContent = venue.courtCount+' sân trong nhà';
      $('venue-price').textContent = 'Từ '+M(venue.minHourlyRate)+'/giờ';
    } catch { /* Các liên kết đặt sân vẫn sử dụng được khi thông tin sân chưa tải. */ }
  }
  if (view === 'login') bind('login-form', async (data, form, result) => {
    await API.post('/auth/login', data);
    result.textContent = 'Đăng nhập thành công.';
    const next = new URLSearchParams(location.search).get('next');
    location.href = /^(booking|history|membership|order|complaint|staff|account)\.html$/.test(next) ? next : 'booking.html';
  });
  if (view === 'register') bind('register-form', async (data, form, result) => {
    if (data.password !== data.passwordConfirm) throw new Error('Hai mật khẩu chưa khớp.');
    delete data.passwordConfirm; data.terms = true;
    const response = await API.post('/auth/register', data);
    form.reset(); result.textContent = response.message || 'Tạo tài khoản thành công. Bạn có thể đăng nhập.';
    const a = document.createElement('a'); a.href = 'login.html'; a.textContent = ' Đến trang đăng nhập'; result.append(a);
  });
  if (view === 'account') {
    load('account-info', async node => {
      const user = await API.request('/auth/me');
      node.textContent = user.email+' · '+(user.role === 'staff' || user.role === 'admin' ? 'Nhân viên' : 'Khách hàng');
      $('profile-form').elements.fullName.value = user.fullName; $('profile-form').elements.phone.value = user.phone || '';
    });
    bind('profile-form', async (data, form, result) => {await API.request('/auth/profile',{method:'PATCH',body:data}); result.textContent = 'Đã cập nhật thông tin.';});
    bind('password-form', async (data, form, result) => {await API.post('/auth/change-password',data); form.reset(); result.textContent = 'Đã đổi mật khẩu.';});
    $('logout-button').onclick = event => action(event.currentTarget, async () => {await API.post('/auth/logout'); location.href = 'login.html';});
  }
  if (view === 'history') {
    let bookings = [];
    const render = () => {
      const filtered = bookings.filter(b=>!$('history-status').value || b.status === $('history-status').value);
      $('history-list').innerHTML = table(['Mã lịch','Sân / giờ chơi','Thanh toán','Trạng thái','Thao tác'], filtered.map(b=>[
        E(b.id), E(b.courtName)+'<br>'+E(App.date(b.start))+' · '+E(App.time(b.start))+'–'+E(App.time(b.end)), M(b.total), state(b.status),
        (b.status === 'holding' ? '<a href="booking.html">Tiếp tục thanh toán</a>' : '')+
        (b.status === 'booked' && new Date(b.start).getTime() > Date.now() ? '<button class="text-button" data-reschedule="'+E(b.id)+'">Đổi giờ</button> <button class="text-button" data-cancel="'+E(b.id)+'">Hủy sân</button>' : '')+
        (['booked','completed'].includes(b.status) ? ' <button class="text-button" data-receipt="'+E(b.id)+'">Biên nhận</button>' : '')
      ]));
    };
    const refresh = () => load('history-list',async()=>{bookings = list(await API.mine()); render();});
    $('history-status').onchange = render; document.querySelector('[data-reload]').onclick = refresh;
    $('history-list').onclick = event => {
      const button = event.target.closest('button'); if (!button) return;
      action(button, async () => {
        if (button.dataset.reschedule) {
          const form = $('reschedule-form'); form.reset(); form.elements.id.value = button.dataset.reschedule; form.elements.day.min = today(); $('reschedule-dialog').showModal();
        }
        if (button.dataset.cancel) {
          const id = button.dataset.cancel, quote = await API.request('/bookings/'+encodeURIComponent(id)+'/cancellation-quote');
          $('cancel-form').reset(); $('cancel-form').elements.id.value = id;
          $('cancel-preview').textContent = 'Tiền cọc hoàn / bảo lưu: '+M(quote.refundAmount)+'. '+quote.reason;
          $('cancel-dialog').showModal();
        }
        if (button.dataset.receipt) {
          const receipt = await API.request('/bookings/'+encodeURIComponent(button.dataset.receipt)+'/receipt'); print(receiptHTML(receipt),'Biên nhận');
        }
      });
    };
    bind('reschedule-form',async(data,form,result)=>{
      CourtRules.parseSlot(data.day,data.startTime,data.endTime);
      const response = await API.post('/bookings/'+encodeURIComponent(data.id)+'/reschedule',{day:data.day,startTime:data.startTime,endTime:data.endTime,requestId:form.dataset.requestId});
      result.textContent = response.message || 'Đã cập nhật lịch chơi.'; await refresh();
    });
    bind('cancel-form',async(data,form,result)=>{
      if (data.refundMethod === 'bank' && !data.bankDetails.trim()) throw new Error('Nhập tài khoản ngân hàng nhận hoàn.');
      const response = await API.post('/bookings/'+encodeURIComponent(data.id)+'/cancel',{reason:data.reason,refundMethod:data.refundMethod,bankDetails:data.bankDetails,requestId:form.dataset.requestId});
      result.textContent = response.message || 'Đã hủy sân. Khoản hoàn đang được xử lý theo chính sách.'; await refresh();
    });
    refresh();
  }
  if (view === 'membership') {
    let plans = [];
    const refreshCurrent = () => load('current-membership',async node => {
      const current = await API.request('/memberships/mine');
      node.textContent = current ? current.planName+' · '+stateText(current.status)+' · Hết hạn '+App.date(current.expiresAt) : 'Bạn chưa có gói hội viên đang hoạt động.';
    });
    const render = () => {
      const period = $('membership-period').value;
      $('membership-plans').innerHTML = plans.map(plan=>'<article class="plan"><h2>'+E(plan.name)+'</h2><p class="plan-price">'+M(plan.prices[period])+' / '+(period==='month'?'tháng':'quý')+'</p><ul>'+plan.benefits.map(item=>'<li>'+E(item)+'</li>').join('')+'</ul><button class="primary" data-plan="'+E(plan.id)+'">Đăng ký '+E(plan.name)+'</button></article>').join('');
    };
    $('membership-period').onchange = render;
    $('membership-plans').onclick = event => {
      const button = event.target.closest('[data-plan]'); if (!button) return;
      action(button,async()=>{
        const transaction = await API.post('/memberships/purchases',{planId:button.dataset.plan,period:$('membership-period').value,requestId:button.dataset.requestId ||= key()});
        paymentUI('membership',transaction,'/memberships/purchases/'+encodeURIComponent(transaction.id)+'/payment-check',refreshCurrent);
      });
    };
    load('membership-plans',async()=>{plans = list(await API.request('/memberships/plans')); render();}); refreshCurrent();
  }
  if (view === 'order') {
    let products = [], cart = {}, quoteVersion = 0;
    const render = () => {
      const search = $('product-search').value.toLocaleLowerCase('vi'), type = $('product-type').value;
      $('product-list').innerHTML = products.filter(p=>p.name.toLocaleLowerCase('vi').includes(search)&&(!type||p.type===type)).map(p=>'<div class="service"><div class="grow"><strong>'+E(p.name)+'</strong><p>'+M(p.price)+' · Còn '+E(p.stock)+'</p></div><button class="text-button" data-add="'+E(p.id)+'" '+((cart[p.id]||0)>=p.stock?'disabled':'')+'>Thêm</button></div>').join('') || '<p>Không có sản phẩm phù hợp.</p>';
      $('cart-lines').innerHTML = Object.entries(cart).filter(([,q])=>q>0).map(([id,q])=>{
        const p = products.find(p=>p.id===id); return '<div class="service"><span class="grow">'+E(p.name)+' × '+q+'</span><span>'+M(q*p.price)+'</span><button type="button" class="text-button" data-remove="'+E(id)+'" aria-label="Bớt '+E(p.name)+'">Bớt</button></div>';
      }).join('') || '<p class="empty">Chọn dịch vụ để thêm vào đơn.</p>';
      $('cart-total').textContent = M(Object.entries(cart).reduce((s,[id,q])=>s+q*products.find(p=>p.id===id).price,0));
      quoteVersion++;
    };
    const refresh = () => load('order-list',async node => {
      const orders = list(await API.request('/orders/mine'));
      node.innerHTML = table(['Mã đơn','Ngày tạo','Tổng tiền','Trạng thái',''],orders.map(o=>[E(o.id),App.date(o.createdAt),M(o.total),state(o.status),['pending','pending_payment'].includes(o.status)?'<button class="text-button" data-order-pay="'+E(o.id)+'">Thanh toán</button>':'']));
    });
    $('product-search').oninput = render; $('product-type').onchange = render;
    $('product-list').onclick = event => {const button = event.target.closest('[data-add]'); if (!button) return; const p = products.find(p=>p.id===button.dataset.add); if ((cart[p.id]||0)<p.stock) cart[p.id]=(cart[p.id]||0)+1; render();};
    $('cart-lines').onclick = event => {const b = event.target.closest('[data-remove]'); if (b) {cart[b.dataset.remove] = Math.max(0,(cart[b.dataset.remove]||0)-1); render();}};
    bind('order-form',async(data,form,result)=>{
      const items = Object.entries(cart).filter(([,q])=>q>0).map(([id,quantity])=>({id,quantity}));
      if (!items.length) throw new Error('Chọn ít nhất một dịch vụ.');
      const version = quoteVersion;
      const transaction = await API.post('/orders',{items,bookingId:data.bookingId||null,note:data.note,requestId:form.dataset.requestId});
      if (quoteVersion === version) cart = {}; render(); result.textContent = 'Đã tạo đơn '+transaction.id+'.'; await refresh();
      paymentUI('order',transaction,'/orders/'+encodeURIComponent(transaction.id)+'/payment-check',refresh);
    });
    $('order-list').onclick = event => {const button = event.target.closest('[data-order-pay]'); if (button) action(button,async()=>{const order = await API.request('/orders/'+encodeURIComponent(button.dataset.orderPay)); paymentUI('order',order,'/orders/'+encodeURIComponent(order.id)+'/payment-check',refresh);});};
    load('product-list',async()=>{products = list(await API.request('/products')); render();}); refresh(); bookingOptions('order-booking');
  }
  if (view === 'contact') {
    load('contact-info',async node => {
      const venue = await API.request('/venue');
      node.innerHTML = '<article><h2>Đến sân</h2><p>'+E(venue.address)+'</p><p>'+E(venue.openingHours)+'</p></article><article><h2>Gọi hoặc gửi thư</h2><p><a href="tel:'+E(String(venue.phone).replace(/[^+0-9]/g,''))+'">'+E(venue.phone)+'</a></p><p><a href="mailto:'+E(venue.email)+'">'+E(venue.email)+'</a></p></article><article><h2>Kết nối</h2><p><a id="facebook-link" target="_blank" rel="noopener noreferrer">Facebook Sân Nhà</a></p><p><a href="complaint.html">Gửi phản ánh dịch vụ</a></p></article>';
      const url = new URL(venue.facebookUrl); if (url.protocol==='https:' && /(^|\.)facebook\.com$/.test(url.hostname)) $('facebook-link').href = url.href;
    });
    bind('contact-form',async(data,form,result)=>{const response = await API.post('/contacts',data); form.reset(); result.textContent = response.message || 'Đã gửi lời nhắn. Nhân viên sẽ liên hệ theo thông tin bạn cung cấp.';});
  }
  if (view === 'complaint') {
    const refresh = () => load('complaint-list',async node => {
      const complaints = list(await API.request('/complaints/mine'));
      node.innerHTML = complaints.length ? complaints.map(c=>'<article class="business-section"><h3>'+E(c.subject)+'</h3><p class="subtle">'+E(c.id)+' · '+App.date(c.createdAt)+' · '+state(c.status)+'</p><p class="preserve-lines">'+E(c.message)+'</p>'+(c.reply?'<blockquote class="preserve-lines">'+E(c.reply)+'</blockquote>':'<p class="hint">Đang chờ nhân viên phản hồi.</p>')+'</article>').join('') : '<p class="empty">Bạn chưa gửi phản ánh nào.</p>';
    });
    bind('complaint-form',async(data,form,result)=>{
      const images = [...form.elements.images.files]; if (images.length>3) throw new Error('Chỉ đính kèm tối đa 3 ảnh.');
      for (const image of images) if (!['image/jpeg','image/png','image/webp'].includes(image.type)||image.size>5*1024*1024) throw new Error('Ảnh cần có định dạng JPG, PNG hoặc WebP, không quá 5 MB.');
      const attachments = [];
      for (const image of images) {const body = new FormData(); body.append('file',image); const upload = await API.request('/uploads',{method:'POST',body}); attachments.push(upload.id);}
      delete data.images; data.attachments = attachments; data.bookingId ||= null;
      const response = await API.post('/complaints',data); form.reset(); result.textContent = 'Đã tiếp nhận phản ánh '+response.id+'.'; await refresh();
    });
    bookingOptions('complaint-booking'); refresh();
  }
  function stateText(value) {return names[value]||value;}
  function receiptHTML(receipt) {
    return '<p>Mã chứng từ: '+E(receipt.id)+' · '+App.date(receipt.createdAt)+'</p><p>Khách: '+E(receipt.customerName)+'</p>'+table(['Nội dung','Số lượng','Đơn giá','Thành tiền'],list(receipt.lines).map(l=>[E(l.name),E(l.quantity),M(l.unitPrice),M(l.total)]))+'<p>Tổng thanh toán: <strong>'+M(receipt.total)+'</strong></p><p>Đã nhận: '+M(receipt.paidAmount)+' · Còn lại: '+M(receipt.balance)+'</p>';
  }
  if (view === 'staff') {
    try {
      const user = await API.request('/auth/me');
      if (!['staff','admin'].includes(user.role)) throw new Error('Trang này dành cho tài khoản nhân viên.');
      $('staff-access').textContent = 'Nhân viên: '+user.fullName;
      $('staff-content').hidden = false;
    } catch (error) {errorIn($('staff-access'),error); return;}
    const staffRefresh = () => {
      const tab = location.hash.slice(1)||'bookings';
      const valid = document.querySelector('[data-staff="'+CSS.escape(tab)+'"]') ? tab : 'bookings';
      document.querySelectorAll('[data-staff]').forEach(s=>s.hidden=s.dataset.staff!==valid);
      document.querySelectorAll('.staff-tabs a').forEach(a=>{if(a.hash==='#'+valid) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');});
      if (valid==='returns') load('rental-list',async node=>{node.innerHTML=table(['Mã phiếu','Mã lịch','Dụng cụ','Chưa trả'],list(await API.request('/staff/rentals?status=outstanding')).map(r=>[E(r.id),E(r.bookingId),E(r.name),E(r.outstandingQuantity)]));});
      if (valid==='stock') load('inventory-list',async node=>{node.innerHTML=table(['Mặt hàng','Tồn khả dụng','Đang cho thuê'],list(await API.request('/staff/inventory')).map(p=>[E(p.name),E(p.available),E(p.rented)]));});
      if (valid==='complaints') load('staff-complaints',async node=>{node.innerHTML=table(['Mã','Khách','Tiêu đề','Nội dung','Trạng thái'],list(await API.request('/staff/complaints')).map(c=>[E(c.id),E(c.customerName),E(c.subject),'<span class="preserve-lines">'+E(c.message)+'</span>',state(c.status)]));});
    };
    window.addEventListener('hashchange',staffRefresh); staffRefresh();
    const fillProducts = async () => {
      const products = list(await API.request('/staff/products'));
      for (const [id,filter] of [['staff-service-id',()=>true],['sale-product',p=>p.type==='sale'],['stock-product',()=>true]]) {
        const options = products.filter(filter).map(p=>'<option value="'+E(p.id)+'">'+E(p.name)+' · '+M(p.price)+' · Còn '+E(p.stock)+'</option>').join('');
        $(id).innerHTML = '<option value="">Chọn mặt hàng</option>'+options;
      }
    };
    fillProducts().catch(error=>App.notify(error.message));
    // Một chứng từ có nhiều mặt hàng; mỗi dòng gửi id, số lượng, đơn giá nhập.
    function itemEditor(formId, stock = false) {
      const form = $(formId), select = form.elements.productId;
      const labels = [select.closest('label'), form.elements.quantity.closest('label')];
      if (stock) labels.push(form.elements.unitCost.closest('label'));
      const group = document.createElement('fieldset'); group.className = 'line-item';
      labels[0].before(group); labels.forEach(label => group.append(label));
      const add = document.createElement('button'); add.type='button'; add.className='text-button'; add.textContent='Thêm mặt hàng'; group.after(add);
      add.onclick = () => {
        const row=group.cloneNode(true); row.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));
        row.querySelectorAll('input').forEach(n=>n.value='');
        const remove=document.createElement('button');remove.type='button';remove.className='text-button';remove.textContent='Bỏ dòng';remove.onclick=()=>row.remove();row.append(remove);add.before(row);
      };
      return () => {
        const items = [...form.querySelectorAll('.line-item')].map(row=>({id:row.querySelector('select').value,quantity:Number(row.querySelector('[name="quantity"]').value),...(stock?{unitCost:Number(row.querySelector('[name="unitCost"]').value)}:{})}));
        if(items.some(i=>!i.id||!Number.isInteger(i.quantity)||i.quantity<1||(stock&&(!Number.isFinite(i.unitCost)||i.unitCost<0))))throw new Error('Kiểm tra mặt hàng, số lượng và đơn giá trên từng dòng.');
        if(new Set(items.map(i=>i.id)).size!==items.length)throw new Error('Mặt hàng bị trùng. Gộp số lượng vào một dòng.');
        return items;
      };
    }
    const saleItems=itemEditor('sale-form'), stockItems=itemEditor('stock-form',true);
    $('staff-bookings-filter').elements.day.value=today();
    const showBookings = async day => load('staff-bookings',async node=>{
      const bookings=list(await API.request('/staff/bookings?'+new URLSearchParams({day})));
      node.innerHTML=table(['Mã','Sân','Khách','Khung giờ','Trạng thái',''],bookings.map(b=>[E(b.id),E(b.courtName),E(b.customerName),App.time(b.start)+'–'+App.time(b.end),state(b.status),b.status==='booked'?'<button class="text-button" data-checkin="'+E(b.id)+'">Nhận sân</button>':'']));
    });
    bind('staff-bookings-filter',data=>showBookings(data.day)); showBookings(today());
    $('staff-bookings').onclick=event=>{const b=event.target.closest('[data-checkin]'); if(b)action(b,async()=>{await API.post('/staff/bookings/'+encodeURIComponent(b.dataset.checkin)+'/check-in',{requestId:key()});await showBookings($('staff-bookings-filter').elements.day.value);});};
    const walkin=$('walkin-form'); walkin.elements.day.value=today();
    for(const name of ['day','startTime','endTime']) walkin.elements[name].onchange=()=>{$('walkin-court').innerHTML='<option value="">Kiểm tra lại sân trống</option>';};
    $('walkin-search').onclick=event=>action(event.currentTarget,async()=>{
      const data=values(walkin); if(!data.day||!data.startTime||!data.endTime||data.endTime<=data.startTime)throw new Error('Chọn ngày và khung giờ hợp lệ.');
      const courts=list(await API.request('/staff/courts/availability?'+new URLSearchParams({day:data.day,startTime:data.startTime,endTime:data.endTime})));
      $('walkin-court').innerHTML='<option value="">Chọn sân</option>'+courts.filter(c=>c.status==='available').map(c=>'<option value="'+E(c.id)+'">'+E(c.name)+'</option>').join('');
    });
    bind('walkin-form',async(data,form,result)=>{const booking=await API.post('/staff/bookings',{...data,requestId:form.dataset.requestId});result.textContent='Đã tạo lịch '+booking.id+' · '+stateText(booking.status);if(['holding','pending_payment'].includes(booking.status))renderStaffPayment(result,booking,'/staff/bookings/'+encodeURIComponent(booking.id)+'/payment-check');await showBookings(data.day);});
    let settlementQuote=null;
    bind('settlement-find',async(data)=>load('settlement-detail',async node=>{const receipt=await API.request('/staff/bookings/'+encodeURIComponent(data.bookingId)+'/details');node.innerHTML=receiptHTML(receipt);$('staff-service-form').elements.bookingId.value=data.bookingId;$('settlement-form').elements.bookingId.value=data.bookingId;settlementQuote=null;$('settlement-preview').textContent='';}));
    bind('staff-service-form',async(data,form,result)=>{await API.post('/staff/bookings/'+encodeURIComponent(data.bookingId)+'/services',{serviceId:data.serviceId,quantity:Number(data.quantity),requestId:form.dataset.requestId});settlementQuote=null;result.textContent='Đã thêm dịch vụ. Cần tính lại số tiền quyết toán.';await fillProducts();});
    $('settlement-form').elements.bookingId.oninput=()=>{settlementQuote=null;$('settlement-preview').textContent='';};
    $('settlement-quote').onclick=event=>action(event.currentTarget,async()=>{
      const id=$('settlement-form').elements.bookingId.value.trim(); if(!id)throw new Error('Nhập mã đặt sân.');
      settlementQuote=await API.post('/staff/bookings/'+encodeURIComponent(id)+'/settlement-quote');
      settlementQuote.bookingId=id;
      $('settlement-preview').textContent='Tổng phát sinh: '+M(settlementQuote.total)+' · Đã thanh toán: '+M(settlementQuote.paidAmount)+' · Cần thu: '+M(settlementQuote.balance);
    });
    bind('settlement-form',async(data,form,result)=>{
      if(!settlementQuote||settlementQuote.bookingId!==data.bookingId)throw new Error('Tính tiền trước khi thu để kiểm tra số tiền mới nhất.');
      const receipt=await API.post('/staff/bookings/'+encodeURIComponent(data.bookingId)+'/settle',{quoteId:settlementQuote.id,paymentMethod:data.paymentMethod,requestId:form.dataset.requestId});
      result.textContent=receipt.status==='pending_payment'?'Đang chờ đối soát chuyển khoản.':'Đã quyết toán.';
      $('settlement-detail').innerHTML=receiptHTML(receipt);
      if(receipt.status==='pending_payment')renderStaffPayment($('settlement-detail'),receipt.payment,'/staff/payments/'+encodeURIComponent(receipt.payment?.id || '')+'/payment-check');
      const button=document.createElement('button');button.type='button';button.className='text-button';button.textContent='In biên nhận';button.onclick=()=>print(receiptHTML(receipt),'Biên nhận');$('settlement-detail').append(button);settlementQuote=null;
    });
    bind('return-form',async(data,form,result)=>{await API.post('/staff/rentals/'+encodeURIComponent(data.rentalId)+'/returns',{quantity:Number(data.quantity),condition:data.condition,note:data.note,requestId:form.dataset.requestId});result.textContent='Đã ghi nhận trả dụng cụ.';await fillProducts();staffRefresh();});
    bind('sale-form',async(data,form,result)=>{const receipt=await API.post('/staff/sales',{customerName:data.customerName,items:saleItems(),paymentMethod:data.paymentMethod,requestId:form.dataset.requestId});result.textContent='Đã tạo hóa đơn '+receipt.id+'.';$('sale-detail').innerHTML=receiptHTML(receipt);if(receipt.status==='pending_payment')renderStaffPayment($('sale-detail'),receipt.payment,'/staff/payments/'+encodeURIComponent(receipt.payment?.id || '')+'/payment-check');const button=document.createElement('button');button.className='text-button';button.textContent='In hóa đơn';button.onclick=()=>print(receiptHTML(receipt),'Hóa đơn bán hàng');$('sale-detail').append(button);await fillProducts();});
    bind('stock-form',async(data,form,result)=>{const receipt=await API.post('/staff/stock-receipts',{supplier:data.supplier,reference:data.reference,items:stockItems(),requestId:form.dataset.requestId});result.textContent='Đã lưu phiếu nhập '+receipt.id+'.';await fillProducts();staffRefresh();});
    let reportHTML='';
    bind('revenue-form',async(data)=>{
      if(data.to<data.from)throw new Error('Ngày kết thúc phải từ ngày bắt đầu trở đi.');
      await load('revenue-report',async node=>{const report=await API.request('/staff/revenue?'+new URLSearchParams(data));reportHTML='<p>Kỳ báo cáo: '+E(data.from)+' đến '+E(data.to)+'</p>'+table(['Khoản thu','Số tiền'],[['Cọc thực nhận',M(report.deposits)],['Phần tiền sân còn lại',M(report.courtBalance)],['Dịch vụ thực thu',M(report.services)],['Bán dụng cụ',M(report.sales)],['Hội viên',M(report.memberships)],['Hoàn tiền',M(-report.refunds)],['Tổng thực thu',M(report.total)]])+table(['Ngày','Thực thu'],list(report.daily).map(r=>[E(r.day),M(r.total)]));node.innerHTML=reportHTML;$('print-report').disabled=false;});
    });
    $('revenue-form').elements.from.value=today();$('revenue-form').elements.to.value=today();
    $('print-report').onclick=()=>print(reportHTML,'Báo cáo doanh thu');
    bind('reply-form',async(data,form,result)=>{await API.post('/staff/complaints/'+encodeURIComponent(data.id)+'/reply',{reply:data.reply,status:data.status});result.textContent='Đã lưu phản hồi.';staffRefresh();});
  }
  function renderStaffPayment(node,transaction,path) {
    if (!transaction) throw new Error('Máy chủ chưa cung cấp yêu cầu thanh toán cho khoản còn phải thu.');
    const qr=document.createElement('div');qr.className='transaction-qr';node.append(qr);Payment.render(qr,transaction);
    const detail=document.createElement('p');detail.textContent=M(transaction.total)+' · '+transaction.transferContent;node.append(detail);
    const button=document.createElement('button');button.type='button';button.className='primary';button.textContent='Kiểm tra chuyển khoản';node.append(button);
    button.onclick=()=>action(button,async()=>{const response=await API.post(path);if(['paid','completed'].includes(response.status)){detail.textContent='Đã nhận thanh toán.';button.hidden=true;}else App.notify('Chưa có giao dịch khớp. Vui lòng kiểm tra lại sau.');});
  }
})();
