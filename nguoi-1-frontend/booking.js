(function(){
  const $=id=>document.getElementById(id);
  let selected=null,items=[],quantities={},slot=null,current=null,generation=0,polling=false,paymentEpoch=0,holdRequest=null;
  const stateNames={holding:"Đang giữ chỗ",booked:"Đã đặt",expired:"Hết hạn",cancelled:"Đã hủy"};
  const E=App.escape;
  const date=new Date();
  if(date.getHours()>=18)date.setDate(date.getDate()+1);
  function dayInput(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")}
  $("play-date").value=dayInput(date);$("play-date").min=dayInput(new Date());
  function input(){
    return {day:$("play-date").value,startTime:$("start-time").value,endTime:$("end-time").value,join:$("join-mode").checked,courtId:selected?.id,allowJoin:$("allow-join").checked,services:Object.entries(quantities).filter(([,q])=>q>0).map(([id,quantity])=>({id,quantity}))};
  }
  function resetSelection(){
    selected=null;$("selection-empty").hidden=false;$("selection-detail").hidden=true;
    document.querySelectorAll(".court").forEach(n=>n.classList.remove("selected"));
  }
  function renderCourts(courts){
    const names={available:"Còn trống",booked:"Đã có người đặt",holding:"Đang giữ chỗ",can_join:"Cho phép ghép sân",disabled:"Không ghép được"};
    $("court-grid").innerHTML=courts.map(c=>{
      const disabled=!["available","can_join"].includes(c.status);
      const detail=c.status==="booked"?"Trả sân lúc "+App.time(c.end):c.status==="holding"?"Giữ đến "+App.time(c.expiresAt):c.status==="can_join"?"Còn "+c.freePlaces+" chỗ ghép":c.floor+" · "+App.money(c.hourlyRate)+"/giờ";
      return '<button type="button" class="court '+(c.status==="can_join"?"available":c.status)+(selected?.id===c.id?" selected":"")+'" data-court="'+E(c.id)+'" '+(disabled?"disabled":"")+' aria-pressed="'+(selected?.id===c.id)+'"><span class="status">'+names[c.status]+'</span><span class="court-lines" aria-hidden="true"></span><strong>'+E(c.name)+'</strong><span class="small">'+E(detail)+'</span></button>';
    }).join("");
    const count=courts.filter(c=>["available","can_join"].includes(c.status)).length;
    $("result-count").textContent=count+" / "+courts.length+" sân";
  }
  function renderServices(){
    $("services").innerHTML=items.map(s=>'<div class="service"><div class="grow"><strong>'+E(s.name)+'</strong><p>'+App.money(s.price)+' · Còn '+s.stock+'</p></div><div class="quantity"><button type="button" data-quantity="-1" data-item="'+E(s.id)+'" aria-label="Giảm '+E(s.name)+'" '+(!quantities[s.id]?"disabled":"")+'>−</button><output aria-label="Số lượng '+E(s.name)+'">'+(quantities[s.id]||0)+'</output><button type="button" data-quantity="1" data-item="'+E(s.id)+'" aria-label="Tăng '+E(s.name)+'" '+((quantities[s.id]||0)>=s.stock?"disabled":"")+'>+</button></div></div>').join("");
  }
  async function search(keep=false){
    const id=++generation,params=input();
    $("search-error").textContent="";
    try{
      slot=CourtRules.parseSlot(params.day,params.startTime,params.endTime);
      const [courts,services]=await Promise.all([API.slots(params),API.services()]);
      if(id!==generation)return;
      items=services;
      for(const s of items)if((quantities[s.id]||0)>s.stock)quantities[s.id]=s.stock;
      if(!keep)resetSelection();
      if(selected){
        const fresh=courts.find(c=>c.id===selected.id&&["available","can_join"].includes(c.status));
        if(!fresh){resetSelection();App.notify("Trạng thái sân thay đổi. Hãy chọn lại sân.")}
        else selected=fresh;
      }
      renderCourts(courts);renderServices();
      $("result-label").textContent=App.date(slot.start)+" · "+App.time(slot.start)+"–"+App.time(slot.end)+(params.join?" · Chế độ ghép sân":"");
      await updateSummary();
      await refreshMine().catch(error => { $("my-bookings").textContent = error.message; });
    }catch(error){
      if(id!==generation)return;
      resetSelection();$("search-error").textContent=error.message;$("court-grid").innerHTML="";$("result-label").textContent="Chưa tải được lịch sân.";$("services").textContent="Dịch vụ sẽ hiển thị khi kết nối được máy chủ.";$("result-count").textContent="";
    }
  }
  async function updateSummary(){
    if(!selected)return;
    const id=generation,courtId=selected.id;
    $("hold-button").disabled=true;
    try{
      const quote=await API.quote(input());
      if(id!==generation||selected?.id!==courtId)return;
      $("selection-empty").hidden=true;$("selection-detail").hidden=false;
      $("chosen-court").textContent=selected.name+($("join-mode").checked?" · Ghép sân":"");
      $("booking-detail").innerHTML="<dt>Ngày chơi</dt><dd>"+App.date(quote.start)+"</dd><dt>Khung giờ</dt><dd>"+App.time(quote.start)+"–"+App.time(quote.end)+"</dd><dt>Thời lượng</dt><dd>"+Math.floor(quote.minutes/60)+" giờ "+quote.minutes%60+" phút</dd>";
      $("rental-fee").textContent=App.money(quote.rentalFee);
      $("deposit-fee").textContent=App.money(quote.deposit);
      $("services-fee").textContent=App.money(quote.serviceFee);
      $("total-fee").textContent=App.money(quote.total);
      $("allow-join-wrap").hidden=$("join-mode").checked;
      $("hold-button").disabled=false;
    }catch(error){App.notify(error.message)}
  }
  async function refreshMine(){
    const mine=await API.mine();
    $("my-bookings").innerHTML=mine.length?'<div class="table-wrap"><table><thead><tr><th>Mã lịch</th><th>Sân</th><th>Ngày</th><th>Giờ chơi</th><th>Tiền cọc & dịch vụ</th><th>Trạng thái</th><th></th></tr></thead><tbody>'+mine.map(b=>'<tr><td>'+E(b.id)+'</td><td>'+E(b.courtName)+'</td><td>'+App.date(b.start)+'</td><td>'+App.time(b.start)+'–'+App.time(b.end)+'</td><td>'+App.money(b.total)+'</td><td><span class="badge '+b.status+'">'+stateNames[b.status]+'</span></td><td>'+(b.status==="holding"?'<button type="button" class="text-button" data-payment="'+E(b.id)+'">Mở QR</button>':"")+'</td></tr>').join("")+"</tbody></table></div>":'<p class="empty">Bạn chưa có lịch đặt sân.</p>';
  }
  function drawQR(booking){
    const box=$("qr");box.innerHTML="";
    let payload;
    try { payload = Payment.payload(booking); }
    catch (error) { box.textContent = error.message; $("qr-note").textContent = "Vui lòng liên hệ quầy để được hỗ trợ."; return; }
    $("qr-note").textContent = "Kiểm tra người nhận, số tiền và nội dung trên ứng dụng ngân hàng trước khi chuyển.";
    if(typeof QRCode==="undefined"){box.textContent="Không tải được thư viện QR.";return}
    new QRCode(box,{text:payload,width:180,height:180,correctLevel:QRCode.CorrectLevel.M});
  }
  async function openPayment(booking){
    current=booking;paymentEpoch++;$("payment-error").textContent="";
    $("payment-code").textContent=booking.id;$("transfer-content").textContent=booking.transferContent||"Xem nội dung trên ứng dụng ngân hàng";$("payment-amount").textContent=App.money(booking.total);
    $("payment-detail").innerHTML="<dt>Sân</dt><dd>"+E(booking.courtName)+"</dd><dt>Ngày</dt><dd>"+App.date(booking.start)+"</dd><dt>Khung giờ</dt><dd>"+App.time(booking.start)+"–"+App.time(booking.end)+"</dd><dt>Cọc sân</dt><dd>"+App.money(booking.deposit)+"</dd><dt>Dịch vụ</dt><dd>"+App.money(booking.serviceFee)+"</dd>";
    drawQR(booking);renderPaymentStatus();
    if(!$("payment-dialog").open)$("payment-dialog").showModal();
  }
  function renderPaymentStatus(){
    if(!current)return;
    const active=current.status==="holding"&&new Date(current.expiresAt).getTime()>Date.now();
    $("payment-status").textContent=current.status==="booked"?"Đã ghi nhận đặt sân thành công.":active?"Sân đang được giữ cho bạn. Hoàn tất đặt cọc trước khi hết giờ.":"Giữ chỗ đã hết hiệu lực. Chọn lại sân nếu bạn vẫn muốn chơi.";
    $("check-payment").disabled=!active;$("cancel-hold").hidden=!active;
    const seconds=Math.max(0,Math.ceil((new Date(current.expiresAt).getTime()-Date.now())/1000));
    $("countdown").textContent=active?String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0"):stateNames[current.status]||"Hết hạn";
    $("qr").style.opacity=active?"1":".35";
  }
  $("search-form").addEventListener("submit",e=>{e.preventDefault();search()});
  ["play-date","start-time","end-time","join-mode"].forEach(id=>$(id).addEventListener("change",()=>{generation++;resetSelection();search()}));
  $("court-grid").addEventListener("click",async e=>{
    const node=e.target.closest("[data-court]");if(!node)return;
    try{
      const courts=await API.slots(input());selected=courts.find(c=>c.id===node.dataset.court&&["available","can_join"].includes(c.status));
      if(!selected){await search();throw new Error("Sân đã được người khác giữ. Vui lòng chọn lại.")}
      generation++;renderCourts(courts);await updateSummary();
    }catch(error){App.notify(error.message)}
  });
  $("services").addEventListener("click",e=>{
    const node=e.target.closest("[data-quantity]");if(!node)return;
    const item=items.find(s=>s.id===node.dataset.item);
    quantities[item.id]=Math.max(0,Math.min(item.stock,(quantities[item.id]||0)+Number(node.dataset.quantity)));
    generation++;renderServices();updateSummary();
  });
  $("hold-button").addEventListener("click",async()=>{
    if(!selected)return;
    $("hold-button").disabled=true;
    try{
      const params=input(); const signature=JSON.stringify(params);
      if(!holdRequest||holdRequest.signature!==signature)holdRequest={signature,id:crypto.randomUUID()};
      const booking=await API.hold({...params,requestId:holdRequest.id});holdRequest=null;
      quantities={};resetSelection();await openPayment(booking);await search();
    }catch(error){App.notify(error.message);await search(true)}
    finally{$("hold-button").disabled=!selected}
  });
  $("check-payment").addEventListener("click",async()=>{
    if(!current)return;
    $("check-payment").disabled=true;
    try{current=await API.checkPayment(current.id);renderPaymentStatus();App.notify(current.status === "booked" ? "Đã nhận thanh toán. Đặt sân thành công." : "Đang chờ đối soát giao dịch. Bạn có thể kiểm tra lại.");await search(true)}
    catch(error){$("payment-error").textContent=error.message;renderPaymentStatus()}
  });
  $("cancel-hold").addEventListener("click",async()=>{
    if(!current)return;
    $("cancel-hold").disabled=true;
    try{current=await API.cancelHold(current.id);renderPaymentStatus();await search(true);App.notify("Đã giải phóng sân và dịch vụ giữ trước.")}
    catch(error){$("payment-error").textContent=error.message}
    finally{$("cancel-hold").disabled=false}
  });
  $("close-payment").addEventListener("click",()=>{$("payment-dialog").close();paymentEpoch++});
  $("my-bookings").addEventListener("click",async e=>{
    const node=e.target.closest("[data-payment]");if(!node)return;
    try{await openPayment(await API.booking(node.dataset.payment))}catch(error){App.notify(error.message)}
  });
  $("refresh-button").addEventListener("click",()=>search(true));
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)search(true)});
  setInterval(()=>{
    if(current&&$("payment-dialog").open){renderPaymentStatus();if(current.status==="holding"&&new Date(current.expiresAt).getTime()<=Date.now()){current.status="expired";renderPaymentStatus();search(true)}}
  },1000);
  setInterval(async()=>{
    if(document.hidden||polling)return;polling=true;
    try{
      if(current&&$("payment-dialog").open){const epoch=paymentEpoch;const fresh=await API.booking(current.id);if(epoch===paymentEpoch){current=fresh;renderPaymentStatus()}}
      await search(true);
    }catch(error){App.notify(error.message)}
    finally{polling=false}
  },5000);
  $("join-mode").checked=new URLSearchParams(location.search).get("join")==="true";
  refreshMine().catch(error=>{$("my-bookings").textContent=error.message;});
  search();
})();
