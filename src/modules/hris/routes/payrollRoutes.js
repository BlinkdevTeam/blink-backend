// src/modules/hris/routes/payrollRoutes.js
"use strict";

const express = require("express");
const router = express.Router();

const requirePermission = require("../../../middleware/auth/middleware/requirePermission");
const payroll = require("../controllers/payrollController");

// /api/payroll is mounted behind `protect` in server.js.
// super_admin always passes requirePermission.

// Periods
router.get("/periods", requirePermission("payroll.view"), payroll.listPeriods);
router.post(
  "/periods",
  requirePermission("payroll.process"),
  payroll.createPeriod,
);

// Processing
router.post(
  "/periods/:id/process",
  requirePermission("payroll.process"),
  payroll.process,
);
router.get(
  "/periods/:id/items",
  requirePermission("payroll.view"),
  payroll.listItems,
);
router.patch(
  "/items/:id",
  requirePermission("payroll.process"),
  payroll.updateItem,
);

// Approval
router.post(
  "/periods/:id/submit",
  requirePermission("payroll.process"),
  payroll.submit,
);
router.post(
  "/periods/:id/approve",
  requirePermission("payroll.approve"),
  payroll.approve,
);
router.post(
  "/periods/:id/return",
  requirePermission("payroll.approve"),
  payroll.returnForCorrection,
);

// Disbursement
router.post(
  "/items/:id/pay",
  requirePermission("payroll.pay"),
  payroll.markPaid,
);
router.post(
  "/periods/:id/pay-all",
  requirePermission("payroll.pay"),
  payroll.markAllPaid,
);

// Reports
router.get(
  "/thirteenth-month",
  requirePermission("payroll.view"),
  payroll.thirteenthMonth,
);

module.exports = router;
