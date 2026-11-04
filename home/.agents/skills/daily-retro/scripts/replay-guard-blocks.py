#!/usr/bin/env python3
"""Replay a day's Cloudflare deployment-guard blocks against the current guard.

Finds bash commands that the deployment guard blocked in the window, dedupes
them, and evaluates each with the current
~/.pi/agent/extensions/cloudflare-deployment-allowlist.ts (deny-all policy).
Prints one line per command: current decision, local time, cwd, and the start
of the command. "block" means the current guard still blocks it; read the
full command (--full) to judge whether that is a false positive.

Usage:
  replay-guard-blocks.py                 # today (local time)
  replay-guard-blocks.py --date 2026-11-04
  replay-guard-blocks.py --full          # print full commands too
"""
from __future__ import annotations

import argparse
import datetime as dt
import glob
import json
import os
import subprocess
import tempfile

HOME = os.path.expanduser("~")
SESSIONS = os.path.join(HOME, ".pi/agent/sessions")
PI_DIR = os.path.join(HOME, ".dotfiles/home/.pi")
MARKER = "BLOCKED: Cloudflare deployment guard"

# tsx only resolves the extension's imports from inside the .pi package, so the
# runner is written to a temp file next to the tests and removed afterwards.
RUNNER = """
import { readFileSync } from "node:fs";
import { evaluateCloudflareDeploymentCommand, parseCloudflareDeploymentPolicy } from "../cloudflare-deployment-allowlist.ts";
const policy = parseCloudflareDeploymentPolicy({ version: 1, workers: {} });
if (policy._tag !== "ok") throw new Error("deny-all policy did not parse");
for (const b of JSON.parse(readFileSync(process.env.REPLAY_INPUT!, "utf8"))) {
  const d = evaluateCloudflareDeploymentCommand(b.cmd, { cwd: b.cwd, policy: policy.value });
  console.log(JSON.stringify({ decision: d._tag, reason: (d as { reason?: string }).reason ?? "" }));
}
"""


def blocked_commands(day: dt.date) -> list[dict]:
    out, seen = [], set()
    for f in glob.glob(os.path.join(SESSIONS, "*/*.jsonl")):
        calls, cwd = {}, None
        for line in open(f):
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if e.get("type") == "session":
                cwd = e.get("cwd")
            ts = e.get("timestamp")
            if not ts:
                continue
            t = dt.datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone()
            m = e.get("message", {})
            if m.get("role") == "assistant":
                for c in m.get("content", []):
                    if c.get("type") == "toolCall":
                        calls[c["id"]] = c.get("arguments", {})
            elif m.get("role") == "toolResult" and t.date() == day:
                text = "".join(x.get("text", "") for x in m.get("content", []) if x.get("type") == "text")
                cmd = calls.get(m.get("toolCallId"), {}).get("command", "")
                if text.startswith(MARKER) and cmd and cmd not in seen:
                    seen.add(cmd)
                    out.append({"time": f"{t:%H:%M}", "cwd": cwd or HOME, "cmd": cmd, "was": text[len(MARKER) + 2:][:80]})
    return sorted(out, key=lambda b: b["time"])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", type=dt.date.fromisoformat, default=dt.date.today())
    ap.add_argument("--full", action="store_true")
    args = ap.parse_args()
    blocks = blocked_commands(args.date)
    if not blocks:
        print(f"no deployment-guard blocks on {args.date}")
        return
    tests = os.path.join(PI_DIR, "agent/extensions/tests")
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as inp, \
            tempfile.NamedTemporaryFile("w", suffix=".replay.ts", dir=tests, delete=False) as runner:
        json.dump(blocks, inp)
        runner.write(RUNNER)
    try:
        res = subprocess.run(["node", "--import", "tsx", runner.name], cwd=PI_DIR, capture_output=True, text=True,
                             env={**os.environ, "REPLAY_INPUT": inp.name}, timeout=120)
    finally:
        os.unlink(runner.name)
        os.unlink(inp.name)
    if res.returncode != 0:
        raise SystemExit(res.stderr[-2000:])
    decisions = [json.loads(l) for l in res.stdout.splitlines() if l.startswith("{")]
    print(f"{len(blocks)} unique blocked commands on {args.date}; "
          f"{sum(d['decision'] == 'block' for d in decisions)} still block\n")
    for b, d in zip(blocks, decisions):
        short = b["cmd"][:140].replace("\n", "⏎")
        print(f"- {d['decision']:9} [{b['time']}] {os.path.basename(b['cwd'])}: {short}")
        print(f"  was: {b['was']}")
        if args.full:
            print("  ```\n" + b["cmd"] + "\n  ```")


if __name__ == "__main__":
    main()
