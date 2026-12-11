/**
 * Pinned URLs
 *
 * Keeps the URLs a session is about in a small widget below the editor, so
 * they can be seen and clicked without scrolling back:
 *
 * - Live local servers: localhost URLs the session mentioned, plus this
 *   worktree's stratus-prod URL (DASH_BASE, set by stratus-prod.ts), shown only
 *   while their port accepts connections.
 * - Links the session produced: MRs, pipelines, jobs, PRs, Jira tickets, Figma
 *   files, Chat threads, Sentry issues, Dash preview deployments, and image,
 *   PDF or HTML files the assistant named. Newest first, at most MAX_LINKS.
 * - Manual pins (`/urls pin <url> [label]`), saved as session entries, so a
 *   resumed or forked session keeps them, and `/urls unpin <n>` hides one.
 *
 * Links come from user and assistant text and from tool results. A tool
 * result that names more than MAX_LINKS_PER_TOOL_RESULT links is a search or
 * listing, not something the session made, so it adds none.
 *
 * In Rex, each tab writes its list to STATE_ROOT/<session>/<block>.json while
 * it runs. Crew workers in the backstage session write under their main
 * session (PI_CREW_SESSION). A tab whose Rex window label contains "chief",
 * "captain" or "orchestrator" also shows every other tab's list, one line per
 * tab, so it is the one place to see a session's servers and links.
 *
 * `/urls` picks one and opens it with `open`.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getCapabilities, hyperlink, truncateToWidth } from "@earendil-works/pi-tui";

export const MAX_LINKS = 6;
const MAX_LOCAL_CANDIDATES = 8;
const MAX_LINKS_PER_TOOL_RESULT = 3;
/** Above this many own entries the widget collapses to one line. */
const COLLAPSE_ABOVE = 4;
const POLL_MS = 5_000;
const REX_LABEL_EVERY_N_POLLS = 6;
const ENTRY_TYPE = "pinned-urls";
const WIDGET_ID = "pinned-urls";
export const STATE_ROOT = path.join(homedir(), ".local/state/pi-urls");

export type UrlKind = "local" | "link" | "file" | "pin";
export type UrlItem = { key: string; url: string; label: string; kind: UrlKind };
type Classified = { key: string; label: string; kind: "local" | "link" };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

/** What a URL is, with a dedupe key and a short label, or undefined when it is not worth pinning. */
export function classifyUrl(raw: string, dashBase = process.env.DASH_BASE): Classified | undefined {
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return undefined;
	}
	if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
	const host = u.hostname.toLowerCase();
	const p = u.pathname;

	if (LOCAL_HOSTS.has(host)) {
		if (!u.port) return undefined;
		let isDash = false;
		try {
			isDash = !!dashBase && new URL(dashBase).port === u.port;
		} catch {}
		return { key: `local:${u.port}`, label: `${isDash ? "dash" : "local"} :${u.port}`, kind: "local" };
	}
	if (/\/api\/|\/rest\/|\/oauth\//.test(p)) return undefined;

	if (host === "gitlab.cfdata.org" || host === "gitlab.com") {
		const m = p.match(/^(\/.+?)\/-\/(merge_requests|pipelines|jobs)\/(\d+)/);
		if (!m) return undefined;
		const [, project, what, n] = m;
		const label = what === "merge_requests" ? `MR !${n}` : what === "pipelines" ? `pipeline #${n}` : `job #${n}`;
		return { key: `${host}${project}/${what}/${n}`, label, kind: "link" };
	}
	if (host === "github.com") {
		const m = p.match(/^(\/[^/]+\/[^/]+)\/(pull|issues)\/(\d+)/);
		if (!m) return undefined;
		return { key: `${host}${m[1]}/${m[2]}/${m[3]}`, label: `${m[2] === "pull" ? "PR" : "issue"} #${m[3]}`, kind: "link" };
	}
	if (host === "jira.cfdata.org") {
		const m = p.match(/^\/browse\/([A-Z][A-Z0-9]+-\d+)/);
		return m ? { key: `jira:${m[1]}`, label: m[1]!, kind: "link" } : undefined;
	}
	if (host === "www.figma.com" || host === "figma.com") {
		const m = p.match(/^\/(design|file|proto|board)\/([A-Za-z0-9]+)(?:\/([^/?#]+))?/);
		if (!m) return undefined;
		const name = m[3] ? decodeURIComponent(m[3]).replace(/[-_]+/g, " ").trim().slice(0, 24) : "";
		const node = u.searchParams.get("node-id") ?? "";
		return { key: `figma:${m[2]}:${node}`, label: name ? `figma ${name}` : "figma", kind: "link" };
	}
	if (host === "chat.google.com" || (host === "mail.google.com" && p.startsWith("/chat"))) {
		const parts = p.split("/").filter(Boolean);
		const isThread = host === "chat.google.com" ? parts.length > 2 : u.hash.includes("/");
		return { key: `chat:${p}${u.hash}`, label: isThread ? "chat thread" : "chat", kind: "link" };
	}
	if (/^sentry[0-9]*\.cfdata\.org$/.test(host) || host.endsWith("sentry.io")) {
		const m = p.match(/\/issues\/(\d+)/);
		return m ? { key: `sentry:${m[1]}`, label: `sentry ${m[1]}`, kind: "link" } : undefined;
	}
	if (/^dash(\.staging)?\.cloudflare\.com$/.test(host)) {
		const preview = u.searchParams.get("deploymentPreview");
		if (!preview || /^assets_?$/.test(preview)) return undefined;
		const id = preview.replace(/^assets_previews-/, "");
		const env = host.startsWith("dash.staging") ? "staging " : "";
		return { key: `preview:${host}:${preview}`, label: `preview ${env}${id}`.slice(0, 40), kind: "link" };
	}
	if (host.endsWith(".pages.dev") || host.endsWith(".cloudflarepreviews.com")) {
		return { key: `preview:${host}`, label: `preview ${host.split(".")[0]!.slice(0, 8)}`, kind: "link" };
	}
	return undefined;
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]}|\\]+/g;
const FILE_RE = /(?:^|[\s(`'"])((?:~|\/Users|\/tmp|\/private)\/[^\s`'"()<>]+\.(?:png|jpe?g|gif|webp|pdf|html))(?=$|[\s)`'".,:;])/gi;

/** URLs in text, in order of appearance, with trailing punctuation removed. */
export function extractUrls(text: string): string[] {
	return [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?*_~]+$/, ""));
}

export function extractFilePaths(text: string): string[] {
	return [...text.matchAll(FILE_RE)].map((m) => m[1]!.replace(/^~(?=\/)/, homedir()));
}

type MessageLike = { role?: string; content?: unknown; toolName?: string };

function textParts(content: unknown): string[] {
	if (typeof content === "string") return [content];
	if (!Array.isArray(content)) return [];
	return content.flatMap((part) => (part && typeof part === "object" && (part as { type?: string }).type === "text" ? [(part as { text: string }).text] : []));
}

export type Found = { url: string; c: Classified } | { url: string; file: true };

/** Pinnable URLs and files one message mentions, in order. */
export function findInMessage(message: MessageLike, fileExists: (p: string) => boolean = existsSync): Found[] {
	const role = message.role;
	if (role !== "user" && role !== "assistant" && role !== "toolResult") return [];
	if (role === "toolResult" && message.toolName === "read") return [];
	const text = textParts(message.content).join("\n");
	const found: Found[] = [];
	for (const url of extractUrls(text)) {
		const c = classifyUrl(url);
		if (c) found.push({ url, c });
	}
	if (role === "toolResult" && new Set(found.filter((f) => "c" in f && f.c.kind === "link").map((f) => ("c" in f ? f.c.key : ""))).size > MAX_LINKS_PER_TOOL_RESULT) {
		return found.filter((f) => "c" in f && f.c.kind === "local");
	}
	if (role === "assistant") {
		for (const file of extractFilePaths(text)) if (fileExists(file)) found.push({ url: file, file: true });
	}
	return found;
}

/** Most-recent-first list with one entry per key and a cap. */
export class RecentList {
	private items = new Map<string, UrlItem>();
	constructor(private max: number) {}
	add(item: UrlItem) {
		this.items.delete(item.key);
		this.items.set(item.key, item);
		while (this.items.size > this.max) this.items.delete(this.items.keys().next().value!);
	}
	delete(key: string) {
		this.items.delete(key);
	}
	list(): UrlItem[] {
		return [...this.items.values()].reverse();
	}
}

/** Whether something accepts TCP connections on the URL's host and port. */
export function isListening(url: string, timeoutMs = 400): Promise<boolean> {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return Promise.resolve(false);
	}
	const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
	const host = u.hostname.replace(/^\[|\]$/g, "");
	return new Promise((resolve) => {
		const socket = connect({ host: host === "0.0.0.0" ? "127.0.0.1" : host, port, autoSelectFamily: true });
		const done = (ok: boolean) => {
			socket.destroy();
			resolve(ok);
		};
		socket.setTimeout(timeoutMs, () => done(false));
		socket.once("connect", () => done(true));
		socket.once("error", () => done(false));
	});
}

export type TabState = { tab: string; block: string; pid: number; updatedAt: number; items: UrlItem[] };

/** Other live tabs' lists in a Rex session, by tab name. */
export function readWorkerStates(dir: string, ownBlock: string, alive: (pid: number) => boolean = pidAlive): TabState[] {
	let files: string[];
	try {
		files = readdirSync(dir).filter((f) => f.endsWith(".json"));
	} catch {
		return [];
	}
	const states: TabState[] = [];
	for (const file of files) {
		try {
			const state = JSON.parse(readFileSync(path.join(dir, file), "utf8")) as TabState;
			if (state.block === ownBlock || !alive(state.pid) || !state.items?.length) continue;
			states.push(state);
		} catch {}
	}
	return states.sort((a, b) => a.tab.localeCompare(b.tab));
}

function pidAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** The label of the Rex window holding `block`, from `rex window ls --json`. */
export function windowLabelFor(windowsJson: string, block: string): string | undefined {
	try {
		const data = JSON.parse(windowsJson) as { windows?: Array<{ label?: string }> };
		return data.windows?.find((w) => JSON.stringify(w).includes(`"${block}"`))?.label;
	} catch {
		return undefined;
	}
}

function safeName(id: string): string {
	return id.replace(/^[a-z]+:/, "").replace(/[^A-Za-z0-9_-]/g, "_");
}

function linkHref(item: UrlItem): string {
	return item.url.startsWith("/") ? `file://${item.url}` : item.url;
}

function shortUrl(item: UrlItem): string {
	if (item.url.startsWith("/")) return item.url.replace(homedir(), "~");
	return item.url.replace(/^https?:\/\//, "");
}

type Theme = { fg(color: string, text: string): string };

/** Widget lines: own entries one per line (one line when many), then one line per worker tab. */
export function renderLines(own: UrlItem[], workers: TabState[], width: number, theme: Theme, links = true): string[] {
	const link = (text: string, item: UrlItem) => (links ? hyperlink(text, linkHref(item)) : text);
	const lines: string[] = [];
	if (own.length > COLLAPSE_ABOVE) {
		const labels = own.map((item) => theme.fg("accent", link(item.label, item))).join(theme.fg("dim", " · "));
		lines.push(`${theme.fg("dim", "urls ")}${labels}${theme.fg("dim", "  /urls")}`);
	} else {
		const pad = Math.max(0, ...own.map((item) => item.label.length));
		for (const item of own) {
			lines.push(`${theme.fg("accent", link(item.label.padEnd(pad), item))}  ${theme.fg("dim", link(shortUrl(item), item))}`);
		}
	}
	for (const worker of workers) {
		const labels = worker.items.map((item) => theme.fg("accent", link(item.label, item))).join(theme.fg("dim", " · "));
		lines.push(`${theme.fg("muted", `${worker.tab}:`)} ${labels}`);
	}
	return lines.map((line) => truncateToWidth(line, width));
}

export default function (pi: ExtensionAPI) {
	let links = new RecentList(MAX_LINKS);
	let locals = new RecentList(MAX_LOCAL_CANDIDATES);
	let pins = new Map<string, UrlItem>();
	let hidden = new Set<string>();
	let listening = new Set<string>();
	let workers: TabState[] = [];
	let windowLabel: string | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let polls = 0;
	let widgetShown = false;
	let requestRender: (() => void) | undefined;
	let lastWritten = "";
	let uiCtx: ExtensionContext | undefined;

	const rexSession = process.env.PI_CREW_SESSION || process.env.REX_SESSION;
	const rexBlock = process.env.REX_BLOCK;
	const stateDir = rexSession ? path.join(STATE_ROOT, safeName(rexSession)) : undefined;
	const stateFile = stateDir && rexBlock ? path.join(stateDir, `${safeName(rexBlock)}.json`) : undefined;

	const isOrchestrator = () => /orchestrator|chief|captain/i.test(windowLabel ?? "");

	function ownItems(): UrlItem[] {
		const seen = new Set<string>();
		const out: UrlItem[] = [];
		const push = (item: UrlItem) => {
			if (seen.has(item.key) || (item.kind !== "pin" && hidden.has(item.key))) return;
			seen.add(item.key);
			out.push(item);
		};
		for (const item of [...pins.values()].reverse()) push(item);
		for (const item of locals.list()) if (listening.has(item.key)) push(item);
		for (const item of links.list()) push(item);
		return out;
	}

	function addFound(found: Found[]) {
		for (const f of found) {
			if ("file" in f) links.add({ key: `file:${f.url}`, url: f.url, label: `file ${path.basename(f.url)}`.slice(0, 32), kind: "file" });
			else if (f.c.kind === "local") locals.add({ key: f.c.key, url: f.url, label: f.c.label, kind: "local" });
			else links.add({ key: f.c.key, url: f.url, label: f.c.label, kind: "link" });
		}
	}

	function addDashBase() {
		const base = process.env.DASH_BASE;
		const c = base ? classifyUrl(base) : undefined;
		// Keep a deep link the session already printed for this port.
		if (base && c && !locals.list().some((item) => item.key === c.key)) {
			locals.add({ key: c.key, url: base, label: c.label, kind: "local" });
		}
	}

	function rebuild(ctx: ExtensionContext) {
		links = new RecentList(MAX_LINKS);
		locals = new RecentList(MAX_LOCAL_CANDIDATES);
		pins = new Map();
		hidden = new Set();
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "message") addFound(findInMessage(entry.message as MessageLike));
			if (entry.type === "custom" && entry.customType === ENTRY_TYPE) {
				const data = entry.data as { action: "pin" | "unpin"; key: string; url?: string; label?: string };
				if (data.action === "pin" && data.url) {
					hidden.delete(data.key);
					pins.set(data.key, { key: data.key, url: data.url, label: data.label ?? data.url, kind: "pin" });
				} else if (data.action === "unpin") {
					if (!pins.delete(data.key)) hidden.add(data.key);
				}
			}
		}
	}

	function update() {
		const own = ownItems();
		if (stateFile && stateDir) {
			const payload = JSON.stringify(own);
			if (payload !== lastWritten) {
				lastWritten = payload;
				try {
					mkdirSync(stateDir, { recursive: true });
					const state: TabState = { tab: windowLabel ?? "tab", block: rexBlock!, pid: process.pid, updatedAt: Date.now(), items: own };
					writeFileSync(stateFile, JSON.stringify(state));
				} catch {}
			}
		}
		const ctx = uiCtx;
		if (!ctx?.hasUI) return;
		const visibleWorkers = isOrchestrator() ? workers : [];
		if (own.length === 0 && visibleWorkers.length === 0) {
			if (widgetShown) ctx.ui.setWidget(WIDGET_ID, undefined);
			widgetShown = false;
			requestRender = undefined;
			return;
		}
		if (widgetShown) {
			requestRender?.();
			return;
		}
		widgetShown = true;
		ctx.ui.setWidget(
			WIDGET_ID,
			(tui, theme) => {
				requestRender = () => tui.requestRender();
				return {
					render: (width: number) => renderLines(ownItems(), isOrchestrator() ? workers : [], width, theme, getCapabilities().hyperlinks),
					invalidate() {},
				};
			},
			{ placement: "belowEditor" },
		);
	}

	async function refreshWindowLabel() {
		if (!rexSession || !rexBlock) return;
		const rex = process.env.REX_BIN_DIR && existsSync(path.join(process.env.REX_BIN_DIR, "rex")) ? path.join(process.env.REX_BIN_DIR, "rex") : "rex";
		const json = await new Promise<string>((resolve) =>
			execFile(rex, ["window", "ls", "-s", rexSession, "--json"], { timeout: 5_000 }, (error, stdout) => resolve(error ? "" : stdout)),
		);
		const label = windowLabelFor(json, rexBlock);
		if (label !== undefined && label !== windowLabel) {
			windowLabel = label;
			lastWritten = "";
		}
	}

	async function poll() {
		if (polls++ % REX_LABEL_EVERY_N_POLLS === 0) await refreshWindowLabel();
		addDashBase();
		const candidates = locals.list();
		const results = await Promise.all(candidates.map((item) => isListening(item.url)));
		listening = new Set(candidates.filter((_, i) => results[i]).map((item) => item.key));
		workers = stateDir && rexBlock && isOrchestrator() ? readWorkerStates(stateDir, rexBlock) : [];
		update();
	}

	function stop() {
		if (timer) clearInterval(timer);
		timer = undefined;
		if (stateFile) rmSync(stateFile, { force: true });
		lastWritten = "";
	}

	pi.on("session_start", (_event, ctx) => {
		stop();
		uiCtx = ctx;
		widgetShown = false;
		if (!ctx.hasUI) return;
		rebuild(ctx);
		void poll();
		timer = setInterval(() => void poll(), POLL_MS);
		timer.unref?.();
	});

	pi.on("session_tree", (_event, ctx) => {
		rebuild(ctx);
		void poll();
	});

	pi.on("message_end", (event) => {
		const found = findInMessage(event.message as MessageLike);
		if (found.length === 0) return;
		addFound(found);
		// A new local URL may already be listening; check now instead of on the next poll.
		if (found.some((f) => "c" in f && f.c.kind === "local")) void poll();
		else update();
	});

	pi.on("tool_execution_end", () => {
		// Servers usually start or stop from a tool call.
		if (locals.list().length > 0) void poll();
	});

	pi.on("session_shutdown", (_event, ctx) => {
		stop();
		if (ctx.hasUI && widgetShown) ctx.ui.setWidget(WIDGET_ID, undefined);
		widgetShown = false;
		uiCtx = undefined;
	});

	pi.registerCommand("urls", {
		description: "Open a pinned URL; /urls pin <url> [label], /urls unpin <n>",
		getArgumentCompletions: (prefix) => {
			const items = ["pin", "unpin"].filter((v) => v.startsWith(prefix)).map((value) => ({ value, label: value }));
			return items.length ? items : null;
		},
		handler: async (args, ctx) => {
			const [sub, ...rest] = args.trim().split(/\s+/).filter(Boolean);
			const own = ownItems();
			if (sub === "pin") {
				const raw = rest[0];
				if (!raw) return ctx.ui.notify("Usage: /urls pin <url or path> [label]", "warning");
				const url = raw.replace(/^~(?=\/)/, homedir());
				if (!url.startsWith("/") && !URL.canParse(url)) return ctx.ui.notify(`Not a URL or absolute path: ${raw}`, "warning");
				const c = classifyUrl(url);
				const key = c?.key ?? (url.startsWith("/") ? `file:${url}` : url);
				const label = rest.slice(1).join(" ") || c?.label || (url.startsWith("/") ? path.basename(url) : new URL(url).host);
				pi.appendEntry(ENTRY_TYPE, { action: "pin", key, url, label });
				hidden.delete(key);
				pins.set(key, { key, url, label, kind: "pin" });
				update();
				return ctx.ui.notify(`Pinned ${label}`, "info");
			}
			if (sub === "unpin") {
				const item = own[Number(rest[0]) - 1];
				if (!item) return ctx.ui.notify(`Usage: /urls unpin <1-${own.length}>`, "warning");
				pi.appendEntry(ENTRY_TYPE, { action: "unpin", key: item.key });
				if (!pins.delete(item.key)) hidden.add(item.key);
				update();
				return ctx.ui.notify(`Unpinned ${item.label}`, "info");
			}
			const all = [...own.map((item) => ({ item, tab: "" })), ...(isOrchestrator() ? workers : []).flatMap((w) => w.items.map((item) => ({ item, tab: w.tab })))];
			if (all.length === 0) return ctx.ui.notify("No URLs yet. /urls pin <url> adds one.", "info");
			const options = all.map(({ item, tab }, i) => `${tab ? "  " : `${i + 1}.`} ${tab ? `${tab}: ` : ""}${item.label}  ${shortUrl(item)}`);
			const choice = await ctx.ui.select("Open URL", options);
			const picked = choice === undefined ? undefined : all[options.indexOf(choice)];
			if (!picked) return;
			const result = await pi.exec("open", [picked.item.url]);
			if (result.code !== 0) ctx.ui.notify(`open failed: ${result.stderr.trim()}`, "error");
		},
	});
}
