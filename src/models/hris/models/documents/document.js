"use strict";

const { DataTypes } = require("sequelize");
const { sequelize } = require("../../../../config/database");

const Document = sequelize.define(
  "Document",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    employee_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    uploaded_by: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    category: {
      // e.g. "leave_attachment", "government_id", "contract", "performance_review"
      type: DataTypes.STRING(50),
      allowNull: false,
      defaultValue: "general",
    },
    original_name: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    // key/path inside the Space, e.g. "hris/documents/<uuid>-payslip.pdf"
    storage_key: {
      type: DataTypes.STRING(500),
      allowNull: false,
    },
    url: {
      type: DataTypes.STRING(1000),
      allowNull: false,
    },
    mime_type: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    size_bytes: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: "active",
    },
    deleted_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: "documents",
    paranoid: true,
    deletedAt: "deleted_at",
  },
);

module.exports = Document;
