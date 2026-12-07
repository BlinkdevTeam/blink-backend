"use strict";

// src/config/payrollRates.js
// Every rate used by the payroll calculation lives here so it can be updated
// without touching the controller. VERIFY these against the current SSS,
// PhilHealth, Pag-IBIG and BIR tables before using real payroll.

module.exports = {
  WORKING_DAYS_PER_YEAR: 261, // daily rate = monthly salary x 12 / 261
  OT_MULTIPLIER: 1.25, // ordinary-day overtime

  // Employee share only
  SSS: { rate: 0.05, minMsc: 5000, maxMsc: 35000, step: 500 },
  PHILHEALTH: { rate: 0.05, floor: 10000, ceiling: 100000 }, // premium is split 50/50
  PAGIBIG: { rate: 0.02, maxBase: 10000 },

  // Annual withholding tax: [income over, base tax, rate on the excess]
  TAX_BRACKETS: [
    [0, 0, 0],
    [250000, 0, 0.15],
    [400000, 22500, 0.2],
    [800000, 102500, 0.25],
    [2000000, 402500, 0.3],
    [8000000, 2202500, 0.35],
  ],
};
