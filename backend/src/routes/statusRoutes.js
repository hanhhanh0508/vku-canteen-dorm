const express = require('express');
const router = express.Router();
const upload = require('../middlewares/uploadMiddleware');
const { protect, authorize } = require('../middlewares/authMiddleware');
const {
  getSystemStatus,
  getAdminOrderOverview,
  uploadImage,
  updateCanteenStatus,
  updateFoodAvailability
} = require('../controllers/statusController');

// Health check probe cho Cloud PaaS (Render / Railway) & Giám sát dịch vụ
router.get('/', getSystemStatus);

// Thống kê tổng quan đơn hàng toàn hệ thống (Admin Dashboard)
router.get('/admin/overview', protect, authorize('admin'), getAdminOrderOverview);

// Route tải lên hình ảnh đơn (key form-data là 'image')
router.post('/upload', upload.single('image'), uploadImage);

// Route cập nhật trạng thái hoạt động Căn tin (Realtime)
router.patch('/canteen', updateCanteenStatus);

// Route cập nhật trạng thái món ăn còn/hết (Realtime)
router.patch('/food', updateFoodAvailability);

module.exports = router;
