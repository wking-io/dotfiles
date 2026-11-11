import assert from "node:assert/strict";
import test from "node:test";

import { bashCallsToAwait } from "../read-waits-for-bash.ts";

const running = [
	{ id: "shot", command: "agent-browser screenshot ~/shots/r31-dark.png && sips -c 400 400 ~/shots/r31-dark.png" },
	{ id: "grep", command: "rg -n tickStyle src/" },
];

test("a missing file waits for every running bash call (retro 2026-11-09 read ENOENT race)", () => {
	assert.deepEqual(bashCallsToAwait("/Users/w/shots/r31-dark.png", false, running), ["shot", "grep"]);
});

test("an existing file waits only for bash calls that name it (stale screenshot, 2026-11-10 10:54)", () => {
	assert.deepEqual(bashCallsToAwait("/Users/w/shots/r31-dark.png", true, running), ["shot"]);
	assert.deepEqual(bashCallsToAwait("/Users/w/src/index.ts", true, running), []);
});
