const App = {
  money(value) { return Number(value).toLocaleString("vi-VN") + " ₫"; },
  escape(value) { return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); },
  date(value) { return new Intl.DateTimeFormat("vi-VN",{day:"2-digit",month:"2-digit",year:"numeric"}).format(new Date(value)); },
  time(value) { return new Intl.DateTimeFormat("vi-VN",{hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(value)); },
  notify(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.toggle("visible", Boolean(String(message).trim()));
    clearTimeout(this.toastTimer);
    this.toastTimer=setTimeout(()=>{toast.textContent="";toast.classList.remove("visible");},4500);
  }
};
(async function initLayout(){
  const saved=localStorage.getItem("badminton.theme");
  document.documentElement.dataset.theme=saved|| (matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");
  let markup;
  try{
    const response=await fetch("navbar.html");
    if(!response.ok)throw new Error("Không tải được thanh điều hướng.");
    markup=await response.text();
  }catch{
    markup='<header class="site-header"><div class="nav-inner"><a class="brand" href="booking.html">Sân Nhà</a><nav><a href="booking.html" class="active">Đặt sân</a></nav><button id="theme-button" class="theme-button">Đổi giao diện</button></div></header>';
  }
  document.getElementById("navbar").innerHTML=markup;
  const page=location.pathname.split("/").pop().replace(".html","") || "index";
  document.querySelectorAll("[data-page]").forEach(link=>{if(link.dataset.page===page){link.classList.add("active");link.setAttribute("aria-current","page")}});
  const themeButton=document.getElementById("theme-button");
  function updateThemeButton(){const dark=document.documentElement.dataset.theme==="dark";themeButton.textContent=dark?"Sáng":"Tối";themeButton.setAttribute("aria-label",dark?"Chuyển giao diện sáng":"Chuyển giao diện tối")}
  updateThemeButton();
  themeButton.addEventListener("click",()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==="dark"?"light":"dark";localStorage.setItem("badminton.theme",document.documentElement.dataset.theme);updateThemeButton()});
  const menuButton=document.getElementById("menu-button");
  menuButton?.addEventListener("click",()=>{const open=document.getElementById("nav-links").classList.toggle("open");menuButton.setAttribute("aria-expanded",String(open))});

  if (typeof API !== 'undefined') {
    API.request('/auth/me').then(user => {
      if (!user) return;
      const link = document.querySelector('.account-link');
      if (link) {link.textContent = user.fullName; link.href = 'account.html'; link.title = 'Quản lý tài khoản';}
      if (!['staff','admin'].includes(user.role)) document.querySelector('[data-page="staff"]')?.setAttribute('hidden','');
    }).catch(() => {});
  }
})();
