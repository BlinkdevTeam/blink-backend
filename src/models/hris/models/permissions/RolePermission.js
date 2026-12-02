"use strict";

const { DataTypes } = require("sequelize");
const { sequelize } = require("../../../../config/database");

// Finance role — must match the id seeded in Role.js
const FINANCE_ROLE_ID = "c73d9ddc-0281-4853-b6f0-74779f014b17";

// [row id, permission id] pairs for the Finance role.
// created_at is intentionally omitted — Sequelize fills it with "now".
const FINANCE_PERMISSIONS = [
  [
    "06797179-39f2-4e7b-83e0-e2f3eeff3199",
    "db85d78f-9e15-49ca-8c9c-719e6e129dfc",
  ],
  [
    "172cce24-730c-4335-9236-c6d69f96216a",
    "bef98d61-8e7d-4607-8229-569103ccfa29",
  ],
  [
    "1bef6457-e788-4b12-8ad6-690e99f3f444",
    "19e80681-3258-41a3-87f4-e8f723d2404d",
  ],
  [
    "1d131cba-4eb2-4dcc-856c-3683979776a1",
    "ff730c93-96a4-4002-9a85-689da23f5e3d",
  ],
  [
    "33e094f5-6c83-41ff-a9e6-16e3e996a98b",
    "bf83bd5d-3b8c-43da-9579-6c4a7019c7ef",
  ],
  [
    "34e3a9d1-99b8-4d8b-9732-013a585cb856",
    "94fde46a-46fa-42fb-8502-11a6323db6e6",
  ],
  [
    "35088129-f31e-476d-a5b5-3a835699f426",
    "02711875-371d-4c39-a09a-bdf66d62e553",
  ],
  [
    "4aed85f3-a904-4ea1-9d3e-cfa2e0484d28",
    "82e1884b-4be4-4a7d-b3a8-ac0aa7f18a53",
  ],
  [
    "4df8e259-e3ca-4b13-8486-d835cf6ca179",
    "e39f9580-8b4c-4546-8d99-7aa108c290c9",
  ],
  [
    "5d3748c5-c185-4a9c-94fe-1b17ab4cdff2",
    "401039eb-3ada-4856-aecf-e5cdaed239bb",
  ],
  [
    "625dec18-2c07-4548-a2d4-564d29ed0114",
    "573d0778-93d1-43f4-9683-af8270f11bac",
  ],
  [
    "7dd16ac2-d879-4edc-aa60-33024b8dcb58",
    "9f21e250-808a-4493-9af4-1c0e3dcdb1c6",
  ],
  [
    "887d5250-4cd6-4b10-827c-a9e54a8d353f",
    "9bde5687-622f-4f20-ae5f-77ae31b780b2",
  ],
  [
    "902b233e-be2b-4b2e-ba8b-badf35c6ccad",
    "aaddd654-a684-46ba-880b-1aa5332b06f1",
  ],
  [
    "b6a26519-25e3-49eb-b773-bf408ce6a940",
    "c3807a1f-82cd-487a-85a2-7debdfa5243a",
  ],
  [
    "ba223e80-4b7a-4dbe-ba7f-5c2e6d537468",
    "8a9a0108-89bb-47e6-b305-995da5eecd3f",
  ],
  [
    "c0ccd314-0625-4f5f-983d-379e0e89e88e",
    "61ab00e4-07bc-4342-bc22-9fbfe9787155",
  ],
  [
    "d11cfcc7-2138-49bc-a68b-c6ec94bdc768",
    "1bb9831d-196d-43e2-ae7f-123ab061239b",
  ],
  [
    "d2ad49e8-27bb-4040-8c7e-0b4c8ed10a7a",
    "f0a53467-cca2-4252-bfa4-7aeaf6ef0631",
  ],
  [
    "d31276e2-6e1c-44c3-998c-7fd77a180293",
    "98c0198a-8e67-4a02-9162-b4829503c2e2",
  ],
  [
    "dbc91034-0102-46e7-99cc-c3a3a4dbfe77",
    "ddc9b053-1274-4e72-8eec-390e99dbd588",
  ],
  [
    "e6a94d9b-0223-4af1-b4f2-21c510471a30",
    "0413044a-3207-4b93-8c87-b769b93d4776",
  ],
  [
    "e784a9be-e8a7-48fd-bce1-6ffab04a9d7b",
    "37f79675-fb22-4e59-a1d8-fb16de7c0ff0",
  ],
  [
    "eed59bb6-8164-422b-badc-f53aef9f2862",
    "f45ea16f-2272-4928-bd96-ca6dce04005e",
  ],
  [
    "ef50766e-649b-40a5-842f-3821f95c89f8",
    "0e6afd49-05cf-4133-bc9a-ebc850307a7e",
  ],
];

const RolePermission = sequelize.define(
  "RolePermission",
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },

    role_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },

    permission_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
  },
  {
    tableName: "role_permissions",
    underscored: true,
    timestamps: true,
    updatedAt: false,

    indexes: [
      {
        unique: true,
        fields: ["role_id", "permission_id"],
      },
    ],

    hooks: {
      // Seeds only when the table is empty.
      afterSync: async () => {
        const count = await RolePermission.count();
        if (count > 0) return;

        const { Role, Permission } = sequelize.models;

        // role_permissions has foreign keys to roles and permissions,
        // so only insert rows whose parents actually exist.
        const role = Role ? await Role.findByPk(FINANCE_ROLE_ID) : null;
        if (!role) {
          console.warn(
            "⚠️ Finance role not found — skipping role_permissions seed.",
          );
          return;
        }

        const existing = Permission
          ? await Permission.findAll({ attributes: ["id"], raw: true })
          : [];
        const existingIds = new Set(existing.map((p) => p.id));

        const rows = FINANCE_PERMISSIONS.filter(([, permissionId]) =>
          existingIds.has(permissionId),
        ).map(([id, permission_id]) => ({
          id,
          role_id: FINANCE_ROLE_ID,
          permission_id,
        }));

        const skipped = FINANCE_PERMISSIONS.length - rows.length;

        if (rows.length > 0) {
          await RolePermission.bulkCreate(rows, { ignoreDuplicates: true });
        }

        console.log(
          `✅ Seeded ${rows.length} Finance role permissions` +
            (skipped
              ? ` (${skipped} skipped — permission not in table yet)`
              : "."),
        );
      },
    },
  },
);

module.exports = RolePermission;
