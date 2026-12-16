import assert from "node:assert/strict";
import test from "node:test";
import { isStaffEmail, normalizeStaffEmail, submitStaffPasswordLogin } from "../lib/staff-password-login.mjs";

test("requires a work email and normalizes it without changing the password", async () => {
  assert.equal(normalizeStaffEmail(" Staff+QA@Example.invalid "), "staff+qa@example.invalid");
  assert.equal(isStaffEmail("+998900000000"), false);
  assert.equal(isStaffEmail("no@domain"), false);
  await assert.rejects(submitStaffPasswordLogin("/api/v1", "998900000000", "pass-not-sent", () => {
    assert.fail("phone input must not send a login request");
  }), /emailingizni/);
  const session = { user: { id: "fixture", roles: [], permissions: [] }, tokens: { accessToken: "fixture", tokenType: "Bearer" } };
  const result = await submitStaffPasswordLogin("/api/v1", " Staff+QA@Example.invalid ", "  fixture  ", async (url, options) => {
    assert.equal(url, "/api/v1/auth/login");
    assert.equal(options.credentials, "include");
    assert.deepEqual(JSON.parse(options.body), { identifier: "staff+qa@example.invalid", password: "  fixture  " });
    return Response.json({ success: true, data: session });
  });
  assert.deepEqual(result, session);
});

test("does not confuse connectivity and malformed responses with a wrong password", async () => {
  const send = (request) => submitStaffPasswordLogin("/api/v1", "staff@example.invalid", "fixture123", request);
  await assert.rejects(send(async () => { throw new TypeError("Failed to fetch"); }), /Serverga ulanib/);
  await assert.rejects(send(async () => new Response(null, { status: 401 })), /Email yoki parol/);
  await assert.rejects(send(async () => new Response(null, { status: 429 })), /Urinishlar/);
  await assert.rejects(send(async () => new Response("<html>maintenance</html>")), /vaqtincha/);
  await assert.rejects(send(async () => Response.json({ success: true, data: { user: {} } })), /vaqtincha/);
});

test("explains that the current device keeps its session when a second login is blocked", async () => {
  await assert.rejects(
    submitStaffPasswordLogin("/api/v1", "staff@example.invalid", "fixture123", async () =>
      Response.json({ success: false, error: { code: "STAFF_SESSION_ALREADY_ACTIVE" } }, { status: 409 }),
    ),
    /Bu hisob boshqa qurilmada ochiq.*Avval o‘sha qurilmadan chiqing/,
  );
  await assert.rejects(
    submitStaffPasswordLogin("/api/v1", "staff@example.invalid", "fixture123", async () =>
      Response.json({ success: false, error: { code: "OTHER_CONFLICT" } }, { status: 409 }),
    ),
    /vaqtincha/,
  );
});
