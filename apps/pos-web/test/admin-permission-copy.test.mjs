import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { permissionLabel, permissionGroupLabel } from "../components/admin/permission-copy.mjs";
test("every current canonical permission has a distinct local label and group", () => {
  const source=readFileSync(new URL("../../backend/src/common/auth/permissions.ts",import.meta.url),"utf8");
  const codes=[...source.matchAll(/^\s*[A-Z_]+:\s*"([*A-Z_]+)",/gm)].map(match=>match[1]);
  assert.ok(codes.length>50);
  const labels=codes.map(code=>permissionLabel(code,code));
  assert.equal(new Set(labels).size,codes.length);
  assert.ok(!labels.includes("Qo‘shimcha huquq"));
  assert.ok(codes.filter(code=>code!=="*").every(code=>permissionGroupLabel(code.split("_")[0])!=="Boshqa huquqlar"));
  assert.equal(permissionLabel("STAFF_PASSWORD_RESET"),"Xodim parolini yangilash");
});
