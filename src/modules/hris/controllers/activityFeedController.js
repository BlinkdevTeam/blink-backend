"use strict";

// src/modules/hris/controllers/activityFeedController.js
// GET /api/activity-feed?days=7&limit=300
// Everything created in the last N days, taken from every table that has a
// created_at / createdAt column. Tables are discovered from the database, so new
// tables show up here without any code change.

const { QueryTypes } = require("sequelize");
const { sequelize } = require("../../../config/database");

const q = (sql, replacements = {}) =>
  sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

// Never shown: security and bookkeeping tables
const HIDDEN_RE =
  /token|session|password|login_attempt|permission|role_|sequelizemeta|migration/i;

// Shown only to super admins: pay, salary and documents
const SENSITIVE = new Set([
  "payslips",
  "payroll_cutoffs",
  "payroll_adjustments",
  "compensation_packages",
  "employee_compensations",
  "salary_histories",
  "documents",
]);

// [category, wording]. Tables not listed here still appear, as "New <table name> record".
const KNOWN = {
  employees: ["People", "Added as an employee"],
  departments: ["People", "Department created"],
  hris_users: ["People", "User account created"],
  roles: ["People", "Role created"],

  attendance_records: ["Attendance", "Attendance record logged"],
  attendance_corrections: ["Attendance", "Attendance correction filed"],
  time_punches: ["Attendance", "Time clock scan"],
  ot_ut_records: ["Attendance", "Overtime or undertime filed"],

  leave_requests: ["Leave", "Leave request filed"],
  leave_balances: ["Leave", "Leave balance set"],
  leave_types: ["Leave", "Leave type created"],
  offsets: ["Leave", "Offset request filed"],

  payroll_cutoffs: ["Payroll", "Payroll period created"],
  payslips: ["Payroll", "Payslip generated"],
  payroll_adjustments: ["Payroll", "Payroll adjustment added"],
  compensation_packages: ["Payroll", "Compensation package created"],
  employee_compensations: ["Payroll", "Compensation assigned"],
  salary_histories: ["Payroll", "Salary change recorded"],

  documents: ["Documents", "Document uploaded"],

  job_openings: ["Recruitment", "Job opening posted"],
  candidates: ["Recruitment", "Candidate added"],
  applications: ["Recruitment", "Application received"],
  interviews: ["Recruitment", "Interview scheduled"],
  offers: ["Recruitment", "Offer created"],

  projects: ["Tasks", "Project created"],
  tasks: ["Tasks", "Task created"],
  task_time_logs: ["Tasks", "Time logged on a task"],

  booking_appointments: ["Bookings", "Booking received"],
};

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
const literal = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Which tables have a created_at column. The schema rarely changes, so keep the answer for 5 minutes.
let tableCache = { at: 0, tables: [] };
async function timestampedTables() {
  if (Date.now() - tableCache.at < 5 * 60 * 1000) return tableCache.tables;
  const rows = await q(
    `SELECT c.table_name,
            MAX(CASE WHEN c.column_name IN ('created_at', 'createdAt') THEN c.column_name END) AS ts_col,
            BOOL_OR(c.column_name = 'id') AS has_id,
            BOOL_OR(c.column_name = 'employee_id') AS has_emp
       FROM information_schema.columns c
       JOIN information_schema.tables t
         ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public'
      GROUP BY c.table_name
     HAVING BOOL_OR(c.column_name IN ('created_at', 'createdAt'))`,
  );
  tableCache = {
    at: Date.now(),
    tables: rows.filter((r) => !HIDDEN_RE.test(r.table_name)),
  };
  return tableCache.tables;
}

async function isSuperAdmin(employeeId) {
  const base = `SELECT 1 FROM hris_users hu JOIN roles r ON r.id = hu.role_id
                 WHERE hu.employee_id = :id AND hu.is_active = true`;
  for (const cond of [
    "(r.code = 'super_admin' OR r.name = 'super_admin')",
    "r.name = 'super_admin'",
  ]) {
    try {
      const rows = await q(`${base} AND ${cond} LIMIT 1`, { id: employeeId });
      return rows.length > 0;
    } catch {
      // try the next form (older schemas have no roles.code)
    }
  }
  return false;
}

const clamp = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n)
    ? Math.min(hi, Math.max(lo, Math.floor(n)))
    : fallback;
};

exports.recent = async (req, res) => {
  try {
    const days = clamp(req.query.days, 1, 31, 7);
    const limit = clamp(req.query.limit, 1, 1000, 300);

    const seeAll = req.user?.id ? await isSuperAdmin(req.user.id) : false;
    const tables = (await timestampedTables()).filter(
      (t) => seeAll || !SENSITIVE.has(t.table_name),
    );

    if (!tables.length) return res.json({ days, total: 0, items: [] });

    const parts = tables.map((t) => {
      const ts = `t.${quote(t.ts_col)}`;
      const id = t.has_id ? `t."id"::text` : "NULL::text";
      const who =
        t.table_name === "employees"
          ? `t."id"::text`
          : t.has_emp
            ? `t."employee_id"::text`
            : "NULL::text";
      return `SELECT ${literal(t.table_name)} AS tbl, ${id} AS rec_id, ${ts}::timestamptz AS at, ${who} AS emp_ref
                FROM ${quote(t.table_name)} t
               WHERE ${ts} >= NOW() - make_interval(days => :days)`;
    });

    const rows = await q(
      `SELECT u.tbl, u.rec_id, u.at, e.first_name, e.last_name, COUNT(*) OVER() AS total
         FROM (${parts.join("\nUNION ALL\n")}) u
         LEFT JOIN employees e ON e.id::text = u.emp_ref
        ORDER BY u.at DESC
        LIMIT :limit`,
      { days, limit },
    );

    res.json({
      days,
      total: rows.length ? Number(rows[0].total) : 0,
      items: rows.map((r) => {
        const [category, action] = KNOWN[r.tbl] || [
          "Other",
          `New ${r.tbl.replace(/_/g, " ")} record`,
        ];
        const name = [r.first_name, r.last_name].filter(Boolean).join(" ");
        return {
          id: `${r.tbl}:${r.rec_id}`,
          actor_name: name || "System",
          action,
          category,
          table: r.tbl,
          created_at: r.at,
        };
      }),
    });
  } catch (err) {
    console.error("activityFeed.recent", err);
    res.status(500).json({ message: "Could not load recent activity." });
  }
};
