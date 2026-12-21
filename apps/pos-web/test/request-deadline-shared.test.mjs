import assert from "node:assert/strict";
import test from "node:test";
import { createRequestDeadline, requestSignal } from "@mazetto/ui/request-deadline";

test("deadline observes caller cancellation, including a caller already aborted", () => {
  const parent = new AbortController();
  const before = createRequestDeadline(1000,parent.signal);
  const reason = new DOMException("View closed","AbortError");
  parent.abort(reason);
  assert.equal(before.signal.reason,reason);
  assert.equal(before.timedOut(),false);
  const after = createRequestDeadline(1000,parent.signal);
  assert.equal(after.signal.reason,reason);
  assert.equal(after.timedOut(),false);
});

test("after normal completion disposal releases the pending timer and caller listener", async () => {
  const parent = new AbortController();
  const deadline = createRequestDeadline(5,parent.signal);
  deadline.dispose();
  parent.abort();
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.equal(deadline.signal.aborted,false);
  assert.equal(deadline.timedOut(),false);
});

test("deadline reports TimeoutError independently of caller abort", async () => {
  const deadline = createRequestDeadline(5,new AbortController().signal);
  await new Promise(resolve=>deadline.signal.addEventListener("abort",resolve,{once:true}));
  assert.equal(deadline.signal.reason.name,"TimeoutError");
  assert.equal(deadline.timedOut(),true);
});

for (const missing of [["any"],["timeout"],["any","timeout"]]) {
  test("streaming deadline supports missing "+missing.join(" and "), () => {
    const original = missing.map(k=>[k,Object.getOwnPropertyDescriptor(AbortSignal,k)]);
    try {
      missing.forEach(k=>delete AbortSignal[k]);
      const parent = new AbortController();
      const signal = requestSignal(100,parent.signal);
      parent.abort();
      assert.equal(signal.aborted,true);
      assert.equal(signal.reason.name,"AbortError");
    } finally {
      original.forEach(([k,desc])=>Object.defineProperty(AbortSignal,k,desc));
    }
  });
}
