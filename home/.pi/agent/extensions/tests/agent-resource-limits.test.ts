import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { acquireHeavySlot, needsHeavySlot } from "../agent-resource-limits.ts";

test("detects vitest, tsc, and pnpm/npm test or typecheck commands", () => {
	const heavy = [
		"pnpm exec vitest run src/foo.test.ts",
		"npx vitest related src/foo.ts",
		"./node_modules/.bin/vitest run",
		"cd ~/Developer/work/stratus && pnpm -F @cloudflare/dash typecheck",
		"pnpm test:unit",
		"npm test",
		"pnpm exec tsc --noEmit",
		"timeout 1200 pnpm exec vitest related --run react/foo.tsx",
		"(timeout 3600 npx vitest run --config vitest.config.ts foo.test.ts > /tmp/out.txt 2>&1)",
		"git diff --name-only | xargs npx vitest related --run",
		"gtimeout -k 10 300 pnpm test",
		"nice -n 10 nohup pnpm exec tsc --noEmit",
	];
	for (const cmd of heavy) assert.equal(needsHeavySlot(cmd), true, cmd);
});

test("ignores non-heavy commands, version checks, and heredoc bodies", () => {
	const light = [
		"git status",
		"rg -n vitest src/",
		"vitest --version",
		"tsc --help",
		"cat > brief.md <<'EOF'\nRun pnpm test and tsc --noEmit before pushing.\nEOF",
	];
	for (const cmd of light) assert.equal(needsHeavySlot(cmd), false, cmd);
});

test("enforces maxSlots concurrency and wakes queued callers on release", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pi-heavy-test-"));
	try {
		const release1 = await acquireHeavySlot({ dir, maxSlots: 2, pollMs: 20 });
		const release2 = await acquireHeavySlot({ dir, maxSlots: 2, pollMs: 20 });

		let waited = false;
		let acquired3 = false;
		const p3 = acquireHeavySlot({
			dir,
			maxSlots: 2,
			pollMs: 20,
			onWait: () => {
				waited = true;
			},
		}).then((rel) => {
			acquired3 = true;
			return rel;
		});

		await new Promise((r) => setTimeout(r, 60));
		assert.equal(waited, true);
		assert.equal(acquired3, false);

		await release1();
		const release3 = await p3;
		assert.equal(acquired3, true);

		await release2();
		await release3();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("reaps stale slots owned by dead PIDs", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pi-heavy-stale-"));
	try {
		const slot0 = join(dir, "slot-0");
		await mkdir(slot0, { recursive: true });
		// PID 999999 is not a running process.
		await writeFile(join(slot0, "owner.json"), JSON.stringify({ pid: 999999, startedAt: Date.now() - 60_000 }));

		const release = await acquireHeavySlot({ dir, maxSlots: 1, pollMs: 20 });
		await release();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("honors AbortSignal while waiting for a slot", async () => {
	const dir = await mkdtemp(join(tmpdir(), "pi-heavy-abort-"));
	try {
		const release1 = await acquireHeavySlot({ dir, maxSlots: 1, pollMs: 20 });
		const ac = new AbortController();
		setTimeout(() => ac.abort(new Error("cancelled")), 40);
		await assert.rejects(() => acquireHeavySlot({ dir, maxSlots: 1, pollMs: 20, signal: ac.signal }), /cancelled/);
		await release1();
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
