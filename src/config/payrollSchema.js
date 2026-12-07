"use strict";

// src/config/payrollSchema.js
// Adds the columns the payroll screens need to the existing payroll_cutoffs and
// payslips tables. Safe to run many times (IF NOT EXISTS everywhere).

const { sequelize } = require("./database");

const MONEY = "numeric(12,2) NOT NULL DEFAULT 0";
const PAYSLIP_COLUMNS = {
  days_worked: "numeric(5,1) NOT NULL DEFAULT 0",
  absent_days: "numeric(5,1) NOT NULL DEFAULT 0",
  undertime_mins: "integer NOT NULL DEFAULT 0",
  overtime_hours: "numeric(6,2) NOT NULL DEFAULT 0",
  basic_pay: MONEY,
  overtime_pay: MONEY,
  absence_deduction: MONEY,
  undertime_deduction: MONEY,
  allowances: MONEY,
  bonuses: MONEY,
  sss: MONEY,
  philhealth: MONEY,
  pagibig: MONEY,
  withholding_tax: MONEY,
  other_deductions: MONEY,
  payment_status: "varchar(20) NOT NULL DEFAULT 'unpaid'",
  paid_at: "date",
  payment_reference: "varchar(100)",
  manually_adjusted: "boolean NOT NULL DEFAULT false",
};

let ready = null;

async function run() {
  await sequelize.query(`
    ALTER TABLE payroll_cutoffs
      ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
      ADD COLUMN IF NOT EXISTS return_reason varchar(255),
      ADD COLUMN IF NOT EXISTS approved_by varchar(255),
      ADD COLUMN IF NOT EXISTS approved_at timestamptz`);

  const adds = Object.entries(PAYSLIP_COLUMNS)
    .map(([name, type]) => `ADD COLUMN IF NOT EXISTS ${name} ${type}`)
    .join(", ");
  await sequelize.query(`ALTER TABLE payslips ${adds}`);

  await sequelize.query(
    `CREATE UNIQUE INDEX IF NOT EXISTS payslips_cutoff_employee_uq
       ON payslips (payroll_cutoff_id, employee_id)`,
  );
}

exports.ensurePayrollSchema = () => {
  if (!ready) {
    ready = run().catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
};

// The payroll models don't set `underscored`, so their timestamp columns may be
// "createdAt"/"updatedAt" or created_at/updated_at. Detect it once per table.
const stamps = {};
exports.stamp = async (table) => {
  if (stamps[table]) return stamps[table];
  const [rows] = await sequelize.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = :table AND column_name IN ('createdAt', 'created_at')`,
    { replacements: { table } },
  );
  stamps[table] = rows.some((r) => r.column_name === "createdAt")
    ? { c: '"createdAt"', u: '"updatedAt"' }
    : { c: "created_at", u: "updated_at" };
  return stamps[table];
};
