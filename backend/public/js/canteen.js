
/*
 * VKU CANTEEN & DORM DELIVERY
 * Canteen Owner Dashboard
 * Menu Management + Order Management + Socket.io
 */

const API = APP_CONSTANTS.API_BASE_URL;
const STATUS = APP_CONSTANTS.ORDER_STATUS;

const $ = (id) => document.getElementById(id);

let canteenId = '';
let foods = [];
let orders = [];
let categories = [];
let canteenSocket = null;
let shopOpen = null;
let shopRequest = 0;
let orderRequest = 0;
let toggling = false;

function renderShopStatus() {
  const toggle = $('toggleOpen');
  const status = $('shopStatus');
  toggle.disabled = !canteenId || shopOpen === null || toggling;
  toggle.checked = shopOpen === true;
  status.className = 'badge ' + (shopOpen === null ? 'text-bg-secondary' :
    shopOpen ? 'text-bg-success' : 'text-bg-danger');
  status.textContent = shopOpen === null ? (canteenId ? 'Chưa xác định' : 'Chưa chọn quán') :
    shopOpen ? 'Đang mở cửa' : 'Đã đóng cửa';
}

async function loadShopStatus() {
  const selected = canteenId;
  const revision = ++shopRequest;
  if (!selected) {
    shopOpen = null;
    renderShopStatus();
    return;
  }
  try {
    const result = await request('/canteens/' + encodeURIComponent(selected));
    if (selected !== canteenId || revision !== shopRequest) return;
    shopOpen = typeof result.data?.isOpen === 'boolean' ? result.data.isOpen : null;
    renderShopStatus();
  } catch (error) {
    if (selected !== canteenId || revision !== shopRequest) return;
    shopOpen = null;
    renderShopStatus();
    throw error;
  }
}

// Persist via the existing authenticated owner API. The server broadcasts to students.
async function toggleOpen(event) {
  if (!canteenId || shopOpen === null || toggling) return;
  const selected = canteenId;
  const desired = event.target.checked;
  toggling = true;
  ++shopRequest;
  renderShopStatus();
  try {
    const result = await request('/canteens/' + encodeURIComponent(selected), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isOpen: desired })
    });
    if (selected === canteenId) {
      shopOpen = result.data?.isOpen === true;
      notify(shopOpen ? 'Đã mở cửa căn tin!' : 'Đã đóng cửa căn tin!');
    }
  } catch (error) {
    if (selected === canteenId) notify(error.message, 'danger');
  } finally {
    toggling = false;
    renderShopStatus();
    // Read persisted state again, including when a request failed or the shop changed.
    await loadShopStatus().catch(error => notify(error.message, 'danger'));
  }
}

function resetOrderSummary() {
  for (const id of ['todayOrders', 'pendingOrders', 'completedRevenue']) {
    $(id).textContent = '—';
  }
}

const money = (value) =>
  Number(value || 0).toLocaleString('vi-VN') + ' VND';

const objectId = (value) => {
  if (value && typeof value === 'object') {
    return String(value._id || value.id || '');
  }
  return String(value || '');
};

const getToken = () => {
  const key = APP_CONSTANTS.STORAGE_KEYS.TOKEN;
  const tok = sessionStorage.getItem(key) || localStorage.getItem(key) || '';
  if (tok && !sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, tok);
  }
  return tok;
};

const getCurrentUser = () => {
  const key = APP_CONSTANTS.STORAGE_KEYS.USER;
  const raw = sessionStorage.getItem(key) || localStorage.getItem(key) || '';
  if (raw && !sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, raw);
  }
  try {
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
};

// 1. DISPLAY NOTIFICATIONS
function notify(message, type = 'success') {
  const div = document.createElement('div');

  div.className =
    `alert alert-${type} alert-dismissible fade show`;

  div.setAttribute('role', 'alert');

  const content = document.createElement('span');
  content.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn-close';
  close.setAttribute('aria-label', 'Close');

  close.onclick = () => div.remove();

  div.append(content, close);
  $('message').replaceChildren(div);
}

// 2. GENERAL API REQUEST
async function request(url, options = {}) {
  const headers = {
    ...(options.headers || {})
  };

  if (getToken()) {
    headers.Authorization = `Bearer ${getToken()}`;
  }

  const response = await fetch(API + url, {
    ...options,
    headers
  });

  const result = await response.json();

  if (!response.ok || result.success === false) {
    throw new Error(
      result.message ||
      `Request failed (HTTP ${response.status})`
    );
  }

  return result;
}

// 3. LOAD CANTEENS
async function loadCanteens() {
  const result = await request('/canteens');

  const select = $('canteenSelect');
  select.replaceChildren();

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '-- Select Canteen --';
  select.appendChild(placeholder);

  const allCanteens = result.data || [];
  const currentUser = getCurrentUser();
  const currentUserId = objectId(currentUser);
  const isAdmin = currentUser && currentUser.role === 'admin';

  // Canteen owner only sees canteens they own (prevents 403 on other owners' canteens)
  const canteenList = (!isAdmin && currentUserId)
    ? allCanteens.filter((c) => objectId(c.owner) === currentUserId)
    : allCanteens;

  for (const canteen of canteenList) {
    const option = document.createElement('option');
    option.value = canteen._id;
    option.textContent = canteen.name;
    select.appendChild(option);
  }

  const ownedCanteen = canteenList[0] || null;

  const saved =
    sessionStorage.getItem('selectedCanteenId') ||
    localStorage.getItem('selectedCanteenId');

  if (saved && [...select.options].some(o => o.value === saved)) {
    select.value = saved;
  } else if (ownedCanteen) {
    select.value = ownedCanteen._id;
  } else if (select.options.length === 2) {
    select.selectedIndex = 1;
  }

  if (canteenId !== select.value) {
    shopOpen = null;
    ++shopRequest;
    ++orderRequest;
    resetOrderSummary();
  }
  canteenId = select.value;
  renderShopStatus();

  // Auto-open Create New Canteen box if this owner has no canteen yet
  const newBox = $('newCanteenBox');
  if (newBox && canteenList.length === 0) {
    newBox.classList.remove('d-none');
  }
}

// 4. LOAD CATEGORIES
async function loadCategories() {
  if (!canteenId) return;

  const result = await request(
    `/categories?canteen=${encodeURIComponent(canteenId)}`
  );

  categories = result.data || [];

  const select = $('foodCategory');
  select.replaceChildren();

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '-- Select Category --';
  select.appendChild(placeholder);

  for (const category of categories) {
    const option = document.createElement('option');
    option.value = category._id;
    option.textContent = category.name;
    select.appendChild(option);
  }
}

// 5. LOAD MENU ITEMS
async function loadFoods() {
  if (!canteenId) return;

  const selectedCanteen = canteenId;

  const result = await request(
    `/foods?canteen=${encodeURIComponent(selectedCanteen)}`
  );

  if (selectedCanteen !== canteenId) return;

  foods = result.data || [];

  $('totalFoods').textContent = foods.length;

  $('availableFoods').textContent =
    foods.filter(food => food.isAvailable).length;

  renderFoods();
}

// 6. DISPLAY MENU ITEMS
function renderFoods() {
  const tbody = $('foodTable');
  tbody.replaceChildren();

  if (!foods.length) {
    tbody.innerHTML =
      '<tr><td colspan="5">No dishes found.</td></tr>';
    return;
  }

  foods.forEach(food => {
    const tr = document.createElement('tr');

    // IMAGE (hỗ trợ cả URL Cloudinary https://... lẫn đường dẫn /uploads/...)
    const imageCell = document.createElement('td');
    const rawImage = typeof food.image === 'string' ? food.image.trim() : '';

    if (
      rawImage &&
      (/^https?:\/\//i.test(rawImage) || rawImage.startsWith('/uploads/'))
    ) {
      const img = document.createElement('img');
      img.className = 'food-img';
      img.src = rawImage;
      img.alt = food.name;
      img.onerror = () => {
        imageCell.textContent = 'No image';
      };
      imageCell.appendChild(img);
    } else {
      imageCell.textContent = 'No image';
    }

    // NAME
    const nameCell = document.createElement('td');
    nameCell.textContent = food.name;

    // PRICE
    const priceCell = document.createElement('td');
    priceCell.textContent = money(food.price);

    // STATUS
    const statusCell = document.createElement('td');

    statusCell.textContent = food.isAvailable
      ? 'Available'
      : 'Out of Stock';

    statusCell.className = food.isAvailable
      ? 'text-success fw-bold'
      : 'text-danger fw-bold';

    // ACTIONS
    const actionCell = document.createElement('td');

    const editBtn = document.createElement('button');
    editBtn.className = 'btn btn-primary btn-sm me-1 mb-1';
    editBtn.textContent = 'Edit';
    editBtn.onclick = () => editFood(food._id);

    const toggleBtn = document.createElement('button');

    toggleBtn.className = food.isAvailable
      ? 'btn btn-warning btn-sm me-1 mb-1'
      : 'btn btn-success btn-sm me-1 mb-1';

    toggleBtn.textContent = food.isAvailable
      ? 'Mark Out of Stock'
      : 'Mark Available';

    toggleBtn.onclick = () =>
      toggleFood(food._id, !food.isAvailable);

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn btn-danger btn-sm mb-1';
    deleteBtn.textContent = 'Delete';
    deleteBtn.onclick = () => deleteFood(food._id);

    actionCell.append(editBtn, toggleBtn, deleteBtn);

    tr.append(
      imageCell,
      nameCell,
      priceCell,
      statusCell,
      actionCell
    );

    tbody.appendChild(tr);
  });
}

// 7. ADD OR UPDATE DISH
async function saveFood(event) {
  event.preventDefault();

  if (!canteenId) {
    notify('Please select a canteen!', 'warning');
    return;
  }

  const editingId = $('editingFoodId').value;
  const formData = new FormData($('foodForm'));

  if (!editingId) {
    formData.set('canteen', canteenId);
  }

  const image = $('foodImage').files[0];

  if (image && image.size > 5 * 1024 * 1024) {
    notify(
      'The image must not exceed 5 MB!',
      'warning'
    );
    return;
  }

  const button = $('saveFoodBtn');
  button.disabled = true;

  try {
    await request(
      editingId ? `/foods/${editingId}` : '/foods',
      {
        method: editingId ? 'PUT' : 'POST',
        body: formData
      }
    );

    notify(
      editingId
        ? 'Dish updated successfully!'
        : 'Dish added successfully!'
    );

    cancelEdit();
    await loadFoods();

  } catch (error) {
    notify(error.message, 'danger');
  } finally {
    button.disabled = false;
  }
}

// 8. EDIT DISH
function editFood(id) {
  const food = foods.find(f => f._id === id);
  if (!food) return;

  $('editingFoodId').value = food._id;
  $('foodName').value = food.name;
  $('foodPrice').value = food.price;
  $('foodDescription').value = food.description || '';
  $('foodCategory').value = objectId(food.category);
  $('foodImage').value = '';

  $('fileName').textContent = 'No file selected';
  $('formTitle').textContent = 'Edit Dish';
  $('saveFoodBtn').textContent = 'Save Changes';

  $('foodForm').scrollIntoView({
    behavior: 'smooth'
  });
}

// 9. CANCEL EDIT
function cancelEdit() {
  $('foodForm').reset();
  $('editingFoodId').value = '';
  $('fileName').textContent = 'No file selected';

  $('formTitle').textContent = 'Add New Dish';
  $('saveFoodBtn').textContent = 'Save Dish';
}

// 10. UPDATE DISH AVAILABILITY
async function toggleFood(id, isAvailable) {
  try {
    await request(`/foods/${id}/availability`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ isAvailable })
    });

    notify(
      isAvailable
        ? 'Dish marked as Available!'
        : 'Dish marked as Out of Stock!'
    );

    await loadFoods();

  } catch (error) {
    notify(error.message, 'danger');
  }
}

// 11. DELETE DISH
async function deleteFood(id) {
  if (!confirm(
    'Are you sure you want to delete this dish?'
  )) {
    return;
  }

  try {
    await request(`/foods/${id}`, {
      method: 'DELETE'
    });

    notify('Dish deleted successfully!');
    await loadFoods();

  } catch (error) {
    notify(error.message, 'danger');
  }
}

// 12. LOAD CANTEEN ORDERS
async function loadOrders() {
  if (!canteenId) return;
  const selectedCanteen = canteenId;
  const revision = ++orderRequest;
  const url = '/canteen-orders?canteenId=' + encodeURIComponent(selectedCanteen);

  const [listResult, summaryResult] = await Promise.allSettled([
    request(url),
    request(url + '&summary=true')
  ]);
  if (selectedCanteen !== canteenId || revision !== orderRequest) return;

  if (summaryResult.status === 'fulfilled') {
    const summary = summaryResult.value.data;
    $('todayOrders').textContent = summary.todayOrders;
    $('pendingOrders').textContent = summary.pendingOrders;
    $('completedRevenue').textContent = money(summary.completedRevenue);
  } else {
    resetOrderSummary();
    notify('Không thể tải thống kê: ' + summaryResult.reason.message, 'danger');
  }
  if (listResult.status === 'rejected') throw listResult.reason;
  orders = listResult.value.data || [];
  renderOrders();
}

// 13. ENGLISH ORDER STATUS LABELS
const statusLabels = {
  [STATUS.PENDING]: 'Pending',
  [STATUS.PREPARING]: 'Preparing',
  [STATUS.READY]: 'Ready for Delivery',
  [STATUS.DELIVERING]: 'Delivering',
  [STATUS.COMPLETED]: 'Completed',
  [STATUS.CANCELLED]: 'Cancelled'
};

// 14. DISPLAY ORDERS
function renderOrders() {
  const tbody = $('orderTable');
  tbody.replaceChildren();

  if (!orders.length) {
    tbody.innerHTML =
      '<tr><td colspan="4">No orders found.</td></tr>';
    return;
  }

  orders.forEach(order => {
    const tr = document.createElement('tr');

    // ORDER ID
    const idCell = document.createElement('td');
    idCell.textContent =
      '#' + String(order._id).slice(-6);

    // DORMITORY ADDRESS
    const addressCell = document.createElement('td');

    addressCell.textContent = [
      order.dormBlock || order.dormBuilding,
      order.roomNumber
    ].filter(Boolean).join(' - ') || 'Address not available';

    // ORDER STATUS
    const statusCell = document.createElement('td');

    statusCell.textContent =
      statusLabels[order.status] || order.status;

    // ACTIONS
    const actionCell = document.createElement('td');

    let nextStatus = '';
    let buttonText = '';

    if (order.status === STATUS.PENDING) {
      nextStatus = STATUS.PREPARING;
      buttonText = 'Confirm / Prepare';
    }

    if (order.status === STATUS.PREPARING) {
      nextStatus = STATUS.READY;
      buttonText = 'Ready for Delivery';
    }

    if (nextStatus) {
      const btn = document.createElement('button');

      btn.className = 'btn btn-success btn-sm';
      btn.textContent = buttonText;

      btn.onclick = () =>
        updateOrderStatus(order, nextStatus);

      actionCell.appendChild(btn);
    } else {
      actionCell.textContent = 'No actions';
    }

    tr.append(
      idCell,
      addressCell,
      statusCell,
      actionCell
    );

    tbody.appendChild(tr);
  });
}

// 15. UPDATE ORDER STATUS
async function updateOrderStatus(order, status) {
  try {
    await request(
      `/canteen-orders/${order._id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status })
      }
    );

    notify('Order status updated successfully!');

    // Backend is responsible for trusted
    // Socket.io status notifications.
    await loadOrders();

  } catch (error) {
    notify(error.message, 'danger');
  }
}

// 16. CHECK WHETHER AN EVENT IS FOR THIS CANTEEN
function isOrderForCurrentCanteen(payload) {
  if (!canteenId || !payload) return false;

  const order = payload.order || payload.data || payload;

  const eventCanteenId = objectId(
    order.canteenId || order.canteen
  );

  return eventCanteenId === canteenId;
}

let lastNotifiedOrderKey = '';
let lastNotifiedOrderTime = 0;

// 17. PROCESS REAL-TIME NEW ORDERS
async function handleNewOrder(payload) {
  // Ignore events from other canteens
  if (!isOrderForCurrentCanteen(payload)) return;

  const orderObj = payload.order || payload.data || payload;
  const incomingId = objectId(orderObj._id || payload.orderId);
  const now = Date.now();
  if (incomingId && incomingId === lastNotifiedOrderKey && now - lastNotifiedOrderTime < 1500) {
    return;
  }
  lastNotifiedOrderKey = incomingId;
  lastNotifiedOrderTime = now;

  try {
    await loadOrders();
    notify('🔔 A new dorm order has arrived!', 'info');
  } catch (error) {
    console.error('Real-time order error:', error);
  }
}

// 18. CONNECT SOCKET.IO
function connectSocket() {
  if (typeof io !== 'function') {
    console.error('Socket.io is unavailable');

    notify(
      'Real-time connection is unavailable.',
      'warning'
    );

    return;
  }

  if (canteenSocket) {
    canteenSocket.disconnect();
  }

  const socket = io({
    auth: {
      token: getToken()
    }
  });

  canteenSocket = socket;
  window.canteenSocket = socket;

  // CONNECTION SUCCESS
  socket.on('connect', () => {
    console.log('Socket connected:', socket.id);

    if (canteenId) {
      socket.emit('canteen:join', canteenId);
      console.log('Canteen room requested:', canteenId);
      refreshData().catch(error => console.error(error));
    }
  });

  // Refresh from the authenticated HTTP API instead of trusting broadcast values.
  socket.on(APP_CONSTANTS.SOCKET_EVENTS.SHOP_STATUS_UPDATED, payload => {
    if (objectId(payload?.canteenId) === canteenId && !toggling) {
      loadShopStatus().catch(error => notify(error.message, 'danger'));
    }
  });

  // NEW ORDER FROM ORDER CONTROLLER
  socket.on('order:new', handleNewOrder);

  // COMPATIBILITY WITH OTHER GROUP EVENT NAMES
  socket.on('receive_new_order', handleNewOrder);

  if (APP_CONSTANTS.SOCKET_EVENTS?.ORDER_CREATED) {
    socket.on(
      APP_CONSTANTS.SOCKET_EVENTS.ORDER_CREATED,
      handleNewOrder
    );
  }

  // CANCELLED ORDER
  socket.on('order:cancelled', async (data) => {
    try {
      if (data?.canteenId && canteenId && String(data.canteenId) !== String(canteenId)) {
        return;
      }
      await loadOrders();
      notify(data?.message || 'An order was cancelled by the student.', 'warning');
      console.log('Order cancellation event:', data);
    } catch (error) {
      console.error('Order refresh error:', error);
    }
  });

  // STATUS CHANGED
  if (APP_CONSTANTS.SOCKET_EVENTS?.ORDER_STATUS_UPDATED) {
    socket.on(
      APP_CONSTANTS.SOCKET_EVENTS.ORDER_STATUS_UPDATED,
      async () => {
        try {
          await loadOrders();
        } catch (error) {
          console.error('Status refresh error:', error);
        }
      }
    );
  }

  socket.on('connect_error', (error) => {
    console.error(
      'Socket connection error:',
      error.message
    );
  });

  socket.on('disconnect', (reason) => {
    console.log('Socket disconnected:', reason);
  });
}

// 19. CHANGE CANTEEN SOCKET ROOM
function changeCanteenRoom(oldId, newId) {
  if (!canteenSocket?.connected) return;

  if (oldId) {
    canteenSocket.emit('canteen:leave', oldId);
  }

  if (newId) {
    canteenSocket.emit('canteen:join', newId);
    console.log('Canteen room requested:', newId);
  }
}

// 20. REFRESH DASHBOARD
async function refreshData() {
  if (!canteenId) {
    foods = [];
    orders = [];
    categories = [];

    $('foodTable').innerHTML =
      '<tr><td colspan="5">Please select a canteen.</td></tr>';

    $('orderTable').innerHTML =
      '<tr><td colspan="4">Please select a canteen.</td></tr>';

    $('totalFoods').textContent = '0';
    $('availableFoods').textContent = '0';
    resetOrderSummary();
    shopOpen = null;
    renderShopStatus();

    $('foodCategory').innerHTML =
      '<option value="">-- Select Category --</option>';

    return;
  }

  const results = await Promise.allSettled([
    loadCategories(),
    loadFoods(),
    loadOrders(),
    loadShopStatus()
  ]);

  for (const result of results) {
    if (result.status === 'rejected') {
      notify(result.reason.message, 'danger');
      console.error(result.reason);
    }
  }
}

// 21. INITIALIZE DASHBOARD
document.addEventListener('DOMContentLoaded', async () => {

  $('toggleOpen').addEventListener('change', toggleOpen);

  // IMAGE UPLOAD FILE NAME
  $('foodImage').addEventListener('change', function () {
    const file = this.files[0];

    $('fileName').textContent = file
      ? file.name
      : 'No file selected';
  });

  // ADD / UPDATE DISH
  $('foodForm').addEventListener('submit', saveFood);

  // CANCEL EDIT
  $('cancelEditBtn').addEventListener(
    'click',
    cancelEdit
  );

  // REFRESH
  $('refreshBtn').addEventListener(
    'click',
    refreshData
  );

  // TOGGLE & CREATE NEW CANTEEN
  if ($('toggleNewCanteenBtn')) {
    $('toggleNewCanteenBtn').addEventListener('click', () => {
      $('newCanteenBox')?.classList.toggle('d-none');
    });
  }

  if ($('createCanteenBtn')) {
    $('createCanteenBtn').addEventListener('click', async () => {
      const name = $('newCanteenName')?.value?.trim();
      const location = $('newCanteenLocation')?.value?.trim() || 'Khu K';
      const phone = $('newCanteenPhone')?.value?.trim() || '';
      if (!name) {
        notify('Please enter a canteen name!', 'warning');
        return;
      }
      try {
        const res = await request('/canteens', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, location, phone })
        });
        const createdId = res.data?._id;
        if (createdId) {
          const prev = canteenId;
          sessionStorage.setItem('selectedCanteenId', createdId);
          localStorage.setItem('selectedCanteenId', createdId);
          await loadCanteens();
          changeCanteenRoom(prev, canteenId);
          await refreshData();
        }
        if ($('newCanteenName')) $('newCanteenName').value = '';
        $('newCanteenBox')?.classList.add('d-none');
        notify('Canteen created successfully!', 'success');
      } catch (err) {
        notify(err.message, 'danger');
      }
    });
  }

  // CREATE NEW CATEGORY INLINE
  if ($('createCategoryBtn')) {
    $('createCategoryBtn').addEventListener('click', async () => {
      if (!canteenId) {
        notify('Please create or select a canteen first!', 'warning');
        return;
      }
      const name = $('newCategoryName')?.value?.trim();
      if (!name) {
        notify('Please enter a category name!', 'warning');
        return;
      }
      try {
        const res = await request('/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, canteen: canteenId })
        });
        await loadCategories();
        if (res.data?._id) {
          $('foodCategory').value = res.data._id;
        }
        if ($('newCategoryName')) $('newCategoryName').value = '';
        notify('Category added successfully!', 'success');
      } catch (err) {
        notify(err.message, 'danger');
      }
    });
  }

  // CHANGE SELECTED CANTEEN
  $('canteenSelect').addEventListener(
    'change',
    async (event) => {
      const previousId = canteenId;
      const selectedId = event.target.value;

      canteenId = selectedId;
      shopOpen = null;
      ++shopRequest;
      ++orderRequest;
      renderShopStatus();
      resetOrderSummary();

      sessionStorage.setItem(
        'selectedCanteenId',
        selectedId
      );
      localStorage.setItem(
        'selectedCanteenId',
        selectedId
      );

      changeCanteenRoom(previousId, selectedId);

      cancelEdit();
      await refreshData();
    }
  );

  // CHECK LOGIN
  if (!getToken()) {
    notify(
      'Please log in with a Canteen Owner account!',
      'warning'
    );
    return;
  }

  try {
    await loadCanteens();
    await refreshData();
    connectSocket();

  } catch (error) {
    notify(error.message, 'danger');
    console.error(error);
  }
});
