"use strict";

// src/modules/hris/controllers/payrollController.js
const { QueryTypes } = require("sequelize");
const { sequelize } = require("../../../config/database");
const W = require("../../../config/workHours");
const R = require("../../../config/payrollRates");
const { ensurePayrollSchema, stamp } = require("../../../config/payrollSchema");
const { workedHours } = require("./attendanceRecordsController");

// ── helpers ────────────────────────────────────────────────────────────────
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);
const isRealDate = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const q = (sql, replacements = {}, t) =>
  sequelize.query(sql, {
    replacements,
    type: QueryTypes.SELECT,
    transaction: t,
  });
const x = (sql, replacements = {}, t) =>
  sequelize.query(sql, { replacements, transaction: t });
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const todayStr = () => new Date().toLocaleDateString("en-CA");
const fail = (res, where, err, message) => {
  console.error(where, err);
  res.status(500).json({ message });
};

// Statuses in which numbers may still change
const EDITABLE = ["draft", "calculated", "returned"];
const normStatus =
  "CASE WHEN c.status = 'pending' THEN 'draft' ELSE c.status END";

const CALC = [
  "days_worked",
  "absent_days",
  "undertime_mins",
  "overtime_hours",
  "basic_pay",
  "overtime_pay",
  "absence_deduction",
  "undertime_deduction",
  "allowances",
  "bonuses",
  "sss",
  "philhealth",
  "pagibig",
  "withholding_tax",
  "other_deductions",
  "gross_pay",
  "total_deductions",
  "net_pay",
];

const PERIOD_SQL = (where = "") => `
  SELECT c.id, c.name, c.start_date::text AS cutoff_start, c.end_date::text AS cutoff_end,
         c.pay_date::text AS pay_date, ${normStatus} AS status,
         c.return_reason, c.approved_by, c.approved_at,
         COALESCE(t.n, 0)::int AS employee_count,
         COALESCE(t.g, 0)::float8 AS total_gross,
         COALESCE(t.d, 0)::float8 AS total_deductions,
         COALESCE(t.np, 0)::float8 AS total_net
    FROM payroll_cutoffs c
    LEFT JOIN (SELECT payroll_cutoff_id, COUNT(*) AS n, SUM(gross_pay) AS g,
                      SUM(total_deductions) AS d, SUM(net_pay) AS np
                 FROM payslips GROUP BY payroll_cutoff_id) t ON t.payroll_cutoff_id = c.id
    ${where}
   ORDER BY c.start_date DESC`;

async function getPeriod(id) {
  if (!isUuid(id)) return null;
  const [p] = await q(PERIOD_SQL("WHERE c.id = :id"), { id });
  return p || null;
}

function weekdays(start, end) {
  const out = [];
  const last = new Date(end + "T00:00:00Z");
  for (
    let d = new Date(start + "T00:00:00Z");
    d <= last;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const w = d.getUTCDay();
    if (w > 0 && w < 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

// Monthly employee-share contributions and withholding tax
function contributions(monthly) {
  const msc = Math.min(
    R.SSS.maxMsc,
    Math.max(R.SSS.minMsc, Math.round(monthly / R.SSS.step) * R.SSS.step),
  );
  const sss = msc * R.SSS.rate;
  const philhealth =
    (Math.min(R.PHILHEALTH.ceiling, Math.max(R.PHILHEALTH.floor, monthly)) *
      R.PHILHEALTH.rate) /
    2;
  const pagibig = Math.min(R.PAGIBIG.maxBase, monthly) * R.PAGIBIG.rate;
  const annual = Math.max(0, (monthly - sss - philhealth - pagibig) * 12);
  let tax = 0;
  for (const [over, base, rate] of R.TAX_BRACKETS)
    if (annual > over) tax = base + (annual - over) * rate;
  return { sss, philhealth, pagibig, tax: tax / 12 };
}

// ── periods ────────────────────────────────────────────────────────────────
// GET /api/payroll/periods
exports.listPeriods = async (_req, res) => {
  try {
    await ensurePayrollSchema();
    res.json(await q(PERIOD_SQL()));
  } catch (err) {
    fail(res, "payroll.listPeriods", err, "Could not load payroll periods.");
  }
};

// POST /api/payroll/periods  { cutoff_start, cutoff_end, pay_date, name? }
exports.createPeriod = async (req, res) => {
  try {
    await ensurePayrollSchema();
    const { cutoff_start: s, cutoff_end: e, pay_date: p } = req.body || {};
    if (![s, e, p].every(isRealDate))
      return res
        .status(400)
        .json({ message: "Enter valid cutoff and pay dates." });
    if (e < s)
      return res
        .status(400)
        .json({
          message: "The cutoff end must be on or after the cutoff start.",
        });
    if (p < e)
      return res
        .status(400)
        .json({ message: "The pay date must be on or after the cutoff end." });

    const [overlap] = await q(
      `SELECT name FROM payroll_cutoffs WHERE start_date <= :e AND end_date >= :s LIMIT 1`,
      { s, e },
    );
    if (overlap)
      return res
        .status(409)
        .json({
          message: `These dates overlap the existing period "${overlap.name}".`,
        });

    const name =
      String(req.body.name || "")
        .trim()
        .slice(0, 150) || `${s} to ${e}`;
    const { c, u } = await stamp("payroll_cutoffs");
    const [row] = await q(
      `INSERT INTO payroll_cutoffs (id, name, start_date, end_date, pay_date, status, ${c}, ${u})
       VALUES (gen_random_uuid(), :name, :s, :e, :p, 'draft', NOW(), NOW()) RETURNING id`,
      { name, s, e, p },
    );
    res.status(201).json(await getPeriod(row.id));
  } catch (err) {
    fail(
      res,
      "payroll.createPeriod",
      err,
      "Could not create the payroll period.",
    );
  }
};

// ── processing ─────────────────────────────────────────────────────────────
// POST /api/payroll/periods/:id/process
// Imports attendance, then calculates basic pay, overtime, absences, undertime,
// allowances/bonuses and deductions for every employee with a compensation package.
exports.process = async (req, res) => {
  try {
    await ensurePayrollSchema();
    const period = await getPeriod(req.params.id);
    if (!period)
      return res.status(404).json({ message: "Payroll period not found." });
    if (!EDITABLE.includes(period.status))
      return res
        .status(409)
        .json({ message: "This period is locked and can't be recalculated." });

    const start = period.cutoff_start;
    const end = period.cutoff_end;
    const span =
      Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
    const perMonth = span <= 16 ? 2 : 1; // semi-monthly vs monthly cutoff
    const allDays = weekdays(start, end);
    const today = todayStr();

    const staff = await q(
      `SELECT e.id, e.first_name, e.last_name, e.hire_date::text AS hire_date,
              c.basic_salary::float8 AS basic, COALESCE(c.allowance, 0)::float8 AS allowance,
              COALESCE(c.bonus, 0)::float8 AS bonus
         FROM employees e
         JOIN LATERAL (
           SELECT cp.* FROM employee_compensations ec
             JOIN compensation_packages cp ON cp.id = ec.compensation_package_id
            WHERE ec.employee_id = e.id AND ec.status = 'active' AND ec.effective_date <= :end
            ORDER BY ec.effective_date DESC LIMIT 1
         ) c ON true
        WHERE e.deleted_at IS NULL AND e.is_active = true
          AND e.hire_date <= :end AND (e.end_date IS NULL OR e.end_date >= :start)`,
      { start, end },
    );
    const everyone = await q(
      `SELECT id, first_name, last_name FROM employees
        WHERE deleted_at IS NULL AND is_active = true AND hire_date <= :end`,
      { end },
    );
    const have = new Set(staff.map((s) => s.id));
    const skipped = everyone
      .filter((e) => !have.has(e.id))
      .map((e) => `${e.first_name} ${e.last_name}`.trim());

    const att = {};
    for (const r of await q(
      `SELECT employee_id, date::text AS date, status,
              to_char(time_in, 'HH24:MI') AS time_in, to_char(time_out, 'HH24:MI') AS time_out
         FROM attendance_records WHERE date BETWEEN :start AND :end`,
      { start, end },
    ))
      (att[r.employee_id] ||= {})[r.date] = r;

    const ot = {};
    for (const r of await q(
      `SELECT employee_id, SUM(hours)::float8 AS hours FROM ot_ut_records
        WHERE type = 'OT' AND status = 'approved' AND date BETWEEN :start AND :end
        GROUP BY employee_id`,
      { start, end },
    ))
      ot[r.employee_id] = r.hours;

    const prev = {};
    for (const r of await q(
      `SELECT employee_id, manually_adjusted, allowances::float8 AS allowances,
              bonuses::float8 AS bonuses, other_deductions::float8 AS other_deductions
         FROM payslips WHERE payroll_cutoff_id = :id`,
      { id: period.id },
    ))
      prev[r.employee_id] = r;

    const { c, u } = await stamp("payslips");
    const upsert = `
      INSERT INTO payslips (id, employee_id, payroll_cutoff_id, ${CALC.join(", ")}, status, payment_status, ${c}, ${u})
      VALUES (gen_random_uuid(), :employee_id, :cutoff, ${CALC.map((k) => ":" + k).join(", ")}, 'generated', 'unpaid', NOW(), NOW())
      ON CONFLICT (payroll_cutoff_id, employee_id) DO UPDATE SET
        ${CALC.map((k) => `${k} = EXCLUDED.${k}`).join(", ")}, ${u} = NOW()`;

    await sequelize.transaction(async (t) => {
      for (const s of staff) {
        const days = allDays.filter((d) => d >= s.hire_date);
        const prorate = allDays.length ? days.length / allDays.length : 0;

        let worked = 0,
          absent = 0,
          ut = 0;
        for (const d of days) {
          const r = att[s.id]?.[d];
          if (r) {
            if (r.status === "absent") absent++;
            else if (r.status === "on_leave")
              continue; // paid leave
            else {
              worked++;
              const wh = workedHours(r.time_in, r.time_out);
              if (wh != null) ut += Math.max(0, W.SHIFT_HOURS - wh) * 60;
            }
          } else if (d < today) absent++; // no record on a past workday
        }
        ut = Math.round(ut);

        const daily = (s.basic * 12) / R.WORKING_DAYS_PER_YEAR;
        const hourly = daily / W.SHIFT_HOURS;
        const otHours = ot[s.id] || 0;

        const basic = round2((s.basic / perMonth) * prorate);
        const overtime = round2(hourly * R.OT_MULTIPLIER * otHours);
        const absence = round2(daily * absent);
        const undertime = round2((hourly * ut) / 60);

        const kept = prev[s.id]?.manually_adjusted ? prev[s.id] : null;
        const allowances = kept
          ? kept.allowances
          : round2((s.allowance / perMonth) * prorate);
        const bonuses = kept
          ? kept.bonuses
          : round2((s.bonus / perMonth) * prorate);
        const other = kept ? kept.other_deductions : 0;

        const g = contributions(s.basic);
        const sss = round2(g.sss / perMonth);
        const philhealth = round2(g.philhealth / perMonth);
        const pagibig = round2(g.pagibig / perMonth);
        const tax = round2(g.tax / perMonth);

        const gross = round2(
          basic + overtime + allowances + bonuses - absence - undertime,
        );
        const deductions = round2(sss + philhealth + pagibig + tax + other);

        await x(
          upsert,
          {
            employee_id: s.id,
            cutoff: period.id,
            days_worked: worked,
            absent_days: absent,
            undertime_mins: ut,
            overtime_hours: otHours,
            basic_pay: basic,
            overtime_pay: overtime,
            absence_deduction: absence,
            undertime_deduction: undertime,
            allowances,
            bonuses,
            sss,
            philhealth,
            pagibig,
            withholding_tax: tax,
            other_deductions: other,
            gross_pay: gross,
            total_deductions: deductions,
            net_pay: round2(gross - deductions),
          },
          t,
        );
      }
      const cu = await stamp("payroll_cutoffs");
      await x(
        `UPDATE payroll_cutoffs SET status = 'calculated', return_reason = NULL, ${cu.u} = NOW() WHERE id = :id`,
        { id: period.id },
        t,
      );
    });

    res.json({ id: period.id, count: staff.length, skipped });
  } catch (err) {
    fail(res, "payroll.process", err, "Could not calculate payroll.");
  }
};

// GET /api/payroll/periods/:id/items
exports.listItems = async (req, res) => {
  try {
    await ensurePayrollSchema();
    if (!isUuid(req.params.id))
      return res.status(404).json({ message: "Payroll period not found." });
    const nums = [...CALC].map((k) => `p.${k}::float8 AS ${k}`).join(", ");
    res.json(
      await q(
        `SELECT p.id, p.employee_id, e.first_name || ' ' || e.last_name AS employee_name,
                e.job_title, d.name AS department, ${nums},
                p.payment_status, p.paid_at::text AS paid_at, p.payment_reference
           FROM payslips p
           JOIN employees e ON e.id = p.employee_id
           LEFT JOIN departments d ON d.id = e.department_id
          WHERE p.payroll_cutoff_id = :id
          ORDER BY e.first_name, e.last_name`,
        { id: req.params.id },
      ),
    );
  } catch (err) {
    fail(res, "payroll.listItems", err, "Could not load employee payroll.");
  }
};

// PATCH /api/payroll/items/:id  { allowances, bonuses, other_deductions }
exports.updateItem = async (req, res) => {
  try {
    await ensurePayrollSchema();
    const id = req.params.id;
    if (!isUuid(id))
      return res.status(404).json({ message: "Payroll record not found." });

    const vals = {};
    for (const k of ["allowances", "bonuses", "other_deductions"]) {
      const n = Number(req.body?.[k]);
      if (!Number.isFinite(n) || n < 0 || n > 10000000)
        return res
          .status(400)
          .json({ message: "Amounts must be zero or more." });
      vals[k] = round2(n);
    }

    const [row] = await q(
      `SELECT ${normStatus} AS status FROM payslips p JOIN payroll_cutoffs c ON c.id = p.payroll_cutoff_id WHERE p.id = :id`,
      { id },
    );
    if (!row)
      return res.status(404).json({ message: "Payroll record not found." });
    if (!EDITABLE.includes(row.status))
      return res.status(409).json({ message: "This period is locked." });

    const { u } = await stamp("payslips");
    const earned =
      "basic_pay + overtime_pay + :allowances + :bonuses - absence_deduction - undertime_deduction";
    const taken =
      "sss + philhealth + pagibig + withholding_tax + :other_deductions";
    await x(
      `UPDATE payslips SET allowances = :allowances, bonuses = :bonuses, other_deductions = :other_deductions,
              manually_adjusted = true, gross_pay = ${earned}, total_deductions = ${taken},
              net_pay = (${earned}) - (${taken}), ${u} = NOW()
        WHERE id = :id`,
      { ...vals, id },
    );
    res.json({ id });
  } catch (err) {
    fail(res, "payroll.updateItem", err, "Could not save the adjustment.");
  }
};

// ── approval ───────────────────────────────────────────────────────────────
async function moveStatus(
  req,
  res,
  { from, to, extra = "", params = {}, error, where },
) {
  try {
    await ensurePayrollSchema();
    if (!isUuid(req.params.id))
      return res.status(404).json({ message: "Payroll period not found." });
    const { u } = await stamp("payroll_cutoffs");
    const rows = await q(
      `UPDATE payroll_cutoffs c SET status = :to ${extra}, ${u} = NOW()
        WHERE c.id = :id AND (${normStatus}) = ANY(ARRAY[:from]::text[]) RETURNING c.id`,
      { to, from, id: req.params.id, ...params },
    );
    if (!rows.length) return res.status(409).json({ message: error });
    res.json({ id: req.params.id });
  } catch (err) {
    fail(res, where, err, "Could not update the payroll period.");
  }
}

// POST /api/payroll/periods/:id/submit
exports.submit = async (req, res) => {
  const [n] = isUuid(req.params.id)
    ? await q(
        `SELECT COUNT(*)::int AS n FROM payslips WHERE payroll_cutoff_id = :id`,
        { id: req.params.id },
      )
    : [{ n: 0 }];
  if (!n.n)
    return res
      .status(409)
      .json({ message: "Calculate the payroll before submitting it." });
  return moveStatus(req, res, {
    from: ["calculated", "returned"],
    to: "for_approval",
    extra: ", submitted_at = NOW()",
    error: "Only a calculated or returned period can be submitted.",
    where: "payroll.submit",
  });
};

// POST /api/payroll/periods/:id/approve   (locks the period)
exports.approve = (req, res) =>
  moveStatus(req, res, {
    from: ["for_approval"],
    to: "approved",
    extra: ", approved_by = :who, approved_at = NOW()",
    params: {
      who: String(
        req.user?.email || req.user?.username || req.user?.id || "admin",
      ).slice(0, 255),
    },
    error: "Only a period that is waiting for approval can be approved.",
    where: "payroll.approve",
  });

// POST /api/payroll/periods/:id/return   { reason }
exports.returnForCorrection = (req, res) => {
  const reason = String(req.body?.reason || "")
    .trim()
    .slice(0, 255);
  if (!reason)
    return res
      .status(400)
      .json({ message: "Give a reason for returning the payroll." });
  return moveStatus(req, res, {
    from: ["for_approval"],
    to: "returned",
    extra: ", return_reason = :reason",
    params: { reason },
    error: "Only a period that is waiting for approval can be returned.",
    where: "payroll.return",
  });
};

// ── disbursement ───────────────────────────────────────────────────────────
function readPayment(body) {
  const date = body?.payment_date;
  const ref = String(body?.payment_reference || "")
    .trim()
    .slice(0, 100);
  if (!isRealDate(date) || date > todayStr())
    return { error: "Enter a valid payment date that is not in the future." };
  if (!ref) return { error: "Enter a payment reference." };
  return { date, ref };
}

async function closeIfAllPaid(periodId) {
  const [r] = await q(
    `SELECT COUNT(*) FILTER (WHERE payment_status <> 'paid')::int AS open FROM payslips WHERE payroll_cutoff_id = :id`,
    { id: periodId },
  );
  if (r.open === 0) {
    const { u } = await stamp("payroll_cutoffs");
    await x(
      `UPDATE payroll_cutoffs SET status = 'paid', ${u} = NOW() WHERE id = :id AND status = 'approved'`,
      { id: periodId },
    );
  }
}

// POST /api/payroll/items/:id/pay   { payment_date, payment_reference }
exports.markPaid = async (req, res) => {
  try {
    await ensurePayrollSchema();
    const id = req.params.id;
    if (!isUuid(id))
      return res.status(404).json({ message: "Payroll record not found." });
    const { date, ref, error } = readPayment(req.body);
    if (error) return res.status(400).json({ message: error });

    const [row] = await q(
      `SELECT p.payroll_cutoff_id, ${normStatus} AS status FROM payslips p JOIN payroll_cutoffs c ON c.id = p.payroll_cutoff_id WHERE p.id = :id`,
      { id },
    );
    if (!row)
      return res.status(404).json({ message: "Payroll record not found." });
    if (!["approved", "paid"].includes(row.status))
      return res
        .status(409)
        .json({
          message: "Payroll must be approved before salaries are paid.",
        });

    const { u } = await stamp("payslips");
    await x(
      `UPDATE payslips SET payment_status = 'paid', paid_at = :date, payment_reference = :ref, ${u} = NOW()
        WHERE id = :id AND payment_status <> 'paid'`,
      { date, ref, id },
    );
    await closeIfAllPaid(row.payroll_cutoff_id);
    res.json({ id });
  } catch (err) {
    fail(res, "payroll.markPaid", err, "Could not mark the salary as paid.");
  }
};

// POST /api/payroll/periods/:id/pay-all   { payment_date, payment_reference }
exports.markAllPaid = async (req, res) => {
  try {
    await ensurePayrollSchema();
    const period = await getPeriod(req.params.id);
    if (!period)
      return res.status(404).json({ message: "Payroll period not found." });
    if (!["approved", "paid"].includes(period.status))
      return res
        .status(409)
        .json({
          message: "Payroll must be approved before salaries are paid.",
        });
    const { date, ref, error } = readPayment(req.body);
    if (error) return res.status(400).json({ message: error });

    const { u } = await stamp("payslips");
    await x(
      `UPDATE payslips SET payment_status = 'paid', paid_at = :date, payment_reference = :ref, ${u} = NOW()
        WHERE payroll_cutoff_id = :id AND payment_status <> 'paid'`,
      { date, ref, id: period.id },
    );
    await closeIfAllPaid(period.id);
    res.json({ id: period.id });
  } catch (err) {
    fail(
      res,
      "payroll.markAllPaid",
      err,
      "Could not mark the salaries as paid.",
    );
  }
};

// ── reports ────────────────────────────────────────────────────────────────
// GET /api/payroll/thirteenth-month?year=2026
// Basic salary actually earned in the year (after absences and undertime) divided by 12,
// from approved and paid periods whose pay date falls in that year.
exports.thirteenthMonth = async (req, res) => {
  try {
    await ensurePayrollSchema();
    const year = Number(req.query.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100)
      return res.status(400).json({ message: "Enter a valid year." });
    res.json(
      await q(
        `SELECT p.employee_id, e.first_name || ' ' || e.last_name AS employee_name,
                SUM(p.basic_pay - p.absence_deduction - p.undertime_deduction)::float8 AS total_basic,
                ROUND(SUM(p.basic_pay - p.absence_deduction - p.undertime_deduction) / 12, 2)::float8 AS thirteenth_month
           FROM payslips p
           JOIN payroll_cutoffs c ON c.id = p.payroll_cutoff_id
           JOIN employees e ON e.id = p.employee_id
          WHERE c.status IN ('approved', 'paid') AND EXTRACT(YEAR FROM c.pay_date) = :year
          GROUP BY p.employee_id, e.first_name, e.last_name
          ORDER BY e.first_name, e.last_name`,
        { year },
      ),
    );
  } catch (err) {
    fail(
      res,
      "payroll.thirteenthMonth",
      err,
      "Could not compute 13th-month pay.",
    );
  }
};
