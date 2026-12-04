"use strict";

const { OtUtRecord, Employee, Department } = require("../../../models");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// DB stores lowercase ("pending"); the UI uses "Pending".
const label = (s = "") => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

function serialize(r) {
  const emp = r.Employee;
  return {
    id: r.id,
    empId: r.employee_id,
    employee: emp
      ? {
          id: emp.id,
          first_name: emp.first_name,
          last_name: emp.last_name,
          avatar_initials: emp.avatar_initials,
          department_id: emp.department_id,
          department: emp.Department?.name ?? null,
        }
      : null,
    date: r.date, // "YYYY-MM-DD"
    type: String(r.type).toUpperCase(), // "OT" | "UT"
    hours: Number(r.hours), // DECIMAL comes back as a string
    reason: r.reason,
    status: label(r.status),
  };
}

const include = [
  {
    model: Employee,
    attributes: [
      "id",
      "first_name",
      "last_name",
      "avatar_initials",
      "department_id",
    ],
    include: [{ model: Department, attributes: ["id", "name"] }],
  },
];

// GET /api/ot-ut-records
exports.getOtUtRecords = async (_req, res) => {
  try {
    const rows = await OtUtRecord.findAll({
      include,
      order: [["date", "DESC"]],
      limit: 1000,
    });
    return res.json({ success: true, data: rows.map(serialize) });
  } catch (err) {
    console.error("[getOtUtRecords]", err);
    return res.status(500).json({ message: "Failed to fetch OT/UT records" });
  }
};

// PUT /api/ot-ut-records/:id/approve
exports.approveOtUtRecord = async (req, res) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(id)) {
      return res.status(400).json({ message: "Invalid record id" });
    }

    const record = await OtUtRecord.findByPk(id);
    if (!record) return res.status(404).json({ message: "Record not found" });

    if (String(record.status).toLowerCase() !== "pending") {
      return res
        .status(409)
        .json({ message: "Only pending records can be approved" });
    }

    await record.update({ status: "approved" });

    const fresh = await OtUtRecord.findByPk(id, { include });
    return res.json({ success: true, data: serialize(fresh) });
  } catch (err) {
    console.error("[approveOtUtRecord]", err);
    return res.status(500).json({ message: "Failed to approve record" });
  }
};
