
"use strict";
/**
 * Local test users (localhost only). Password for all of them: Test1234!
 *   admin@test.com  - HRIS super admin, can also use the Tasks app
 *   ana@test.com / ben@test.com - regular employees (Tasks app + time clock)
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const bcrypt = require("bcryptjs");
const { sequelize } = require("../src/config/database");
require("../src/models");

(async () => {
  if (!["localhost", "127.0.0.1", "::1"].includes(String(process.env.DB_HOST || ""))) {
    console.error("Refusing to run: DB_HOST is not localhost."); process.exit(1);
  }
  const hash = bcrypt.hashSync("Test1234!", 10);
  const q = (sql, r) => sequelize.query(sql, { replacements: r });
  await q(`INSERT INTO roles (id, name, code, created_at, updated_at)
           SELECT gen_random_uuid(), 'Super Admin', 'super_admin', now(), now()
            WHERE NOT EXISTS (SELECT 1 FROM roles WHERE code = 'super_admin')`);
  const people = [
    ["EMP-0001", "Ada", "Admin", "admin@test.com"],
    ["EMP-0002", "Ana", "Reyes", "ana@test.com"],
    ["EMP-0003", "Ben", "Cruz", "ben@test.com"],
  ];
  for (const [code, f, l, email] of people) {
    await q(`INSERT INTO employees (id, employee_code, first_name, last_name, email, employment_type, hire_date,
                                    created_at, updated_at, password_hash, email_verified, is_active, status, must_change_password)
             SELECT gen_random_uuid(), :code, :f, :l, :email, 'regular', '2025-01-01', now(), now(), :hash, true, true, 'active', false
              WHERE NOT EXISTS (SELECT 1 FROM employees WHERE email = :email)`, { code, f, l, email, hash });
  }
  await q(`INSERT INTO hris_users (id, employee_id, role_id, is_active)
           SELECT gen_random_uuid(), e.id, r.id, true FROM employees e, roles r
            WHERE e.email = 'admin@test.com' AND r.code = 'super_admin'
              AND NOT EXISTS (SELECT 1 FROM hris_users h WHERE h.employee_id = e.id)`);
  console.log("Test users ready. Password: Test1234!");
  await sequelize.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
