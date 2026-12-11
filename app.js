const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');
const themeToggleBtn = document.getElementById('themeToggleBtn');

// Chuyển đổi qua lại giữa các tab rỗng
tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const targetTab = btn.dataset.tab;

    tabButtons.forEach((b) => {
      const isActive = b === btn;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-selected', isActive);
    });

    tabPanels.forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${targetTab}`);
    });
  });
});

// Chuyển đổi Dark / Light mode cơ bản cho khung giao diện
themeToggleBtn.addEventListener('click', () => {
  document.body.classList.toggle('dark-theme');
});