"use strict";

// Company working-time rules used to compare time-in / time-out against filed OT / UT.
// Change these numbers to match your policy.
module.exports = {
  SHIFT_HOURS: 8,      // paid hours expected in a normal day
  BREAK_HOURS: 1,      // unpaid break, subtracted from any day longer than BREAK_AFTER_HOURS
  BREAK_AFTER_HOURS: 5,
  TOLERANCE_HOURS: 0.25, // filed hours within this of the punches still count as a match

  // Clock times saved on a leave request (leave_requests.start_time / end_time).
  // Whole day = DAY; a half day is either the morning or the afternoon block.
  LEAVE_DAY:  ["08:00", "17:00"],
  LEAVE_HALF: { am: ["08:00", "12:00"], pm: ["13:00", "17:00"] },
};
