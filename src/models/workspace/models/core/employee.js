"use strict";

// The Tasks app and HRIS share one `employees` table, so they share one model.
// (Defining a second "Employee" on the same connection replaces the first.)
module.exports = require("../../../hris/models/core/employee");
