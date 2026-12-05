/**
 * cf-portal MCP server (work profile)
 *
 * Registers Cloudflare's internal MCP portal here instead of in mcp.json, so
 * the core profile has no server it cannot reach. OAuth tokens are keyed by
 * server name and URL in ~/.pi/agent/mcp-auth.json, so they carry over.
 *
 * Shell `pi mcp login` does not load extensions; sign in from a session with
 * `/mcp login cf-portal`.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function cfPortalMcp(pi: ExtensionAPI): void {
	pi.registerMcpServer("cf-portal", {
		url: "https://portal.mcp.cfdata.org/mcp",
		description: "Cloudflare internal MCP portal: Jira, Confluence, GitLab, Sentry, Prometheus, PagerDuty, and more",
	});
}
