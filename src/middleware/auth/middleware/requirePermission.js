"use strict";

const { sequelize } = require("../../../config/database");

// The old HRIS schema links roles to a `permissions` table (role_permissions.permission_id).
// Older local copies stored the permission text directly (role_permissions.permission).
// Work out which one this database has, once.
let shape;
async function detect() {
  if (shape) return shape;
  const [cols] = await sequelize.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'role_permissions' AND column_name IN ('permission_id', 'permission')`
  );
  shape = cols.some((c) => c.column_name === "permission_id") ? "id" : "text";
  return shape;
}

/**
 * requirePermission("leave.configure", ...)
 * Must run after `protect` (needs req.user.id). Passes when the signed-in HRIS user's role
 * is super_admin or holds at least one of the listed permission codes.
 */
module.exports = function requirePermission(...permissions) {
  return async function (req, res, next) {
    try {
      if (!req.user?.id) return res.sendStatus(401);
      const kind = await detect();

      const [rows] = await sequelize.query(
        kind === "id"
          ? `SELECT 1
               FROM hris_users hu
               JOIN roles r ON r.id = hu.role_id
          LEFT JOIN role_permissions rp ON rp.role_id = hu.role_id
          LEFT JOIN permissions p ON p.id = rp.permission_id AND p.code = ANY(ARRAY[:perms]::text[])
              WHERE hu.employee_id = :id AND hu.is_active = true
                AND (r.code = 'super_admin' OR r.name = 'super_admin' OR p.id IS NOT NULL)
              LIMIT 1`
          : `SELECT 1
               FROM hris_users hu
               JOIN roles r ON r.id = hu.role_id
          LEFT JOIN role_permissions rp ON rp.role_id = hu.role_id AND rp.permission = ANY(ARRAY[:perms]::text[])
              WHERE hu.employee_id = :id AND hu.is_active = true
                AND (r.name = 'super_admin' OR rp.id IS NOT NULL)
              LIMIT 1`,
        { replacements: { id: req.user.id, perms: permissions } }
      );

      if (!rows.length) {
        return res.status(403).json({ message: "You do not have permission to do this." });
      }
      next();
    } catch (err) {
      console.error("requirePermission error:", err);
      res.status(500).json({ message: "Authorization error" });
    }
  };
};
