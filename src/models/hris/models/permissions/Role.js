"use strict";

const { DataTypes } = require("sequelize");
const { sequelize } = require("../../../../config/database");

// Default roles seeded when the table is first created.
// IDs are kept fixed so existing references stay valid.
// created_at / updated_at are intentionally omitted — Sequelize fills them with "now".
const DEFAULT_ROLES = [
  {
    id: "e1a53220-0bf7-47f0-8f5f-3631f0b74efb",
    name: "Super Admin",
    code: "super_admin",
    description: "Full system access",
    is_system: true,
  },
  {
    id: "a08125b1-0437-4303-bd26-34cc0912a308",
    name: "Admin",
    code: "admin",
    description:
      "An administrator in a company manages daily office operations and provides support to ensure that business activities run smoothly and efficiently.",
    is_system: false,
  },
  {
    id: "a95117a9-0a5e-4693-a161-b2ae85debd56",
    name: "Manager",
    code: "manager",
    description:
      "A manager in a company leads a team, oversees daily operations, and connects frontline staff with upper management to achieve business goals.",
    is_system: false,
  },
  {
    id: "c73d9ddc-0281-4853-b6f0-74779f014b17",
    name: "Finance",
    code: "finance",
    description:
      "Finance is the backbone of a company, responsible for managing money, guiding strategic choices, and keeping the business solvent.",
    is_system: false,
  },
  {
    id: "f6fda2a4-5cb4-4ffe-a878-2e47f06a24a7",
    name: "Employee",
    code: "employee",
    description:
      "An employee is a professional hired by a company to perform specific tasks, meet goals, and support business operations in exchange for regular compensation",
    is_system: false,
  },
];

const Role = sequelize.define(
  "Role",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },

    name: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    code: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
    },

    description: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    is_system: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },

    created_by: {
      type: DataTypes.UUID,
      allowNull: true,
    },
  },
  {
    tableName: "roles",
    timestamps: true,
    underscored: true,
    hooks: {
      // Runs after the table is created/synced.
      // Only seeds when the table is empty, so it never re-adds
      // roles someone deleted on purpose.
      afterSync: async () => {
        const count = await Role.count();
        if (count === 0) {
          await Role.bulkCreate(DEFAULT_ROLES, { ignoreDuplicates: true });
          console.log(`✅ Seeded ${DEFAULT_ROLES.length} default roles.`);
        }
      },
    },
  },
);

module.exports = Role;
