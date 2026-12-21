const mongoose = require('mongoose');
const Order = require('../models/Order');
const { ORDER_STATUS, SOCKET_EVENTS } = require('../../public/js/constants');

const MONGO_READY_STATES = Object.freeze({
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting'
});

function formatUptime(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${secs}s`);
  return parts.join(' ');
}

async function checkRedisStatus(io) {
  const adapter = io?.of?.('/')?.adapter;
  const pubClient = adapter?.pubClient;

  if (!pubClient || typeof pubClient.ping !== 'function') {
    return {
      status: 'in-memory',
      connected: false,
      mode: 'in-memory-fallback',
      ping: null,
      message: 'Socket.io đang chạy chế độ dự phòng In-memory (không có Redis Adapter)'
    };
  }

  let timeoutId;
  try {
    const pingResult = await Promise.race([
      pubClient.ping(),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('Redis ping timeout')), 1500);
      })
    ]);

    const isPong = String(pingResult).toUpperCase() === 'PONG';
    return {
      status: isPong ? 'connected' : 'degraded',
      connected: isPong,
      mode: 'redis-adapter',
      ping: String(pingResult),
      clientStatus: pubClient.status || 'ready'
    };
  } catch (error) {
    return {
      status: 'disconnected',
      connected: false,
      mode: 'redis-adapter',
      ping: 'FAILED',
      clientStatus: pubClient.status || 'error',
      error: error.message
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

// Health check & Cloud Observability: GET /api/status
exports.getSystemStatus = async (req, res) => {
  try {
    const mongoReadyState = mongoose.connection?.readyState ?? 0;
    const mongoStatus = MONGO_READY_STATES[mongoReadyState] || 'unknown';
    const mongoConnected = mongoReadyState === 1;

    const io = req.app.get('io');
    const redis = await checkRedisStatus(io);

    const uptimeSeconds = Number(process.uptime().toFixed(2));
    const memUsage = process.memoryUsage();
    const overallStatus = mongoConnected && redis.connected
      ? 'healthy'
      : (mongoConnected ? 'degraded' : 'initializing');

    return res.status(200).json({
      success: true,
      status: overallStatus,
      service: 'VKU Canteen & Dorm Delivery API',
      environment: process.env.NODE_ENV || 'development',
      uptimeSeconds,
      uptime: formatUptime(uptimeSeconds),
      timestamp: new Date().toISOString(),
      services: {
        mongodb: {
          status: mongoStatus,
          connected: mongoConnected,
          readyState: mongoReadyState
        },
        redis
      },
      cloud: {
        storage: process.env.CLOUDINARY_CLOUD_NAME ? 'cloudinary' : 'local-uploads',
        realtimeAdapter: redis.mode
      },
      memory: {
        rssMB: Number((memUsage.rss / 1048576).toFixed(2)),
        heapUsedMB: Number((memUsage.heapUsed / 1048576).toFixed(2))
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      status: 'error',
      message: 'Lỗi kiểm tra trạng thái hệ thống: ' + error.message
    });
  }
};

// Thống kê tổng quan đơn hàng toàn hệ thống cho Admin: GET /api/status/admin/overview
exports.getAdminOrderOverview = async (req, res) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [statusCounts, revenueAgg, todayAgg, recentOrders] = await Promise.all([
      Order.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      Order.aggregate([
        { $match: { status: ORDER_STATUS.COMPLETED } },
        { $group: { _id: null, totalRevenue: { $sum: '$totalAmount' } } }
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: startOfToday } } },
        {
          $group: {
            _id: null,
            todayOrders: { $sum: 1 },
            todayRevenue: {
              $sum: {
                $cond: [{ $eq: ['$status', ORDER_STATUS.COMPLETED] }, '$totalAmount', 0]
              }
            }
          }
        }
      ]),
      Order.find()
        .select('student canteen shipper totalAmount dormBlock roomNumber status createdAt')
        .populate('student', 'name')
        .populate('canteen', 'name')
        .populate('shipper', 'name')
        .sort({ createdAt: -1 })
        .limit(8)
        .lean()
    ]);

    const countByStatus = {};
    let totalOrders = 0;
    for (const entry of statusCounts) {
      countByStatus[entry._id] = entry.count;
      totalOrders += entry.count;
    }

    const pending = countByStatus[ORDER_STATUS.PENDING] || 0;
    const preparing = countByStatus[ORDER_STATUS.PREPARING] || 0;
    const ready = countByStatus[ORDER_STATUS.READY] || 0;
    const delivering = countByStatus[ORDER_STATUS.DELIVERING] || 0;
    const completed = countByStatus[ORDER_STATUS.COMPLETED] || 0;
    const cancelled = countByStatus[ORDER_STATUS.CANCELLED] || 0;

    return res.status(200).json({
      success: true,
      data: {
        totalOrders,
        activeOrders: pending + preparing + ready + delivering,
        pending,
        preparing,
        ready,
        delivering,
        completed,
        cancelled,
        totalRevenue: revenueAgg[0]?.totalRevenue || 0,
        todayOrders: todayAgg[0]?.todayOrders || 0,
        todayRevenue: todayAgg[0]?.todayRevenue || 0,
        recentOrders
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi lấy thống kê đơn hàng hệ thống: ' + error.message
    });
  }
};

// Test upload ảnh và trả về đường dẫn file
exports.uploadImage = (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng chọn file hình ảnh để tải lên!'
      });
    }

    // Hỗ trợ cả Cloudinary (path / secure_url / url là HTTPS) lẫn diskStorage cục bộ
    const rawUrl = req.file.path || req.file.secure_url || req.file.url;
    const imageUrl = rawUrl && /^https?:\/\//i.test(String(rawUrl).trim())
      ? String(rawUrl).trim()
      : `/uploads/${req.file.filename}`;

    return res.status(200).json({
      success: true,
      message: 'Tải ảnh lên thành công!',
      data: {
        filename: req.file.filename,
        path: imageUrl,
        size: req.file.size
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi server khi upload ảnh: ' + error.message
    });
  }
};

// Cập nhật trạng thái Căn tin (Mở cửa / Đóng cửa) & bắn Socket Realtime
exports.updateCanteenStatus = async (req, res) => {
  try {
    const { canteenId, canteenName, isOpen } = req.body;

    if (canteenId === undefined || isOpen === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ canteenId và isOpen (true/false)!'
      });
    }

    const payload = {
      canteenId: String(canteenId),
      canteenName: canteenName || '',
      isOpen: Boolean(isOpen),
      updatedAt: new Date()
    };

    const io = req.app.get('io');
    if (io) {
      // Phát chuẩn APP_CONSTANTS.SOCKET_EVENTS.SHOP_STATUS_UPDATED và giữ alias tương thích
      io.emit(SOCKET_EVENTS.SHOP_STATUS_UPDATED, payload);
      if (SOCKET_EVENTS.SHOP_STATUS_UPDATED !== 'canteen:status_change') {
        io.emit('canteen:status_change', payload);
      }
    }

    return res.status(200).json({
      success: true,
      message: `Cập nhật trạng thái Căn tin thành ${isOpen ? 'MỞ CỬA' : 'ĐÓNG CỬA'} thành công!`,
      data: { canteenId, isOpen: Boolean(isOpen) }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi server khi cập nhật trạng thái căn tin: ' + error.message
    });
  }
};

// Cập nhật trạng thái Món ăn (Còn món / Hết món) & bắn Socket Realtime
exports.updateFoodAvailability = async (req, res) => {
  try {
    const { foodId, canteenId, isAvailable } = req.body;

    if (foodId === undefined || isAvailable === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng cung cấp đầy đủ foodId và isAvailable (true/false)!'
      });
    }

    const io = req.app.get('io');
    if (io) {
      io.emit(SOCKET_EVENTS.FOOD_AVAILABILITY_CHANGE, {
        foodId: String(foodId),
        ...(canteenId ? { canteenId: String(canteenId) } : {}),
        isAvailable: Boolean(isAvailable),
        updatedAt: new Date()
      });
    }

    return res.status(200).json({
      success: true,
      message: `Cập nhật trạng thái món ăn thành ${isAvailable ? 'CÒN HÀNG' : 'HẾT HÀNG'} thành công!`,
      data: { foodId, isAvailable: Boolean(isAvailable) }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Lỗi server khi cập nhật trạng thái món ăn: ' + error.message
    });
  }
};
