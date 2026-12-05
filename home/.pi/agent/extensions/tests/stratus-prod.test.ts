import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { findStratusWorktree, stratusProdPromptSection } from "../stratus-prod.ts";

function makeRepoWithWorktree() {
	const base = mkdtempSync(path.join(tmpdir(), "stratus-prod-"));
	const main = path.join(base, "stratus");
	const worktree = path.join(base, "stratus-feature");
	const other = path.join(base, "other");
	const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "ignore" });
	execFileSync("mkdir", ["-p", main, other]);
	for (const dir of [main, other]) {
		run(dir, "init", "-q");
		run(dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init");
	}
	run(main, "worktree", "add", "-q", worktree);
	execFileSync("mkdir", ["-p", path.join(worktree, "src/apps/dash")]);
	return { main, worktree, other };
}

test("findStratusWorktree returns the worktree root from any subdirectory", () => {
	const { main, worktree } = makeRepoWithWorktree();
	const nested = path.join(worktree, "src/apps/dash");
	assert.equal(findStratusWorktree(nested, main), execFileSync("git", ["-C", nested, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
	assert.equal(findStratusWorktree(main, main), execFileSync("git", ["-C", main, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim());
});

test("findStratusWorktree ignores other repositories and non-git directories", () => {
	const { main, other } = makeRepoWithWorktree();
	assert.equal(findStratusWorktree(other, main), undefined);
	assert.equal(findStratusWorktree(tmpdir(), main), undefined);
});

test("stratusProdPromptSection names the worktree URL and says how to start it", () => {
	const section = stratusProdPromptSection({
		worktree: "/w/stratus-feature",
		url: "https://localhost:7450",
		tab: "prod:stratus-feature",
	});
	assert.match(section, /https:\/\/localhost:7450 \(local build of \/w\/stratus-feature/);
	assert.match(section, /`prod:stratus-feature`/);
	assert.match(section, /not started automatically/);
	assert.match(section, /`stratus-prod \/w\/stratus-feature`/);
	assert.match(section, /`stratus-prod --static \/w\/stratus-feature`/);
	assert.match(section, /`stratus-prod --stop \/w\/stratus-feature`/);
	assert.match(section, /Never log out/);
});
