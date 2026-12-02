
"use strict";
/**
 * Builds the whole schema in an EMPTY local database from the models, then you run
 * `npm run migrate` to add the tables the models do not cover.
 * Refuses to run unless DB_HOST is localhost, so it can never touch DigitalOcean.
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { sequelize } = require("../src/config/database");
require("../src/models");

(async () => {
  const host = String(process.env.DB_HOST || "");
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    console.error("Refusing to run: DB_HOST is not localhost.");
    process.exit(1);
  }
  await sequelize.authenticate();
  const [[{ n }]] = await sequelize.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'");
  if (n > 0) {
    console.error(`Refusing to run: ${process.env.DB_NAME} already has ${n} tables. Use an empty database.`);
    process.exit(1);
  }
  await sequelize.sync();
  console.log("Schema created in", process.env.DB_NAME);
  await sequelize.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
