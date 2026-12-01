import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAutoReviewRejectFeedback,
  formatAutoReviewToast,
  resolveAutoReviewOutcome,
} from "../src/lib/autoReview.ts";
import type { AutoReviewVerdict, OcPermissionRequest } from "../src/lib/types.ts";

const samplePerm: OcPermissionRequest = {
  id: "per_123",
  sessionID: "ses_1",
  permission: "bash",
  patterns: ["rm -rf /tmp/foo"],
};

test("resolveAutoReviewOutcome auto-rejects escalated verdicts with actionable feedback in default autonomous mode", () => {
  const askVerdict: AutoReviewVerdict = {
    decision: "ask",
    risk: "medium",
    reason: "Command modifies files outside workspace",
    source: "subagent",
    durationMs: 320,
  };

  const bionic = resolveAutoReviewOutcome(askVerdict, "auto-reject");
  assert.equal(bionic.action, "reject");
  if (bionic.action === "reject") {
    assert.ok(bionic.feedback.includes("Command modifies files outside workspace"));
    assert.ok(bionic.feedback.includes("adjust your approach safely"));
  }

  const manual = resolveAutoReviewOutcome(askVerdict, "escalate");
  assert.equal(manual.action, "escalate");
});

test("resolveAutoReviewOutcome approves safe verdicts and rejects hard-blocked verdicts in both modes", () => {
  const okVerdict: AutoReviewVerdict = {
    decision: "approve",
    risk: "low",
    reason: "Routine swift test run",
    source: "subagent",
    durationMs: 180,
  };
  assert.deepEqual(resolveAutoReviewOutcome(okVerdict, "auto-reject"), { action: "approve" });
  assert.deepEqual(resolveAutoReviewOutcome(okVerdict, "escalate"), { action: "approve" });

  const rejectVerdict: AutoReviewVerdict = {
    decision: "reject",
    risk: "high",
    reason: "Reads .env secret",
    source: "policy",
    durationMs: 1,
  };
  const r1 = resolveAutoReviewOutcome(rejectVerdict, "escalate");
  assert.equal(r1.action, "reject");

  assert.ok(
    formatAutoReviewToast(samplePerm, { ...okVerdict, decision: "ask", reason: "Outside repo" }, "auto-reject")
      .includes("agent continuing")
  );
  assert.ok(buildAutoReviewRejectFeedback("test reason").includes("test reason"));
});
