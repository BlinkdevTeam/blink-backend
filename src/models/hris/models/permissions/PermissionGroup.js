"use strict";

const { DataTypes } = require("sequelize");
const { sequelize } = require("../../../../config/database");

const DEFAULT_PERMISSION_GROUPS = [
  {
    id: "172e1c6a-ddef-4b77-bfc2-701919e93529",
    name: "Employee",
    description: "Permissions for regular employees",
  },
  {
    id: "532e914e-3f09-40a6-9d2e-5ebb42c37125",
    name: "Finance",
    description: "Permissions for finance and payroll operations",
  },
  {
    id: "b033faab-1433-4538-9406-9e4f4c60c6ba",
    name: "Admin",
    description: "Permissions for system and company administration",
  },
  {
    id: "b1e3a2de-4e4b-4344-802d-5d152382e291",
    name: "General",
    description: "Permissions available to all roles",
  },
  {
    id: "d89522f8-03f9-47d9-a24a-b4412deda7e5",
    name: "Manager",
    description: "Permissions for managers and team leaders",
  },
];

const PermissionGroup = sequelize.define(
  "PermissionGroup",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },

    name: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
    },

    description: {
      type: DataTypes.TEXT,
    },
  },
  {
    tableName: "permission_groups",
    underscored: true,
    timestamps: true,
    hooks: {
      afterSync: async () => {
        const count = await PermissionGroup.count();

        if (count === 0) {
          await PermissionGroup.bulkCreate(DEFAULT_PERMISSION_GROUPS, {
            ignoreDuplicates: true,
          });

          console.log(
            `✅ Seeded ${DEFAULT_PERMISSION_GROUPS.length} default permission groups.`,
          );
        }
      },
    },
  },
);

module.exports = PermissionGroup;
