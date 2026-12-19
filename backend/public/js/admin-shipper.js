const { API_BASE_URL, STORAGE_KEYS, ROLES, PAGES, ORDER_STATUS, SOCKET_EVENTS } = APP_CONSTANTS;
const API_SHIPPER = `${API_BASE_URL}/shipper`;
const API_STATUS = `${API_BASE_URL}/status`;

const token =
  sessionStorage.getItem(STORAGE_KEYS.TOKEN) ||
  localStorage.getItem(STORAGE_KEYS.TOKEN);
const rawUser =
  sessionStorage.getItem(STORAGE_KEYS.USER) ||
  localStorage.getItem(STORAGE_KEYS.USER) ||
  '{}';
const user = JSON.parse(rawUser);

let cachedUsers = [];
let currentUserStatusFilter = 'all';

// 1. Check Auth & Role Access
if (!token || ![ROLES.ADMIN, ROLES.SHIPPER].includes(user.role)) {
  alert('Access denied! Please log in as Admin or Shipper.');
  window.location.href = PAGES.LOGIN;
  throw new Error('Unauthorized'); // stop the rest of the script
}

// Snapshot session into sessionStorage so this tab stays isolated during multi-tab demo
if (!sessionStorage.getItem(STORAGE_KEYS.TOKEN)) {
  sessionStorage.setItem(STORAGE_KEYS.TOKEN, token);
  sessionStorage.setItem(STORAGE_KEYS.USER, rawUser);
}

// ==================== HELPERS ====================
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function stateBox(emoji, text, colspan) {
  return `<tr><td colspan="${colspan}"><div class="state-box"><span class="emoji">${emoji}</span>${text}</div></td></tr>`;
}

function showToast(msg, type = 'success', duration = 4000) {
  const box = document.getElementById('toastBox');
  const el = document.createElement('div');
  el.className = `toast-item ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

// Keep old name so existing calls still work
function showAlert(msg) {
  showToast(msg, 'info', 6000);
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.headers || {}) }
  });
  return res.json();
}

// ==================== HEADER ====================
const displayName = user.name || 'User';
setText('userInfo', `${displayName} · ${user.role}`);
setText('userAvatar', displayName.trim().charAt(0).toUpperCase() || 'U');

// Toggle Tabs by Role
if (user.role === ROLES.SHIPPER) {
  document.getElementById('navAdminTab').classList.add('d-none');
  document.getElementById('tabAdmin').classList.remove('show', 'active');
  loadShipperOrders();
} else if (user.role === ROLES.ADMIN) {
  document.getElementById('navShipperTab').classList.add('d-none');
  document.getElementById('tabShipper').classList.remove('show', 'active');
  document.getElementById('tabAdmin').classList.add('show', 'active');
  loadSystemHealth();
  loadAdminOrderOverview();
  loadUsers();
}

// 2. Socket.io Real-time Notifications
const socket = io({ auth: { token } });

socket.on('connect', () => {
  if ([ROLES.SHIPPER, ROLES.ADMIN].includes(user.role)) {
    socket.emit('join_shipper_room');
  }
});

socket.on(SOCKET_EVENTS.ORDER_READY, () => {
  if (user.role === ROLES.SHIPPER) {
    showAlert('🔔 A new order is ready for delivery!');
    loadShipperOrders();
  } else if (user.role === ROLES.ADMIN) {
    loadAdminOrderOverview();
  }
});

socket.on(SOCKET_EVENTS.ORDER_STATUS_UPDATED, (data) => {
  if (user.role === ROLES.SHIPPER && data && data.status !== ORDER_STATUS.READY) {
    loadShipperOrders();
  } else if (user.role === ROLES.ADMIN) {
    loadAdminOrderOverview();
  }
});

// Map DB Vietnamese status strings to English UI labels
function formatOrderStatus(status) {
  const map = {
    [ORDER_STATUS.PENDING]: 'Pending',
    [ORDER_STATUS.PREPARING]: 'Preparing',
    [ORDER_STATUS.READY]: 'Ready for pickup',
    [ORDER_STATUS.DELIVERING]: 'Delivering',
    [ORDER_STATUS.COMPLETED]: 'Completed',
    [ORDER_STATUS.CANCELLED]: 'Cancelled'
  };
  return map[status] || status;
}

function orderPillClass(status) {
  const map = {
    [ORDER_STATUS.PENDING]: 'pill-pending',
    [ORDER_STATUS.PREPARING]: 'pill-ready',
    [ORDER_STATUS.READY]: 'pill-ready',
    [ORDER_STATUS.DELIVERING]: 'pill-delivering',
    [ORDER_STATUS.COMPLETED]: 'pill-done',
    [ORDER_STATUS.CANCELLED]: 'pill-cancelled'
  };
  return map[status] || 'pill-default';
}

function formatUserStatus(status) {
  if (status === 'pending') return { label: 'Pending', pillClass: 'pill-pending' };
  if (status === 'locked') return { label: 'Locked', pillClass: 'pill-locked' };
  return { label: 'Active', pillClass: 'pill-active' };
}

// ==================== SHIPPER LOGIC ====================
async function loadShipperOrders() {
  const tbody = document.getElementById('shipperOrdersBody');
  const btn = document.getElementById('btnRefreshOrders');
  if (btn) btn.disabled = true;

  try {
    const result = await request(`${API_SHIPPER}/orders`);

    if (!result.success || !result.data.length) {
      setText('statReady', 0);
      setText('statDelivering', 0);
      tbody.innerHTML = stateBox('📭', 'No orders available for delivery right now.', 7);
      return;
    }

    const orders = result.data;
    setText('statReady', orders.filter(o => o.status === ORDER_STATUS.READY).length);
    setText('statDelivering', orders.filter(o => o.status === ORDER_STATUS.DELIVERING).length);

    tbody.innerHTML = orders.map(order => {
      const id = escapeHtml(order._id);
      const isReady = order.status === ORDER_STATUS.READY;
      return `
        <tr>
          <td data-label="Order ID"><span class="order-id">#${id.slice(-6)}</span></td>
          <td data-label="Canteen">${escapeHtml(order.canteen?.name || 'VKU Canteen')}</td>
          <td data-label="Student & phone">
            <div class="fw-semibold">${escapeHtml(order.student?.name || 'Student')}</div>
            <small class="text-muted">${escapeHtml(order.phone)}</small>
          </td>
          <td data-label="Dorm address">
            <span class="dorm-chip">${escapeHtml(order.dormBlock)}</span>
            <span class="ms-1">Room ${escapeHtml(order.roomNumber)}</span>
          </td>
          <td data-label="Total" class="price">${Number(order.totalAmount || 0).toLocaleString()}đ</td>
          <td data-label="Status">
            <span class="pill ${orderPillClass(order.status)}">${escapeHtml(formatOrderStatus(order.status))}</span>
          </td>
          <td class="text-md-end">
            ${isReady
              ? `<button class="btn btn-sm btn-brand" onclick="acceptOrder('${id}', this)">Accept order</button>`
              : `<button class="btn btn-sm btn-success" onclick="completeOrder('${id}', this)">Complete delivery</button>`
            }
          </td>
        </tr>`;
    }).join('');
  } catch (err) {
    console.error(err);
    tbody.innerHTML = stateBox('⚠️', 'Could not load orders. Check your connection and refresh.', 7);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function orderAction(orderId, action, successMsg, btn) {
  if (btn) btn.disabled = true;
  try {
    const data = await request(`${API_SHIPPER}/orders/${orderId}/${action}`, { method: 'PATCH' });
    showToast(data.success ? successMsg : (data.message || 'Something went wrong'), data.success ? 'success' : 'error');
  } catch (err) {
    console.error(err);
    showToast('Network error. Please try again.', 'error');
  }
  loadShipperOrders();
}

function acceptOrder(orderId, btn) {
  return orderAction(orderId, 'accept', 'Order accepted!', btn);
}

function completeOrder(orderId, btn) {
  return orderAction(orderId, 'complete', 'Delivery completed!', btn);
}

// ==================== ADMIN CLOUD HEALTH & ORDER OVERVIEW ====================
function setHealthDot(id, state) {
  const dot = document.getElementById(id);
  if (!dot) return;
  dot.className = `health-dot ${state}`;
}

async function loadSystemHealth() {
  const btn = document.getElementById('btnRefreshHealth');
  if (btn) btn.disabled = true;

  try {
    const res = await fetch(API_STATUS);
    const result = await res.json();

    const mongo = result.services?.mongodb || {};
    const redis = result.services?.redis || {};

    setText('healthMongoText', mongo.status || 'unknown');
    setHealthDot('healthMongoDot', mongo.connected ? 'ok' : 'err');

    const redisLabel = redis.connected
      ? `connected (${redis.ping || 'PONG'})`
      : (redis.status || 'in-memory');
    setText('healthRedisText', redisLabel);
    setHealthDot('healthRedisDot', redis.connected ? 'ok' : (redis.status === 'in-memory' ? 'warn' : 'err'));

    setText('healthUptimeText', result.uptime || `${result.uptimeSeconds ?? 0}s`);
  } catch (err) {
    console.error(err);
    setText('healthMongoText', 'unreachable');
    setHealthDot('healthMongoDot', 'err');
    setText('healthRedisText', 'unreachable');
    setHealthDot('healthRedisDot', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function loadAdminOrderOverview() {
  const tbody = document.getElementById('adminOrdersBody');
  const btn = document.getElementById('btnRefreshOverview');
  if (btn) btn.disabled = true;

  try {
    const result = await request(`${API_STATUS}/admin/overview`);
    if (!result.success || !result.data) {
      if (tbody) tbody.innerHTML = stateBox('⚠️', escapeHtml(result.message || 'Could not load order overview.'), 6);
      return;
    }

    const d = result.data;
    setText('statTotalOrders', d.totalOrders ?? 0);
    setText('statTodayOrders', `Today: ${d.todayOrders ?? 0}`);
    setText('statActiveOrders', d.activeOrders ?? 0);
    setText(
      'statActiveBreakdown',
      `Pending ${d.pending ?? 0} · Prep ${d.preparing ?? 0} · Ready ${d.ready ?? 0} · Deliv ${d.delivering ?? 0}`
    );
    setText('statCompletedOrders', d.completed ?? 0);
    setText('statCancelledOrders', `Cancelled: ${d.cancelled ?? 0}`);
    setText('statTotalRevenue', `${Number(d.totalRevenue || 0).toLocaleString()}đ`);
    setText('statTodayRevenue', `Today: ${Number(d.todayRevenue || 0).toLocaleString()}đ`);

    const recent = Array.isArray(d.recentOrders) ? d.recentOrders : [];
    if (!recent.length) {
      tbody.innerHTML = stateBox('📭', 'No orders in the system yet.', 6);
      return;
    }

    tbody.innerHTML = recent.map((order) => {
      const id = escapeHtml(order._id);
      return `
        <tr>
          <td data-label="Order ID"><span class="order-id">#${id.slice(-6)}</span></td>
          <td data-label="Canteen">${escapeHtml(order.canteen?.name || 'VKU Canteen')}</td>
          <td data-label="Student">${escapeHtml(order.student?.name || 'Student')}</td>
          <td data-label="Dorm address">
            <span class="dorm-chip">${escapeHtml(order.dormBlock || '-')}</span>
            <span class="ms-1">Room ${escapeHtml(order.roomNumber || '-')}</span>
          </td>
          <td data-label="Total" class="price">${Number(order.totalAmount || 0).toLocaleString()}đ</td>
          <td data-label="Status">
            <span class="pill ${orderPillClass(order.status)}">${escapeHtml(formatOrderStatus(order.status))}</span>
          </td>
        </tr>`;
    }).join('');
  } catch (err) {
    console.error(err);
    if (tbody) tbody.innerHTML = stateBox('⚠️', 'Could not load order overview.', 6);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ==================== ADMIN USER MANAGEMENT ====================
function setUserStatusFilter(status) {
  currentUserStatusFilter = status;
  document.querySelectorAll('#userStatusFilters .filter-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.status === status);
  });
  renderFilteredUsers();
}

function renderFilteredUsers() {
  const tbody = document.getElementById('adminUsersBody');
  const query = (document.getElementById('userSearchInput')?.value || '').trim().toLowerCase();

  const filtered = cachedUsers.filter((u) => {
    const matchesStatus = currentUserStatusFilter === 'all' || u.status === currentUserStatusFilter;
    const matchesQuery =
      !query ||
      String(u.name || '').toLowerCase().includes(query) ||
      String(u.email || '').toLowerCase().includes(query) ||
      String(u.role || '').toLowerCase().includes(query);
    return matchesStatus && matchesQuery;
  });

  if (!filtered.length) {
    tbody.innerHTML = stateBox('👤', 'No accounts match the current filter.', 6);
    return;
  }

  tbody.innerHTML = filtered.map((u) => {
    const id = escapeHtml(u._id);
    const locked = u.status === 'locked';
    const active = u.status === 'active';
    const statusMeta = formatUserStatus(u.status);

    return `
      <tr>
        <td data-label="Full name">
          <div class="d-flex align-items-center gap-2">
            <div class="avatar" style="background:var(--brand-soft);color:var(--brand-dark)">
              ${escapeHtml((u.name || '?').trim().charAt(0).toUpperCase())}
            </div>
            <span class="fw-semibold">${escapeHtml(u.name)}</span>
          </div>
        </td>
        <td data-label="Email">${escapeHtml(u.email)}</td>
        <td data-label="Role"><span class="role-tag">${escapeHtml(u.role)}</span></td>
        <td data-label="Phone">${escapeHtml(u.phone || '-')}</td>
        <td data-label="Status">
          <span class="pill ${statusMeta.pillClass}">${escapeHtml(statusMeta.label)}</span>
        </td>
        <td class="text-md-end">
          ${u.role === ROLES.ADMIN
            ? '<small class="text-muted">Administrator</small>'
            : `
              ${!active ? `<button class="btn btn-sm btn-success me-1" onclick="changeUserStatus('${id}', 'active', this)">Approve</button>` : ''}
              ${!locked ? `<button class="btn btn-sm btn-outline-danger" onclick="changeUserStatus('${id}', 'locked', this)">Lock</button>` : ''}
            `}
        </td>
      </tr>`;
  }).join('');
}

async function loadUsers() {
  const tbody = document.getElementById('adminUsersBody');

  try {
    const result = await request(`${API_SHIPPER}/admin/users`);

    if (!result.success) {
      tbody.innerHTML = stateBox('⚠️', escapeHtml(result.message || 'Could not load users.'), 6);
      return;
    }

    cachedUsers = Array.isArray(result.data) ? result.data : [];
    const pendingCount = cachedUsers.filter(u => u.status === 'pending').length;
    const activeCount = cachedUsers.filter(u => u.status === 'active').length;
    const lockedCount = cachedUsers.filter(u => u.status === 'locked').length;

    setText('statUsers', cachedUsers.length);
    setText('statPending', pendingCount);
    setText('statActiveUsers', activeCount);
    setText('statLocked', lockedCount);

    setText('countAllUsers', cachedUsers.length);
    setText('countPendingUsers', pendingCount);
    setText('countActiveUsers', activeCount);
    setText('countLockedUsers', lockedCount);

    renderFilteredUsers();
  } catch (err) {
    console.error(err);
    tbody.innerHTML = stateBox('⚠️', 'Could not load users. Check your connection and refresh.', 6);
  }
}

async function changeUserStatus(userId, status, btn) {
  if (status === 'locked' && !confirm('Lock this account? The user will no longer be able to log in.')) return;
  if (btn) btn.disabled = true;

  try {
    const data = await request(`${API_SHIPPER}/admin/users/${userId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    showToast(
      data.success ? `Account ${status === 'active' ? 'approved' : 'locked'}!` : (data.message || 'Something went wrong'),
      data.success ? 'success' : 'error'
    );
  } catch (err) {
    console.error(err);
    showToast('Network error. Please try again.', 'error');
  }
  loadUsers();
}

function logout() {
  [STORAGE_KEYS.TOKEN, 'vku_token', STORAGE_KEYS.USER, 'vku_user'].forEach((k) => {
    sessionStorage.removeItem(k);
    localStorage.removeItem(k);
  });
  window.location.href = PAGES.LOGIN;
}
