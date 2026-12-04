"use strict";

const multer = require("multer");
const multerS3 = require("multer-s3");
const { randomUUID } = require("crypto");
const { s3, BUCKET, PREFIX } = require("../../../config/doSpaces");

const upload = multer({
  storage: multerS3({
    s3,
    bucket: BUCKET,
    acl: "public-read",
    contentType: multerS3.AUTO_CONTENT_TYPE,
    key: (req, file, cb) => {
      const safeName = file.originalname.replace(/[^\w.\-]+/g, "_");
      cb(null, `${PREFIX}/${randomUUID()}-${safeName}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
});

module.exports = upload;
