import { DataTypes } from "sequelize";

export async function up(queryInterface) {
  await queryInterface.addColumn("ResumeAnalyses", "extractionCharacterLimit", {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
}

export async function down(queryInterface) {
  await queryInterface.removeColumn("ResumeAnalyses", "extractionCharacterLimit");
}
