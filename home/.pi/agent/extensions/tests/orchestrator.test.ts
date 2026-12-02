import assert from "node:assert/strict";
import test from "node:test";

import { buildOrchestratorPrompt, formatOrchestratorName } from "../orchestrator.ts";
import { isOrchestratorSession } from "../orchestrator-short-commands.ts";

test("formatOrchestratorName always ends with 'orchestrator' and matches orchestrator-short-commands", () => {
	const cases: Array<[string, string | undefined, string | undefined, string]> = [
		["logpush", undefined, "/Users/wking", "logpush orchestrator"],
		["logpush orchestrator", undefined, "/Users/wking", "logpush orchestrator"],
		["", "billing", "/Users/wking", "billing orchestrator"],
		["", "billing orchestrator", "/Users/wking", "billing orchestrator"],
		["", undefined, "/Users/wking/Developer/work/stratus", "stratus orchestrator"],
		["", undefined, "/Users/wking", "orchestrator"],
	];

	for (const [arg, currentName, cwd, expected] of cases) {
		const result = formatOrchestratorName(arg, currentName, cwd, "/Users/wking");
		assert.equal(result, expected);
		assert.equal(isOrchestratorSession(result, ""), true);
	}
});

test("buildOrchestratorPrompt includes session name, optional Rex session, and brief body", () => {
	const withRex = buildOrchestratorPrompt("# Orchestrator brief\nRule 1.", "stratus orchestrator", "session:abc");
	assert.match(withRex, /stratus orchestrator/);
	assert.match(withRex, /Rex session: session:abc/);
	assert.match(withRex, /# Orchestrator brief/);

	const withoutRex = buildOrchestratorPrompt("# Orchestrator brief", "orchestrator");
	assert.doesNotMatch(withoutRex, /Rex session:/);
});
