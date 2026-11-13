import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import {
	discoverAndLoadExtensions,
	ExtensionRunner,
	ModelRegistry,
	ModelRuntime,
	SessionManager,
} from "@earendil-works/pi-coding-agent";

const extensionPath = join(dirname(fileURLToPath(import.meta.url)), "..", "decision-page-inbox.ts");

test("a decision page submit wakes the session that opened it, once", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "pi-decision-page-inbox-"));
	process.env.DECISION_PAGE_INBOX = join(cwd, "inbox");
	try {
		const modelRuntime = await ModelRuntime.create({
			credentials: new InMemoryCredentialStore(),
			modelsPath: null,
			allowModelNetwork: false,
		});
		const loaded = await discoverAndLoadExtensions([extensionPath], cwd, join(cwd, ".agent"));
		assert.deepEqual(loaded.errors, []);
		const sent: Array<{ content: string; deliverAs: string | undefined }> = [];
		loaded.runtime.sendUserMessage = (content, options) => {
			sent.push({ content: String(content), deliverAs: options?.deliverAs });
		};
		const sessionManager = SessionManager.create(cwd);
		const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, cwd, sessionManager, new ModelRegistry(modelRuntime));
		runner.bindCore(loaded.runtime, {
			getModel: () => undefined,
			getScopedModels: () => [],
			isIdle: () => false,
			isProjectTrusted: () => true,
			getSignal: () => undefined,
			abort: () => undefined,
			hasPendingMessages: () => false,
			shutdown: () => undefined,
			getContextUsage: () => undefined,
			compact: () => undefined,
			getSystemPrompt: () => "",
		});
		await runner.emit({ type: "session_start", reason: "startup" });

		const dir = join(cwd, "inbox", sessionManager.getSessionId());
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "1.json");
		writeFileSync(file, JSON.stringify({ title: "Worktrees", answers: "/tmp/a-answers.json", submittedAt: "now" }));
		for (let tries = 0; tries < 50 && sent.length === 0; tries += 1) await new Promise((r) => setTimeout(r, 20));

		assert.equal(sent.length, 1);
		assert.equal(sent[0]?.deliverAs, "followUp"); // busy session: queued after the current work
		assert.match(sent[0]?.content ?? "", /decision page "Worktrees".*\/tmp\/a-answers\.json/);
		assert.equal(existsSync(file), false);
		await runner.emit({ type: "session_shutdown", reason: "quit" });
	} finally {
		delete process.env.DECISION_PAGE_INBOX;
		await rm(cwd, { recursive: true, force: true });
	}
});
