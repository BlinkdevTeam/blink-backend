// ────────────────────────────────
// RESEND INVITE / FORCE PASSWORD RESET
// POST /api/users/:id/resend-invite
//
// Generates a fresh temp password + invite token,
// saves them on the HrisUser row, and fires the email.
// ────────────────────────────────
exports.resendInvite = async (req, res, next) => {
  try {
    const { id } = req.params;
    const employee = await Employee.findByPk(id);
    const user =
      employee && (await HrisUser.findOne({ where: { employee_id: id } }));
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    // older invite links stop working
    await PasswordResetToken.update(
      { used_at: new Date() },
      { where: { employee_id: id, type: "invite", used_at: null } },
    );

    const token = crypto.randomBytes(32).toString("hex");
    await PasswordResetToken.create({
      employee_id: id,
      token_hash: crypto.createHash("sha256").update(token).digest("hex"),
      type: "invite",
      expires_at: new Date(Date.now() + 72 * 60 * 60 * 1000),
    });

    // use the same path your first invite uses
    const inviteLink = `${process.env.APP_BASE_URL}/login?token=${token}`;
    await sendInviteEmail({
      toEmail: employee.email,
      toName: `${employee.first_name} ${employee.last_name}`,
      inviteLink, // no temporary password
    });

    return res.json({
      success: true,
      message: `Invite resent to ${employee.email}`,
    });
  } catch (err) {
    next(err);
  }
};
