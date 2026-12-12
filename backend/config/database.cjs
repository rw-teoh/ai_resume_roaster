require("dotenv").config();

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL in backend/.env before running database migrations.");
}

module.exports = {
    development: {
    use_env_variable: "DATABASE_URL",
    dialect: "postgres",
    logging: false,
    dialectOptions: {
      ssl: process.env.DATABASE_SSL === "true" ? { require: true, rejectUnauthorized: true } : undefined,
    },
  },
  test: {
    use_env_variable: "DATABASE_URL",
    dialect: "postgres",
    logging: false,
  },
  production: {
    use_env_variable: "DATABASE_URL",
    dialect: "postgres",
    logging: false,
    dialectOptions: {
      ssl: process.env.DATABASE_SSL === "true" ? { require: true, rejectUnauthorized: true } : undefined,
    },
  },
};
