import assert from "node:assert/strict";
import test from "node:test";

import { isOrchestratorSession, longWaitReason } from "../orchestrator-short-commands.ts";

test("flags long waits (retro 2026-11-05 logpush and dataflare orchestrators)", () => {
	const calls: Array<[string, number | undefined]> = [
		[`cd ~/Developer/work/logpush; for i in $(seq 1 55); do n=0; for t in mr product users setup; do [ -f $t.md ] && n=$((n+1)); done; [ $n -eq 4 ] && break; sleep 30; done`, undefined],
		[`sleep 600; cd ~/Developer/work/dataflare; ls -la`, undefined],
		[`while ! [ -f report.md ]; do sleep 20; done`, undefined],
		[`rex capture -b B --trim | tail -n 6`, 900],
	];
	for (const [command, timeout] of calls) assert.ok(longWaitReason(command, timeout), command);
});

test("allows short and bounded commands", () => {
	const calls: Array<[string, number | undefined]> = [
		[`sleep 60; rex capture -s "$REX_SESSION" -b B --trim --unwrap | tail -n 60`, undefined],
		[`for i in $(seq 1 10); do curl -s localhost:7477 && break; sleep 5; done`, undefined],
		[`while ! [ -f report.md ]; do sleep 20; done`, 120],
		[`cat > brief.md <<'EOF'\nKeep polling while the worker runs; do not sleep 600.\nEOF`, undefined],
	];
	for (const [command, timeout] of calls) assert.equal(longWaitReason(command, timeout), undefined, command);
});

test("recognizes orchestrator sessions", () => {
	assert.equal(isOrchestratorSession("logpush orchestrator", ""), true);
	assert.equal(isOrchestratorSession(undefined, "Read ~/.pi/agent/rex-orchestration/orchestrator-brief.md and follow it."), true);
	assert.equal(
		isOrchestratorSession(undefined, '<file name="/Users/wking/.pi/agent/rex-orchestration/orchestrator-brief.md">\n# Orchestrator brief'),
		true,
	);
	assert.equal(isOrchestratorSession("box-codemod", "Spawned from: the parent orchestrator tab"), false);
	// Tangent worker whose brief mentions orchestrator-brief.md must not be misclassified (retro R-20261124-9).
	assert.equal(
		isOrchestratorSession(
			"capture-steps",
			'<file name="/tmp/pi-tangent-capture-steps.md">\nUpdate ~/.pi/agent/rex-orchestration/orchestrator-brief.md to point at capture-local.cjs.',
		),
		false,
	);
});

test("recognizes crew chiefs and captains, never workers", () => {
	assert.equal(isOrchestratorSession("stratus chief", ""), true);
	assert.equal(isOrchestratorSession("auth ▸ captain", ""), true);
	assert.equal(isOrchestratorSession(undefined, '<file name="/Users/wking/.pi/agent/rex-orchestration/captain.md">\n# Captain brief'), true);
	assert.equal(isOrchestratorSession("anything", "", "captain"), true);
	assert.equal(isOrchestratorSession("auth ▸ schema · big", "", "worker"), false);
	// A worker's role wins over a name that happens to end in "captain".
	assert.equal(isOrchestratorSession("notify-captain", "", "worker"), false);
});
