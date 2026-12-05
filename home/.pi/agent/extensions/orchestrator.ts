/**
 * /orchestrator [name]
 *
 * Converts the current pi session into a Rex orchestrator in one command:
 * 1. Sets the pi session name to end in "orchestrator" (activates orchestrator-short-commands.ts).
 * 2. Renames the current Rex window to match (activates pinned-urls.ts worker aggregation).
 * 3. Injects ~/.pi/agent/rex-orchestration/orchestrator-brief.md into the conversation.
 */

import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

const BRIEF_PATH = join(homedir(), ".pi/agent/rex-orchestration/orchestrator-brief.md");

export function formatOrchestratorName(arg: string, currentName?: string, cwd?: string, home = homedir()): string {
	const trimmedArg = arg.trim();
	const base =
		trimmedArg ||
		currentName?.trim() ||
		(cwd && cwd !== "/" && cwd !== home ? basename(cwd) : "");
	if (!base) return "orchestrator";
	return /\borchestrator\s*$/i.test(base) ? base : `${base} orchestrator`;
}

export function buildOrchestratorPrompt(briefContent: string, sessionName: string, rexSession?: string): string {
	const header = [
		`This session has been converted into an orchestrator ("${sessionName}").`,
		rexSession ? `Rex session: ${rexSession}.` : undefined,
		"Follow the orchestrator brief below from now on. Acknowledge briefly and ask what we're orchestrating (or continue with any context already in this thread).",
	]
		.filter(Boolean)
		.join(" ");
	return `${header}\n\n${briefContent.trim()}`;
}

function rexBinary(): string {
	const candidate = process.env.REX_BIN_DIR ? join(process.env.REX_BIN_DIR, "rex") : "";
	return candidate && existsSync(candidate) ? candidate : "rex";
}

function runRex(args: string[]): Promise<string | null> {
	return new Promise((resolve) => {
		execFile(rexBinary(), args, { timeout: 5_000 }, (error, stdout) => {
			resolve(error ? null : stdout);
		});
	});
}

async function renameRexWindow(label: string): Promise<{ renamed: boolean; rexSession?: string }> {
	const envSession = process.env.REX_SESSION;
	if (!process.env.REX_BLOCK && !envSession) {
		return { renamed: false };
	}

	const inspectJson = await runRex(["window", "inspect", "--json"]);
	let windowId: string | undefined;
	let sessionId = envSession;
	if (inspectJson) {
		try {
			const parsed = JSON.parse(inspectJson) as { window_id?: string; session_id?: string };
			windowId = parsed.window_id;
			sessionId = sessionId || parsed.session_id;
		} catch {
			// Fall back to envSession only.
		}
	}

	if (!windowId) return { renamed: false, rexSession: sessionId };
	const result = await runRex(["window", "rename", windowId, label]);
	return { renamed: result !== null, rexSession: sessionId };
}

export default function orchestratorCommand(pi: ExtensionAPI): void {
	pi.registerCommand("orchestrator", {
		description: "Convert this session into an orchestrator (sets name, renames Rex tab, loads orchestrator-brief.md).",
		async handler(args: string, ctx: ExtensionCommandContext) {
			if (!existsSync(BRIEF_PATH)) {
				ctx.ui.notify(`Orchestrator brief not found at ${BRIEF_PATH}`, "error");
				return;
			}

			const briefContent = readFileSync(BRIEF_PATH, "utf8");
			const sessionName = formatOrchestratorName(args, pi.getSessionName(), ctx.cwd);
			pi.setSessionName(sessionName);

			const { renamed, rexSession } = await renameRexWindow(sessionName);
			const note = renamed
				? `Orchestrator mode on: "${sessionName}" (Rex tab renamed).`
				: `Orchestrator mode on: "${sessionName}".`;
			ctx.ui.notify(note, "info");

			pi.sendUserMessage(buildOrchestratorPrompt(briefContent, sessionName, rexSession), {
				deliverAs: "followUp",
			});
		},
	});
}
