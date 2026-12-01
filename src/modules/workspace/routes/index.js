"use strict";

// Everything the Tasks app talks to. Mounted at /api/workspace in server.js, so the
// Tasks frontend's VITE_API_URL must end in /api/workspace.
const { Router } = require("express");
const router = Router();

router.use(require("./projectStatuses"));  // custom status labels per project
router.use(require("./attachments"));      // files attached to tasks
router.use(require("./projectEdit"));      // rename / edit a project
router.use("/portal", require("./portal")); // employee self-service: leave, overtime, attendance

router.get("/", (_req, res) => {
  res.json({ message: "BCS Tasks API is running" });
});
router.use("/health", require("./health"));
router.use("/auth", require("./auth"));
router.use("/projects", require("./projects"));
router.use("/tasks", require("./tasks"));
router.use("/employees", require("./employees"));

module.exports = router;
