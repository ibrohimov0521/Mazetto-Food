import { pathToFileURL } from "node:url";

export async function verifyDesktopReleaseCi(env, request = fetch) {
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA: sha, GITHUB_REF: ref,
    GITHUB_TOKEN: token } = env;
  if (ref !== "refs/heads/main" || !/^[a-f0-9]{40}$/.test(sha ?? "") ||
      !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") || !token) {
    throw new Error("Desktop releases require an authenticated main commit");
  }
  const root = "https://api.github.com/repos/" + repository;
  async function get(path) {
    const response = await request(root + path, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + token,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error("GitHub release check failed: HTTP " + response.status);
    return response.json();
  }
  const [branch, ci] = await Promise.all([
    get("/git/ref/heads/main"),
    get("/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=" + sha + "&per_page=1"),
  ]);
  const run = ci.workflow_runs?.[0];
  if (branch.object?.type !== "commit" || branch.object.sha !== sha ||
      !Number.isSafeInteger(run?.id) || !Number.isSafeInteger(run.run_attempt) ||
      run.head_sha !== sha || run.head_branch !== "main" || run.event !== "push" ||
      run.status !== "completed" || run.conclusion !== "success") {
    throw new Error("The exact current main commit must pass the CI push workflow");
  }
  const result = await get("/actions/runs/" + run.id + "/attempts/" + run.run_attempt + "/jobs");
  if (result.jobs?.filter((job) => job.name === "verify" &&
      job.head_sha === sha && job.status === "completed" &&
      job.conclusion === "success").length !== 1) {
    throw new Error("The exact CI run must pass the verify job");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await verifyDesktopReleaseCi(process.env);
  console.log("Verified current main and its successful CI push run.");
}
