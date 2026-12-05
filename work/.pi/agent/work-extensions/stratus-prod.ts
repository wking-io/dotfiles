/**
 * Stratus prod server per worktree, on request
 *
 * When a pi session starts inside a Stratus checkout or worktree, this tells
 * the agent which local `pnpm prod` URL belongs to its worktree and exports
 * DASH_BASE / STRATUS_DASH_PORT, so browser-verify, deseng-ship capture and
 * Playwright target that worktree instead of fighting over :7445.
 *
 * It does not start the server. Each server grows to 7-16 GB, and most agent
 * sessions never open the browser (auto-starting one per tab filled 48 GB of
 * RAM and 60 GB of swap on 2026-11-02). The agent runs `stratus-prod
 * <worktree>` when it needs one; `~/.local/bin/stratus-prod` caps how many
 * run, and its launchd reaper (com.wking.stratus-prod-reap) stops idle ones.
 *
 * Opt out with STRATUS_PROD_AUTO=0.
 */

import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STRATUS_PROD_BIN = path.join(homedir(), ".local/bin/stratus-prod");
const STRATUS_MAIN_CHECKOUT = process.env.STRATUS_MAIN ?? path.join(homedir(), "Developer/work/stratus");

export type StratusProdState = {
	worktree: string;
	url: string;
	tab: string;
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
		`- URL: ${state.url} (local build of ${state.worktree}, proxied to production). Rex tab when running: \`${state.tab}\`.`,
		"- It is not started automatically. Start it only when you need the browser:",
		`  - Screenshots and visual checks: \`stratus-prod --static ${state.worktree}\` builds once (~30 s), serves the build in a few hundred MB, and returns when it listens. After editing files, \`stratus-prod --rebuild ${state.worktree}\` and reload.`,
		`  - Interactive work with HMR: \`stratus-prod ${state.worktree}\` (a dev server, 7-45 GB). Wait until \`rex capture\` of the tab shows \`Local: ${state.url}/\` with no \`Build error\` after it.`,
		`  - A URL for the user to review by hand ("human review URL", "review server"): \`stratus-prod --review ${state.worktree}\`. It runs the dev server the way \`pnpm prod\` does (bundled, 20-44 GB); the default agent server is unbundled and breaks pages whose code calls \`require()\`. If the worktree already runs another mode, ask before stopping it. When UI work is ready for the user, end your reply with a \`?to=\` deep link to the changed page on this server, without waiting to be asked.`,
		"  Each reports the server if one is already running; a worktree runs one mode at a time.",
		"- Dev and review servers pick up edits through HMR, including commits, fixups and rebases. Don't restart one after those. Restart only when it is down, dependencies or the Vite config changed, or the page shows a stale-module error, and say which. Each restart drops the user's open tab and takes over a minute. Keep `--fixup` commits and autosquash once, right before a push.",
		`- Stop it when you're done: \`stratus-prod --stop ${state.worktree}\`. Idle servers are also stopped automatically; \`stratus-prod --status\` lists them.`,
		"- DASH_BASE and STRATUS_DASH_PORT are already exported to bash. Never use another worktree's port: it serves that agent's branch.",
		"- Every local server and the user's own dash.cloudflare.com share one production session. Never log out, sign out, or visit a logout URL on localhost: that ends the session for every agent and for the user, who then has to sign in again.",
		"- Use the local URL for Dash pages, not dash.cloudflare.com in your own browser: localhost signs you in with the shared session; a separate browser needs its own login.",
	];
	if (state.worktree === STRATUS_MAIN_CHECKOUT) {
		lines.push(
			"- This session runs from the main checkout. If your changes live in another worktree, use `stratus-prod <worktree>` and set DASH_BASE to `stratus-prod --url <worktree>` instead.",
		);
	}
	return lines.join("\n");
}

export default function (pi: ExtensionAPI) {
	let state: StratusProdState | undefined;

	pi.on("session_start", (_event, ctx) => {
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
		process.env.DASH_BASE = url;
		process.env.STRATUS_DASH_PORT = new URL(url).port;
		state = { worktree, url, tab: `prod:${path.basename(worktree)}` };
	});

	pi.on("before_agent_start", (event) => {
		if (state) {
			event.systemPromptOptions.sections.stratus_prod = stratusProdPromptSection(state);
		} else {
			delete event.systemPromptOptions.sections.stratus_prod;
		}
	});
}
