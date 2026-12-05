/**
 * Agent resource limits
 *
 * Many pi tabs run at once, so each test or typecheck run must leave room for
 * the others:
 *
 * 1. Per-run worker cap — Vitest starts one worker per CPU core by default; a
 *    single `vitest related` run in Stratus reached 19 GB on 2026-11-02.
 *    VITEST_MAX_WORKERS overrides the project config, and bash commands inherit
 *    process.env. Explicit VITEST_MAX_WORKERS or `--maxWorkers=<n>` still wins.
 *
 * 2. Machine-wide heavy-job semaphore — During 5-11 worker fan-outs, concurrent
 *    `vitest`/`tsc` runs still pushed swap to 26.5 GB (retro 2026-11-23). This
 *    wraps the built-in bash tool so at most PI_HEAVY_MAX_CONCURRENT (default 2)
 *    heavy commands run at once across all pi processes on this machine; extra
 *    callers queue cleanly instead of thrashing swap.
 */

import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashToolDefinition } from "@earendil-works/pi-coding-agent";

export const AGENT_VITEST_MAX_WORKERS = "3";
export const DEFAULT_HEAVY_MAX_CONCURRENT = 2;
export const DEFAULT_SLOTS_DIR = join(tmpdir(), "pi-heavy-slots");

const HEREDOC_RE = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g;
const STALE_UNWRITTEN_MS = 5_000;

/** Strip leading subshell openers, env assignments, and command wrappers (`timeout`, `xargs`, `nohup`, `nice`, `env`, `exec`). */
function stripCommandWrappers(segment: string): string {
	let s = segment.trim();
	while (true) {
		const prev = s;
		s = s.replace(/^[({]+\s*/, "");
		s = s.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "");
		s = s.replace(/^(?:env|exec|nohup)\s+/, "");
		s = s.replace(/^nice(?:\s+(?:-n\s+\S+|-\d+))?\s+/, "");
		s = s.replace(
			/^(?:g?timeout)(?:\s+(?:--[a-zA-Z0-9_-]+(?:=\S+)?|-[a-zA-Z](?:\s+\S+)?))*\s+\d+(?:\.\d+)?[smhd]?\s+/,
			"",
		);
		s = s.replace(/^xargs(?:\s+(?:-[a-zA-Z0-9]+(?:\s+(?!npx|pnpm|npm|yarn|vitest|tsc)\S+)?|--[a-zA-Z0-9_-]+(?:=\S+)?))*\s+/, "");
		if (s === prev) break;
	}
	return s;
}

/** True when a bash command runs a heavy test or typecheck job (vitest / tsc). */
export function needsHeavySlot(rawCommand: string): boolean {
	const command = rawCommand.replace(HEREDOC_RE, "");
	return command.split(/\n|;|&&|\|\||\|/).some((segment) => {
		const s = stripCommandWrappers(segment);
		if (!s || /(?:^|\s)--(?:help|version)(?:\s|$)/.test(s)) return false;
		// Direct binary invocation: `vitest ...`, `./node_modules/.bin/vitest ...`, `tsc ...`
		if (/^(?:\S*\/)?(?:vitest|tsc)(?:\s|$)/.test(s)) return true;
		// Package-runner invocation: `npx vitest`, `pnpm exec tsc`, `pnpm -F ... typecheck`, `npm test`
		if (/^(?:npx|pnpm|npm|yarn)\b[^\n;|&]*(?:\bvitest\b|\btsc\b|\btypecheck\b|\btest(?::[a-zA-Z0-9_-]+)?\b)/.test(s)) {
			return true;
		}
		return false;
	});
}

function isPidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

async function reapIfStale(slotDir: string): Promise<boolean> {
	try {
		const raw = await readFile(join(slotDir, "owner.json"), "utf8");
		const parsed = JSON.parse(raw) as { pid?: number };
		if (typeof parsed.pid === "number" && !isPidAlive(parsed.pid)) {
			await rm(slotDir, { recursive: true, force: true });
			return true;
		}
		return false;
	} catch {
		try {
			const st = await stat(slotDir);
			if (Date.now() - st.mtimeMs > STALE_UNWRITTEN_MS) {
				await rm(slotDir, { recursive: true, force: true });
				return true;
			}
		} catch {
			return true;
		}
		return false;
	}
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason ?? new Error("Aborted while waiting for heavy-job slot"));
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? new Error("Aborted while waiting for heavy-job slot"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export interface AcquireSlotOptions {
	dir?: string;
	maxSlots?: number;
	pollMs?: number;
	signal?: AbortSignal;
	onWait?: (used: number, max: number) => void;
}

/** Acquire one machine-wide heavy-job slot; returns an idempotent release function. */
export async function acquireHeavySlot(options: AcquireSlotOptions = {}): Promise<() => Promise<void>> {
	const dir = options.dir ?? process.env.PI_HEAVY_SLOTS_DIR ?? DEFAULT_SLOTS_DIR;
	const maxSlots = Math.max(
		1,
		options.maxSlots ?? (Number(process.env.PI_HEAVY_MAX_CONCURRENT) || DEFAULT_HEAVY_MAX_CONCURRENT),
	);
	const pollMs = options.pollMs ?? 500;
	await mkdir(dir, { recursive: true });

	let notifiedWait = false;
	while (true) {
		if (options.signal?.aborted) {
			throw options.signal.reason ?? new Error("Aborted while waiting for heavy-job slot");
		}
		for (let i = 0; i < maxSlots; i++) {
			const slotDir = join(dir, `slot-${i}`);
			try {
				await mkdir(slotDir);
				await writeFile(join(slotDir, "owner.json"), JSON.stringify({ pid: process.pid, startedAt: Date.now() }));
				let released = false;
				return async () => {
					if (released) return;
					released = true;
					await rm(slotDir, { recursive: true, force: true });
				};
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
			}
		}

		let reaped = false;
		for (let i = 0; i < maxSlots; i++) {
			if (await reapIfStale(join(dir, `slot-${i}`))) reaped = true;
		}
		if (reaped) continue;

		if (!notifiedWait) {
			notifiedWait = true;
			options.onWait?.(maxSlots, maxSlots);
		}
		await sleepAbortable(pollMs, options.signal);
	}
}

export default function (pi: ExtensionAPI) {
	process.env.VITEST_MAX_WORKERS ??= AGENT_VITEST_MAX_WORKERS;

	const builtin = createBashToolDefinition(process.cwd());

	pi.registerTool({
		...builtin,
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const release = needsHeavySlot(params.command)
				? await acquireHeavySlot({
						signal,
						onWait: (used, max) => {
							onUpdate?.({
								content: [{ type: "text", text: `Waiting for heavy-job slot (${used}/${max} in use)...\n` }],
								details: undefined,
							});
						},
					})
				: undefined;
			try {
				return await createBashToolDefinition(ctx.cwd).execute(toolCallId, params, signal, onUpdate, ctx);
			} finally {
				await release?.();
			}
		},
	});
}
