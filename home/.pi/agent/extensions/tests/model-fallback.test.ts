import assert from "node:assert/strict";
import test from "node:test";

import modelFallback from "../model-fallback.ts";

const SPEND_LIMIT = '429 {"success":false,"error":{"message":"Spending limit exceeded","spent":200,"limit":200}}';

function harness(current: { provider: string; id: string }) {
	let onAgentEnd: ((event: unknown, ctx: unknown) => Promise<void>) | undefined;
	const calls = { setModel: [] as string[], sent: [] as string[] };
	const ctx = {
		model: current,
		modelRegistry: { find: (provider: string, id: string) => ({ provider, id }) },
		ui: { notify: () => {} },
	};
	modelFallback({
		on: (name: string, handler: typeof onAgentEnd) => {
			if (name === "agent_end") onAgentEnd = handler;
		},
		setModel: async (model: { provider: string; id: string }) => {
			calls.setModel.push(`${model.provider}/${model.id}`);
			ctx.model = model;
			return true;
		},
		sendUserMessage: (text: string) => calls.sent.push(text),
	} as never);
	const end = async (errorMessage: string) => {
		await onAgentEnd?.({ messages: [{ role: "assistant", stopReason: "error", errorMessage }] }, ctx);
		await new Promise((resolve) => setTimeout(resolve, 0));
	};
	return { calls, end };
}

test("a spend-limit error switches to the fallback once and resumes the task", async () => {
	const { calls, end } = harness({ provider: "cloudflare", id: "claude-fable-5-2" });
	await end("Connection error.");
	assert.deepEqual(calls.setModel, []);
	await end(SPEND_LIMIT);
	await end(SPEND_LIMIT); // now on the fallback: no loop
	assert.deepEqual(calls.setModel, ["cloudflare/claude-opus-5-5"]);
	assert.equal(calls.sent.length, 1);
	assert.match(calls.sent[0] ?? "", /claude-fable-5-2 spend limit .* redo the step that failed/);
});
