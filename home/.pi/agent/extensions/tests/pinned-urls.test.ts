import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { classifyUrl, extractUrls, findInMessage, isListening, RecentList, readWorkerStates, renderLines, windowLabelFor } from "../pinned-urls.ts";

test("labels the links a session produces and ignores API and docs URLs", () => {
	const cases: Array<[string, string | undefined]> = [
		["https://gitlab.cfdata.org/cloudflare/fe/stratus/-/merge_requests/48522/diffs", "MR !48522"],
		["https://gitlab.cfdata.org/cloudflare/fe/stratus/-/pipelines/123", "pipeline #123"],
		["https://gitlab.cfdata.org/cloudflare/fe/stratus/-/jobs/456", "job #456"],
		["https://jira.cfdata.org/browse/DESENG-2679", "DESENG-2679"],
		["https://www.figma.com/design/AbC123/Logpush-Redesign?node-id=1-2", "figma Logpush Redesign"],
		["https://chat.google.com/room/AAQAwKc45Vo/abc/def?cls=10", "chat thread"],
		["https://sentry10.cfdata.org/organizations/cloudflare/issues/987/", "sentry 987"],
		["https://dash.cloudflare.com?deploymentPreview=assets_previews-758ca127", "preview 758ca127"],
		["https://localhost:7477/?to=/:account/logs", "dash :7477"],
		["http://127.0.0.1:4321/", "local :4321"],
		["https://gitlab.cfdata.org/api/v4/projects/1/merge_requests/2", undefined],
		["https://jira.cfdata.org/rest/api/2/issue/DESENG-1", undefined],
		["https://developers.cloudflare.com/logs/", undefined],
		["https://dash.cloudflare.com/", undefined],
	];
	for (const [url, label] of cases) assert.equal(classifyUrl(url, "https://localhost:7477")?.label, label, url);
});

test("extracts URLs from prose and markdown without trailing punctuation", () => {
	assert.deepEqual(extractUrls("See [MR](https://gitlab.cfdata.org/a/-/merge_requests/1). Then `https://localhost:7477/x`, done."), [
		"https://gitlab.cfdata.org/a/-/merge_requests/1",
		"https://localhost:7477/x",
	]);
});

test("a tool result listing many links adds none, but keeps local servers", () => {
	const mrs = [1, 2, 3, 4].map((n) => `https://gitlab.cfdata.org/a/-/merge_requests/${n}`).join("\n");
	const listing = findInMessage({ role: "toolResult", toolName: "bash", content: [{ type: "text", text: `${mrs}\nLocal: https://localhost:5173/` }] });
	assert.deepEqual(listing.map((f) => ("c" in f ? f.c.label : f.url)), ["local :5173"]);
	const created = findInMessage({ role: "toolResult", toolName: "bash", content: [{ type: "text", text: "Created https://gitlab.cfdata.org/a/-/merge_requests/9" }] });
	assert.equal(created.length, 1);
	assert.equal(findInMessage({ role: "toolResult", toolName: "read", content: [{ type: "text", text: "https://gitlab.cfdata.org/a/-/merge_requests/9" }] }).length, 0);
});

test("only assistant text adds files, and only files that exist", () => {
	const text = "Screenshot: /tmp/after.png and /tmp/missing.png";
	const found = findInMessage({ role: "assistant", content: [{ type: "text", text }] }, (p) => p === "/tmp/after.png");
	assert.deepEqual(found.map((f) => f.url), ["/tmp/after.png"]);
	assert.equal(findInMessage({ role: "user", content: text }, () => true).length, 0);
});

test("RecentList keeps one entry per key, newest first, capped", () => {
	const list = new RecentList(2);
	for (const key of ["a", "b", "a", "c"]) list.add({ key, url: key, label: key, kind: "link" });
	assert.deepEqual(list.list().map((i) => i.key), ["c", "a"]);
});

test("isListening is true only while a port accepts connections", async () => {
	const server = createServer().listen(0, "127.0.0.1");
	await new Promise((r) => server.once("listening", r));
	const port = (server.address() as { port: number }).port;
	assert.equal(await isListening(`http://localhost:${port}/`), true);
	await new Promise((r) => server.close(r));
	assert.equal(await isListening(`http://localhost:${port}/`), false);
});

test("the orchestrator reads other live tabs and finds its window label", () => {
	const dir = mkdtempSync(path.join(tmpdir(), "pi-urls-"));
	mkdirSync(dir, { recursive: true });
	const item = { key: "k", url: "https://localhost:7477", label: "dash :7477", kind: "local" as const };
	writeFileSync(path.join(dir, "own.json"), JSON.stringify({ tab: "orchestrator", block: "block:own", pid: 1, updatedAt: 0, items: [item] }));
	writeFileSync(path.join(dir, "w.json"), JSON.stringify({ tab: "logpush ui", block: "block:w", pid: 2, updatedAt: 0, items: [item] }));
	writeFileSync(path.join(dir, "dead.json"), JSON.stringify({ tab: "dead", block: "block:d", pid: 3, updatedAt: 0, items: [item] }));
	assert.deepEqual(readWorkerStates(dir, "block:own", (pid) => pid !== 3).map((s) => s.tab), ["logpush ui"]);

	const windows = JSON.stringify({ windows: [{ label: "orchestrator", layers: [{ blocks: [{ block_id: "block:own" }] }] }, { label: "x", layers: [] }] });
	assert.equal(windowLabelFor(windows, "block:own"), "orchestrator");

	const plain = { fg: (_c: string, t: string) => t };
	assert.deepEqual(renderLines([item], readWorkerStates(dir, "block:own", (pid) => pid === 2), 80, plain, false), [
		"dash :7477  localhost:7477",
		"logpush ui: dash :7477",
	]);
});
