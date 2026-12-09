"use strict";

const { QueryTypes } = require("sequelize");
const { sequelize } = require("../../../config/database");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);
const q = (sql, replacements = {}, t) =>
  sequelize.query(sql, {
    replacements,
    type: QueryTypes.SELECT,
    transaction: t,
  });

// Half-day leave needs fractional days; the balance columns started life as integers.
let numericReady = null;
const ensureNumeric = () =>
  (numericReady ||= sequelize
    .query(
      `ALTER TABLE leave_balances ALTER COLUMN allocated_days TYPE NUMERIC(6,2);
   ALTER TABLE leave_balances ALTER COLUMN used_days TYPE NUMERIC(6,2);
   ALTER TABLE leave_balances ALTER COLUMN remaining_days TYPE NUMERIC(6,2)`,
    )
    .catch((e) => {
      numericReady = null;
      throw e;
    }));

const shape = (r) => ({
  id: r.id,
  employee_id: r.employee_id,
  name: `${r.first_name} ${r.last_name}`.trim(),
  employee_code: r.employee_code,
  department: r.department || "No department",
  leave_type_id: r.leave_type_id,
  leave_type: r.leave_type,
  is_paid: r.is_paid,
  start_date: r.start_date,
  end_date: r.end_date,
  start_time: r.start_time || null,
  end_time: r.end_time || null,
  total_days: Number(r.total_days),
  start_time: r.start_time, // "08:00:00" or null for whole-day requests
  end_time: r.end_time,
  reason: r.reason,
  status: r.status,
  created_at: r.created_at,
});

const SELECT = `
  SELECT r.id, r.employee_id, e.first_name, e.last_name, e.employee_code, d.name AS department,
         r.leave_type_id, t.name AS leave_type, t.is_paid,
         r.start_date::text AS start_date, r.end_date::text AS end_date,
         to_char(r.start_time,'HH24:MI') AS start_time, to_char(r.end_time,'HH24:MI') AS end_time, r.total_days,
         r.reason, r.status, r."createdAt" AS created_at
    FROM leave_requests r
    JOIN employees e ON e.id = r.employee_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN leave_types t ON t.id = r.leave_type_id`;

// Make sure approved whole-day leave shows as on_leave once its date has arrived
async function syncApprovedLeave() {
  const tz = process.env.TIMECLOCK_TZ || "Asia/Manila";
  // absent days with no times that are covered by approved leave
  await sequelize.query(
    `UPDATE attendance_records a
        SET status = 'on_leave', updated_at = NOW()
       FROM leave_requests l
      WHERE l.employee_id = a.employee_id
        AND l.status = 'approved' AND l.start_time IS NULL
        AND a.date BETWEEN l.start_date AND l.end_date
        AND a.status = 'absent' AND a.time_in IS NULL`,
  );
  // weekdays up to today with no row at all
  await sequelize.query(
    `INSERT INTO attendance_records (id, employee_id, date, status, created_at, updated_at)
     SELECT gen_random_uuid(), l.employee_id, d::date, 'on_leave', NOW(), NOW()
       FROM leave_requests l
      CROSS JOIN LATERAL generate_series(
              l.start_date::date,
              LEAST(l.end_date::date, (NOW() AT TIME ZONE :tz)::date),
              interval '1 day') AS d
      WHERE l.status = 'approved' AND l.start_time IS NULL
        AND EXTRACT(ISODOW FROM d) < 6
        AND NOT EXISTS (
          SELECT 1 FROM attendance_records a
           WHERE a.employee_id = l.employee_id AND a.date = d::date)`,
    { replacements: { tz } },
  );
}

// GET /api/leave-requests[?employee_id=<uuid>]
exports.list = async (req, res) => {
  try {
    const raw = req.query.employee_id;
    if (raw !== undefined && !isUuid(String(raw))) {
      return res.status(400).json({ message: "Invalid employee_id." });
    }
    const employeeId = raw ? String(raw) : null;

    const rows = await q(
      `${SELECT}
       ${employeeId ? "WHERE r.employee_id = :employeeId" : ""}
       ORDER BY (r.status = 'pending') DESC, r."createdAt" DESC`,
      employeeId ? { employeeId } : {},
    );
    res.json({ records: rows.map(shape) });
  } catch (err) {
    console.error("leaveRequests.list", err);
    res.status(500).json({ message: "Could not load leave requests." });
  }
};

// PATCH /api/leave-requests/:id/status   { status: "approved" | "rejected" }   (pending only)
// Approving moves the days from "pending" to "used" on that year's balance.
// If the employee has no balance row yet, one is created from the leave type's yearly allowance.
exports.setStatus = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id))
    return res.status(404).json({ message: "Request not found." });
  const status = req.body?.status;
  if (!["approved", "rejected"].includes(status))
    return res
      .status(400)
      .json({ message: "Status must be approved or rejected." });
  try {
    await ensureNumeric();
    await sequelize.transaction(async (t) => {
      const [r] = await q(
        `UPDATE leave_requests SET status = :status, "updatedAt" = NOW()
    WHERE id = :id AND status = 'pending'
    RETURNING employee_id, leave_type_id, total_days,
              start_date::text AS start_date, end_date::text AS end_date,
              (start_time IS NOT NULL) AS is_partial,
              EXTRACT(YEAR FROM start_date)::int AS year`,
        { id, status },
        t,
      );
      if (!r) {
        const e = new Error("conflict");
        e.conflict = true;
        throw e;
      }

      if (status === "approved") {
        const params = {
          days: r.total_days,
          emp: r.employee_id,
          type: r.leave_type_id,
          year: r.year,
        };

        const updated = await q(
          `UPDATE leave_balances
              SET used_days = used_days + :days, remaining_days = GREATEST(remaining_days - :days, 0), "updatedAt" = NOW()
            WHERE employee_id = :emp AND leave_type_id = :type AND year = :year RETURNING id`,
          params,
          t,
        );

        // No balance row yet (the balances endpoint only displays defaults, it never writes them)
        if (!updated.length) {
          await q(
            `INSERT INTO leave_balances
            (id, employee_id, leave_type_id, year, allocated_days, used_days, remaining_days, "createdAt", "updatedAt")
     SELECT gen_random_uuid(), :emp, lt.id, :year,
            CAST(lt.days_per_year AS numeric),
            CAST(:days AS numeric),
            GREATEST(CAST(lt.days_per_year AS numeric) - CAST(:days AS numeric), 0),
            NOW(), NOW()
       FROM leave_types lt
      WHERE lt.id = :type
     RETURNING id`,
            params,
            t,
          );
        }

        // ── Mirror the approved leave onto the attendance records ──
        const att = {
          emp: r.employee_id,
          start: r.start_date,
          end: r.end_date,
          tz: process.env.TIMECLOCK_TZ || "Asia/Manila",
        };

        // Days already marked absent (and with no times) become on_leave
        await q(
          `UPDATE attendance_records
      SET status = 'on_leave', updated_at = NOW()
    WHERE employee_id = :emp
      AND date BETWEEN CAST(:start AS date) AND CAST(:end AS date)
      AND status = 'absent'
      AND time_in IS NULL
    RETURNING id`,
          att,
          t,
        );

        // Whole-day leave: also create on_leave rows for weekdays that have no row yet
        // (only up to today; future days stay empty so clock-in still works)
        if (!r.is_partial) {
          await q(
            `INSERT INTO attendance_records
            (id, employee_id, date, status, created_at, updated_at)
     SELECT gen_random_uuid(), :emp, d::date, 'on_leave', NOW(), NOW()
       FROM generate_series(
              CAST(:start AS date),
              LEAST(CAST(:end AS date), (NOW() AT TIME ZONE :tz)::date),
              interval '1 day') AS d
      WHERE EXTRACT(ISODOW FROM d) < 6
        AND NOT EXISTS (
          SELECT 1 FROM attendance_records a
           WHERE a.employee_id = :emp AND a.date = d::date)
     RETURNING id`,
            att,
            t,
          );
        }
      }
    });
    const [row] = await q(`${SELECT} WHERE r.id = :id`, { id });
    res.json({ record: shape(row) });
  } catch (err) {
    if (err.conflict)
      return res.status(409).json({
        message: "Only pending requests can be approved or rejected.",
      });
    console.error("leaveRequests.setStatus", err);
    res.status(500).json({ message: "Could not update the request." });
  }
};
