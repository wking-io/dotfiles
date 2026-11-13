import { mkdirSync, readdirSync, readFileSync, rmSync, watch, type FSWatcher } from "node:fs";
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

export const submissionPrompt = (submission: DecisionPageSubmission): string =>
	`The user submitted the decision page "${submission.title}". Read the answers at ${submission.answers} and act on them (decision-page skill, step 3).`;

/**
 * Wakes the agent that opened a decision page when the user submits it, so the
 * user doesn't have to come back and type "submitted". Idle sessions start a
 * turn; busy ones get the message as a follow-up once the current work ends.
 */
export default function decisionPageInbox(pi: ExtensionAPI): void {
	let watcher: FSWatcher | undefined;
	let context: ExtensionContext | undefined;

	const drain = (dir: string) => {
		for (const name of readdirSync(dir).filter((file) => file.endsWith(".json")).sort()) {
			const path = join(dir, name);
			let submission: DecisionPageSubmission;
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

	pi.on("session_shutdown", () => {
		watcher?.close();
		watcher = undefined;
	});
}
