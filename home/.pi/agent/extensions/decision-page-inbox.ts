import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/** Where the decision-page server (~/Developer/personal/decision-page) drops one file per submit, by pi session id. */
const inboxRoot = () => process.env.DECISION_PAGE_INBOX ?? join(homedir(), ".local/state/decision-page/inbox");

export interface DecisionPageSubmission {
	title: string;
	answers: string;
	submittedAt: string;
}

/** Dropped by a worker pi (started with PI_PARENT_SESSION) into its orchestrator's inbox when it stops. */
export interface WorkerStopped {
	kind: "worker";
	name: string;
	text: string;
}

export const submissionPrompt = (submission: DecisionPageSubmission | WorkerStopped): string =>
	"kind" in submission
		? `Worker ${submission.name} stopped: ${submission.text}`
		: `The user submitted the decision page "${submission.title}". Read the answers at ${submission.answers} and act on them (decision-page skill, step 3).`;

const lastAssistantText = (messages: readonly unknown[]): string | undefined => {
	for (const message of [...messages].reverse()) {
		const { role, content } = message as { role?: string; content?: unknown };
		if (role !== "assistant" || !Array.isArray(content)) continue;
		const text = content
			.filter((part): part is { type: "text"; text: string } => part?.type === "text")
			.map((part) => part.text)
			.join("\n")
			.trim();
		if (text) return text;
	}
	return undefined;
};

/**
 * Wakes the agent that opened a decision page when the user submits it, so the
 * user doesn't have to come back and type "submitted". Idle sessions start a
 * turn; busy ones get the message as a follow-up once the current work ends.
 *
 * The same inbox wakes an orchestrator when one of its workers stops: a pi
 * started with PI_PARENT_SESSION=<orchestrator session id> drops a "worker"
 * file there once it settles (agent_settled, not agent_end, which can still be
 * followed by retries and queued follow-ups). PI_WORKER_NAME names it.
 */
export default function decisionPageInbox(pi: ExtensionAPI): void {
	let watcher: FSWatcher | undefined;
	let context: ExtensionContext | undefined;

	const drain = (dir: string) => {
		for (const name of readdirSync(dir).filter((file) => file.endsWith(".json")).sort()) {
			const path = join(dir, name);
			let submission: DecisionPageSubmission | WorkerStopped;
			try {
				submission = JSON.parse(readFileSync(path, "utf8"));
			} catch {
				continue; // still being written; the next event retries
			}
			rmSync(path, { force: true });
			const prompt = submissionPrompt(submission);
			if (context?.isIdle() ?? true) pi.sendUserMessage(prompt);
			else pi.sendUserMessage(prompt, { deliverAs: "followUp" });
		}
	};

	pi.on("session_start", (_event, ctx) => {
		watcher?.close();
		context = ctx;
		const dir = join(inboxRoot(), ctx.sessionManager.getSessionId());
		mkdirSync(dir, { recursive: true });
		drain(dir); // submissions made while this session was closed or reloading
		watcher = watch(dir, () => drain(dir));
	});

	let lastReply: string | undefined;
	pi.on("agent_end", (event) => {
		lastReply = lastAssistantText(event.messages) ?? lastReply;
	});

	pi.on("agent_settled", (event, ctx) => {
		const parent = process.env.PI_PARENT_SESSION;
		const self = ctx.sessionManager.getSessionId();
		if (!parent || parent === self) return;
		const name = process.env.PI_WORKER_NAME || pi.getSessionName() || self.slice(0, 8);
		const text = (lastReply ?? "(no reply)").replace(/\s+/g, " ").slice(0, 300) + (event.aborted ? " (aborted)" : "");
		const stopped: WorkerStopped = { kind: "worker", name, text };
		const dir = join(inboxRoot(), parent);
		const file = join(dir, `${Date.now()}-worker-${self}.json`);
		try {
			mkdirSync(dir, { recursive: true });
			writeFileSync(`${file}.tmp`, JSON.stringify(stopped)); // drain only reads *.json, so rename is the commit
			renameSync(`${file}.tmp`, file);
		} catch {
			// best effort: the orchestrator can still check on workers itself
		}
	});

	pi.on("session_shutdown", () => {
		watcher?.close();
		watcher = undefined;
	});
}
