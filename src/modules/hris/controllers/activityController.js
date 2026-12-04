"use strict";

const { LogsHistory, Employee } = require("../../../models");

exports.getRecent = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 10, 50);
    const logs = await LogsHistory.findAll({
      order: [["created_at", "DESC"]],
      limit,
    });

    const userIds = [...new Set(logs.map((l) => l.user_id).filter(Boolean))];
    const employees = userIds.length
      ? await Employee.findAll({
          where: { id: userIds },
          attributes: ["id", "first_name", "last_name"],
        })
      : [];
    const nameById = new Map(
      employees.map((e) => [e.id, `${e.first_name} ${e.last_name}`.trim()]),
    );

    const result = logs.map((l) => ({
      id: l.id,
      actor_name: nameById.get(l.user_id) || l.email,
      action: l.action === "login" ? "Logged in" : l.action,
      created_at: l.created_at,
    }));

    res.json(result);
  } catch (err) {
    console.error("activity.getRecent", err);
    res.status(500).json({ message: "Could not load recent activity." });
  }
};
