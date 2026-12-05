import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

const STATE_PATH = join(homedir(), ".pi/agent/feedback-watch.json");
const PLAYBOOK_PATH = join(homedir(), ".pi/agent/rex-orchestration/feedback-watch-playbook.md");

interface WorkHours {
	days: number[]; // 0=Sun .. 6=Sat
	startHour: number; // inclusive, local time
	endHour: number; // exclusive, local time
}

interface FeedbackWatchState {
	spaceName: string;
	spaceDisplayName: string;
	boardDocId: string;
	boardPath: string;
	workHours: WorkHours;
	intervalMinutes: number;
	lastCheckedAt: string | null;
	nextRowY: number;
	seenThreads: Record<string, { status: string; worker?: string; rowY?: number; addedAt?: string }>;
}

const DEFAULT_STATE: FeedbackWatchState = {
	spaceName: "spaces/AAAAbHbK_oI",
	spaceDisplayName: "Dashboard Feedback/Issues (dash.cloudflare.com)",
	boardDocId: "tldr:file:L1VzZXJzL3draW5nL0RvY3VtZW50cy9EYXNoYm9hcmQgRmVlZGJhY2sgVHJpYWdlLnRsZHJhdw",
	boardPath: join(homedir(), "Documents/Dashboard Feedback Triage.tldraw"),
	workHours: { days: [1, 2, 3, 4, 5], startHour: 8, endHour: 18 },
	intervalMinutes: 10,
	lastCheckedAt: null,
	nextRowY: 40,
	seenThreads: {},
};

function loadState(): FeedbackWatchState {
	if (!existsSync(STATE_PATH)) return { ...DEFAULT_STATE };
	try {
		return { ...DEFAULT_STATE, ...JSON.parse(readFileSync(STATE_PATH, "utf8")) };
	} catch {
		return { ...DEFAULT_STATE };
	}
}

function isWithinWorkHours(wh: WorkHours, now = new Date()): boolean {
	return wh.days.includes(now.getDay()) && now.getHours() >= wh.startHour && now.getHours() < wh.endHour;
}

function cyclePrompt(state: FeedbackWatchState, force: boolean): string {
	const since = state.lastCheckedAt ?? "last 24 hours";
	const reason = force ? "manual /feedback-watch once" : "scheduled 10-min work-hours tick";
	return (
		`Run one Dashboard Feedback watch cycle (${reason}). ` +
		`Read ${JSON.stringify(PLAYBOOK_PATH)} and ${JSON.stringify(STATE_PATH)}. ` +
		`Scan ${state.spaceName} (${state.spaceDisplayName}) for threads active since ${since}.`
	);
}

export default function feedbackWatch(pi: ExtensionAPI): void {
	let timer: ReturnType<typeof setInterval> | null = null;
	const stop = () => {
		if (timer) clearInterval(timer);
		timer = null;
	};
	pi.on("session_shutdown", stop);

	pi.registerCommand("feedback-watch", {
		description: "Watch Dashboard Feedback GChat every 10 min during work hours (start|once|status|stop).",
		async handler(args: string, ctx: ExtensionCommandContext) {
			const action = args.trim().split(/\s+/)[0] || "start";
			const state = loadState();

			if (action === "stop") {
				stop();
				ctx.ui.notify("Feedback watch stopped.", "info");
				return;
			}

			if (action === "status") {
				const running = timer !== null;
				const inHours = isWithinWorkHours(state.workHours);
				const tracked = Object.keys(state.seenThreads).length;
				ctx.ui.notify(
					`Feedback watch: ${running ? "RUNNING" : "STOPPED"} | in work hours: ${inHours} | ` +
						`interval: ${state.intervalMinutes}m | lastCheckedAt: ${state.lastCheckedAt ?? "never"} | ` +
						`tracked threads: ${tracked}`,
					"info",
				);
				return;
			}

			if (action === "once") {
				if (!existsSync(STATE_PATH)) writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
				pi.sendUserMessage(cyclePrompt(state, true), { deliverAs: "followUp" });
				return;
			}

			if (action !== "start") {
				ctx.ui.notify("Usage: /feedback-watch [start|once|status|stop]", "error");
				return;
			}

			if (!existsSync(STATE_PATH)) writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);

			const tick = () => {
				const current = loadState();
				if (!isWithinWorkHours(current.workHours)) return;
				if (!ctx.isIdle() || ctx.hasPendingMessages()) return;
				pi.sendUserMessage(cyclePrompt(current, false), { deliverAs: "followUp" });
			};

			stop();
			timer = setInterval(tick, state.intervalMinutes * 60_000);
			ctx.ui.notify(
				`Feedback watch running every ${state.intervalMinutes}m (Mon-Fri ${state.workHours.startHour}:00-${state.workHours.endHour}:00). ` +
					`Stop with /feedback-watch stop.`,
				"info",
			);
			if (isWithinWorkHours(state.workHours)) tick();
		},
	});
}
