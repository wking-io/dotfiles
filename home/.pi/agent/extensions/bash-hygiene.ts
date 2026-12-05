/**
 * Bash hygiene guards
 *
 * Two speed guards across all pi sessions (orchestrators and workers):
 *
 * 1. Block recursive `grep` (`grep -r`, `grep -R`, `grep --recursive`) —
 *    recursive grep walks `node_modules` and `.git` and caused 30–120 s
 *    timeouts in ~/Developer/work (retro 2026-11-23). Directs the agent to `rg`.
 *
 * 2. Block long `sleep` polling loops in workers — 7-day telemetry showed
 *    ~29 hrs spent in worker `sleep` and `for ... sleep` loops (up to 55 min
 *    polling DONE files or glab). Short readiness polls (<= 300 s total, or
 *    bounded by `timeout <= 300`) and single sleeps <= 120 s remain allowed;
 *    commands without `sleep` (builds, tests) are never blocked.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";

export const MAX_SINGLE_SLEEP_SECONDS = 120;
export const MAX_LOOP_SLEEP_SECONDS = 300;

const HEREDOC_RE = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g;

const RECURSIVE_GREP_REASON =
	"BLOCKED: recursive `grep` (`-r`/`-R`/`--recursive`) walks node_modules and hangs. Use `rg` instead.";

const LONG_SLEEP_REASON =
	`BLOCKED: long bash sleep/polling loop (single sleep max ${MAX_SINGLE_SLEEP_SECONDS}s, ` +
	`polling loop max ${MAX_LOOP_SLEEP_SECONDS}s). Use PI_PARENT_SESSION wakes, short backoff, ` +
	"or end your turn instead of polling in a long bash loop.";

function stripHeredocs(raw: string): string {
	return raw.replace(HEREDOC_RE, "");
}

function stripQuotes(text: string): string {
	return text.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, " ");
}

/** True when a bash command invokes standalone grep/egrep/fgrep recursively. */
export function findsRecursiveGrep(rawCommand: string): boolean {
	const command = stripHeredocs(rawCommand);
	return command.split(/\n|;|&&|\|\||\|/).some((segment) => {
		let s = segment.trim();
		if (!s || /\bgit\s+grep\b/.test(s)) return false;
		s = s.replace(/^[({]+\s*/, "");
		s = s.replace(/^(?:(?:env|exec|nohup)\s+|[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "");
		s = s.replace(/^(?:g?timeout)(?:\s+-\S+)*\s+\d+(?:\.\d+)?[smhd]?\s+/, "");
		s = s.replace(/^xargs(?:\s+-[a-zA-Z0-9]+)*\s+/, "");
		const match = s.match(/^(?:\S*\/)?(?:e|f)?grep(?=\s|$)([\s\S]*)/);
		if (!match) return false;
		const args = stripQuotes(match[1] ?? "");
		return /(?:^|\s)-[a-zA-Z]*[rR][a-zA-Z]*(?:\s|$)/.test(args) || /(?:^|\s)--(?:dereference-)?recursive(?:\s|$)/.test(args);
	});
}

function sleepValues(text: string): number[] {
	const values: number[] = [];
	for (const match of text.matchAll(/\bsleep\s+(\d+(?:\.\d+)?)([smh]?)\b/g)) {
		const unit = match[2] === "m" ? 60 : match[2] === "h" ? 3600 : 1;
		values.push(Number(match[1]) * unit);
	}
	return values;
}

/** Why a bash command is a long sleep/polling loop, or undefined when allowed. */
export function longWorkerSleepReason(rawCommand: string, timeoutSeconds?: number | null): string | undefined {
	const command = stripHeredocs(rawCommand);
	const sleeps = sleepValues(command);
	if (sleeps.length === 0) return undefined;

	const maxSingle = Math.max(...sleeps);
	if (maxSingle > MAX_SINGLE_SLEEP_SECONDS) {
		return `single sleep ${Math.round(maxSingle)} s`;
	}

	const boundedByTimeout = typeof timeoutSeconds === "number" && timeoutSeconds > 0 && timeoutSeconds <= MAX_LOOP_SLEEP_SECONDS;
	if (boundedByTimeout) return undefined;

	if (/\b(?:while|until)\b[^\n]*?(?:;|\n)\s*do\b[\s\S]*?\bsleep\s+\d/.test(command)) {
		return "while/until loop that sleeps with no <=300 s timeout";
	}

	let longestLoop = 0;
	for (const loop of command.matchAll(/\bfor\s+\w+\s+in\s+(?:\$\(seq\s+(?:\d+\s+)?(\d+)\)|\{\d+\.\.(\d+)\})/g)) {
		const after = command.slice((loop.index ?? 0) + loop[0].length);
		const loopTotal = sleepValues(after).reduce((a, b) => a + b, 0);
		longestLoop = Math.max(longestLoop, Number(loop[1] ?? loop[2]) * loopTotal);
	}
	if (longestLoop > MAX_LOOP_SLEEP_SECONDS) {
		return `for-loop sleeps up to ${Math.round(longestLoop)} s`;
	}

	const totalSleep = sleeps.reduce((a, b) => a + b, 0);
	if (totalSleep > MAX_LOOP_SLEEP_SECONDS) {
		return `sleeps add up to ${Math.round(totalSleep)} s`;
	}

	return undefined;
}

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", (event) => {
		if (!isToolCallEventType("bash", event)) return;
		if (findsRecursiveGrep(event.input.command)) {
			return { block: true, reason: RECURSIVE_GREP_REASON };
		}
		const sleepWhy = longWorkerSleepReason(event.input.command, event.input.timeout);
		if (sleepWhy) {
			return { block: true, reason: `${LONG_SLEEP_REASON} (This command: ${sleepWhy}.)` };
		}
	});
}
