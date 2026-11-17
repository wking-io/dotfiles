"""Grep one local day of pi sessions, deduped like digest.py.

Usage: grep.py cmd|user|result|asst <regex> [YYYY-MM-DD]
  cmd: tool-call arguments; user: prompts; result: tool output; asst: replies.
Use it for watch signals (e.g. `grep.py cmd "stratus-prod --stop"`).
"""
import glob, json, os, re, sys, datetime as dt
mode, pat = sys.argv[1], re.compile(sys.argv[2], re.I)
day = sys.argv[3] if len(sys.argv) > 3 else dt.date.today().isoformat()
start = dt.datetime.fromisoformat(day).astimezone()
end = start + dt.timedelta(days=1)
seen = set()
skip = os.environ.get("PI_SESSION_ID", "")
for f in sorted(glob.glob(os.path.expanduser("~/.pi/agent/sessions/*/*.jsonl"))):
    if skip and skip in f:
        continue  # the retro's own session
    if os.path.getmtime(f) < start.timestamp():
        continue
    name = os.path.basename(f)[:40]
    for l in open(f):
        try:
            e = json.loads(l)
        except Exception:
            continue
        if e.get("type") == "session_info" and e.get("name"):
            name = e["name"]
        if e.get("type") != "message" or e.get("id") in seen:
            continue
        seen.add(e.get("id"))
        t = dt.datetime.fromisoformat(e["timestamp"].replace("Z", "+00:00")).astimezone()
        if not (start <= t < end):
            continue
        m = e["message"]
        r = m.get("role")
        def txt(c):
            return c if isinstance(c, str) else " ".join(x.get("text", "") for x in c if isinstance(x, dict))
        hits = []
        if mode == "cmd" and r == "assistant":
            for c in m.get("content", []):
                if c.get("type") == "toolCall":
                    s = json.dumps(c.get("arguments", {}))
                    if pat.search(s):
                        hits.append(s)
        elif mode == "user" and r == "user":
            s = txt(m.get("content"))
            if pat.search(s):
                hits.append(s)
        elif mode == "result" and r == "toolResult":
            s = txt(m.get("content"))
            if pat.search(s):
                hits.append(s)
        elif mode == "asst" and r == "assistant":
            s = txt(m.get("content"))
            if pat.search(s):
                hits.append(s)
        for h in hits:
            mm = pat.search(h)
            a = max(0, mm.start() - 120)
            print(f"[{t:%H:%M}] {name} {os.path.basename(f)[-46:-6]}: …{h[a:a+320]!r}")
