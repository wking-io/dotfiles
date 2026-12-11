/**
 * Orchestrator short commands
 *
 * An orchestrator tab exists to answer the user while worker tabs do the work.
 * A bash call that waits on workers locks the user out until it returns: on
 * 2026-11-05 the logpush and dataflare orchestrators ran 14 calls over 150 s
 * (up to 27 min), about 2.3 h in total (retro R-20261105-1).
 *
 * In coordinator sessions (a chief or captain: PI_CREW_ROLE set by `crew` or
 * /chief, a name ending in "chief", "captain" or "orchestrator", or a first
 * prompt that opens with a chief or captain brief) this blocks bash calls
 * that can wait longer than MAX_WAIT_SECONDS. A call with a `timeout` at or
 * under the limit is bounded and allowed. Without one, it blocks one `sleep`
 * over the limit, a counted loop whose sleeps add up past it, or a
 * `while`/`until` loop that sleeps. Other sessions are untouched.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";

export const MAX_WAIT_SECONDS = 120;

const REASON =
	`BLOCKED: orchestrator commands must finish within ${MAX_WAIT_SECONDS} s so the user can talk to you. ` +
	"Do not wait for workers in a loop. End your turn and check them when the user asks, " +
	"or run one `sleep 60` and then check.";

function sleepSeconds(text: string): number {
	let total = 0;
	for (const match of text.matchAll(/\bsleep\s+(\d+(?:\.\d+)?)([smh]?)\b/g)) {
		const unit = match[2] === "m" ? 60 : match[2] === "h" ? 3600 : 1;
		total += Number(match[1]) * unit;
	}
	return total;
}

/** Why a bash call can wait too long for an orchestrator, or undefined when it is short. */
export function longWaitReason(rawCommand: string, timeoutSeconds?: number | null): string | undefined {
	// Heredoc bodies are briefs and notes, not commands; their prose can say "sleep 600".
	const command = rawCommand.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, "");
	if (timeoutSeconds) return timeoutSeconds > MAX_WAIT_SECONDS ? `timeout ${timeoutSeconds} s` : undefined;
	if (/\b(?:while|until)\b[^\n]*?(?:;|\n)\s*do\b[\s\S]*?\bsleep\s+\d/.test(command)) {
		return "while/until loop that sleeps, with no timeout";
	}
	let longest = 0;
	// Counted loops: `for i in $(seq 1 N)` or `for i in {1..N}`. Loops nest, so every
	// sleep after the header counts N times; an over-estimate still means a long wait.
	for (const loop of command.matchAll(/\bfor\s+\w+\s+in\s+(?:\$\(seq\s+(?:\d+\s+)?(\d+)\)|\{\d+\.\.(\d+)\})/g)) {
		const after = command.slice((loop.index ?? 0) + loop[0].length);
		longest = Math.max(longest, Number(loop[1] ?? loop[2]) * sleepSeconds(after));
	}
	longest = Math.max(longest, sleepSeconds(command));
	return longest > MAX_WAIT_SECONDS ? `waits up to ${Math.round(longest)} s` : undefined;
}

function firstUserText(entries: ReadonlyArray<{ type: string; message?: { role?: string; content?: unknown } }>): string {
	for (const entry of entries) {
		if (entry.type !== "message" || entry.message?.role !== "user") continue;
		const content = entry.message.content;
		if (typeof content === "string") return content;
		if (Array.isArray(content)) return content.map((part) => (part as { text?: string }).text ?? "").join(" ");
		return "";
	}
	return "";
}

const BRIEF_FILE = String.raw`rex-orchestration\/(?:orchestrator-brief|chief|captain)\.md`;
const ORCHESTRATOR_BRIEF_START_RE = new RegExp(
	String.raw`^\s*(?:<file\s+name="[^"]*${BRIEF_FILE}"|read\s+\S*${BRIEF_FILE}|#\s*(?:Orchestrator|Chief of staff|Captain) brief\b)`,
	"i",
);

export function isOrchestratorSession(
	name: string | undefined,
	firstPrompt: string,
	role: string | undefined = process.env.PI_CREW_ROLE,
): boolean {
	if (role === "chief" || role === "captain") return true;
	if (role === "worker") return false;
	return /\b(?:orchestrator|chief|captain)\s*$/i.test(name ?? "") || ORCHESTRATOR_BRIEF_START_RE.test(firstPrompt);
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", (event, ctx) => {
		if (!isToolCallEventType("bash", event)) return;
		const why = longWaitReason(event.input.command, event.input.timeout);
		if (!why) return;
		if (!isOrchestratorSession(pi.getSessionName(), firstUserText(ctx.sessionManager.getEntries()))) return;
		return { block: true, reason: `${REASON} (This command: ${why}.)` };
	});
}
