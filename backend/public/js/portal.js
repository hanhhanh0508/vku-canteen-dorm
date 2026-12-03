// backend/public/js/portal.js
const API_BASE = 'http://localhost:5000/api';

// Bản đồ điều hướng theo từng role
const ROLE_ROUTES = {
  student: '/student.html',
  canteen: '/canteen.html',
  admin: '/admin-shipper.html',
  shipper: '/admin-shipper.html'
};

// Lưu phiên đăng nhập (đồng bộ cả key phổ biến để khớp student.js / canteen.js)
function saveSession(token, user) {
  localStorage.setItem('token', token);
  localStorage.setItem('vku_token', token);
  localStorage.setItem('user', JSON.stringify(user));
  localStorage.setItem('vku_user', JSON.stringify(user));
}

function getSession() {
  const token = localStorage.getItem('token') || localStorage.getItem('vku_token');
  const rawUser = localStorage.getItem('user') || localStorage.getItem('vku_user');
  let user = null;
  try {
    user = rawUser ? JSON.parse(rawUser) : null;
  } catch (e) {
    user = null;
  }
  return { token, user };
}

function logoutPortal() {
  localStorage.removeItem('token');
  localStorage.removeItem('vku_token');
  localStorage.removeItem('user');
  localStorage.removeItem('vku_user');
  window.location.href = '/index.html';
}

function redirectByRole(role) {
  const target = ROLE_ROUTES[role] || '/student.html';
  window.location.href = target;
}

// Tự động gắn thanh điều hướng liên thông ở đầu mọi trang con
function mountTopPortalBar() {
  const path = window.location.pathname;
  if (path === '/' || path.endsWith('/index.html')) return;

  const { user } = getSession();
  const bar = document.createElement('div');
  bar.style.cssText =
    'background:#0f172a;color:#f8fafc;padding:8px 16px;display:flex;justify-content:space-between;align-items:center;font-family:system-ui,sans-serif;font-size:13px;position:sticky;top:0;z-index:9999;border-bottom:1px solid #334155;';

  const userInfo = user
    ? `<span>Xin chào, <b>${user.name || user.email}</b> (<span style="color:#38bdf8;text-transform:uppercase;">${user.role}</span>)</span>`
    : `<span style="color:#fbbf24;">Chưa đăng nhập phiên chung</span>`;

  bar.innerHTML = `
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
      <a href="/index.html" style="color:#fff;text-decoration:none;font-weight:700;">🏠 Cổng VKU Canteen</a>
      <span style="color:#475569;">|</span>
      <a href="/student.html" style="color:${path.includes('student') ? '#38bdf8' : '#cbd5e1'};text-decoration:none;">Sinh viên</a>
      <a href="/canteen.html" style="color:${path.includes('canteen') ? '#38bdf8' : '#cbd5e1'};text-decoration:none;">Căn-tin</a>
      <a href="/admin-shipper.html" style="color:${path.includes('admin-shipper') ? '#38bdf8' : '#cbd5e1'};text-decoration:none;">Admin & Shipper</a>
    </div>
    <div style="display:flex;gap:12px;align-items:center;">
      ${userInfo}
      <button id="portalLogoutBtn" style="background:#ef4444;color:#fff;border:none;padding:4px 10px;border-radius:4px;cursor:pointer;font-size:12px;">Đăng xuất</button>
    </div>
  `;

  document.body.prepend(bar);
  document.getElementById('portalLogoutBtn').addEventListener('click', logoutPortal);
}

document.addEventListener('DOMContentLoaded', mountTopPortalBar);