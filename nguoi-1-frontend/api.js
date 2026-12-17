/* Ghi đè qua window.COURT_CONFIG trước khi tải file nếu API ở máy chủ khác. */
const APP_CONFIG = Object.freeze({apiBaseUrl: '/api', ...globalThis.COURT_CONFIG});
const CourtRules = {
  deposit(minutes) {
    if (!Number.isInteger(minutes) || minutes <= 0) throw new Error("Thời lượng không hợp lệ.");
    const extra = Math.max(0, minutes - 120);
    return 50000 + 50000 * (Math.floor(extra / 60) + (extra % 60 > 30 ? 1 : 0));
  },
  overlap(a, b) { return a.start < b.end && b.start < a.end; },
  parseSlot(day, startTime, endTime, now = Date.now()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) throw new Error("Hãy chọn đủ ngày, giờ vào và giờ trả sân.");
    const start = new Date(day + "T" + startTime + ":00").getTime();
    const end = new Date(day + "T" + endTime + ":00").getTime();
    const actual = new Date(start);
    const actualDay = actual.getFullYear()+"-"+String(actual.getMonth()+1).padStart(2,"0")+"-"+String(actual.getDate()).padStart(2,"0");
    if (actualDay !== day || actual.getMinutes() !== Number(startTime.slice(3))) throw new Error("Ngày hoặc giờ không tồn tại.");
    if (!Number.isFinite(start) || !Number.isFinite(end) || new Date(start).getHours() !== Number(startTime.slice(0, 2))) throw new Error("Ngày hoặc giờ chưa hợp lệ.");
    if (end <= start) throw new Error("Giờ trả sân phải sau giờ vào sân trong cùng ngày.");
    if (start <= now) throw new Error("Giờ vào sân phải nằm trong tương lai.");
    for (const time of [startTime, endTime]) {
      if (Number(time.slice(0, 2)) > 23 || Number(time.slice(3)) > 59) throw new Error("Giờ chưa hợp lệ.");
    }
    return { start, end, minutes: (end - start) / 60000 };
  }
};


const API = (() => {
  async function request(path, {method = 'GET', body, signal} = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const csrf = typeof document !== 'undefined' ? document.cookie.split('; ').find(x => x.startsWith('XSRF-TOKEN='))?.slice(11) : null;
      const headers = {Accept: 'application/json'};
      const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
      if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
      if (csrf && method !== 'GET') headers['X-XSRF-TOKEN'] = decodeURIComponent(csrf);
      const response = await fetch(APP_CONFIG.apiBaseUrl + path, {
        method, credentials: 'include', headers,
        body: body === undefined ? undefined : multipart ? body : JSON.stringify(body), signal: signal || controller.signal
      });
      if (response.status === 204) return null;
      const type = response.headers.get('content-type') || '';
      const data = type.includes('application/json') ? await response.json() : null;
      if (!response.ok) {
        const error = new Error(data?.message || (response.status === 401 ? 'Bạn cần đăng nhập để tiếp tục.' : response.status === 403 ? 'Tài khoản không có quyền thực hiện thao tác này.' : 'Chưa kết nối được dịch vụ. Vui lòng thử lại sau.'));
        error.status = response.status; throw error;
      }
      if (!type.includes('application/json')) throw new Error('Máy chủ chưa trả về dữ liệu JSON hợp lệ.');
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Máy chủ phản hồi quá lâu. Vui lòng thử lại.');
      if (error instanceof TypeError) throw new Error('Không kết nối được máy chủ. Kiểm tra kết nối và thử lại.');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  const post = (path, body = {}) => request(path, {method: 'POST', body});
  return {
    request, post,
    slots: input => request('/courts/availability?' + new URLSearchParams({day: input.day, startTime: input.startTime, endTime: input.endTime, join: input.join})),
    services: () => request('/services'),
    quote: input => post('/bookings/quote', input),
    hold: input => post('/bookings/holds', input),
    booking: id => request('/bookings/' + encodeURIComponent(id)),
    mine: () => request('/bookings/mine'),
    checkPayment: id => post('/bookings/' + encodeURIComponent(id) + '/payment-check'),
    cancelHold: id => request('/bookings/holds/' + encodeURIComponent(id), {method: 'DELETE'})
  };
})();
if (typeof module !== 'undefined') module.exports = {CourtRules, API};
