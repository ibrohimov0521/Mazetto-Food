-- Dedicated view-only role: no permission grants and no automatic account assignment.
INSERT INTO "roles" ("id", "code", "name", "description", "isSystem", "isBranchScoped", "isActive", "createdAt", "updatedAt")
VALUES ('role_system_kitchen_tv', 'KITCHEN_TV', 'Oshxona TV', 'Branch order numbers only', true, true, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
