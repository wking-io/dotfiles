import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
	evaluateCloudflareDeploymentCommand,
	findsCloudflarePolicyMutation,
	parseCloudflareDeploymentPolicy,
	withoutTextHeredocBodies,
	type CloudflareDeploymentPolicy,
} from "../cloudflare-deployment-allowlist.ts";

function makePolicy(
	workers: Readonly<Record<string, readonly string[]>>,
): CloudflareDeploymentPolicy {
	const parsed = parseCloudflareDeploymentPolicy({ version: 1, workers });
	assert.equal(parsed._tag, "ok");
	return parsed.value;
}

function makeAlchemyPolicy(
	projects: readonly {
		readonly project: string;
		readonly stages: readonly string[];
		readonly stack?: string;
	}[],
	workers: Readonly<Record<string, readonly string[]>> = {},
): CloudflareDeploymentPolicy {
	const parsed = parseCloudflareDeploymentPolicy({ version: 2, workers, alchemy: projects });
	assert.equal(parsed._tag, "ok");
	return parsed.value;
}

function makeAlchemyWorkspace(): {
	readonly root: string;
	readonly designSystem: string;
	readonly introKit: string;
} {
	const root = mkdtempSync(join(tmpdir(), "cloudflare-alchemy-guard-"));
	const designSystem = join(root, "apps", "design-system");
	const introKit = join(root, "apps", "intro-kit");
	mkdirSync(designSystem, { recursive: true });
	mkdirSync(introKit, { recursive: true });
	writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({
			name: "example-monorepo",
			scripts: {
				"deploy:design-system": "pnpm --filter @example/design-system run deploy",
				"deploy:intro-kit": "pnpm --filter @example/intro-kit run deploy",
			},
		}),
	);
	writeFileSync(
		join(designSystem, "package.json"),
		JSON.stringify({
			name: "@example/design-system",
			scripts: {
				deploy: "alchemy deploy --stage prod --profile work",
				plan: "alchemy plan --stage prod",
			},
		}),
	);
	writeFileSync(
		join(introKit, "package.json"),
		JSON.stringify({
			name: "@example/intro-kit",
			scripts: { deploy: "alchemy deploy --stage prod --profile work" },
		}),
	);
	writeFileSync(
		join(designSystem, "alchemy.run.ts"),
		'const resource = Alchemy.Stack.useSync(() => ({}));\nexport default Alchemy.Stack("DesignSystem", {}, Effect.void);\n',
	);
	writeFileSync(
		join(introKit, "alchemy.run.ts"),
		'export default Alchemy.Stack("IntroKit", {}, Effect.void);\n',
	);
	return { root, designSystem, introKit };
}

function makeRepositoryExemptionWorkspace(): {
	readonly root: string;
	readonly api: string;
	readonly policy: CloudflareDeploymentPolicy;
} {
	const root = mkdtempSync(join(tmpdir(), "cloudflare-repository-exemption-"));
	const api = join(root, "apps", "api");
	mkdirSync(join(root, ".git"));
	mkdirSync(join(api, "scripts"), { recursive: true });
	writeFileSync(join(root, "pnpm-workspace.yaml"), 'packages:\n  - "apps/*"\n');
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({
			name: "overseer-fixture",
			scripts: {
				"test:e2e:deployed": "vp run --no-cache @overseer/api#test:e2e:deployed",
				"deploy:malformed": 42,
				"deploy:unsupported": "vp run --unknown @overseer/api#test:e2e:deployed",
			},
		}),
	);
	writeFileSync(
		join(api, "package.json"),
		JSON.stringify({
			name: "@overseer/api",
			scripts: { "test:e2e:deployed": "node scripts/run-e2e.ts deployed" },
		}),
	);
	writeFileSync(
		join(api, "scripts", "run-e2e.ts"),
		'ChildProcess.make("alchemy", ["destroy", "--stage", "test-stage"]);\n',
	);
	writeFileSync(join(api, "alchemy.run.ts"), 'export default Alchemy.Stack("Overseer");\n');
	return {
		root,
		api,
		policy: makeAlchemyPolicy([
			{ project: join(api, "alchemy.run.ts"), stages: ["production"], stack: "Overseer" },
		]),
	};
}

function makeJsonWorkerProject(): string {
	const cwd = mkdtempSync(join(tmpdir(), "cloudflare-deployment-guard-"));
	writeFileSync(
		join(cwd, "package.json"),
		JSON.stringify({
			devDependencies: { wrangler: "4.108.0" },
			scripts: {
				"ship-worker": "wrangler deploy --env staging",
				test: "node --test",
			},
		}),
	);
	writeFileSync(
		join(cwd, "wrangler.jsonc"),
		`{
		// The named environment deliberately has a different Worker target.
		"name": "example-api",
		"env": {
			"staging": { "name": "example-api-staging-target", },
			"production": {},
		},
	}`,
	);
	return cwd;
}

function decide(
	command: string,
	cwd: string,
	policy: CloudflareDeploymentPolicy,
	environmentVariables?: Readonly<Record<string, string>>,
) {
	return evaluateCloudflareDeploymentCommand(command, { cwd, policy, environmentVariables });
}

test("allows only exact Wrangler Worker application/environment pairs", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({
		"example-api": ["default", "production"],
		"example-api-staging-target": ["staging"],
	});

	assert.equal(decide("wrangler deploy", cwd, policy)._tag, "allow");
	assert.equal(decide("npx wrangler@4.108.0 deploy --env production", cwd, policy)._tag, "allow");
	assert.equal(decide("pnpm exec wrangler deploy -e staging", cwd, policy)._tag, "allow");
	assert.equal(
		decide("bunx wrangler deploy --name example-api --env production", cwd, policy)._tag,
		"allow",
	);
	assert.equal(decide("wrangler versions deploy --env production", cwd, policy)._tag, "allow");
	assert.equal(
		decide("npm exec wrangler -- triggers deploy --env production", cwd, policy)._tag,
		"allow",
	);
	assert.equal(
		decide("wrangler --log-level debug deploy --env production", cwd, policy)._tag,
		"allow",
	);
});

test("judges the command a rex pane launches, and treats pi prompts as text", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api-staging-target": ["staging"] });
	assert.equal(
		decide(`rex run -s S -c ${cwd} --wait -- npx wrangler deploy --env staging`, tmpdir(), policy)._tag,
		"allow",
	);
	for (const command of [
		"rex run -s S --wait -- wrangler deploy --env staging",
		"rex window new -s S Ship -c . --json -- wrangler deploy",
		"rex split -s S -b B -c . -- bash -c 'wrangler deploy --env staging'",
		'rex window new -s "$REX_SESSION" Ship -c . -- wrangler deploy',
	])
		assert.equal(decide(command, cwd, policy)._tag, "block", command);
	for (const command of [
		`rex window new -s "$REX_SESSION" "wrangler config reset" -c ${cwd} --focus=false --json -- pi "Does a later 'wrangler deploy' reset a Dash change?"`,
		'pi --name x "Check whether wrangler deploy keeps vars" && echo "$PI_MODEL"',
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
});

test("ignores the arguments of read-only search commands, even in pipelines", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api-staging-target": ["staging"] });
	for (const command of [
		"cd src/workers-sdk && git log -1 --format='%H %cd'; cd packages/wrangler/src && ls deploy versions; grep -rn \"/workers/scripts\" deploy versions --include=*.ts | grep -v test | head -40",
		"cd packages && rg -n --glob '!**/__tests__/**' 'workers/scripts' . | head -60; cat wrangler/src/deploy/index.ts | head -80",
		"cd packages && sed -n 436,458p deploy-helpers/src/deploy/deploy.ts; rg -n -i 'versions.*deployments api|/versions.*deploy' wrangler/CHANGELOG.md | head -20",
		"rg -n \"'npx wrangler (deploy|versions upload)'\" . | head",
		"git clone -q --depth 1 --sparse https://github.com/cloudflare/cloudflare-docs && cd cloudflare-docs && git log -1 --format='%H' && rg -n 'wrangler deploy|versions upload' src/configuration.mdx | head -5",
		"cd /tmp && rg -n 'cloudflare_workers_script' iac.mdx | head -30; rg -n -i 'npx wrangler|deploy command' builds-config.mdx",
		"cd src/workers-sdk; rg -n --no-heading 'performApiFetchBase\\(|fetchInternalBase' packages/wrangler/src | head; rg -n 'annotations' packages/deploy-helpers/src packages/wrangler/src/deploy | head -30",
		"cd src/cloudflare-docs; git ls-tree -r --name-only HEAD src/content/docs/workers | grep -i -E 'version|deploy|tag' | head -20",
		"cd packages && git show origin/main:packages/kumo-docs-astro/wrangler.jsonc | head -60; git show origin/main:packages/kumo-docs-astro/package.json | grep -n 'deploy\\|\"build\"'; git show origin/main:ci/versioning/deploy-kumo-docs-staging.sh | head -40",
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
	for (const command of [
		"ls | xargs wrangler deploy",
		"rg --pre wrangler deploy . | head",
		"find . -exec wrangler deploy \\; | head",
		"sed -n '1e wrangler deploy' x | head",
		"cat x | wrangler deploy",
		"wrangler deploy",
		"cd packages; wrangler deploy",
		"cd packages; bash -c 'wrangler deploy'",
		"cd packages; rg x . | xargs wrangler deploy",
		"git grep -O wrangler deploy | head",
		"git -c core.pager=sh grep wrangler deploy | head",
	])
		assert.equal(decide(command, cwd, policy)._tag, "block", command);
});

test("intercepts Vite+, pnpx, and package-manager wrappers", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api-staging-target": ["staging"] });
	for (const command of [
		"vpx wrangler@4.108.0 deploy --env staging",
		"pnpx wrangler deploy --env staging",
		"vp exec wrangler deploy --env staging",
		"vp dlx wrangler@4.108.0 deploy --env staging",
	])
		assert.equal(decide(command, cwd, policy)._tag, "allow", command);
});

test("resolves static package scripts and blocks unresolved deployment tasks", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api-staging-target": ["staging"] });
	assert.equal(decide("npm run ship-worker", cwd, policy)._tag, "allow");

	for (const command of [
		"vp run deploy:staging",
		"vp run --filter apps/worker deploy:staging",
		"vpr -F apps/worker deploy:staging",
		"npm run deploy:staging",
		"pnpm deploy:staging",
		"yarn run deploy:staging",
		"bun run deploy:staging",
	]) {
		const decision = decide(command, cwd, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block") assert.match(decision.reason, /script resolution/);
	}

	for (const command of ["vp run test", "npm run test", "pnpm run check", "yarn test"]) {
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
	}
});

test("defaults Wrangler to the explicit default environment and honors CLOUDFLARE_ENV", () => {
	const cwd = makeJsonWorkerProject();
	const defaultOnly = makePolicy({ "example-api": ["default"] });
	const stagingOnly = makePolicy({ "example-api-staging-target": ["staging"] });

	assert.equal(decide("wrangler deploy", cwd, defaultOnly)._tag, "allow");
	assert.equal(decide("wrangler deploy", cwd, stagingOnly)._tag, "block");
	assert.equal(
		decide("CLOUDFLARE_ENV=staging yarn wrangler deploy", cwd, stagingOnly)._tag,
		"allow",
	);
	assert.equal(
		decide("wrangler deploy", cwd, stagingOnly, { CLOUDFLARE_ENV: "staging" })._tag,
		"allow",
	);
	assert.equal(
		decide("export CLOUDFLARE_ENV=staging && wrangler deploy", cwd, stagingOnly)._tag,
		"allow",
	);
	assert.equal(
		decide(
			"CLOUDFLARE_ENV=staging wrangler deploy -e production",
			cwd,
			makePolicy({ "example-api": ["production"] }),
		)._tag,
		"allow",
	);
});

test("resolves --cwd, --config, chained cd, TOML names, redirection, and global flags", () => {
	const root = mkdtempSync(join(tmpdir(), "cloudflare-deployment-guard-"));
	const worker = join(root, "apps", "worker");
	mkdirSync(worker, { recursive: true });
	writeFileSync(
		join(worker, "custom.toml"),
		`name = "toml-api"
[env.staging]
name = "toml-stage-target"
`,
	);
	const policy = makePolicy({ "toml-stage-target": ["staging"] });

	assert.equal(
		decide(
			"wrangler --cwd apps/worker --config custom.toml deploy -e staging > /tmp/deploy.log",
			root,
			policy,
		)._tag,
		"allow",
	);
	assert.equal(
		decide(
			"cd apps/worker && pnpm exec wrangler --config=custom.toml deploy --env=staging",
			root,
			policy,
		)._tag,
		"allow",
	);
});

test("fails closed for unknown and ambiguous Wrangler targets", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api": ["default"] });
	const cases = [
		"wrangler deploy --env missing",
		"wrangler deploy --env production --env staging",
		"wrangler deploy --config missing.json",
		"wrangler deploy --name unknown-api",
		"sh -c 'wrangler deploy'",
		"cd missing; wrangler deploy",
		"cd missing || wrangler deploy",
	];
	for (const command of cases) {
		const decision = decide(command, cwd, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block")
			assert.match(decision.reason, /^BLOCKED: Cloudflare deployment guard:/);
	}
});

test("always blocks destructive Wrangler Worker deletion", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "exa-mcp-proxy-poc": ["default"] });
	for (const command of [
		"npx wrangler delete exa-mcp-proxy-poc",
		"npx wrangler delete exa-mcp-proxy-poc --force",
		"npx wrangler delete --force exa-mcp-proxy-poc",
		"pnpm exec wrangler delete exa-mcp-proxy-poc --force",
	]) {
		const decision = decide(command, cwd, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block")
			assert.match(decision.reason, /Worker deletion.*never authorized/);
	}
	assert.equal(decide("npx wrangler delete --help", cwd, policy)._tag, "unrelated");
});

test("allows genuine dry runs and unrelated read-only CLI commands", () => {
	const cwd = makeJsonWorkerProject();
	const emptyPolicy = makePolicy({});
	const commands = [
		"wrangler deploy --dry-run",
		"npx cf deploy --mode production --dry-run",
		"wrangler whoami",
		"wrangler types",
		"wrangler deploy --help",
		"cf --help",
		"cf auth login",
		"cf versions upload",
	];
	for (const command of commands) {
		assert.notEqual(decide(command, cwd, emptyPolicy)._tag, "block", command);
	}
	assert.equal(decide("wrangler deploy --dry-run=false", cwd, emptyPolicy)._tag, "block");
});

test("maps explicit cf deployment mode to the logical environment", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api-staging-target": ["staging"] });

	assert.equal(decide("cf deploy --mode staging", cwd, policy)._tag, "allow");
	assert.equal(decide("npx cf@0.6.0 --profile work deploy -m staging", cwd, policy)._tag, "allow");
	assert.equal(decide("cf deploy", cwd, policy)._tag, "block");
	assert.equal(decide("cf versions deploy", cwd, policy)._tag, "block");
});

test("resolves cf --prebuilt from Build Output instead of repository configuration", () => {
	const cwd = makeJsonWorkerProject();
	const output = join(cwd, ".cloudflare", "output", "v0", "workers", "default");
	mkdirSync(output, { recursive: true });
	writeFileSync(join(output, "config.json"), JSON.stringify({ name: "built-api" }));
	const policy = makePolicy({ "built-api": ["production"] });

	assert.equal(decide("cf deploy --prebuilt --mode production", cwd, policy)._tag, "allow");
	assert.equal(
		decide(
			"cf deploy --prebuilt --mode production",
			cwd,
			makePolicy({ "example-api": ["production"] }),
		)._tag,
		"block",
	);
});

test("blocks direct cf Worker traffic deployment without blocking read-only deployment queries", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({ "example-api": ["production"] });
	const creates = [
		"cf workers deployments create --worker example-api --strategy percentage",
		"npx cf@0.6.0 workers deployments create --worker example-api --strategy percentage",
		"pnpm exec cf workers deployments create --worker example-api --strategy percentage",
	];
	for (const command of creates) {
		const decision = decide(command, cwd, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block") {
			assert.match(
				decision.reason,
				/cf workers deployments create changes Worker traffic directly/,
			);
		}
	}

	for (const command of [
		"cf workers deployments list --worker example-api",
		"npx cf@0.6.0 workers deployments get deployment-id --worker example-api",
		"pnpm exec cf workers deployments list --worker example-api",
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
});

test("fails closed when cf project discovery cannot identify a Worker", () => {
	const cwd = mkdtempSync(join(tmpdir(), "cloudflare-deployment-guard-"));
	writeFileSync(join(cwd, "package.json"), JSON.stringify({ name: "vite-project" }));
	const decision = decide(
		"cf deploy --mode production",
		cwd,
		makePolicy({ "vite-project": ["production"] }),
	);
	assert.equal(decision._tag, "block");
	if (decision._tag === "block") assert.match(decision.reason, /project discovery/);
});

// Retro R-20261117-5: `cf migrate` replaced wrangler.jsonc with cloudflare.config.ts in design-site.
test("resolves cf deploy from a static cloudflare.config.ts Worker name", () => {
	const cwd = mkdtempSync(join(tmpdir(), "cloudflare-cf-config-"));
	try {
		writeFileSync(join(cwd, "package.json"), JSON.stringify({ devDependencies: { cf: "1.0.0-rc.1" } }));
		const config = join(cwd, "cloudflare.config.ts");
		writeFileSync(
			config,
			'import { defineConfig } from "cf/config";\n\nexport default defineConfig({\n\t// Design Engineering.\n\taccountId: "abc",\n\tworker: {\n\t\tname: "design-site",\n\t\tcompatibilityDate: "2026-09-11",\n\t},\n});\n',
		);
		const policy = makePolicy({ "design-site": ["production"] });
		assert.equal(decide("cf deploy dist --mode production", cwd, policy)._tag, "allow");
		assert.equal(decide("cf deploy dist --mode staging", cwd, policy)._tag, "block");
		assert.equal(decide("cf deploy dist", cwd, policy)._tag, "block");
		assert.equal(decide("cf deploy dist --mode production --worker other", cwd, policy)._tag, "block");

		for (const computed of [
			'export default defineConfig({ worker: { name: `design-${mode}`, compatibilityDate: "2026-09-11" } });',
			'export default defineConfig(({ mode }) => ({ worker: { name: "design-site" } }));',
			'export default defineConfig({ worker: { name: "design-site", ...overrides } });',
			'export default defineConfig({ worker: { name: "design-site", name: process.env.NAME } });',
			'export default defineConfig({ worker: { name: "design-" + suffix } });',
		]) {
			writeFileSync(config, computed);
			assert.equal(decide("cf deploy dist --mode production", cwd, policy)._tag, "block", computed);
		}
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("treats cf help, cf docs and text filters as text", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({});
	for (const command of [
		`cd ${cwd} && cf deploy --help 2>&1 | head -50`,
		"cd /tmp && cf help deploy 2>&1 | head -60",
		`cd /tmp && cf docs search "deploy static Astro site with cf CLI" 2>/dev/null | jq -r '.[] | "\\(.title) — \\(.url)"'; curl -sSL --max-time 30 https://developers.cloudflare.com/cf/projects/index.md | grep -n -i -B3 -A15 "assets-only\\|directory\\]" | head -80`,
		`cd ${cwd}; ls | head -20 | tr '\\n' ' '; echo; ls wrangler.* 2>/dev/null && grep -h -E '"name"|account_id|routes' wrangler.* | head; jq -r '(.dependencies//{})|keys|join(" ")' package.json 2>/dev/null | cut -c1-250; grep -i -E "access|deploy|url|https" README.md 2>/dev/null | head -6`,
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
	assert.equal(decide("cf deploy --mode production -- --help", cwd, policy)._tag, "block");
});

test("authorizes direct Alchemy deployments by canonical project and exact stage", () => {
	const workspace = makeAlchemyWorkspace();
	const policy = makeAlchemyPolicy([
		{
			project: join(workspace.designSystem, "alchemy.run.ts"),
			stages: ["prod"],
			stack: "DesignSystem",
		},
	]);

	assert.equal(
		decide("alchemy deploy --stage prod --profile work", workspace.designSystem, policy)._tag,
		"allow",
	);
	assert.equal(
		decide("pnpm exec alchemy deploy --stage prod", workspace.designSystem, policy)._tag,
		"allow",
	);
	assert.equal(
		decide("npx alchemy@2.0.0-beta.72 deploy --stage prod", workspace.designSystem, policy)._tag,
		"allow",
	);
	assert.equal(
		decide("cd apps/design-system && alchemy deploy --stage prod", workspace.root, policy)._tag,
		"allow",
	);
});

test("fails closed for unknown Alchemy projects, stages, and stage ambiguity", () => {
	const workspace = makeAlchemyWorkspace();
	const policy = makeAlchemyPolicy([
		{
			project: join(workspace.designSystem, "alchemy.run.ts"),
			stages: ["prod"],
		},
	]);
	const cases = [
		["alchemy deploy --stage prod", workspace.introKit, /unknown Alchemy project/],
		["alchemy deploy --stage staging", workspace.designSystem, /stage.*staging/],
		["alchemy deploy", workspace.designSystem, /requires explicit Alchemy --stage or STAGE/],
		[
			"STAGE=staging alchemy deploy --stage prod",
			workspace.designSystem,
			/conflicting Alchemy --stage and STAGE/,
		],
		[
			"alchemy deploy --stage prod --stage staging",
			workspace.designSystem,
			/conflicting Alchemy --stage/,
		],
	] as const;
	for (const [command, cwd, reason] of cases) {
		const decision = decide(command, cwd, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block") assert.match(decision.reason, reason);
	}
	assert.equal(decide("STAGE=prod alchemy deploy", workspace.designSystem, policy)._tag, "allow");
});

test("resolves static Vite task selectors to allowlisted typed Alchemy Stacks", () => {
	const workspace = makeAlchemyWorkspace();
	writeFileSync(
		join(workspace.designSystem, "vite.config.ts"),
		`import { defineConfig } from "vite-plus";
export default defineConfig({
  run: {
    tasks: {
      "deploy:prod": {
        cache: false,
        command: "alchemy deploy --stage prod --profile work",
      },
    },
  },
});
`,
	);
	mkdirSync(join(workspace.designSystem, "src"), { recursive: true });
	writeFileSync(
		join(workspace.designSystem, "alchemy.run.ts"),
		`import { DesignSystemStack } from "./src/design-system-stack.ts";
export default DesignSystemStack.make({}, Effect.void);
`,
	);
	writeFileSync(
		join(workspace.designSystem, "src", "design-system-stack.ts"),
		`import * as Alchemy from "alchemy";
import { DESIGN_SYSTEM_STACK_NAME } from "./design-system-identifiers.ts";
export class DesignSystemStack extends Alchemy.Stack<DesignSystemStack, {}>()(DESIGN_SYSTEM_STACK_NAME) {}
`,
	);
	writeFileSync(
		join(workspace.designSystem, "src", "design-system-identifiers.ts"),
		'export const DESIGN_SYSTEM_STACK_NAME = "DesignSystem";\n',
	);
	const policy = makeAlchemyPolicy([
		{
			project: join(workspace.designSystem, "alchemy.run.ts"),
			stages: ["prod"],
			stack: "DesignSystem",
		},
	]);

	assert.equal(
		decide("alchemy deploy --stage prod --profile work", workspace.designSystem, policy)._tag,
		"allow",
	);
	assert.equal(
		decide("vp run @example/design-system#deploy:prod", workspace.root, policy)._tag,
		"allow",
	);
});

test("resolves complete pnpm workspace deployment script chains", () => {
	const workspace = makeAlchemyWorkspace();
	const policy = makeAlchemyPolicy([
		{
			project: join(workspace.designSystem, "alchemy.run.ts"),
			stages: ["prod"],
			stack: "DesignSystem",
		},
		{ project: join(workspace.introKit, "alchemy.run.ts"), stages: ["prod"], stack: "IntroKit" },
	]);
	assert.equal(decide("pnpm deploy:design-system", workspace.root, policy)._tag, "allow");
	assert.equal(decide("pnpm deploy:intro-kit", workspace.root, policy)._tag, "allow");

	for (const command of [
		"pnpm --filter @example/missing run deploy",
		"pnpm --filter apps/missing run deploy",
	]) {
		const decision = decide(command, workspace.root, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block")
			assert.match(decision.reason, /script resolution.*workspace package/);
	}
});

test("resolves npm --workspace filters through package.json workspaces", () => {
	const root = mkdtempSync(join(tmpdir(), "cloudflare-npm-workspace-"));
	const tool = join(root, "extensions", "tool");
	const site = join(root, "extensions", "site");
	mkdirSync(tool, { recursive: true });
	mkdirSync(site, { recursive: true });
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({
			name: "npm-root",
			workspaces: ["extensions/*"],
			scripts: {
				check: "npm run check --workspace=tool && npm run check --workspace extensions/site",
				ship: "npm run deploy --workspace=site",
			},
		}),
	);
	writeFileSync(
		join(tool, "package.json"),
		JSON.stringify({ name: "tool", scripts: { check: "tsc --noEmit && node --test" } }),
	);
	writeFileSync(
		join(site, "package.json"),
		JSON.stringify({ name: "site", scripts: { check: "tsc", deploy: "wrangler deploy" } }),
	);
	const policy = makeAlchemyPolicy([]);
	try {
		assert.equal(decide("npm run check", root, policy)._tag, "unrelated");
		const ship = decide("npm run ship", root, policy);
		assert.equal(ship._tag, "block");
		if (ship._tag === "block") assert.match(ship.reason, /no Wrangler config found from .*extensions\/site/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

function makeNestedAlchemyWorkspace(): {
	readonly root: string;
	readonly siteApp: string;
	readonly policy: CloudflareDeploymentPolicy;
} {
	const root = mkdtempSync(join(tmpdir(), "cloudflare-nested-workspace-"));
	const siteApp = join(root, "apps", "online.example", "app");
	const sharedInfrastructure = join(root, "packages", "shared-infrastructure");
	mkdirSync(siteApp, { recursive: true });
	mkdirSync(sharedInfrastructure, { recursive: true });
	mkdirSync(join(root, "apps", "online.example", "notes"), { recursive: true });
	writeFileSync(
		join(root, "pnpm-workspace.yaml"),
		"packages:\n  - apps/*/*\n  - packages/*\n\ncatalog:\n  effect: 4.0.6\n",
	);
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({
			name: "nested-fixture",
			scripts: { "deploy:site": "vp run @example/online.example-app#deploy:production" },
		}),
	);
	writeFileSync(
		join(siteApp, "package.json"),
		JSON.stringify({ name: "@example/online.example-app" }),
	);
	writeFileSync(
		join(sharedInfrastructure, "package.json"),
		JSON.stringify({ name: "@example/shared-infrastructure" }),
	);
	writeFileSync(
		join(siteApp, "vite.config.ts"),
		`import { defineConfig } from "vite-plus";
export default defineConfig({
  run: {
    tasks: {
      "deploy:production": {
        cache: false,
        command: "alchemy deploy --stage production --yes",
      },
    },
  },
});
`,
	);
	writeFileSync(
		join(siteApp, "alchemy.run.ts"),
		'export default Alchemy.Stack("ExampleSiteApp", {}, Effect.void);\n',
	);
	return {
		root,
		siteApp,
		policy: makeAlchemyPolicy([
			{
				project: join(siteApp, "alchemy.run.ts"),
				stages: ["production"],
				stack: "ExampleSiteApp",
			},
		]),
	};
}

test("resolves workspace patterns with one wildcard per path segment", () => {
	const workspace = makeNestedAlchemyWorkspace();
	for (const command of [
		"vp run deploy:site",
		"vp run @example/online.example-app#deploy:production",
		"vp run --filter apps/online.example/app deploy:production",
	])
		assert.equal(decide(command, workspace.root, workspace.policy)._tag, "allow", command);

	const wrongStage = makeAlchemyPolicy([
		{
			project: join(workspace.siteApp, "alchemy.run.ts"),
			stages: ["staging"],
			stack: "ExampleSiteApp",
		},
	]);
	assert.equal(decide("vp run deploy:site", workspace.root, wrongStage)._tag, "block");

	for (const pattern of ["apps/**", "apps/online.*/app", "../apps/*", "/apps/*"]) {
		writeFileSync(join(workspace.root, "pnpm-workspace.yaml"), `packages:\n  - ${pattern}\n`);
		const decision = decide("vp run deploy:site", workspace.root, workspace.policy);
		assert.equal(decision._tag, "block", pattern);
		if (decision._tag === "block")
			assert.match(decision.reason, /workspace package pattern/, pattern);
	}
});

test("ignores output redirection when resolving package tasks", () => {
	const workspace = makeNestedAlchemyWorkspace();
	for (const command of [
		"vp run deploy:site > /tmp/deploy.log 2>&1",
		"vp run deploy:site 2>&1 > /tmp/deploy.log",
		"vp run deploy:site >> /tmp/deploy.log",
		"vp run deploy:site 2>/dev/null",
		"vp run > /tmp/deploy.log deploy:site",
	])
		assert.equal(decide(command, workspace.root, workspace.policy)._tag, "allow", command);

	const denyAll = makeAlchemyPolicy([]);
	for (const command of [
		"vp run deploy:site > /tmp/deploy.log 2>&1",
		"vp run > /tmp/deploy.log deploy:site",
	]) {
		const decision = decide(command, workspace.root, denyAll);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block") assert.match(decision.reason, /unknown Alchemy project/, command);
	}
});

test("exempts every canonical working directory in an allowlisted repository before script resolution", () => {
	const workspace = makeRepositoryExemptionWorkspace();
	const repositoryAlias = join(tmpdir(), `cloudflare-repository-alias-${Date.now()}`);
	symlinkSync(workspace.root, repositoryAlias);

	for (const [command, cwd] of [
		["pnpm test:e2e:deployed", workspace.root],
		["pnpm --filter @overseer/api test:e2e:deployed", workspace.root],
		["node scripts/run-e2e.ts deployed", workspace.api],
		["pnpm test:e2e:deployed", repositoryAlias],
		["node scripts/run-e2e.ts deployed", join(repositoryAlias, "apps", "api")],
	] as const) {
		assert.equal(decide(command, cwd, workspace.policy)._tag, "allow", `${cwd}: ${command}`);
	}
});

test("keeps deployment script resolution fail-closed outside allowlisted repositories", () => {
	const allowlisted = makeRepositoryExemptionWorkspace();
	const unlisted = makeRepositoryExemptionWorkspace();

	for (const [command, cwd] of [
		["pnpm test:e2e:deployed", unlisted.root],
		["pnpm --filter @overseer/api test:e2e:deployed", unlisted.root],
		["node scripts/run-e2e.ts deployed", unlisted.api],
		["pnpm deploy:malformed", unlisted.root],
		["pnpm deploy:unsupported", unlisted.root],
	] as const) {
		const decision = decide(command, cwd, allowlisted.policy);
		assert.equal(decision._tag, "block", `${cwd}: ${command}`);
		if (decision._tag === "block") assert.match(decision.reason, /script resolution/);
	}
});

test("bounds recursive scripts and blocks cycles, dynamic intent, and hidden shells", () => {
	const workspace = makeAlchemyWorkspace();
	writeFileSync(
		join(workspace.root, "package.json"),
		JSON.stringify({
			scripts: {
				"deploy:cycle": "pnpm a",
				a: "pnpm b",
				b: "pnpm a",
				"deploy:dynamic": "alchemy deploy --stage $STAGE",
				"deploy:hidden": "sh -c 'alchemy deploy --stage prod'",
				"deploy:ambiguous": "alchemy deploy --stage prod || echo failed",
				"deploy:malformed": 42,
			},
		}),
	);
	const policy = makeAlchemyPolicy([
		{ project: join(workspace.designSystem, "alchemy.run.ts"), stages: ["prod"] },
	]);
	for (const [command, reason] of [
		["pnpm deploy:cycle", /cycle/],
		["pnpm deploy:dynamic", /dynamic|unresolved shell variables/],
		["pnpm deploy:hidden", /shell -c/],
		["pnpm deploy:ambiguous", /pipelines or \|\|/],
		["pnpm deploy:malformed", /static non-empty string/],
		["pnpm --filter one --filter two run deploy", /conflicting workspace filters/],
	] as const) {
		const decision = decide(command, workspace.root, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block") assert.match(decision.reason, reason);
	}
});

test("allows Alchemy inspection but always blocks destroy", () => {
	const workspace = makeAlchemyWorkspace();
	const policy = makeAlchemyPolicy([
		{ project: join(workspace.designSystem, "alchemy.run.ts"), stages: ["prod"] },
	]);
	for (const command of [
		"alchemy plan",
		"alchemy plan --stage prod",
		"alchemy --help",
		"alchemy --version",
	]) {
		assert.notEqual(decide(command, workspace.designSystem, policy)._tag, "block", command);
	}
	for (const command of [
		"alchemy destroy --stage prod",
		"alchemy destroy --dry-run --stage prod",
		"pnpm exec alchemy destroy --stage prod",
	]) {
		const decision = decide(command, workspace.designSystem, policy);
		assert.equal(decision._tag, "block", command);
		if (decision._tag === "block")
			assert.match(decision.reason, /Alchemy destroy.*never authorized/);
	}
});

test("requires every deployment segment to be independently authorized", () => {
	const workspace = makeAlchemyWorkspace();
	const policy = makeAlchemyPolicy([
		{ project: join(workspace.designSystem, "alchemy.run.ts"), stages: ["prod"] },
	]);
	const decision = decide(
		"cd apps/design-system && alchemy deploy --stage prod; cd ../../apps/intro-kit && alchemy deploy --stage prod",
		workspace.root,
		policy,
	);
	assert.equal(decision._tag, "block");
	if (decision._tag === "block") assert.match(decision.reason, /unknown Alchemy project/);
});

test("canonicalizes Alchemy policy and command paths through symlinks", () => {
	const workspace = makeAlchemyWorkspace();
	const alias = join(workspace.root, "design-system-alias");
	symlinkSync(workspace.designSystem, alias);
	const parsed = parseCloudflareDeploymentPolicy({
		version: 2,
		workers: {},
		alchemy: [{ project: join(alias, "alchemy.run.ts"), stages: ["prod"], stack: "DesignSystem" }],
	});
	assert.equal(parsed._tag, "ok");
	if (parsed._tag === "ok") {
		assert.equal(parsed.value.version, 2);
		if (parsed.value.version === 2)
			assert.equal(
				parsed.value.alchemy[0]?.project,
				realpathSync(join(workspace.designSystem, "alchemy.run.ts")),
			);
		assert.equal(decide("alchemy deploy --stage prod", alias, parsed.value)._tag, "allow");
	}
});

test("rejects malformed policy shapes with actionable errors", () => {
	for (const input of [
		{},
		{ version: 2, workers: {} },
		{ version: 1, workers: { api: [] } },
		{ version: 1, workers: { api: [" default"] } },
	]) {
		const parsed = parseCloudflareDeploymentPolicy(input);
		assert.equal(parsed._tag, "err");
		if (parsed._tag === "err")
			assert.match(parsed.error.message, /cloudflare-deployment-allowlist\.json/);
	}
});

test("detects high-confidence bash mutations of the global policy", () => {
	const cwd = process.cwd();
	const policyPath = join(cwd, "agent/cloudflare-deployment-allowlist.json");
	for (const command of [
		`printf '{}' > ${policyPath}`,
		`rm -f ${policyPath}`,
		`sed -i '' s/foo/bar/ ${policyPath}`,
		`cp /tmp/policy.json ${policyPath}`,
		`dd if=/tmp/policy.json of=${policyPath}`,
		`sh -c 'printf {} > ${policyPath}'`,
		"cp /tmp/policy.json $HOME/.pi/agent/cloudflare-deployment-allowlist.json",
		`python -c 'open("${policyPath}", "w").write("{}")'`,
	])
		assert.equal(findsCloudflarePolicyMutation(command, cwd), true, command);

	assert.equal(findsCloudflarePolicyMutation(`cat ${policyPath}`, cwd), false);
	assert.equal(
		findsCloudflarePolicyMutation(`cp ${policyPath} /tmp/policy.backup.json`, cwd),
		false,
	);
});

// Regression cases replayed from real agent sessions (2026-10-28..11-01): ordinary dev commands
// that were blocked because a path or MR text contained "deploy", `cd ~/...` was not expanded,
// or `pnpm --filter x exec` was read as a package script.
test("leaves ordinary commands alone when paths or prose mention deploy", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({});
	for (const command of [
		"cd ../stratus-sentry-deploy-grouping && FILES=$(git diff --name-only) && pnpm exec oxfmt $FILES",
		"D=src/pages/flows/DeployToCloudflare && pnpm lint:oxlint $D/deploy/Errors.ts",
		"pnpm --filter @cloudflare/app-dash exec vitest run flows/DeployToCloudflare/x.test.ts",
		"T=${TMPDIR:-/tmp}\ncat > $T/brief.md <<'EOF'\nThe deploy flow throws; we never run wrangler deploy here.\nEOF\necho done",
		"cat <<'EOF' > /tmp/mr.md\nFixes the Deploy to Cloudflare flow.\nEOF",
		"git worktree add ../new-tree -b x origin/staging && cd ../new-tree && pnpm install",
		'glab mr create --source-branch wking/DESENG-2668 --title "DESENG-2668 | Translate the missing Git connection deploy error" --description "$(cat /tmp/gcm-mr.md)" --yes 2>&1 | tail -3',
		"git commit -m 'Fix deploy copy' && git push -u origin $BRANCH",
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
});

test("expands ~ in cd before resolving package scripts", () => {
	const project = mkdtempSync(join(homedir(), ".cloudflare-guard-test-"));
	try {
		writeFileSync(
			join(project, "package.json"),
			JSON.stringify({ scripts: { check: "tsc --noEmit", ship: "wrangler deploy" } }),
		);
		const relative = `~/${project.slice(homedir().length + 1)}`;
		const policy = makePolicy({});
		assert.equal(decide(`cd ${relative} && pnpm check`, tmpdir(), policy)._tag, "unrelated");
		assert.equal(decide(`cd ${relative} && pnpm install`, tmpdir(), policy)._tag, "unrelated");
		assert.equal(decide(`cd ${relative} && pnpm ship`, tmpdir(), policy)._tag, "block");
	} finally {
		rmSync(project, { recursive: true, force: true });
	}
});

test("still fails closed for deployments hidden by the same relaxations", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({});
	for (const command of [
		"cat <<'EOF' | bash\nwrangler deploy\nEOF",
		"bash <<'EOF'\nwrangler deploy\nEOF",
		"T=deploy; pnpm run $T",
		"pnpm --filter example exec wrangler deploy",
		"cd /nonexistent-dir && pnpm run deploy",
		"pnpm run predeploy extra-arg",
		"wrangler deploy",
		'bash -c "pnpm deploy $ENV"',
		'echo "pnpm deploy $ENV" | sh',
		'git log -1 && pnpm "deploy" $X',
	])
		assert.equal(decide(command, cwd, policy)._tag, "block", command);
});

// Retro 2026-11-03: `python3 - <<'EOF'` file edits were blocked because the script text mentioned
// deploys (crit main.tsx edit) or held an apostrophe ("unterminated shell quote", backlog update).
test("allows quoted stdin scripts that only edit files", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({});
	for (const command of [
		"cd /tmp && python3 - <<'EOF'\np='main.tsx'; s=open(p).read()\ns=s.replace('deploy()', 'ensureFramesAccess()')\nopen(p,'w').write(s)\nEOF",
		"cd /tmp && python3 - \"$F\" <<'EOF'\nnote = \"The commit hook's install touched it; the deploy flow is unchanged\"\nEOF\ngrep -c x /tmp/f",
		"python3 - <<'EOF'\nnotes = 'wrangler pages + release.mjs (real deploy)'\nEOF",
		"node --input-type=module - <<'EOF'\nimport { readFileSync } from 'node:fs';\nconsole.log(readFileSync('deploy.md', 'utf8'))\nEOF",
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
});

test("keeps stdin scripts that can run programs, and still blocks shell-visible deploys", () => {
	for (const command of [
		"python3 - <<'EOF'\nimport subprocess\nsubprocess.run(['pnpm', 'deploy'])\nEOF",
		"python3 - <<'EOF'\nimport os; os.system('pnpm deploy')\nEOF",
		"node - <<'EOF'\nrequire('child_process').execSync('pnpm deploy')\nEOF",
		"python3 - <<EOF\nprint('$(pnpm deploy)')\nEOF",
	])
		assert.equal(withoutTextHeredocBodies(command), command, command);
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({});
	for (const command of [
		"python3 script.py <<'EOF'\npnpm deploy\nEOF",
	])
		assert.equal(decide(command, cwd, policy)._tag, "block", command);
});

// Retro 2026-11-04: a Jira payload script was blocked because its prose said "pnpm exec", and
// `npx wrangler deploy --help` was blocked when its output was piped or redirected.
test("allows prose that names exec and piped CLI help", () => {
	const cwd = makeJsonWorkerProject();
	const policy = makePolicy({});
	for (const command of [
		"P=$(mktemp); python3 - \"$P\" <<'EOF'\nimport json,sys\ndesc = 'The install pnpm exec runs before deploy rewrites the lock'\njson.dump({'d': desc}, open(sys.argv[1], 'w'))\nEOF\ncloudflared access curl https://jira.example/rest/api/2/issue --data @\"$P\"",
		'npx wrangler deploy --help 2>&1 | grep -iE "domain|route" ; git status --short',
		'npx wrangler deploy --help > /tmp/wd-help.txt 2>&1; grep -i route /tmp/wd-help.txt',
	])
		assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
	for (const command of [
		"python3 - <<'EOF'\nexec(open('deploy.py').read())\nEOF",
		"node - <<'EOF'\neval(\"require('child_' + 'process')\")\nEOF",
	])
		assert.equal(withoutTextHeredocBodies(command), command, command);
	for (const command of [
		"npx wrangler deploy 2>&1 | tail -5",
		"npx wrangler deploy --help | cat; npx wrangler deploy | tail -1",
		"npm run deploy -- -h | cat",
	])
		assert.equal(decide(command, cwd, policy)._tag, "block", command);
});

// Retro 2026-11-02: `npm run [-s] test:cloudflare-deployment-allowlist` was blocked because
// "deployment" contains "deploy" and npm's `-s` flag was an unsupported runner option.
test("resolves silent package scripts whose names only mention deployments", () => {
	const cwd = mkdtempSync(join(tmpdir(), "cloudflare-guard-silent-"));
	try {
		writeFileSync(
			join(cwd, "package.json"),
			JSON.stringify({
				scripts: {
					"test:cloudflare-deployment-allowlist":
						"node --import tsx --test agent/extensions/tests/cloudflare-deployment-allowlist.test.ts",
					deploy: "wrangler deploy --name example-api",
					"ship-worker": "wrangler deploy --name example-api",
				},
			}),
		);
		writeFileSync(join(cwd, "wrangler.jsonc"), '{ "name": "example-api" }');
		const policy = makePolicy({});
		for (const command of [
			"npm run test:cloudflare-deployment-allowlist",
			"npm run -s test:cloudflare-deployment-allowlist",
			"npm run --silent test:cloudflare-deployment-allowlist",
			"pnpm -s test:cloudflare-deployment-allowlist",
			"npm run --if-present test:cloudflare-deployment-allowlist",
		])
			assert.equal(decide(command, cwd, policy)._tag, "unrelated", command);
		for (const command of [
			"npm run -s deploy",
			"npm run --silent ship-worker",
			"pnpm -s deploy",
			"npm run -s deploy:missing",
			"npm run -s deployed",
		])
			assert.equal(decide(command, cwd, policy)._tag, "block", command);
		const allowed = decide("npm run -s deploy", cwd, makePolicy({ "example-api": ["default"] }));
		assert.equal(allowed._tag, "allow", JSON.stringify(allowed));
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
