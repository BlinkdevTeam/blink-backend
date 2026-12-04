"use strict";
/**
 * Additive schema migration for the merged HRIS + Tasks backend.
 *   npm run migrate            -> applies it
 *   npm run migrate -- --dry   -> prints what it would run, changes nothing
 * Safe to run more than once. It never drops tables or columns; the only removals are
 * the duplicate unique constraints on leave_types.name that sync({alter:true}) piled up.
 * Take a database backup before running it against a live database.
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { sequelize } = require("../src/config/database");
require("../src/models");

const DRY = process.argv.includes("--dry");

// Safety: anything other than a local database needs an explicit --yes.
const host = String(process.env.DB_HOST || "");
const isLocal = ["localhost", "127.0.0.1", "::1"].includes(host);
if (!isLocal && !DRY && !process.argv.includes("--yes")) {
  console.error(`This would change the database "${process.env.DB_NAME}" on ${host}.`);
  console.error("Take a backup first, then re-run with:  npm run migrate -- --yes");
  console.error("(Use  npm run migrate -- --dry  to preview without changing anything.)");
  process.exit(1);
}
console.log(`Target: ${process.env.DB_NAME} on ${host}\n`);

const STEPS = [
  ["employees: login fields for the Tasks app", `
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT false;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER DEFAULT 0;
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
    -- anyone who already has a password has signed in to HRIS, so let them into Tasks too
    UPDATE employees SET email_verified = true WHERE password_hash IS NOT NULL AND email_verified IS NOT TRUE;`],

  ["attendance: scan log + correction columns", `
    CREATE TABLE IF NOT EXISTS time_punches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      employee_id UUID NOT NULL REFERENCES employees(id) ON UPDATE CASCADE ON DELETE CASCADE,
      punched_at TIMESTAMPTZ NOT NULL,
      work_date DATE NOT NULL,
      source VARCHAR(20) NOT NULL DEFAULT 'timeclock',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE INDEX IF NOT EXISTS time_punches_emp_date_idx ON time_punches (employee_id, work_date);
    ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS source VARCHAR(20);
    ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS corrected_by VARCHAR(255);
    ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS corrected_at TIMESTAMPTZ;
    ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS correction_reason VARCHAR(255);
    ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS remarks VARCHAR(255);`],

  ["overtime: from/to times", `
    ALTER TABLE ot_ut_records ADD COLUMN IF NOT EXISTS time_from TIME;
    ALTER TABLE ot_ut_records ADD COLUMN IF NOT EXISTS time_to TIME;`],

  ["employees: job title and date of birth (used by the HRIS employee form)", `
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS job_title VARCHAR(150);
    ALTER TABLE employees ADD COLUMN IF NOT EXISTS dob DATE;`],

  ["leave requests: start/end time (whole day 08:00-17:00, half day morning/afternoon)", `
    ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS start_time TIME;
    ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS end_time TIME;`],

  ["leave types: accrual fields", `
    ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS accrual_type VARCHAR(10) NOT NULL DEFAULT 'upfront';
    ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE leave_types ADD COLUMN IF NOT EXISTS earn_after_months INTEGER NOT NULL DEFAULT 0;`],

  ["leave balances: allow half days", `
    ALTER TABLE leave_balances ALTER COLUMN allocated_days TYPE NUMERIC(6,2);
    ALTER TABLE leave_balances ALTER COLUMN used_days TYPE NUMERIC(6,2);
    ALTER TABLE leave_balances ALTER COLUMN remaining_days TYPE NUMERIC(6,2);`],

  ["leave_types: remove duplicate unique constraints on name (keeps leave_types_name_key)", `
    DO $$
    DECLARE c record;
    BEGIN
      FOR c IN
        SELECT conname FROM pg_constraint
         WHERE conrelid = 'leave_types'::regclass AND contype = 'u'
           AND conname ~ '^leave_types_name_key[0-9]+$'
      LOOP
        EXECUTE format('ALTER TABLE leave_types DROP CONSTRAINT %I', c.conname);
      END LOOP;
    END $$;`],

  ["permissions: codes the new Time & Leave screens check (assign them to roles in the Roles page)", `
    INSERT INTO permission_groups (id, name, description, created_at, updated_at)
      SELECT gen_random_uuid(), 'Time & Leave', 'Attendance, overtime and leave', now(), now()
       WHERE NOT EXISTS (SELECT 1 FROM permission_groups WHERE name = 'Time & Leave');
    INSERT INTO permissions (id, group_id, code, name, module, action, scope, created_at, updated_at)
      SELECT gen_random_uuid(), (SELECT id FROM permission_groups WHERE name = 'Time & Leave'), v.code, v.name, v.module, v.action, v.scope, now(), now()
        FROM (VALUES
          ('attendance.view_all',  'View all attendance',        'attendance', 'view',      'all'),
          ('attendance.correct',   'Correct attendance records', 'attendance', 'correct',   'all'),
          ('leave.view_all',       'View all leave',             'leave',      'view',      'all'),
          ('leave.view_dept',      'View department leave',      'leave',      'view',      'dept'),
          ('leave.approve_all',    'Approve leave requests',     'leave',      'approve',   'all'),
          ('leave.configure',      'Configure leave types',      'leave',      'configure', 'all')
        ) AS v(code, name, module, action, scope)
       WHERE NOT EXISTS (SELECT 1 FROM permissions p WHERE p.code = v.code);`],

  ["tasks: subtasks column", `
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_task_id UUID REFERENCES tasks(id) ON UPDATE CASCADE ON DELETE SET NULL;`],
];

// New Tasks tables are created from the models. Model.sync() without `alter` only
// creates a table that is missing and never touches an existing one.
const NEW_TABLES = ["ProjectStatus", "TaskAssignee", "TaskAttachment", "Document"];

(async () => {
  try {
    await sequelize.authenticate();
    console.log(DRY ? "DRY RUN — nothing will be changed.\n" : "Applying migration…\n");

    for (const [label, sql] of STEPS) {
      console.log("•", label);
      if (DRY) { console.log(sql.replace(/^\n/, "")); continue; }
      try {
        await sequelize.transaction(async (t) => { await sequelize.query(sql, { transaction: t }); });
      } catch (err) {
        if (!label.startsWith("permissions:")) throw err;
        console.warn("  ! skipped (add the permission codes by hand if needed):", err.message);
      }
    }
    for (const name of NEW_TABLES) {
      const model = sequelize.models[name];
      console.log("• table for", name, `(${model.getTableName()})`);
      if (!DRY) await model.sync();
    }
    console.log(DRY ? "\nDry run finished." : "\nMigration finished.");
    await sequelize.close();
  } catch (err) {
    console.error("\nMigration FAILED:", err.message);
    process.exit(1);
  }
})();
