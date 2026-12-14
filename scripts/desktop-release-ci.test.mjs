import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyDesktopReleaseCi } from "./desktop-release-ci.mjs";

const sha = "a".repeat(40);
const env = { GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "demo/release",
  GITHUB_SHA: sha, GITHUB_TOKEN: "example-token" };
function fixture({ branch = sha, runChange = {}, jobChange = {}, http = 200 } = {}) {
  return async (url) => {
    const path = new URL(url).pathname;
    const body = path.endsWith("/git/ref/heads/main") ? { object: { sha: branch, type: "commit" } } :
      path.endsWith("/actions/workflows/ci.yml/runs") ? { workflow_runs: [
        { id: 123, run_attempt: 2, head_branch: "main", head_sha: sha, event: "push",
          status: "completed", conclusion: "success", ...runChange },
      ] } : { jobs: [{ name: "verify", head_sha: sha, status: "completed",
        conclusion: "success", ...jobChange }] };
    return new Response(JSON.stringify(body), { status: http });
  };
}
test("accepts the current main SHA and successful exact-run verification", async () => {
  await verifyDesktopReleaseCi(env, fixture());
});
test("rejects a non-main dispatch before requesting GitHub", async () => {
  await assert.rejects(verifyDesktopReleaseCi({ ...env, GITHUB_REF: "refs/heads/dev" },
    () => assert.fail("Unexpected API request")), /require an authenticated main commit/);
});
for (const [name, scenario] of [
  ["stale main", { branch: "b".repeat(40) }],
  ["wrong CI commit", { runChange: { head_sha: "b".repeat(40) } }],
  ["PR check", { runChange: { event: "pull_request" } }],
  ["CI pending", { runChange: { status: "in_progress" } }],
  ["CI failed", { runChange: { conclusion: "failure" } }],
  ["verify skipped", { jobChange: { conclusion: "skipped" } }],
  ["verify on a different commit", { jobChange: { head_sha: "b".repeat(40) } }],
  ["GitHub unavailable", { http: 503 }],
]) {
  test("rejects " + name, async () => {
    await assert.rejects(verifyDesktopReleaseCi(env, fixture(scenario)));
  });
}
