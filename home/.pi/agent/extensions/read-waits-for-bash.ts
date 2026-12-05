/**
 * Read waits for bash
 *
 * pi runs the tool calls of one assistant message at the same time. When a
 * batch holds a bash call that writes a file (a screenshot, a crop) and a read
 * of that file, the read usually runs first and fails with ENOENT, or returns
 * the old file. Every read ENOENT on 2026-11-05..11-10 was this race (79 in 5
 * days), and each one cost a retry turn (retro R-20261109-1).
 *
 * This wraps the built-in read. Before it reads, it waits for bash calls that
 * are still running: all of them when the file is missing, or the ones whose
 * command names the file when it exists. It then reads as the built-in would.
 *
 * The wait happens inside execute, not in a `tool_call` handler: pi preflights
 * the whole batch (tool_call) before any call executes, so waiting there would
 * hold up the bash call it waits for.
 */

import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, resolve } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createReadToolDefinition } from "@earendil-works/pi-coding-agent";

/** Longest a read waits for bash; past it, the read runs anyway. */
export const MAX_WAIT_MS = 10 * 60 * 1000;

export interface RunningBash {
	id: string;
	command: string;
}

/** Which running bash calls a read of `path` should wait for. */
export function bashCallsToAwait(path: string, fileExists: boolean, running: RunningBash[]): string[] {
	if (!fileExists) return running.map((call) => call.id);
	const name = basename(path);
	return running.filter((call) => call.command.includes(name)).map((call) => call.id);
}

function absolutePath(path: string, cwd: string): string {
	const expanded = path === "~" || path.startsWith("~/") ? homedir() + path.slice(1) : path;
	return resolve(cwd, expanded);
}

export default function (pi: ExtensionAPI) {
	const running = new Map<string, { command: string; done: Promise<void>; finish: () => void }>();

	pi.on("tool_execution_start", (event) => {
		if (event.toolName !== "bash") return;
		let finish = () => {};
		const done = new Promise<void>((resolveDone) => {
			finish = resolveDone;
		});
		running.set(event.toolCallId, { command: String(event.args?.command ?? ""), done, finish });
	});

	pi.on("tool_execution_end", (event) => {
		running.get(event.toolCallId)?.finish();
		running.delete(event.toolCallId);
	});

	const builtin = createReadToolDefinition(process.cwd());

	pi.registerTool({
		...builtin,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const file = absolutePath(params.path, ctx.cwd);
			const exists = await access(file).then(
				() => true,
				() => false,
			);
			const ids = bashCallsToAwait(
				file,
				exists,
				[...running].map(([id, call]) => ({ id, command: call.command })),
			);
			if (ids.length > 0) {
				let timer: ReturnType<typeof setTimeout> | undefined;
				const stop = new Promise<void>((resolveStop) => {
					timer = setTimeout(resolveStop, MAX_WAIT_MS);
					signal?.addEventListener("abort", () => resolveStop(), { once: true });
				});
				await Promise.race([Promise.all(ids.map((id) => running.get(id)?.done)), stop]);
				clearTimeout(timer);
			}
			return createReadToolDefinition(ctx.cwd).execute(toolCallId, params, signal, onUpdate, ctx);
		},
	});
}
