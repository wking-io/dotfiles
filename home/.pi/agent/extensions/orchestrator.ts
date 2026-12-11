/**
 * /chief [name]  (alias: /orchestrator)
 *
 * Converts the current pi session into this Rex session's chief of staff:
 * 1. Sets the pi session name to end in "chief" (activates orchestrator-short-commands.ts).
 * 2. Renames the current Rex window to match (activates pinned-urls.ts tab aggregation).
 * 3. Injects ~/.pi/agent/rex-orchestration/chief.md into the conversation.
 *
 * Captains are started by `crew captain`, which names them "<goal> ▸ captain".
 */

import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

const BRIEF_PATH = join(homedir(), ".pi/agent/rex-orchestration/chief.md");

export function formatOrchestratorName(arg: string, currentName?: string, cwd?: string, home = homedir()): string {
	const trimmedArg = arg.trim();
	const base =
		trimmedArg ||
		currentName?.trim() ||
		(cwd && cwd !== "/" && cwd !== home ? basename(cwd) : "");
	if (!base) return "chief";
	return /\b(?:chief|orchestrator)\s*$/i.test(base) ? base : `${base} chief`;
}

export function buildOrchestratorPrompt(briefContent: string, sessionName: string, rexSession?: string): string {
	const header = [
		`This session is now the chief of staff ("${sessionName}").`,
		rexSession ? `Rex session: ${rexSession}.` : undefined,
		"Follow the chief of staff brief below from now on. Acknowledge briefly, run `crew status`, and ask what we're working on (or continue with any context already in this thread).",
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

export default function chiefCommand(pi: ExtensionAPI): void {
	const command = {
		description: "Make this session the Rex session's chief of staff (sets name, renames Rex tab, loads chief.md).",
		async handler(args: string, ctx: ExtensionCommandContext) {
			if (!existsSync(BRIEF_PATH)) {
				ctx.ui.notify(`Chief brief not found at ${BRIEF_PATH}`, "error");
				return;
			}

			const briefContent = readFileSync(BRIEF_PATH, "utf8");
			const sessionName = formatOrchestratorName(args, pi.getSessionName(), ctx.cwd);
			pi.setSessionName(sessionName);
			process.env.PI_CREW_ROLE = "chief";

			const { renamed, rexSession } = await renameRexWindow(sessionName);
			const note = renamed
				? `Chief of staff: "${sessionName}" (Rex tab renamed).`
				: `Chief of staff: "${sessionName}".`;
			ctx.ui.notify(note, "info");

			pi.sendUserMessage(buildOrchestratorPrompt(briefContent, sessionName, rexSession), {
				deliverAs: "followUp",
			});
		},
	};
	pi.registerCommand("chief", command);
	pi.registerCommand("orchestrator", { ...command, description: "Alias for /chief." });
}
