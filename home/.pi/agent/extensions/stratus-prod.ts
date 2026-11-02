/**
 * Stratus prod server per worktree
 *
 * When a pi session starts inside a Stratus checkout or worktree, start that
 * worktree's local `pnpm prod` Dash server on its own port, in a background
 * Rex tab named `prod:<worktree>`, so parallel agent sessions never fight over
 * https://localhost:7445.
 *
 * The engine is `~/.local/bin/stratus-prod` (port assignment, Rex tab, stop).
 * This extension:
 * - exports DASH_BASE and STRATUS_DASH_PORT so bash commands (browser-verify,
 *   deseng-ship capture, Playwright via getDashEnv) target this worktree;
 * - tells the agent the URL and tab name in a system prompt section;
 * - on quit, stops the server only if it was auto-started (marker in
 *   ~/.local/state/stratus-prod/auto-started) and no other
 *   pi process is working in the same worktree. Reload, /new, resume and fork
 *   keep it running.
 *
 * Opt out with STRATUS_PROD_AUTO=0. Cap concurrent auto-starts with
 * STRATUS_PROD_MAX (default 6, each server holds about 5 GB).
 */

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STRATUS_PROD_BIN = path.join(homedir(), ".local/bin/stratus-prod");
const STRATUS_MAIN_CHECKOUT = process.env.STRATUS_MAIN ?? path.join(homedir(), "Developer/work/stratus");
const STATUS_KEY = "stratus-prod";
// A marker per auto-started server, so a session that reloads still knows it
// started the server and may stop it on quit.
const AUTO_STARTED_DIR = path.join(homedir(), ".local/state/stratus-prod/auto-started");

function autoStartedMarker(worktree: string): string {
	return path.join(AUTO_STARTED_DIR, encodeURIComponent(worktree));
}

export type StratusProdState = {
	worktree: string;
	url: string;
	tab: string;
	/** "starting" until stratus-prod returns, then "running", "skipped" or "failed". */
	phase: "starting" | "running" | "skipped" | "failed";
	detail: string;
	startedHere: boolean;
};

function git(cwd: string, args: string[]): string | undefined {
	try {
		return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return undefined;
	}
}

/** The worktree root when `cwd` belongs to the Stratus repo, otherwise undefined. */
export function findStratusWorktree(cwd: string, mainCheckout = STRATUS_MAIN_CHECKOUT): string | undefined {
	const root = git(cwd, ["rev-parse", "--show-toplevel"]);
	const commonDir = git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	if (!root || !commonDir || !existsSync(mainCheckout)) return undefined;
	const mainCommonDir = git(mainCheckout, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	if (!mainCommonDir || realpathSync(commonDir) !== realpathSync(mainCommonDir)) return undefined;
	return root;
}

export function stratusProdPromptSection(state: StratusProdState): string {
	const lines = [
		"## Local prod Dash server for this worktree",
		`- URL: ${state.url} (local build of ${state.worktree}, proxied to production). Rex tab: \`${state.tab}\`.`,
		`- State: ${state.phase}${state.detail ? ` — ${state.detail}` : ""}.`,
		"- DASH_BASE and STRATUS_DASH_PORT are already exported to bash. Use this URL, never https://localhost:7445 unless it is this URL; other worktrees' agents own the other ports.",
		"- Ready when `rex capture` of the tab shows `Local: " + state.url + "/` with no `Build error` after it. Cold starts take a minute or two.",
		`- Do not start another dev server for this worktree. Restart with \`stratus-prod --stop ${state.worktree} && stratus-prod ${state.worktree}\`; see \`stratus-prod --list\` for all ports.`,
	];
	if (state.worktree === STRATUS_MAIN_CHECKOUT) {
		lines.push(
			"- This session runs from the main checkout. If your changes live in another worktree, run `stratus-prod <worktree>` to start its own server and use the URL from `stratus-prod --url <worktree>` (set DASH_BASE to it) instead.",
		);
	}
	return lines.join("\n");
}

/** Other pi processes whose cwd is inside `worktree`. */
function otherPiSessionsIn(worktree: string): number {
	try {
		const pids = execFileSync("pgrep", ["-x", "pi"], { encoding: "utf8" })
			.split("\n")
			.map((pid) => pid.trim())
			.filter((pid) => pid && pid !== String(process.pid));
		if (pids.length === 0) return 0;
		const out = execFileSync("lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids.join(",")], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
		return out
			.split("\n")
			.filter((line) => line.startsWith("n"))
			.map((line) => line.slice(1))
			.filter((dir) => dir === worktree || dir.startsWith(`${worktree}/`)).length;
	} catch {
		// pgrep exits 1 when nothing matches; lsof failures mean we cannot tell, so keep the server.
		return Number.POSITIVE_INFINITY;
	}
}

export default function (pi: ExtensionAPI) {
	let state: StratusProdState | undefined;

	pi.on("session_start", async (_event, ctx) => {
		state = undefined;
		delete process.env.DASH_BASE;
		delete process.env.STRATUS_DASH_PORT;
		if (process.env.STRATUS_PROD_AUTO === "0" || !existsSync(STRATUS_PROD_BIN)) return;

		const worktree = findStratusWorktree(ctx.cwd);
		if (!worktree) return;

		let url: string;
		try {
			url = execFileSync(STRATUS_PROD_BIN, ["--url", worktree], { encoding: "utf8" }).trim();
		} catch {
			return;
		}
		const port = new URL(url).port;
		process.env.DASH_BASE = url;
		process.env.STRATUS_DASH_PORT = port;
		const current: StratusProdState = {
			worktree,
			url,
			tab: `prod:${path.basename(worktree)}`,
			phase: "starting",
			detail: "",
			startedHere: false,
		};
		state = current;

		const showStatus = () => {
			if (!ctx.hasUI || state !== current) return;
			const color = current.phase === "running" ? "success" : current.phase === "starting" ? "accent" : "warning";
			ctx.ui.setStatus(STATUS_KEY, ctx.ui.theme.fg(color, `prod:${port}${current.phase === "running" ? "" : ` ${current.phase}`}`));
		};

		if (!existsSync(path.join(worktree, "node_modules/.pnpm"))) {
			current.phase = "skipped";
			current.detail = `no node_modules; run \`pnpm install\` then \`stratus-prod ${worktree}\``;
			showStatus();
			return;
		}
		if (!process.env.REX_SESSION) {
			current.phase = "skipped";
			current.detail = "not running inside Rex, so there is no tab to start it in";
			showStatus();
			return;
		}

		showStatus();
		// Do not block startup: stratus-prod returns as soon as the Rex tab opens.
		execFile(STRATUS_PROD_BIN, ["--auto", worktree], { encoding: "utf8" }, (error, stdout, stderr) => {
			const output = `${stdout}${stderr}`.trim();
			if (error) {
				current.phase = output.includes("cap reached") ? "skipped" : "failed";
				current.detail = output.replace(/^stratus-prod: /, "");
			} else {
				current.phase = "running";
				const startedNow = /\bstarted\b/.test(output);
				if (startedNow) {
					mkdirSync(AUTO_STARTED_DIR, { recursive: true });
					writeFileSync(autoStartedMarker(worktree), `${new Date().toISOString()}\n`);
				}
				// Servers you started by hand have no marker and are never stopped here.
				current.startedHere = startedNow || existsSync(autoStartedMarker(worktree));
				current.detail = startedNow ? "started by this session; may still be building" : "already running";
			}
			showStatus();
		});
	});

	pi.on("before_agent_start", (event) => {
		if (state) {
			event.systemPromptOptions.sections.stratus_prod = stratusProdPromptSection(state);
		} else {
			delete event.systemPromptOptions.sections.stratus_prod;
		}
	});

	pi.on("session_shutdown", (event) => {
		const current = state;
		if (event.reason !== "quit" || !current?.startedHere) return;
		if (otherPiSessionsIn(current.worktree) > 0) return;
		try {
			execFileSync(STRATUS_PROD_BIN, ["--stop", current.worktree], { stdio: "ignore", timeout: 10_000 });
			rmSync(autoStartedMarker(current.worktree), { force: true });
		} catch {
			// Best effort; `stratus-prod --list` shows anything left behind.
		}
	});
}
