"use strict";

require("dotenv").config();

const { Sequelize } = require("sequelize");

// DO's managed Postgres needs SSL. Set DB_SSL=true there; leave it unset for local Postgres.
const useSsl = String(process.env.DB_SSL || "").toLowerCase() === "true";

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  String(process.env.DB_PASSWORD || ""),
  {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    dialect: "postgres",
    dialectOptions: {
      ssl: {
        require: true,
        rejectUnauthorized: false, // or supply DO's CA cert for strict verification
      },
    },
    logging: process.env.NODE_ENV === "development" ? console.log : false,
    dialectOptions: useSsl ? { ssl: { require: true, rejectUnauthorized: false } } : {},
  },
);

const connectDB = async () => {
  try {
    await sequelize.authenticate();
    console.log("✅ PostgreSQL connected.");

    // Tables are no longer altered on start-up. Schema changes go through
    // `npm run migrate` (additive, never drops). DB_SYNC=true is an explicit opt-in
    // for a throw-away local database only.
    if (process.env.DB_SYNC === "true" && process.env.NODE_ENV === "development") {
      await sequelize.sync({ alter: true });
      console.log("✅ Database synced (DB_SYNC=true).");
    }
  } catch (err) {
    console.error("❌ Database connection error:", err.message);
    process.exit(1); // stop the app if the database is unreachable
  }
};

module.exports = { sequelize, connectDB };
