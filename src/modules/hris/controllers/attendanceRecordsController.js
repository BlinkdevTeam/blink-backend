"use strict";

const { QueryTypes } = require("sequelize");
const { sequelize } = require("../../../config/database");
const W = require("../../../config/workHours");
const { ensureTimePunches } = require("../../../config/timePunches");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const isRealDate = (s) => {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const q = (sql, replacements = {}) =>
  sequelize.query(sql, { replacements, type: QueryTypes.SELECT });

const toMinutes = (t) => {
  const [h, m] = String(t).split(":");
  return Number(h) * 60 + Number(m);
};
const round2 = (n) => Math.round(n * 100) / 100;

// Paid hours between time-in and time-out (null when the day is not complete).
// When the real break length is known (breakMins), that is deducted. Otherwise the
// standard break is deducted on days longer than BREAK_AFTER_HOURS.
function workedHours(timeIn, timeOut, breakMins) {
  if (!timeIn || !timeOut) return null;
  const span = (toMinutes(timeOut) - toMinutes(timeIn)) / 60;
  if (span <= 0) return null;
  const brk =
    Number.isFinite(breakMins) && breakMins >= 0
      ? breakMins / 60
      : span > W.BREAK_AFTER_HOURS
        ? W.BREAK_HOURS
        : 0;
  return round2(Math.max(0, span - brk));
}
exports.workedHours = workedHours;

const breakMinutes = (out, inn) =>
  out && inn && toMinutes(inn) > toMinutes(out)
    ? toMinutes(inn) - toMinutes(out)
    : null;

// Corrections are audited: who changed a record, when, and why.
const ensureCols = () => ensureTimePunches();

const SELECT = `
  SELECT a.id, a.employee_id, e.first_name, e.last_name, e.employee_code, d.name AS department,
         a.date::text AS date, to_char(a.time_in, 'HH24:MI') AS time_in, to_char(a.time_out, 'HH24:MI') AS time_out,
         to_char(a.break_out, 'HH24:MI') AS break_out, to_char(a.break_in, 'HH24:MI') AS break_in,
         a.status, a.remarks, a.corrected_by, a.corrected_at, a.correction_reason,
         (SELECT COUNT(*)::int FROM time_punches p WHERE p.employee_id = a.employee_id AND p.work_date = a.date) AS scans
    FROM attendance_records a
    JOIN employees e ON e.id = a.employee_id
    LEFT JOIN departments d ON d.id = e.department_id`;

const STATUSES = ["present", "remote", "late", "absent", "on_leave"];

// absent and on_leave keep their stored status; a day with a time in but no time out is incomplete.
function statusOf(r) {
  if (r.status === "absent" || r.status === "on_leave") return r.status;
  if (!r.time_in || !r.time_out) return "incomplete";
  return STATUSES.includes(r.status) ? r.status : "present";
}

const shape = (r) => {
  const breakMins = breakMinutes(r.break_out, r.break_in);
  const span =
    r.time_in && r.time_out
      ? (toMinutes(r.time_out) - toMinutes(r.time_in)) / 60
      : 0;
  const assumed = breakMins == null && span > W.BREAK_AFTER_HOURS;
  return {
    id: r.id,
    employee_id: r.employee_id,
    name: `${r.first_name} ${r.last_name}`.trim(),
    employee_code: r.employee_code,
    department: r.department || "No department",
    date: r.date,
    time_in: r.time_in,
    break_out: r.break_out,
    break_in: r.break_in,
    time_out: r.time_out,
    break_mins: breakMins ?? (assumed ? W.BREAK_HOURS * 60 : null),
    break_assumed: assumed,
    worked_hours: workedHours(r.time_in, r.time_out, breakMins),
    status: statusOf(r),
    remarks: r.remarks,
    scans: r.scans || 0,
    corrected_by: r.corrected_by,
    corrected_at: r.corrected_at,
    correction_reason: r.correction_reason,
  };
};

// Make sure approved whole-day leave shows as on_leave once its date has arrived.
// Wrapped in try/catch so a problem here can never break the attendance list itself.
async function syncApprovedLeave() {
  try {
    const tz = process.env.TIMECLOCK_TZ || "Asia/Manila";

    // absent days with no times that are covered by approved whole-day leave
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
       SELECT gen_random_uuid(), x.employee_id, x.dt, 'on_leave', NOW(), NOW()
         FROM (
           SELECT DISTINCT l.employee_id, d::date AS dt
             FROM leave_requests l
            CROSS JOIN LATERAL generate_series(
                    l.start_date::timestamp,
                    LEAST(l.end_date, (NOW() AT TIME ZONE :tz)::date)::timestamp,
                    interval '1 day') AS d
            WHERE l.status = 'approved' AND l.start_time IS NULL
              AND EXTRACT(ISODOW FROM d) < 6
         ) x
        WHERE NOT EXISTS (
          SELECT 1 FROM attendance_records a
           WHERE a.employee_id = x.employee_id AND a.date = x.dt)`,
      { replacements: { tz } },
    );
  } catch (err) {
    console.error("syncApprovedLeave", err.message);
  }
}

// GET /api/attendance?from=YYYY-MM-DD&to=YYYY-MM-DD&employee_id=
exports.list = async (req, res) => {
  try {
    await ensureCols();
    await syncApprovedLeave();
    const today = new Date().toLocaleDateString("en-CA");
    const monthAgo = new Date(Date.now() - 30 * 86400000).toLocaleDateString(
      "en-CA",
    );
    const from = isRealDate(req.query.from) ? req.query.from : monthAgo;
    const to = isRealDate(req.query.to) ? req.query.to : today;
    const emp = isUuid(req.query.employee_id) ? req.query.employee_id : null;

    const rows = await q(
      `${SELECT}
      WHERE a.date BETWEEN :from AND :to ${emp ? "AND a.employee_id = :emp" : ""}
      ORDER BY a.date DESC, e.first_name, e.last_name`,
      { from, to, emp },
    );
    res.json({
      from,
      to,
      shift_hours: W.SHIFT_HOURS,
      break_hours: W.BREAK_HOURS,
      records: rows.map(shape),
    });
  } catch (err) {
    console.error("attendance.list", err);
    res.status(500).json({ message: "Could not load time records." });
  }
};

const TIME_FIELDS = {
  time_in: "Time in",
  time_out: "Time out",
  break_out: "Break out",
  break_in: "Break in",
};

function readBody(body, { partial }) {
  const out = {};
  if (!partial || body.employee_id !== undefined) {
    if (!isUuid(body.employee_id)) return { error: "Choose an employee." };
    out.employee_id = body.employee_id;
  }
  if (!partial || body.date !== undefined) {
    if (!isRealDate(body.date)) return { error: "Choose a valid date." };
    if (body.date > new Date().toLocaleDateString("en-CA"))
      return { error: "The date cannot be in the future." };
    out.date = body.date;
  }
  for (const [key, label] of Object.entries(TIME_FIELDS)) {
    if (body[key] === undefined && partial) continue;
    const v =
      body[key] === "" || body[key] === null || body[key] === undefined
        ? null
        : String(body[key]);
    if (v !== null && !TIME_RE.test(v))
      return { error: `${label} must look like 09:00.` };
    out[key] = v;
  }
  if (!partial && !out.time_in) return { error: "Time in is required." };
  if (body.remarks !== undefined)
    out.remarks =
      String(body.remarks || "")
        .trim()
        .slice(0, 255) || null;
  return { value: out };
}

// Order check for a full set of times. Returns an error message or null.
function checkTimes({ time_in, time_out, break_out, break_in }) {
  if (!time_in) return "Time in is required.";
  if (time_out && toMinutes(time_out) <= toMinutes(time_in))
    return "Time out must be after time in.";
  if (break_in && !break_out) return "Add the break out time as well.";
  if (break_out && toMinutes(break_out) < toMinutes(time_in))
    return "Break out can't be before time in.";
  if (break_out && break_in && toMinutes(break_in) <= toMinutes(break_out))
    return "Break in must be after break out.";
  if (time_out && break_in && toMinutes(break_in) > toMinutes(time_out))
    return "Break in can't be after time out.";
  return null;
}

// Values kept in the table for other readers (reports, payroll)
function derived({ time_in, time_out, break_out, break_in }) {
  const mins = breakMinutes(break_out, break_in);
  return {
    break_duration_mins: mins,
    net_hours: workedHours(time_in, time_out, mins),
  };
}

// POST /api/attendance   { employee_id, date, time_in, time_out?, break_out?, break_in?, remarks? }
exports.create = async (req, res) => {
  try {
    await ensureCols();
    const { value, error } = readBody(req.body || {}, { partial: false });
    if (error) return res.status(400).json({ message: error });
    const timeError = checkTimes(value);
    if (timeError) return res.status(400).json({ message: timeError });

    const [emp] = await q(
      `SELECT id FROM employees WHERE id = :id AND deleted_at IS NULL`,
      { id: value.employee_id },
    );
    if (!emp)
      return res.status(400).json({ message: "That employee does not exist." });
    const [dup] = await q(
      `SELECT id FROM attendance_records WHERE employee_id = :e AND date = :d LIMIT 1`,
      { e: value.employee_id, d: value.date },
    );
    if (dup)
      return res.status(409).json({
        message:
          "That employee already has a time record for that date. Edit it instead.",
      });

    const [row] = await q(
      `INSERT INTO attendance_records
         (id, employee_id, date, time_in, time_out, break_out, break_in, break_duration_mins, net_hours, status, remarks, created_at, updated_at)
       VALUES (gen_random_uuid(), :employee_id, :date, :time_in, :time_out, :break_out, :break_in, :break_duration_mins, :net_hours, 'present', :remarks, NOW(), NOW())
       RETURNING id`,
      { remarks: null, ...value, ...derived(value) },
    );
    const [full] = await q(`${SELECT} WHERE a.id = :id`, { id: row.id });
    res.status(201).json({ record: shape(full) });
  } catch (err) {
    console.error("attendance.create", err);
    res.status(500).json({ message: "Could not save the time record." });
  }
};

// PATCH /api/attendance/:id   { time_in?, time_out?, break_out?, break_in?, remarks?, reason }
// (employee and date are fixed). Only fields that are sent are changed.
exports.update = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id))
    return res.status(404).json({ message: "Time record not found." });
  try {
    await ensureCols();
    const body = { ...(req.body || {}) };
    delete body.employee_id;
    delete body.date;
    const reason = String(req.body?.reason || "")
      .trim()
      .slice(0, 255);
    const { value, error } = readBody(body, { partial: true });
    if (error) return res.status(400).json({ message: error });
    const timesChanged = Object.keys(TIME_FIELDS).some((k) => k in value);
    if (timesChanged && !reason)
      return res
        .status(400)
        .json({ message: "Give a reason for the correction." });
    if (!Object.keys(value).length)
      return res.status(400).json({ message: "Nothing to update." });

    const [cur] = await q(
      `SELECT to_char(time_in,'HH24:MI') AS time_in, to_char(time_out,'HH24:MI') AS time_out,
              to_char(break_out,'HH24:MI') AS break_out, to_char(break_in,'HH24:MI') AS break_in
         FROM attendance_records WHERE id = :id`,
      { id },
    );
    if (!cur)
      return res.status(404).json({ message: "Time record not found." });

    const sets = Object.keys(value).map((k) => `${k} = :${k}`);
    const extra = {};
    if (timesChanged) {
      const merged = { ...cur };
      for (const k of Object.keys(TIME_FIELDS))
        if (k in value) merged[k] = value[k];
      const timeError = checkTimes(merged);
      if (timeError) return res.status(400).json({ message: timeError });
      Object.assign(extra, derived(merged));
      sets.push(
        "break_duration_mins = :break_duration_mins",
        "net_hours = :net_hours",
      );
      // adding times to an absent or on-leave day makes it a worked day
      sets.push(
        "status = CASE WHEN status IN ('absent','on_leave') THEN 'present' ELSE status END",
      );
      sets.push(
        "corrected_by = :who",
        "corrected_at = NOW()",
        "correction_reason = :reason",
      );
    }
    const who = String(
      req.user?.email || req.user?.username || req.user?.id || "admin",
    ).slice(0, 255);
    await q(
      `UPDATE attendance_records SET ${sets.join(", ")}, updated_at = NOW() WHERE id = :id RETURNING id`,
      { ...value, ...extra, id, who, reason },
    );
    const [full] = await q(`${SELECT} WHERE a.id = :id`, { id });
    res.json({ record: shape(full) });
  } catch (err) {
    console.error("attendance.update", err);
    res.status(500).json({ message: "Could not update the time record." });
  }
};

// DELETE /api/attendance/:id
exports.remove = async (req, res) => {
  const { id } = req.params;
  if (!isUuid(id))
    return res.status(404).json({ message: "Time record not found." });
  try {
    const rows = await q(
      `DELETE FROM attendance_records WHERE id = :id RETURNING id`,
      { id },
    );
    if (!rows.length)
      return res.status(404).json({ message: "Time record not found." });
    res.json({ ok: true });
  } catch (err) {
    console.error("attendance.remove", err);
    res.status(500).json({ message: "Could not delete the time record." });
  }
};

// GET /api/attendance/punches?employee_id=&date=   every raw scan for one employee on one day
exports.punches = async (req, res) => {
  try {
    await ensureCols();
    const { employee_id: emp, date } = req.query;
    if (!isUuid(emp) || !isRealDate(date))
      return res
        .status(400)
        .json({ message: "Choose an employee and a date." });
    const rows = await q(
      `SELECT to_char(punched_at AT TIME ZONE :tz, 'HH24:MI:SS') AS time, source
         FROM time_punches WHERE employee_id = :e AND work_date = :d ORDER BY punched_at`,
      { tz: process.env.TIMECLOCK_TZ || "Asia/Manila", e: emp, d: date },
    );
    res.json({ scans: rows });
  } catch (err) {
    console.error("attendance.punches", err);
    res.status(500).json({ message: "Could not load the scans." });
  }
};
