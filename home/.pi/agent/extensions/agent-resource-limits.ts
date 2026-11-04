/**
 * Agent resource limits
 *
 * Many pi tabs run at once, so each test run must leave room for the others.
 * Vitest starts one worker per CPU core by default; a single `vitest related`
 * run in Stratus reached 19 GB on 2026-11-02. VITEST_MAX_WORKERS overrides
 * the project config (vitest resolves it after loading vitest.config), and
 * bash commands inherit process.env (pi's getShellEnv copies it per call).
 *
 * An explicit VITEST_MAX_WORKERS in the environment wins. Agents that need a
 * full-speed run can pass `--maxWorkers=<n>` on the command line.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const AGENT_VITEST_MAX_WORKERS = "3";

export default function (_pi: ExtensionAPI) {
	process.env.VITEST_MAX_WORKERS ??= AGENT_VITEST_MAX_WORKERS;
}
