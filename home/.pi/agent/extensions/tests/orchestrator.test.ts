import assert from "node:assert/strict";
import test from "node:test";

import { buildOrchestratorPrompt, formatOrchestratorName } from "../orchestrator.ts";
import { isOrchestratorSession } from "../orchestrator-short-commands.ts";

test("formatOrchestratorName always ends with 'chief' (or a legacy 'orchestrator') and matches orchestrator-short-commands", () => {
	const cases: Array<[string, string | undefined, string | undefined, string]> = [
		["logpush", undefined, "/Users/wking", "logpush chief"],
		["logpush chief", undefined, "/Users/wking", "logpush chief"],
		["logpush orchestrator", undefined, "/Users/wking", "logpush orchestrator"],
		["", "billing", "/Users/wking", "billing chief"],
		["", "billing chief", "/Users/wking", "billing chief"],
		["", undefined, "/Users/wking/Developer/work/stratus", "stratus chief"],
		["", undefined, "/Users/wking", "chief"],
	];

	for (const [arg, currentName, cwd, expected] of cases) {
		const result = formatOrchestratorName(arg, currentName, cwd, "/Users/wking");
		assert.equal(result, expected);
		assert.equal(isOrchestratorSession(result, "", undefined), true);
	}
});

test("buildOrchestratorPrompt includes session name, optional Rex session, and brief body", () => {
	const withRex = buildOrchestratorPrompt("# Chief of staff brief\nRule 1.", "stratus chief", "session:abc");
	assert.match(withRex, /stratus chief/);
	assert.match(withRex, /Rex session: session:abc/);
	assert.match(withRex, /# Chief of staff brief/);

	const withoutRex = buildOrchestratorPrompt("# Chief of staff brief", "chief");
	assert.doesNotMatch(withoutRex, /Rex session:/);
});
