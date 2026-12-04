#!/usr/bin/env python3
"""Build a daily-retro digest from pi session logs.

Reads ~/.pi/agent/sessions/**/*.jsonl, keeps entries whose timestamp falls in
the requested local-time window, dedupes entries shared by forked/resumed
sessions (same entry id), and prints a Markdown digest of prompts, tool
errors, friction signals, and skill usage. With --record it also appends one
metrics line per day to $RETRO_HOME/metrics.jsonl.

Usage:
  digest.py                     # today (local time)
  digest.py --date 2026-10-30   # one local day
  digest.py --all               # whole history (baseline)
  digest.py --record            # also append metrics.jsonl
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import glob
import json
import os
import re
import sys

HOME = os.path.expanduser("~")
SESSIONS = os.path.join(HOME, ".pi/agent/sessions")
SKILL_DIRS = [os.path.join(HOME, ".agents/skills"), os.path.join(HOME, ".pi/agent/skills")]
RETRO_HOME = os.environ.get("RETRO_HOME", os.path.join(HOME, ".pi/agent/retro"))

# User prompts that push back on the agent. Heuristic: the retro agent reads
# each hit in context and discards false positives.
CORRECTION = re.compile(
    # Bare "stop …" is usually an order ("stop the dev servers"), so it needs a comma or "it".
    r"^(no([,.!]|\s+(no|that|this|it|not|don\'t|you|we|i)\b)|nope|wait([,.!?]| no| what)|actually\b|stop([,.!]| it\b)|hmm+|that('s| is) (wrong|not)|this (should|is wrong)|"
    r"try again|still (broken|failing|not)|why (did|are|is) you|why new\b)|"
    r"\b(doesn't exist|didn't work|not what i|i said|i meant|you missed|you forgot|you should(n't| not)? have|"
    r"we (don't|do not) use|still (see|seeing) no|am i crazy|what is that tab doing|"
    r"can (we|they|you) (not |just )|(doesn't|does not) feel like|not human readable|should just be using|should be using|"
    r"(isn\'t|is not|wasn\'t) (a good|the right|right|correct|what i)|should(n\'t| not) \w+ until|"
    r"(is|are) (still )?broken|(doesn't|does not|don't|isn't|is not|aren't) (change|work|show|load)(s|ing)?\b|\bnot (chang|work|show|load)(s|ing)\b|please ignore|^undo\b|"
    # 2026-11-16 misses: "That is still wrong", "There should be no gaps", "You are closing the page too fast",
    # "I don't have time to log in", "The rendering perf on this is like terrible".
    r"still wrong|there should be no\b|you('re| are) \w+ing\b.{0,30}\btoo (fast|slow|soon|early|much)|i don'?t hav\s?e\s?time|\bterrible\b|"
    r"(can|could) (we|you) stop (putting|doing|making|adding|writing)|"
    r"not (to|on|into|against|off|from) (master|main|staging)|(split|put|change|move|turn|switch) (them|it|this|that|these) back|if i ask (for|you)|"
    # 2026-11-17 misses: "I am specifically talking about …", "Okay nevermind I need a deeper answer",
    # "I can't seem to open that".
    r"i('m| am) (specifically|actually|only) (talking|asking) about|\bnever ?mind\b|i can'?t (seem to )?(open|see|find|load|get to)\b|"
    r"how sure are you|do you have proof|did you (actually|find a real)|is it working|"
    # 2026-11-18 misses: "This still isn't working. why? Fix it", "Why wont this work?",
    # "I am going to lose it", "Wait the whole point of middle truncate is …".
    r"still \S{0,8} ?working|why won'?t (this|it)|going to lose it|the whole point|"
    # 2026-11-23 misses: "I want cancel not close", "Don't manually change stratus nav run the command",
    # "I don't think we use a secondary 3 dots button anywhere".
    r"i want [\w ]{1,30}\bnot\b|don'?t (do it |change it |edit it )?manually|i don'?t think (we|you|that|this|it)\b|"
    # 2026-11-24 misses: "...they still aren't", "Give me the link is what I mean".
    r"still (aren'?t|isn'?t|doesn'?t|haven'?t|hasn'?t)|is what i mean|"
    # 2026-12-02 misses: "Can you get a better screenshot before and after?", "needs more screenshots".
    r"(better|more) screens?j?ots?|"
    # 2026-12-04 misses: "Recheck those MRs most of them are already merged",
    # "mix of older versions and states", "The spacing isn't exatly the same".
    r"recheck (those|these|the) (mrs|prs)|mix of older versions|(isn'?t|aren'?t) exa?ctly the same)\b",
    re.I,
)
# A fresh-topic prompt is still a correction when it points back at earlier work.
STILL_OR_AGAIN = re.compile(r"\b(still|again|you|your|yesterday)\b", re.I)
# Review-bot output (gsa_claude "OpenCode Code Review" notes) pasted into a prompt by the user.
PASTED_REVIEW = re.compile(r"\[(WARNING|CRITICAL|SUGGESTION)\]\s*⚠|OpenCode Code Review")
# "instead of" is a correction when it addresses the agent ("can you use X instead of Y");
# in a design steer ("make the ticks grey instead of …") it is routine.
INSTEAD_OF = re.compile(r"\byou\b.*\binstead of\b", re.I)
# Machine-generated user turns (compaction resumes, tangent briefs, steers).
SYNTHETIC = re.compile(
    r"^(Compaction has just completed|<file name=|Read /tmp/|Read ~/|Read the attached|"
    r"New task from the user:|Context from the parent session|"  # parent-agent steers sent via rex
    r"New change from the user|User decision[: ]|Unblock notes from the parent|"  # orchestrator steers
    r"User: |User says |Also from the user:|Two tasks from the user|New (section|follow-up) from the user|"
    r"New follow-up:|Next( task)?:|Sync (with|from) |FYI \(no reply needed\):|Heads-up, |"
    r"From the user[ ,:(]|Correction from the user:|Parent check-in on|Parent orchestrator:|From hq:|"  # relays
    r"(Update|Heads-up|FYI|Decision|Additional requirements) from |New task: read /|Wait for my next message|"  # parent-tab steers
    r"Parent( update| follow-up)?:|Parent, queued|Parent (rule|here)\b|New task from the parent|Queued for after|Task \(|"
    r"(Follow-up|New request) from the user|When your current step is done, read|The user decided\b|Phase [A-Z]: |"
    r"Your last request failed because|The user submitted the decision page|"  # fallback resumes, decision-page inbox
    r"This session has been converted into an orchestrator|"  # /orchestrator conversion
    r"(New )?[Ss]tanding rule from |Worker \S+ stopped|"  # relayed rules, worker wake-ups
    r"[^\n]{0,80}\bRead /tmp/\S+ and (do|follow))",
    re.I,
)
STOP = set("a an the to and or of for in on it is this that be we can you i me my our with as at do make "
           "please let's lets let us up so if any all from by are was have has just now okay ok go ahead".split())


def parse_ts(s: str) -> dt.datetime:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone()


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    return " ".join(c.get("text", "") for c in content or [] if c.get("type") == "text")


def norm_words(t: str) -> frozenset:
    return frozenset(w for w in re.findall(r"[a-z0-9]+", t.lower()) if w not in STOP and not w.isdigit())


def norm_error(t: str) -> str:
    t = re.sub(r"/Users/[^\s'\"]+", "<path>", t)
    t = re.sub(r"\b[0-9a-f]{7,}\b", "<sha>", t)
    t = re.sub(r"\d+", "N", t)
    return " ".join(t.split())[:160]


def installed_skills() -> list[str]:
    names = set()
    for d in SKILL_DIRS:
        for p in glob.glob(os.path.join(d, "*/SKILL.md")):
            names.add(os.path.basename(os.path.dirname(p)))
    return sorted(names)


def window(args) -> tuple[dt.datetime, dt.datetime, str]:
    tz = dt.datetime.now().astimezone().tzinfo
    if args.all:
        return dt.datetime.min.replace(tzinfo=tz), dt.datetime.max.replace(tzinfo=tz), "all-time"
    day = dt.date.fromisoformat(args.date) if args.date else dt.date.today()
    start = dt.datetime.combine(day, dt.time.min, tz)
    days = args.days or 1
    return start, start + dt.timedelta(days=days), day.isoformat() + (f"+{days}d" if days > 1 else "")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date")
    ap.add_argument("--days", type=int)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--record", action="store_true")
    ap.add_argument("--exclude", default=os.environ.get("PI_SESSION_ID", ""), help="session id to skip (default: current)")
    ap.add_argument("--max-prompt", type=int, default=700)
    args = ap.parse_args()
    start, end, label = window(args)

    seen: set[str] = set()
    sessions = []
    for f in sorted(glob.glob(os.path.join(SESSIONS, "*/*.jsonl")), key=os.path.basename):
        if args.exclude and args.exclude in f:
            continue
        try:
            ents = [json.loads(l) for l in open(f) if l.strip()]
        except Exception as e:  # corrupt log: report, keep going
            print(f"<!-- skipped {f}: {e} -->", file=sys.stderr)
            continue
        if any(e.get("type") == "session_info" and str(e.get("name", "")).startswith("retro-") for e in ents):
            continue  # the retro's own sessions (see retro.fish) are not work to review
        head = ents[0] if ents else {}
        s = {
            "file": f, "cwd": head.get("cwd", "?"), "name": None, "prompts": [], "errors": [],
            "tools": collections.Counter(), "skills": collections.Counter(), "compactions": 0,
            "first": None, "last": None, "last_asst": None, "fresh": set(), "after_model_error": set(), "blocked": [], "slow": [], "race_reads": 0, "model_errors": [],
        }
        calls = {}
        for e in ents:
            if e.get("type") == "session_info" and e.get("name"):
                s["name"] = e["name"]
            eid, ts = e.get("id"), e.get("timestamp")
            if not eid or not ts:
                continue
            if eid in seen:
                # shared with a parent session; still index tool calls so results resolve
                if e.get("type") == "message" and e["message"].get("role") == "assistant":
                    for c in e["message"].get("content", []):
                        if c.get("type") == "toolCall":
                            calls[c["id"]] = c
                continue
            t = parse_ts(ts)
            if e.get("type") == "message" and e["message"].get("role") == "assistant":
                s["last_asst"] = t
            if not (start <= t < end):
                continue
            seen.add(eid)
            s["first"] = s["first"] or t
            s["last"] = t
            if e["type"] == "compaction":
                s["compactions"] += 1
            if e["type"] != "message":
                continue
            m = e["message"]
            role = m.get("role")
            # Pi retries transient provider errors itself: an assistant message right after
            # the error means the turn went on, so no nudge was needed.
            if s["model_errors"] and s["model_errors"][-1][2] is None and role in ("user", "assistant"):
                s["model_errors"][-1][2] = role == "assistant" and m.get("stopReason") != "error"
            if role == "user":
                s["prompts"].append((t, text_of(m.get("content")).strip()))
                if s["model_errors"] and s["model_errors"][-1][2] is False:
                    s["after_model_error"].add(t)
                # First prompt after 2+ h with no reply opens a new topic, so "X is not working"
                # reports a problem rather than correcting the agent (2026-11-19 webcam ask).
                if not s["last_asst"] or (t - s["last_asst"]).total_seconds() > 7200:
                    s["fresh"].add(t)
            elif role == "assistant":
                if m.get("stopReason") == "error":  # provider error (401, connection): the turn ended with no output
                    s["model_errors"].append([t, str(m.get("errorMessage") or "?")[:120], None])
                batch = {c.get("name") for c in m.get("content", []) if c.get("type") == "toolCall"}
                for c in m.get("content", []):
                    if c.get("type") != "toolCall":
                        continue
                    calls[c["id"]] = dict(c, batch=batch)
                    s["tools"][c["name"]] += 1
                    a = c.get("arguments", {})
                    p = a.get("path", "") if c["name"] == "read" else ""
                    blob = p or a.get("command", "")
                    for sk in re.findall(r"skills/([a-z0-9-]+)/SKILL\.md", blob):
                        s["skills"][sk] += 1
            elif role == "toolResult":
                out = text_of(m.get("content"))
                c = calls.get(m.get("toolCallId"), {})
                arg = json.dumps(c.get("arguments", {}))[:200]
                if "BLOCKED:" in out[:300]:
                    s["blocked"].append(out[:200].replace("\n", " "))
                if m.get("isError"):
                    s["errors"].append((m.get("toolName"), arg, out[:300].replace("\n", " ")))
                    # read of a file that a bash call in the same parallel batch was still writing
                    if m.get("toolName") == "read" and "ENOENT" in out and "bash" in c.get("batch", ()):
                        s["race_reads"] += 1
        for _, p in s["prompts"]:
            for sk in re.findall(r"/skill:([a-z0-9-]+)", p):
                s["skills"][sk] += 1
        if s["first"]:
            sessions.append(s)

    out = []
    w = out.append
    prompts = [(s, t, p) for s in sessions for t, p in s["prompts"]]
    # One text sent to many tabs at once (a `rex send` loop) is a broadcast, not a human ask.
    # 2026-11-18: one rule sent to 107 tabs counted as 117 human prompts.
    fan = collections.defaultdict(set)
    for s, t, p in prompts:
        fan[p[:120]].add(id(s))
    broadcast = {k for k, v in fan.items() if len(v) >= 5}
    is_synth = lambda p: bool(SYNTHETIC.match(p)) or p[:120] in broadcast
    human = [(s, t, p) for s, t, p in prompts if not is_synth(p)]
    retry_nudge = re.compile(r"^(try again|continue|retry)[.!?]?$", re.I)
    corrections = [(s, t, p) for s, t, p in human
                   if (CORRECTION.search(p[:200]) or (len(p) < 200 and INSTEAD_OF.search(p)))
                   and not (t in s["fresh"] and not STILL_OR_AGAIN.search(p[:200]))
                   and not (t in s["after_model_error"] and retry_nudge.match(p.strip()))]
    errs = [(s, *e) for s in sessions for e in s["errors"]]
    tools = sum((s["tools"] for s in sessions), collections.Counter())
    skills = sum((s["skills"] for s in sessions), collections.Counter())
    metrics = {
        "date": label, "sessions": len(sessions), "human_prompts": len(human),
        "synthetic_prompts": len(prompts) - len(human), "corrections": len(corrections),
        "broadcast_prompts": sum(1 for _, _, p in prompts if p[:120] in broadcast and not p.startswith("Compaction")),
        "tool_calls": sum(tools.values()), "tool_errors": len(errs),
        "error_rate": round(len(errs) / max(1, sum(tools.values())), 4),
        "blocked": sum(len(s["blocked"]) for s in sessions),
        "read_enoent_same_batch": sum(s["race_reads"] for s in sessions),
        "model_errors": sum(len(s["model_errors"]) for s in sessions),
        "model_errors_unrecovered": sum(1 for s in sessions for *_, ok in s["model_errors"] if not ok),
        "compactions": sum(s["compactions"] for s in sessions),
        "skills_loaded": dict(skills),
    }

    w(f"# Daily retro digest: {label}\n")
    w("## Metrics\n```json\n" + json.dumps(metrics, indent=1) + "\n```\n")

    # Proposals on an unanswered page carry over silently and pile up (11-18 and 11-19 did).
    rdir = os.path.join(RETRO_HOME, "reports")
    pages = sorted(f for f in (os.listdir(rdir) if os.path.isdir(rdir) else [])
                   if re.fullmatch(r"\d{4}-\d\d-\d\d\.json", f) and f[:10] < label[:10])
    # A page also counts as answered once none of its backlog ids is still proposed
    # (the 11-18 and 11-20 pages were decided in chat on 11-21, with no answers file).
    try:
        backlog = open(os.path.join(RETRO_HOME, "backlog.md")).read()
    except OSError:
        backlog = ""
    status = dict(re.findall(r"^## (R-\d{8}-\d+):.*\n- status: (\w+)", backlog, re.M))

    def still_open(page):
        ids = re.findall(r'"id":\s*"(R-\d{8}-\d+)"', open(os.path.join(rdir, page)).read())
        return not ids or any(status.get(i, "proposed") == "proposed" for i in ids)

    unanswered = [f[:10] for f in pages[-7:]
                  if not os.path.exists(os.path.join(rdir, f[:10] + "-answers.json")) and still_open(f)]
    if unanswered:
        w("## Unanswered retro pages (carry their proposals; ask once in the reply)\n")
        w("- " + ", ".join(unanswered) + "\n")

    w("## Friction signals\n")
    w("### Correction-like prompts (verify each; heuristic)\n")
    for s, t, p in corrections:
        w(f"- [{t:%H:%M}] ({s['name'] or os.path.basename(s['cwd'])}) {p[:300]!r}")
    w("\n### Model errors (provider errors; untagged ones ended the turn, so someone had to nudge)\n")
    for s in sessions:
        for t, msg, ok in s["model_errors"]:
            tag = " (auto-retried)" if ok else ""
            w(f"- [{t:%H:%M}] ({s['name'] or os.path.basename(s['cwd'])}) {msg}{tag}")
    w("\n### Tool error clusters\n")
    clusters = collections.defaultdict(list)
    for s, tool, arg, msg in errs:
        clusters[(tool, norm_error(msg))].append((s, arg))
    ranked = sorted(clusters.items(), key=lambda kv: -len(kv[1]))
    singles = [kv for kv in ranked if len(kv[1]) == 1]
    for (tool, msg), hits in [kv for kv in ranked if len(kv[1]) > 1] + singles[:12]:
        w(f"- **{len(hits)}x {tool}**: `{msg}`\n  - e.g. `{hits[0][1][:160]}`")
    if len(singles) > 12:
        w(f"- …{len(singles) - 12} more one-off errors (mostly non-zero exits from grep/ls probes)")
    blocked = collections.Counter(norm_error(b) for s in sessions for b in s["blocked"])
    if blocked:
        w("\n### Guard blocks (extensions returning BLOCKED)\n")
        for b, n in blocked.most_common():
            w(f"- {n}x `{b}`")

    pasted = [(s, t, p) for s, t, p in human if PASTED_REVIEW.search(p)]
    if pasted:
        w("\n### Pasted MR review-bot warnings (the agent should have read these itself)\n")
        for s, t, p in pasted:
            w(f"- [{t:%H:%M}] ({s['name'] or os.path.basename(s['cwd'])}) {p[:200]!r}")

    w("\n### Repeated asks across sessions (candidate skills / prompt templates)\n")
    groups: list[list] = []
    for s, t, p in human:
        # Pasted screenshot paths are attachments, not asks.
        ws = norm_words(re.sub(r"\S*(?:\\ \S*)*\.(?:png|jpe?g|gif|webp)\b", "", p[:300], flags=re.I))
        if len(ws) < 2:
            continue
        for g in groups:
            gw = g[0][3]
            if len(ws & gw) / len(ws | gw) >= 0.5:
                g.append((s, t, p, ws))
                break
        else:
            groups.append([(s, t, p, ws)])
    for g in sorted(groups, key=len, reverse=True):
        if len({id(x[0]) for x in g}) < 2:
            continue
        w(f"- {len(g)}x across {len({id(x[0]) for x in g})} sessions: " + " | ".join(repr(x[2][:90]) for x in g[:4]))

    w("\n## Skill usage\n")
    inst = installed_skills()
    w("| skill | loads |\n|---|---|")
    for sk in inst:
        w(f"| {sk} | {skills.get(sk, 0)} |")
    w("\nTool calls: " + ", ".join(f"{k}={v}" for k, v in tools.most_common()))

    w("\n## Sessions\n")
    # Tabs that only received synthetic or broadcast prompts and barely acted: one line, not a section each.
    quiet = [s for s in sessions if s["prompts"] and all(is_synth(p) for _, p in s["prompts"])
             and not any(SYNTHETIC.match(p) and not p.startswith("Compaction") and p[:120] not in broadcast for _, p in s["prompts"])
             and sum(s["tools"].values()) <= 3 and not s["errors"] and not s["model_errors"]]
    if quiet:
        w(f"{len(quiet)} sessions only received broadcasts and made ≤3 tool calls (not listed): "
          + ", ".join(s["name"] or os.path.basename(s["cwd"]) for s in quiet[:40]) + ("…" if len(quiet) > 40 else "") + "\n")
    for s in sessions:
        if s in quiet:
            continue
        dur = (s["last"] - s["first"]).total_seconds() / 60
        title = s["name"] or "(unnamed)"
        born = re.match(r"(\d{4}-\d{2}-\d{2})T", os.path.basename(s["file"]))
        resumed = f" (resumed from {born.group(1)[5:]}: skills/extensions may be stale)" if born and born.group(1) < f"{s['first']:%Y-%m-%d}" else ""
        w(f"### {s['first']:%m-%d %H:%M} {title}{resumed} — `{s['cwd'].replace(HOME, '~')}`")
        w(f"{dur:.0f} min, {sum(s['tools'].values())} tool calls, {len(s['errors'])} errors, "
          f"{s['compactions']} compactions, skills: {dict(s['skills']) or '-'}  \n`{s['file'].replace(HOME, '~')}`\n")
        for t, p in s["prompts"]:
            p1 = " ⏎ ".join(p.split("\n"))
            lim = 240 if is_synth(p) else args.max_prompt
            w(f"- [{t:%H:%M}] {p1[:lim]}{'…' if len(p1) > lim else ''}")
        w("")

    print("\n".join(out))
    if args.record and not args.all:
        os.makedirs(RETRO_HOME, exist_ok=True)
        path = os.path.join(RETRO_HOME, "metrics.jsonl")
        lines = [l for l in open(path)] if os.path.exists(path) else []
        lines = [l for l in lines if json.loads(l).get("date") != label]  # rerun replaces the day
        lines.append(json.dumps(metrics) + "\n")
        open(path, "w").writelines(sorted(lines, key=lambda l: json.loads(l)["date"]))


if __name__ == "__main__":
    main()
