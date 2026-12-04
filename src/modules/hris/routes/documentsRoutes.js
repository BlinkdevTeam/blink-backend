"use strict";

const router = require("express").Router();
const upload = require("../middleware/documentUpload");
const c = require("../controllers/documentsController");

router.get("/", c.list);
router.post("/", upload.single("file"), c.create);
router.delete("/:id", c.remove);

module.exports = router;
