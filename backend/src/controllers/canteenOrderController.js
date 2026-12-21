
const mongoose = require('mongoose');

const Order = require('../models/Order');
const Canteen = require('../models/Canteen');

// Dung chung trang thai voi Order.js va constants.js
const APP_CONSTANTS = require('../../public/js/constants');

const STATUS = Object.freeze({
  ...APP_CONSTANTS.ORDER_STATUS
});
const { SOCKET_EVENTS } = APP_CONSTANTS;

// Quy trinh xu ly don hang cua chu canteen
const TRANSITIONS = Object.freeze({
  [STATUS.PENDING]: STATUS.PREPARING,
  [STATUS.PREPARING]: STATUS.READY
});

// Kiem tra ObjectId MongoDB
const validId = (id) =>
  typeof id === 'string' &&
  /^[a-f\d]{24}$/i.test(id);

// Tra ve thong bao loi
const fail = (res, code, message) =>
  res.status(code).json({
    success: false,
    message
  });

// Vietnam business day (UTC+7), independent of the server/container timezone.
const getVietnamDay = (now = new Date()) => {
  const offset = 7 * 60 * 60 * 1000;
  const shifted = new Date(now.getTime() + offset);
  const start = new Date(Date.UTC(
    shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()
  ) - offset);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};

// GET /api/canteen-orders?canteenId=...&summary=true
// Aggregate on MongoDB: no order history needs to be sent to the client.
const getOrderSummary = async (canteenFilter, now = new Date()) => {
  const { start, end } = getVietnamDay(now);
  const [summary] = await Order.aggregate([
    { $match: { canteen: canteenFilter } },
    {
      $group: {
        _id: null,
        todayOrders: {
          $sum: { $cond: [
            { $and: [{ $gte: ['$createdAt', start] }, { $lt: ['$createdAt', end] }] },
            1, 0
          ] }
        },
        pendingOrders: {
          $sum: { $cond: [
            { $in: ['$status', [STATUS.PENDING, STATUS.PREPARING]] }, 1, 0
          ] }
        },
        completedRevenue: {
          $sum: { $cond: [
            { $eq: ['$status', STATUS.COMPLETED] }, '$totalAmount', 0
          ] }
        }
      }
    },
    { $project: { _id: 0, todayOrders: 1, pendingOrders: 1, completedRevenue: 1 } }
  ]);
  return summary || { todayOrders: 0, pendingOrders: 0, completedRevenue: 0 };
};

// GET /api/canteen-orders?canteenId=...&status=...
const getCanteenOrders = async (req, res) => {
  try {
    const filter = {};

    // Loc don theo canteen
    if (req.query.canteenId !== undefined) {
      if (!validId(req.query.canteenId)) {
        return fail(res, 400, 'Invalid canteen ID');
      }

      const canteen = await Canteen.findById(
        req.query.canteenId
      );

      if (!canteen) {
        return fail(res, 404, 'Canteen not found');
      }

      // Chi chu canteen moi duoc xem don cua quan
      if (
        String(canteen.owner) !== String(req.user._id)
      ) {
        return fail(
          res,
          403,
          'You do not own this canteen'
        );
      }

      filter.canteen = canteen._id;

    } else {
      // Neu khong truyen canteenId
      // chi lay don tu canteen ma user so huu
      const ownedIds = await Canteen.find({
        owner: req.user._id
      }).distinct('_id');

      filter.canteen = { $in: ownedIds };
    }

    // Reuse existing owner authorization above for the summary response.
    if (req.query.summary === 'true') {
      return res.status(200).json({
        success: true,
        data: await getOrderSummary(filter.canteen)
      });
    }

    // Loc theo trang thai don hang
    if (req.query.status !== undefined) {
      if (
        !Object.values(STATUS).includes(req.query.status)
      ) {
        return fail(
          res,
          400,
          'Invalid order status'
        );
      }

      filter.status = req.query.status;
    }

    const orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: orders.length,
      data: orders
    });

  } catch (error) {
    console.error('getCanteenOrders:', error);

    return fail(
      res,
      500,
      'Unable to retrieve canteen orders'
    );
  }
};

// PATCH /api/canteen-orders/:id/status
const updateCanteenOrderStatus = async (req, res) => {
  try {
    // Kiem tra ID don hang
    if (!validId(req.params.id)) {
      return fail(res, 400, 'Invalid order ID');
    }

    const nextStatus = req.body?.status;

    // Chu canteen chi duoc chuyen sang 2 trang thai
    if (
      ![STATUS.PREPARING, STATUS.READY].includes(nextStatus)
    ) {
      return fail(
        res,
        400,
        'Canteen can only change orders to Preparing or Ready for Delivery'
      );
    }

    // Tim don hang
    const order = await Order.findById(req.params.id);

    if (!order) {
      return fail(res, 404, 'Order not found');
    }

    // Xac dinh canteen tu don hang
    const canteen = await Canteen.findById(
      order.canteen
    );

    if (!canteen) {
      return fail(res, 404, 'Canteen not found');
    }

    // Kiem tra quyen so huu canteen
    if (
      String(canteen.owner) !== String(req.user._id)
    ) {
      return fail(
        res,
        403,
        'You cannot manage orders from another canteen'
      );
    }

    // Kiem tra chuyen trang thai hop le
    if (TRANSITIONS[order.status] !== nextStatus) {
      return fail(
        res,
        409,
        'Invalid order status transition'
      );
    }

    // Cap nhat atomic de tranh xu ly trung don
    const updated = await Order.findOneAndUpdate(
      {
        _id: order._id,
        canteen: canteen._id,
        status: order.status
      },
      {
        $set: {
          status: nextStatus
        }
      },
      {
        new: true,
        runValidators: true
      }
    );

    if (!updated) {
      return fail(
        res,
        409,
        'Order was updated by another request. Please refresh.'
      );
    }

    // Phát sự kiện Socket.io Real-time cho Sinh viên, Căn tin và Shipper
    const io = req.app.get('io');
    if (io) {
      const statusPayload = {
        orderId: String(updated._id),
        studentId: String(updated.student),
        canteenId: String(canteen._id),
        canteenName: canteen.name,
        dormBlock: updated.dormBlock,
        dormBuilding: updated.dormBlock,
        roomNumber: updated.roomNumber,
        status: updated.status,
        timestamp: new Date()
      };

      if (updated.student) {
        const studentRoom = `student_${updated.student}`;
        io.to(studentRoom).emit(SOCKET_EVENTS.ORDER_STATUS_UPDATED, statusPayload);
        io.to(studentRoom).emit('order_status_changed', statusPayload);
      }

      io.to(`canteen_${canteen._id}`).emit(SOCKET_EVENTS.ORDER_STATUS_UPDATED, statusPayload);

      if (nextStatus === STATUS.READY) {
        io.to('shippers_dorm_vku').emit(SOCKET_EVENTS.ORDER_READY, {
          ...statusPayload,
          order: updated
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Order status updated successfully',
      data: updated
    });

  } catch (error) {
    if (
      error instanceof mongoose.Error.ValidationError
    ) {
      return fail(
        res,
        400,
        'Order status does not match the schema'
      );
    }

    console.error('updateCanteenOrderStatus:', error);

    return fail(
      res,
      500,
      'Unable to update order status'
    );
  }
};

module.exports = {
  getCanteenOrders,
  updateCanteenOrderStatus,
  getVietnamDay,
  getOrderSummary,
  STATUS
};
