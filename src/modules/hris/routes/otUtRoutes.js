"use strict";

const express = require("express");
const router = express.Router();

const {
  requireRole,
} = require("../../../middleware/auth/middleware/roleMiddleware");
const controller = require("../controllers/otUtController");

// /api/ot-ut-records is mounted behind `protect` in server.js.
const canManageAttendance = requireRole("super_admin", "hr_admin");

router.get("/", canManageAttendance, controller.getOtUtRecords);
router.put("/:id/approve", canManageAttendance, controller.approveOtUtRecord);

module.exports = router;
