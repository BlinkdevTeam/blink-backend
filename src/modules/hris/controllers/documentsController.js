"use strict";

const { Document } = require("../../../models");

exports.create = async (req, res) => {
  try {
    const { employee_id, category } = req.body;
    if (!employee_id)
      return res.status(400).json({ message: "employee_id is required." });
    if (!req.file)
      return res.status(400).json({ message: "No file uploaded." });

    const doc = await Document.create({
      employee_id,
      uploaded_by: req.user?.id || null,
      category: category || "general",
      original_name: req.file.originalname,
      storage_key: req.file.key,
      url: req.file.location,
      mime_type: req.file.mimetype,
      size_bytes: req.file.size,
    });

    res.status(201).json({ document: doc });
  } catch (err) {
    console.error("documents.create", err);
    res.status(500).json({ message: "Could not save the document." });
  }
};

exports.list = async (req, res) => {
  try {
    const { employee_id } = req.query;
    const where = employee_id ? { employee_id } : {};
    const docs = await Document.findAll({
      where,
      order: [["createdAt", "DESC"]],
    });
    res.json({ documents: docs });
  } catch (err) {
    console.error("documents.list", err);
    res.status(500).json({ message: "Could not load documents." });
  }
};

// DELETE /api/documents/:id
exports.remove = async (req, res) => {
  try {
    const { id } = req.params;
    const doc = await Document.findByPk(id);
    if (!doc) return res.status(404).json({ message: "Document not found." });

    await doc.destroy(); // soft-delete, since the model is `paranoid: true`
    res.json({ message: "Document deleted." });
  } catch (err) {
    console.error("documents.remove", err);
    res.status(500).json({ message: "Could not delete the document." });
  }
};
