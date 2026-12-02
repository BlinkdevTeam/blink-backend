"use strict";

const { Router } = require("express");
const requirePermission = require("../../../middleware/auth/middleware/requirePermission");
const c = require("../controllers/leaveRequestsController");

const router = Router();
router.get("/",             requirePermission("leave.view_all"),   c.list);
router.patch("/:id/status", requirePermission("leave.approve_all"), c.setStatus);

module.exports = router;
