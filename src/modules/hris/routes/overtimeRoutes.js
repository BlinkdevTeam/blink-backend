"use strict";

const { Router } = require("express");
const requirePermission = require("../../../middleware/auth/middleware/requirePermission");
const c = require("../controllers/overtimeController");

const router = Router();
router.get("/",              requirePermission("attendance.view_all"), c.list);
router.patch("/:id/status",  requirePermission("attendance.correct"),  c.setStatus);

module.exports = router;
