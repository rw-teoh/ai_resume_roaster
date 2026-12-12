import { Sequelize } from "sequelize";
import { defineModels } from "./models.js";

export function createDatabase(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) return null;

  const sequelize = new Sequelize(databaseUrl, {
    dialect: "postgres",
    logging: false,
    pool: { max: 5, min: 0, acquire: 30_000, idle: 10_000 },
    dialectOptions: process.env.DATABASE_SSL === "true"
      ? { ssl: { require: true, rejectUnauthorized: true } }
      : {},
  });

  return { sequelize, models: defineModels(sequelize) };
}
