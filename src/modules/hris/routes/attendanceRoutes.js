// src/modules/hris/routes/attendanceRoutes.js
"use strict";

const express = require("express");
const router = express.Router();

const requireSuperAdmin = require("../../../middleware/auth/middleware/roleMiddleware");
const attendanceCtrl = require("../controllers/attendanceController");
const requirePermission = require("../../../middleware/auth/middleware/requirePermission");
const records = require("../controllers/attendanceRecordsController");

// Note: /api/attendance is already mounted behind `protect` in server.js,
// so every route below already requires a valid access token.

// ── NEW: daily records built from time-clock scans, with audited corrections ──
router.get("/", requirePermission("attendance.view_all"), records.list);
router.get("/punches", requirePermission("attendance.view_all"), records.punches);
router.post("/", requirePermission("attendance.correct"), records.create);
router.patch("/:id", requirePermission("attendance.correct"), records.update);

// ── READ (original) ──
router.get(
  "/employee/:employeeId/:date",
  attendanceCtrl.getRecordByEmployeeAndDate,
);

// ── CLOCK IN/OUT (any authenticated user, presumably self-service) ──
router.post("/clock-in", attendanceCtrl.clockIn);
router.put("/:id/break-start", attendanceCtrl.startBreak);
router.put("/:id/break-end", attendanceCtrl.endBreak);
router.put("/:id/clock-out", attendanceCtrl.clockOut);

// ── HR CORRECTIONS / DELETE — Super Admin only ──
router.put("/:id/correct", requireSuperAdmin, attendanceCtrl.correctRecord);
router.delete("/:id", requirePermission("attendance.correct"), records.remove);

module.exports = router;
