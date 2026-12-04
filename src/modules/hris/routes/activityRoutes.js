// src/modules/hris/routes/activityRoutes.js
"use strict";

const express = require("express");
const router = express.Router();
const activityCtrl = require("../controllers/activityController");

router.get("/recent", activityCtrl.getRecent);

module.exports = router;
