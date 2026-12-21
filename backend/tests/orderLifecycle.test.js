const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret';

const Order = require('../src/models/Order');
const Food = require('../src/models/Food');
const Canteen = require('../src/models/Canteen');
const Category = require('../src/models/Category');
const User = require('../src/models/User');

const { createOrder, cancelOrder } = require('../src/controllers/orderController');
const { updateCanteenOrderStatus } = require('../src/controllers/canteenOrderController');
const { createFood, toggleFoodAvailability } = require('../src/controllers/foodController');
const { validateCreateOrderInput } = require('../src/validators/orderValidator');
const { SOCKET_EVENTS } = require('../public/js/constants');

const authRoutes = require('../src/routes/authRoutes');
const canteenRoutes = require('../src/routes/canteenRoutes');
const categoryRoutes = require('../src/routes/categoryRoutes');
const foodRoutes = require('../src/routes/foodRoutes');
const orderRoutes = require('../src/routes/orderRoutes');
const canteenOrderRoutes = require('../src/routes/canteenOrderRoutes');
const statusRoutes = require('../src/routes/statusRoutes');

const IDS = {
  studentA: '60d5ecb8b5c9c614b8e8b101',
  studentB: '60d5ecb8b5c9c614b8e8b102',
  ownerA: '60d5ecb8b5c9c614b8e8b103',
  canteenA: '60d5ecb8b5c9c614b8e8b210',
  food1: '60d5ecb8b5c9c614b8e8b301',
  food2: '60d5ecb8b5c9c614b8e8b302',
  order1: '60d5ecb8b5c9c614b8e8b401'
};

/**
 * Create a chainable, thenable mock query object compatible with Mongoose
 * patterns such as `await Model.findById(id)` and `await Model.find().populate().sort()`.
 */
function createMockQuery(result) {
  const query = {
    populate() { return query; },
    select() { return query; },
    sort() { return query; },
    lean() { return query; },
    then(onFulfilled, onRejected) {
      return Promise.resolve(result).then(onFulfilled, onRejected);
    },
    catch(onRejected) {
      return Promise.resolve(result).catch(onRejected);
    }
  };
  return query;
}

function createMockIo() {
  const emitted = [];
  return {
    emitted,
    emit(event, payload) {
      emitted.push({ room: null, event, payload });
    },
    to(room) {
      return {
        emit(event, payload) {
          emitted.push({ room, event, payload });
        }
      };
    }
  };
}

function createMockReqRes({ body = {}, params = {}, user = { _id: IDS.studentA, role: 'student' }, io = null } = {}) {
  const app = { get: (key) => (key === 'io' ? io : undefined) };
  const req = { body, params, user, app };
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return { req, res };
}

class StubRegistry {
  constructor() {
    this.originals = [];
  }

  patch(target, method, replacement) {
    this.originals.push({ target, method, original: target[method] });
    target[method] = replacement;
  }

  restoreAll() {
    while (this.originals.length > 0) {
      const { target, method, original } = this.originals.pop();
      target[method] = original;
    }
  }
}

describe('Order Total Calculation & Edge Cases', () => {
  let stubs;

  beforeEach(() => {
    stubs = new StubRegistry();
  });

  afterEach(() => {
    stubs.restoreAll();
  });

  it('computes totalAmount as sum(food.price * quantity) using authoritative DB prices', async () => {
    const foods = {
      [IDS.food1]: { _id: IDS.food1, name: 'Cơm gà', price: 25000, canteen: IDS.canteenA, isAvailable: true },
      [IDS.food2]: { _id: IDS.food2, name: 'Trà đào', price: 15000, canteen: IDS.canteenA, isAvailable: true }
    };

    let createdPayload = null;
    stubs.patch(Canteen, 'findById', () => createMockQuery({ _id: IDS.canteenA, name: 'Canteen A', isOpen: true }));
    stubs.patch(Food, 'findById', (id) => createMockQuery(foods[String(id)] || null));
    stubs.patch(Order, 'create', async (doc) => {
      createdPayload = doc;
      return { _id: IDS.order1, ...doc };
    });
    stubs.patch(Order, 'findById', () => createMockQuery({ _id: IDS.order1, ...createdPayload }));

    const io = createMockIo();
    const { req, res } = createMockReqRes({
      io,
      body: {
        canteenId: IDS.canteenA,
        items: [
          { foodId: IDS.food1, quantity: 2, price: 1 }, // Client tampered price should be ignored
          { foodId: IDS.food2, quantity: 3 }
        ],
        dormBlock: 'Khu A',
        roomNumber: 'P.302',
        phone: '0901234567',
        note: 'Ít đá'
      }
    });

    await createOrder(req, res);

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    assert.ok(createdPayload);
    // 2 * 25000 + 3 * 15000 = 95000 (no separate shipping fee in Order schema)
    assert.equal(createdPayload.totalAmount, 95000);
    assert.equal(createdPayload.status, 'Chờ xác nhận');
    assert.deepEqual(createdPayload.items, [
      { food: IDS.food1, quantity: 2, price: 25000 },
      { food: IDS.food2, quantity: 3, price: 15000 }
    ]);
    const newOrderEvent = io.emitted.find(
      (e) => e.room === `canteen_${IDS.canteenA}` && e.event === 'order:new'
    );
    assert.ok(newOrderEvent);
    assert.equal(
      io.emitted.some((e) => e.room === `canteen_${IDS.canteenA}` && e.event === 'order_created'),
      true
    );
  });

  it('handles zero-priced free item when quantity is valid', async () => {
    let createdPayload = null;
    stubs.patch(Canteen, 'findById', () => createMockQuery({ _id: IDS.canteenA, isOpen: true }));
    stubs.patch(Food, 'findById', () => createMockQuery({
      _id: IDS.food1, name: 'Nước lọc', price: 0, canteen: IDS.canteenA, isAvailable: true
    }));
    stubs.patch(Order, 'create', async (doc) => {
      createdPayload = doc;
      return { _id: IDS.order1, ...doc };
    });
    stubs.patch(Order, 'findById', () => createMockQuery({ _id: IDS.order1, ...createdPayload }));

    const { req, res } = createMockReqRes({
      body: {
        canteenId: IDS.canteenA,
        items: [{ foodId: IDS.food1, quantity: 2 }],
        dormBlock: 'Khu B',
        roomNumber: 'P.101',
        phone: '0912345678'
      }
    });

    await createOrder(req, res);
    assert.equal(res.statusCode, 201);
    assert.equal(createdPayload.totalAmount, 0);
  });

  it('rejects empty items list in both validator and controller', async () => {
    stubs.patch(Canteen, 'findById', () => createMockQuery({ _id: IDS.canteenA, isOpen: true }));

    const { req, res } = createMockReqRes({
      body: {
        canteenId: IDS.canteenA,
        items: [],
        dormBlock: 'Khu A',
        roomNumber: 'P.302',
        phone: '0901234567'
      }
    });

    let nextCalled = false;
    validateCreateOrderInput(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);

    const ctrl = createMockReqRes({ body: req.body });
    await createOrder(ctrl.req, ctrl.res);
    assert.equal(ctrl.res.statusCode, 400);
    assert.equal(ctrl.res.body.success, false);
  });

  it('rejects quantity <= 0, negative quantity, and non-integer quantity', async () => {
    stubs.patch(Canteen, 'findById', () => createMockQuery({ _id: IDS.canteenA, isOpen: true }));

    for (const badQty of [0, -1, -5, 1.5]) {
      const { req, res } = createMockReqRes({
        body: {
          canteenId: IDS.canteenA,
          items: [{ foodId: IDS.food1, quantity: badQty }],
          dormBlock: 'Khu A',
          roomNumber: 'P.302',
          phone: '0901234567'
        }
      });

      let nextCalled = false;
      validateCreateOrderInput(req, res, () => { nextCalled = true; });
      assert.equal(nextCalled, false, `Validator should reject quantity=${badQty}`);
      assert.equal(res.statusCode, 400);

      const ctrl = createMockReqRes({ body: req.body });
      await createOrder(ctrl.req, ctrl.res);
      assert.equal(ctrl.res.statusCode, 400, `Controller should reject quantity=${badQty}`);
    }
  });

  it('rejects order placement when canteen is closed', async () => {
    stubs.patch(Canteen, 'findById', () => createMockQuery({ _id: IDS.canteenA, isOpen: false }));

    const { req, res } = createMockReqRes({
      body: {
        canteenId: IDS.canteenA,
        items: [{ foodId: IDS.food1, quantity: 1 }],
        dormBlock: 'Khu A',
        roomNumber: 'P.302',
        phone: '0901234567'
      }
    });

    await createOrder(req, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.match(res.body.message, /đóng cửa/i);
  });
});

describe('Order Status Lifecycle & Transitions', () => {
  let stubs;

  beforeEach(() => {
    stubs = new StubRegistry();
  });

  afterEach(() => {
    stubs.restoreAll();
  });

  it('Order schema accepts all 6 valid Vietnamese status values and rejects invalid status', async () => {
    const validStatuses = [
      'Chờ xác nhận',
      'Đang chế biến',
      'Sẵn sàng giao',
      'Đang giao',
      'Hoàn thành',
      'Đã hủy'
    ];

    for (const status of validStatuses) {
      const orderDoc = new Order({
        student: IDS.studentA,
        canteen: IDS.canteenA,
        items: [{ food: IDS.food1, quantity: 1, price: 25000 }],
        totalAmount: 25000,
        dormBlock: 'Khu A',
        roomNumber: 'P.302',
        phone: '0901234567',
        status
      });
      await orderDoc.validate();
    }

    const invalidOrder = new Order({
      student: IDS.studentA,
      canteen: IDS.canteenA,
      items: [{ food: IDS.food1, quantity: 1, price: 25000 }],
      totalAmount: 25000,
      dormBlock: 'Khu A',
      roomNumber: 'P.302',
      phone: '0901234567',
      status: 'InvalidStatus'
    });
    await assert.rejects(
      () => invalidOrder.validate(),
      (err) => Boolean(err && err.errors && err.errors.status)
    );
  });

  it('allows student to cancel order in "Chờ xác nhận" and emits order:cancelled to canteen room', async () => {
    let saved = false;
    const mockOrder = {
      _id: IDS.order1,
      student: IDS.studentA,
      canteen: IDS.canteenA,
      status: 'Chờ xác nhận',
      async save() {
        saved = true;
        return this;
      }
    };

    stubs.patch(Order, 'findById', () => createMockQuery(mockOrder));
    const io = createMockIo();

    const { req, res } = createMockReqRes({
      io,
      params: { id: IDS.order1 },
      user: { _id: IDS.studentA, role: 'student' }
    });

    await cancelOrder(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(mockOrder.status, 'Đã hủy');
    assert.equal(saved, true);
    const cancelledEvent = io.emitted.find(
      (e) => e.room === `canteen_${IDS.canteenA}` && e.event === 'order:cancelled'
    );
    assert.ok(cancelledEvent);
    assert.equal(cancelledEvent.payload.orderId, IDS.order1);
    assert.equal(
      io.emitted.some((e) => e.room === `canteen_${IDS.canteenA}` && e.event === 'order_status_updated'),
      true
    );
  });

  it('blocks student from cancelling order once canteen confirmed or completed (race condition)', async () => {
    const blockedStatuses = ['Đang chế biến', 'Sẵn sàng giao', 'Đang giao', 'Hoàn thành', 'Đã hủy'];

    for (const status of blockedStatuses) {
      let saved = false;
      const mockOrder = {
        _id: IDS.order1,
        student: IDS.studentA,
        canteen: IDS.canteenA,
        status,
        async save() {
          saved = true;
          return this;
        }
      };

      stubs.patch(Order, 'findById', () => createMockQuery(mockOrder));
      const io = createMockIo();

      const { req, res } = createMockReqRes({
        io,
        params: { id: IDS.order1 },
        user: { _id: IDS.studentA, role: 'student' }
      });

      await cancelOrder(req, res);

      assert.equal(res.statusCode, 400, `Should block cancel when status is "${status}"`);
      assert.equal(res.body.success, false);
      assert.equal(saved, false);
      assert.equal(io.emitted.length, 0);
    }
  });

  it('forbids another student from cancelling someone else order (403)', async () => {
    const mockOrder = {
      _id: IDS.order1,
      student: IDS.studentA,
      canteen: IDS.canteenA,
      status: 'Chờ xác nhận',
      async save() { return this; }
    };

    stubs.patch(Order, 'findById', () => createMockQuery(mockOrder));
    const { req, res } = createMockReqRes({
      params: { id: IDS.order1 },
      user: { _id: IDS.studentB, role: 'student' }
    });

    await cancelOrder(req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.success, false);
  });

  it('enforces valid canteen status transitions (Chờ xác nhận -> Đang chế biến -> Sẵn sàng giao) and blocks invalid jumps', async () => {
    const mockCanteen = { _id: IDS.canteenA, owner: IDS.ownerA };
    stubs.patch(Canteen, 'findById', () => createMockQuery(mockCanteen));

    // Valid: Chờ xác nhận -> Đang chế biến
    stubs.patch(Order, 'findById', () => createMockQuery({
      _id: IDS.order1,
      canteen: IDS.canteenA,
      status: 'Chờ xác nhận'
    }));
    stubs.patch(Order, 'findOneAndUpdate', async (_filter, update) => ({
      _id: IDS.order1,
      canteen: IDS.canteenA,
      status: update.$set.status
    }));

    let ctx = createMockReqRes({
      params: { id: IDS.order1 },
      body: { status: 'Đang chế biến' },
      user: { _id: IDS.ownerA, role: 'canteen_owner' }
    });
    await updateCanteenOrderStatus(ctx.req, ctx.res);
    assert.equal(ctx.res.statusCode, 200);
    assert.equal(ctx.res.body.data.status, 'Đang chế biến');

    // Valid: Đang chế biến -> Sẵn sàng giao
    stubs.patch(Order, 'findById', () => createMockQuery({
      _id: IDS.order1,
      canteen: IDS.canteenA,
      status: 'Đang chế biến'
    }));
    ctx = createMockReqRes({
      params: { id: IDS.order1 },
      body: { status: 'Sẵn sàng giao' },
      user: { _id: IDS.ownerA, role: 'canteen_owner' }
    });
    await updateCanteenOrderStatus(ctx.req, ctx.res);
    assert.equal(ctx.res.statusCode, 200);
    assert.equal(ctx.res.body.data.status, 'Sẵn sàng giao');

    // Invalid jump: Chờ xác nhận -> Sẵn sàng giao (409 Conflict)
    stubs.patch(Order, 'findById', () => createMockQuery({
      _id: IDS.order1,
      canteen: IDS.canteenA,
      status: 'Chờ xác nhận'
    }));
    ctx = createMockReqRes({
      params: { id: IDS.order1 },
      body: { status: 'Sẵn sàng giao' },
      user: { _id: IDS.ownerA, role: 'canteen_owner' }
    });
    await updateCanteenOrderStatus(ctx.req, ctx.res);
    assert.equal(ctx.res.statusCode, 409);

    // Invalid transition from Đã hủy -> Đang chế biến (409 Conflict)
    stubs.patch(Order, 'findById', () => createMockQuery({
      _id: IDS.order1,
      canteen: IDS.canteenA,
      status: 'Đã hủy'
    }));
    ctx = createMockReqRes({
      params: { id: IDS.order1 },
      body: { status: 'Đang chế biến' },
      user: { _id: IDS.ownerA, role: 'canteen_owner' }
    });
    await updateCanteenOrderStatus(ctx.req, ctx.res);
    assert.equal(ctx.res.statusCode, 409);

    // Disallowed target status by canteen: Hoàn thành -> 400
    ctx = createMockReqRes({
      params: { id: IDS.order1 },
      body: { status: 'Hoàn thành' },
      user: { _id: IDS.ownerA, role: 'canteen_owner' }
    });
    await updateCanteenOrderStatus(ctx.req, ctx.res);
    assert.equal(ctx.res.statusCode, 400);
  });
});

describe('API Route Smoke Tests (Mocked DB & Redis-free)', () => {
  let stubs;
  let server;
  let baseUrl;
  let mockIo;

  beforeEach(async () => {
    stubs = new StubRegistry();
    mockIo = createMockIo();

    const app = express();
    app.set('io', mockIo);
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/canteens', canteenRoutes);
    app.use('/api/categories', categoryRoutes);
    app.use('/api/foods', foodRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/canteen-orders', canteenOrderRoutes);
    app.use('/api/status', statusRoutes);

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    stubs.restoreAll();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  it('public routes respond without auth token and without DB/Redis connections', async () => {
    stubs.patch(Canteen, 'find', () => createMockQuery([
      { _id: IDS.canteenA, name: 'Căn tin A', isOpen: true }
    ]));
    stubs.patch(Category, 'find', () => createMockQuery([
      { _id: 'cat1', name: 'Cơm', isActive: true }
    ]));

    const canteensRes = await fetch(`${baseUrl}/api/canteens`);
    assert.equal(canteensRes.status, 200);
    const canteensJson = await canteensRes.json();
    assert.equal(canteensJson.success, true);
    assert.equal(canteensJson.count, 1);

    const categoriesRes = await fetch(`${baseUrl}/api/categories`);
    assert.equal(categoriesRes.status, 200);
    const categoriesJson = await categoriesRes.json();
    assert.equal(categoriesJson.success, true);

    const invalidLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bad-email' })
    });
    assert.equal(invalidLoginRes.status, 400);

    const statusRes = await fetch(`${baseUrl}/api/status/canteen`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ canteenId: IDS.canteenA, isOpen: false })
    });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.data.isOpen, false);
    assert.equal(mockIo.emitted.some(e => e.event === 'canteen:status_change'), true);
    assert.equal(mockIo.emitted.some(e => e.event === SOCKET_EVENTS.SHOP_STATUS_UPDATED), true);

    const healthRes = await fetch(`${baseUrl}/api/status`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.success, true);
    assert.ok(healthJson.services?.mongodb);
    assert.ok(healthJson.services?.redis);
  });

  it('protected routes return 401 when Authorization token is missing or invalid', async () => {
    const protectedEndpoints = [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'GET', path: '/api/foods' },
      { method: 'POST', path: '/api/orders' },
      { method: 'GET', path: '/api/orders/my-orders' },
      { method: 'PATCH', path: `/api/orders/${IDS.order1}/cancel` },
      { method: 'GET', path: '/api/canteen-orders' }
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, { method: ep.method });
      assert.equal(res.status, 401, `Expected 401 for ${ep.method} ${ep.path} without token`);
    }

    const badTokenRes = await fetch(`${baseUrl}/api/orders/my-orders`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' }
    });
    assert.equal(badTokenRes.status, 401);
  });

  it('enforces RBAC on PATCH /api/orders/:id/cancel and succeeds for owning student', async () => {
    const ownerToken = jwt.sign({ id: IDS.ownerA }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const studentToken = jwt.sign({ id: IDS.studentA }, process.env.JWT_SECRET, { expiresIn: '1h' });

    const users = {
      [IDS.ownerA]: { _id: IDS.ownerA, role: 'canteen_owner', name: 'Owner' },
      [IDS.studentA]: { _id: IDS.studentA, role: 'student', name: 'Lệ' }
    };

    stubs.patch(User, 'findById', (id) => createMockQuery(users[String(id)] || null));
    stubs.patch(Order, 'findById', () => createMockQuery({
      _id: IDS.order1,
      student: IDS.studentA,
      canteen: IDS.canteenA,
      status: 'Chờ xác nhận',
      async save() { return this; }
    }));

    // Canteen owner cannot hit student-only cancel route
    const forbiddenRes = await fetch(`${baseUrl}/api/orders/${IDS.order1}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ownerToken}` }
    });
    assert.equal(forbiddenRes.status, 403);

    // Owning student cancels pending order successfully
    const okRes = await fetch(`${baseUrl}/api/orders/${IDS.order1}/cancel`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${studentToken}` }
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.success, true);
    assert.equal(okJson.order.status, 'Đã hủy');
    assert.equal(mockIo.emitted.some(e => e.event === 'order:cancelled' && e.room === `canteen_${IDS.canteenA}`), true);
  });

  it('emits shop_status_updated on PUT /api/canteens/:id when isOpen changes and stores Cloudinary image URL in foodController', async () => {
    const ownerToken = jwt.sign({ id: IDS.ownerA }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const adminToken = jwt.sign({ id: '60d5ecb8b5c9c614b8e8b199' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const catId = '60d5ecb8b5c9c614b8e8b220';

    const users = {
      [IDS.ownerA]: { _id: IDS.ownerA, role: 'canteen_owner', name: 'Owner' },
      '60d5ecb8b5c9c614b8e8b199': { _id: '60d5ecb8b5c9c614b8e8b199', role: 'admin', name: 'Admin' }
    };
    stubs.patch(User, 'findById', (id) => createMockQuery(users[String(id)] || null));
    stubs.patch(Canteen, 'findById', () => createMockQuery({ _id: IDS.canteenA, owner: IDS.ownerA, name: 'Căn tin A', isOpen: true }));
    stubs.patch(Canteen, 'findByIdAndUpdate', async (_id, body) => ({
      _id: IDS.canteenA,
      owner: IDS.ownerA,
      name: 'Căn tin A',
      isOpen: Boolean(body.isOpen)
    }));

    const updateCanteenRes = await fetch(`${baseUrl}/api/canteens/${IDS.canteenA}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`
      },
      body: JSON.stringify({ isOpen: false })
    });
    assert.equal(updateCanteenRes.status, 200);
    assert.equal(
      mockIo.emitted.some(e => e.event === SOCKET_EVENTS.SHOP_STATUS_UPDATED && e.payload.isOpen === false),
      true
    );
    assert.equal(
      mockIo.emitted.some(e => e.event === 'canteen:status_change' && e.payload.isOpen === false),
      true
    );

    // Admin overview RBAC: 403 for owner, 200 for admin
    const overviewForbidden = await fetch(`${baseUrl}/api/status/admin/overview`, {
      headers: { Authorization: `Bearer ${ownerToken}` }
    });
    assert.equal(overviewForbidden.status, 403);

    stubs.patch(Order, 'aggregate', async () => []);
    stubs.patch(Order, 'find', () => {
      const q = createMockQuery([]);
      q.limit = () => q;
      return q;
    });
    const overviewOk = await fetch(`${baseUrl}/api/status/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(overviewOk.status, 200);

    // Cloudinary URL in foodController.createFood + food:availability_change socket event
    stubs.patch(Category, 'findById', () => createMockQuery({ _id: catId, isActive: true, canteen: IDS.canteenA }));
    let savedFoodPayload = null;
    stubs.patch(Food, 'create', async (doc) => {
      savedFoodPayload = doc;
      return { _id: IDS.food1, ...doc };
    });
    const cloudUrl = 'https://res.cloudinary.com/demo/image/upload/v1/pho.jpg';
    const createCtx = createMockReqRes({
      user: { _id: IDS.ownerA, role: 'canteen_owner' },
      body: { name: 'Phở bò', price: '35000', canteen: IDS.canteenA, category: catId },
      io: mockIo
    });
    createCtx.req.file = { path: cloudUrl };
    await createFood(createCtx.req, createCtx.res);
    assert.equal(createCtx.res.statusCode, 201);
    assert.equal(savedFoodPayload.image, cloudUrl);

    stubs.patch(Food, 'findById', () => createMockQuery({
      _id: IDS.food1,
      canteen: IDS.canteenA,
      isAvailable: true,
      async save() { return this; }
    }));
    const toggleCtx = createMockReqRes({
      params: { id: IDS.food1 },
      user: { _id: IDS.ownerA, role: 'canteen_owner' },
      body: { isAvailable: false },
      io: mockIo
    });
    await toggleFoodAvailability(toggleCtx.req, toggleCtx.res);
    assert.equal(toggleCtx.res.statusCode, 200);
    assert.equal(
      mockIo.emitted.some(e => e.event === SOCKET_EVENTS.FOOD_AVAILABILITY_CHANGE && e.payload.isAvailable === false),
      true
    );
  });
});
