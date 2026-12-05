/**
 * Model fallback on a provider spend limit.
 *
 * When a run ends because the provider refused the model for spend or quota
 * ("429 Spending limit exceeded" on claude-fable-5-2, 2026-11-16: 8 tabs stopped
 * until the user switched each one by hand, retro R-20261116-1), switch this
 * session to the fallback model once and tell the agent to redo the failed step.
 *
 * Fallback: PI_MODEL_FALLBACK ("provider/model"), default cloudflare/claude-opus-5-5.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const DEFAULT_FALLBACK = "cloudflare/claude-opus-5-5";

export const SPEND_LIMIT_ERROR = /spending limit exceeded|usage limit|quota exceeded|insufficient[_ ]quota/i;

type Message = { role?: string; stopReason?: string; errorMessage?: string };

/** The error text when the run's last assistant message ended on a spend or quota limit. */
export function spendLimitError(messages: readonly Message[]): string | undefined {
	const last = [...messages].reverse().find((message) => message.role === "assistant");
	if (last?.stopReason !== "error" || !SPEND_LIMIT_ERROR.test(last.errorMessage ?? "")) return undefined;
	return last.errorMessage;
}

export default function modelFallback(pi: ExtensionAPI): void {
	const [provider = "", id = ""] = (process.env.PI_MODEL_FALLBACK ?? DEFAULT_FALLBACK).split("/", 2);

	pi.on("agent_end", async (event, ctx) => {
		if (spendLimitError(event.messages as Message[]) === undefined) return;
		const from = ctx.model;
		// Already on the fallback: a second limit needs the user.
		if (from === undefined || (from.provider === provider && from.id === id)) return;
		const fallback = ctx.modelRegistry.find(provider, id);
		if (fallback === undefined || !(await pi.setModel(fallback))) {
			ctx.ui.notify(`Spend limit on ${from.id}; fallback ${provider}/${id} is unavailable.`, "error");
			return;
		}
		ctx.ui.notify(`Spend limit on ${from.id}; switched to ${id}.`, "warning");
		// Deferred like continue-after-compaction, so the ended run finishes settling first.
		setTimeout(() => {
			pi.sendUserMessage(
				`The ${from.id} spend limit was hit, so this session is now on ${id}. ` +
					"Pick up where you left off: redo the step that failed, then continue with your task as before.",
			);
		}, 0);
	});
}
