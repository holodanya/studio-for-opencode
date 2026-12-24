import type {
  AutoReviewRejectMode,
  AutoReviewVerdict,
  OcMessageBundle,
  OcPermissionRequest,
} from "./types";

/**
 * Extracts the user's most recent non-empty prompt text from the session
 * so the Auto-Review subagent can check whether the proposed action aligns with the user's goal.
 */
export function extractLatestUserGoal(messages: OcMessageBundle[], maxChars = 600): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const bundle = messages[i];
    if (bundle.info.role !== "user") continue;
    const text = bundle.parts
      .filter((p): p is Extract<typeof p, { type: "text" }> => p.type === "text" && typeof p.text === "string")
      .map((p) => p.text.trim())
      .filter(Boolean)
      .join("\n")
      .trim();
    if (text) return text.slice(0, maxChars);
  }
  return "";
}

export type ResolvedAutoReviewAction =
  | { action: "approve" }
  | { action: "reject"; feedback: string }
  | { action: "escalate" };

export function buildAutoReviewRejectFeedback(reason: string): string {
  const clean = (reason || "Action did not pass safety review").trim();
  return `Blocked by Auto-Review: ${clean}. Do not retry the exact same blocked command; adjust your approach safely within the project workspace and continue completing the task.`;
}

/**
 * Resolves how Studio responds to an Auto-Review verdict:
 * - In default "auto-reject" (autonomous) mode, any non-approved verdict ("reject" or "ask")
 *   is automatically rejected WITH the reviewer's explanation so the agent receives the
 *   feedback immediately and keeps working without blocking on manual confirmation.
 * - In "escalate" mode, "ask" pauses and asks the user in the UI banner.
 */
export function resolveAutoReviewOutcome(
  verdict: AutoReviewVerdict,
  rejectMode: AutoReviewRejectMode = "auto-reject"
): ResolvedAutoReviewAction {
  if (verdict.decision === "approve") {
    return { action: "approve" };
  }
  if (verdict.decision === "reject" || rejectMode === "auto-reject") {
    return {
      action: "reject",
      feedback: buildAutoReviewRejectFeedback(verdict.reason),
    };
  }
  return { action: "escalate" };
}

export function formatAutoReviewToast(
  perm: OcPermissionRequest,
  verdict: AutoReviewVerdict,
  rejectMode: AutoReviewRejectMode = "auto-reject"
): string {
  const target = perm.patterns[0] ? ` ${perm.patterns[0].slice(0, 48)}` : "";
  if (verdict.decision === "approve") {
    return `Auto-Review approved (${perm.permission}${target}): ${verdict.reason}`;
  }
  if (verdict.decision === "reject" || rejectMode === "auto-reject") {
    return `Auto-Review cancelled (${perm.permission}${target}) — agent continuing: ${verdict.reason}`;
  }
  return `Auto-Review escalated (${perm.permission}): ${verdict.reason}`;
}
