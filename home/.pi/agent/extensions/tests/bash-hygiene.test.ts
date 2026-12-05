import assert from "node:assert/strict";
import test from "node:test";

import { findsRecursiveGrep, longWorkerSleepReason } from "../bash-hygiene.ts";

test("blocks recursive grep invocations", () => {
	const bad = [
		"grep -r foo src/",
		"grep -rnw 'pattern' ~/Developer/work/stratus",
		"cd ~/Developer/work/stratus && grep -R foo .",
		"egrep -ir 'bar' src/",
		"grep --recursive foo src/",
		"timeout 30 grep -rn foo src/",
	];
	for (const cmd of bad) assert.equal(findsRecursiveGrep(cmd), true, cmd);
});

test("allows non-recursive grep, git grep, rg, and heredoc text", () => {
	const ok = [
		"rg -n foo src/",
		"ps aux | grep node",
		"grep -n foo package.json",
		"grep -n 'foo -r bar' package.json",
		'echo "=== 5. grep -r blocks ==="',
		"git grep -n foo",
		"cat > note.md <<'EOF'\nNever run grep -r in ~/Developer/work.\nEOF",
	];
	for (const cmd of ok) assert.equal(findsRecursiveGrep(cmd), false, cmd);
});

test("blocks long worker sleep and polling loops", () => {
	const bad: Array<[string, number | undefined]> = [
		["sleep 300 && ls", undefined],
		["for i in $(seq 1 55); do sleep 60; ls /tmp/DONE && break; done", undefined],
		["for i in {1..40}; do sleep 15; glab api projects/1; done", undefined],
		["while ! [ -f DONE ]; do sleep 10; done", undefined],
		["while ! [ -f DONE ]; do sleep 10; done", 600],
	];
	for (const [cmd, timeout] of bad) assert.ok(longWorkerSleepReason(cmd, timeout), cmd);
});

test("allows short readiness polls, bounded sleeps, and non-sleep commands", () => {
	const ok: Array<[string, number | undefined]> = [
		["pnpm test", 600],
		["sleep 30 && curl -s localhost:7477", undefined],
		["for i in $(seq 1 20); do curl -s localhost:7477 && break; sleep 3; done", undefined],
		["while ! [ -f DONE ]; do sleep 5; done", 120],
		["cat > brief.md <<'EOF'\nDo not run sleep 600 in a loop.\nEOF", undefined],
	];
	for (const [cmd, timeout] of ok) assert.equal(longWorkerSleepReason(cmd, timeout), undefined, cmd);
});
