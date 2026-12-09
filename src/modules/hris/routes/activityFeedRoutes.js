// src/modules/hris/routes/activityFeedRoutes.js
"use strict";

const express = require("express");
const router = express.Router();

const feed = require("../controllers/activityFeedController");

// Mounted behind `protect` in server.js. Pay, salary and document activity is
// filtered out inside the controller unless the caller is a super admin.
router.get("/", feed.recent);

module.exports = router;
