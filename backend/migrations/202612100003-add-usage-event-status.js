import { DataTypes } from "sequelize";

export async function up(queryInterface) {
  await queryInterface.addColumn("UsageEvents", "status", {
    type: DataTypes.STRING(16),
    allowNull: false,
    defaultValue: "completed",
  });
}

export async function down(queryInterface) {
  await queryInterface.removeColumn("UsageEvents", "status");
}
