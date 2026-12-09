const express = require("express");
const router = express.Router();
const { sequelize } = require("../../../config/database");

// "Today" in the company's time zone, not the database server's
const TZ = process.env.TIMECLOCK_TZ || "Asia/Manila";
const TODAY = "(NOW() AT TIME ZONE :tz)::date";

async function count(sql) {
  const [rows] = await sequelize.query(sql, { replacements: { tz: TZ } });
  return Number(rows[0].count);
}

// Total employees (soft-deleted ones are not counted)
router.get("/employees/count", async (req, res) => {
  try {
    res.json({
      count: await count(
        "SELECT COUNT(*) AS count FROM employees WHERE deleted_at IS NULL",
      ),
    });
  } catch (err) {
    console.error("Employees count error:", err.message);
    res.status(500).json({ count: 0 });
  }
});

// Total job openings
router.get("/job_openings/count", async (req, res) => {
  try {
    res.json({
      count: await count("SELECT COUNT(*) AS count FROM job_openings"),
    });
  } catch (err) {
    console.error("Job openings count error:", err.message);
    res.status(500).json({ count: 0 });
  }
});

// Today's attendance: people who actually worked today (present, remote or late)
router.get("/attendance/today/count", async (req, res) => {
  try {
    res.json({
      count: await count(
        `SELECT COUNT(*) AS count FROM attendance_records
          WHERE date = ${TODAY} AND status IN ('present', 'remote', 'late')`,
      ),
    });
  } catch (err) {
    console.error("Attendance count error:", err.message);
    res.status(500).json({ count: 0 });
  }
});

// On leave today: employees with an approved leave request that covers today,
// or an attendance record for today marked on_leave. Each person is counted once.
router.get("/leave/today/count", async (req, res) => {
  try {
    res.json({
      count: await count(
        `SELECT COUNT(*) AS count FROM (
           SELECT lr.employee_id AS emp FROM leave_requests lr
            WHERE LOWER(lr.status) = 'approved'
              AND ${TODAY} BETWEEN lr.start_date AND lr.end_date
           UNION
           SELECT ar.employee_id FROM attendance_records ar
            WHERE ar.date = ${TODAY} AND ar.status = 'on_leave'
         ) x
         JOIN employees e ON e.id = x.emp AND e.deleted_at IS NULL`,
      ),
    });
  } catch (err) {
    console.error("Leave today count error:", err.message);
    res.status(500).json({ count: 0 });
  }
});

module.exports = router;
