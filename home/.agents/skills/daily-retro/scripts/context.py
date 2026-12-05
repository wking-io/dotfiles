#!/usr/bin/env python3
"""Print the messages around a user prompt in a pi session, for retro step 4.

Usage: context.py <session-file-substring> <prompt-substring> [before=4] [after=3]
Tool calls show as `TOOL <name> <args>`; tool results are cut to 250 chars.
"""
import json,sys,glob,os
from datetime import datetime
# usage: ctx.py <file-substring> <prompt-substring> [n_before]
f=[p for p in glob.glob(os.path.expanduser('~/.pi/agent/sessions/*/*.jsonl')) if sys.argv[1] in p][0]
ents=[json.loads(l) for l in open(f) if l.strip()]
msgs=[e for e in ents if e.get('type')=='message']
def txt(m):
    c=m.get('content')
    if isinstance(c,str): return c
    out=[]
    for x in c or []:
        if x.get('type')=='text': out.append(x['text'])
        elif x.get('type')=='toolCall': out.append('TOOL '+x['name']+' '+json.dumps(x.get('arguments'))[:300])
    return ' '.join(out)
idx=[i for i,e in enumerate(msgs) if e['message']['role']=='user' and sys.argv[2] in txt(e['message'])]
nb=int(sys.argv[3]) if len(sys.argv)>3 else 4
na=int(sys.argv[4]) if len(sys.argv)>4 else 3
for i in idx[:1]:
    for e in msgs[max(0,i-nb):i+na+1]:
        m=e['message']; r=m['role']
        t=txt(m)
        if r=='toolResult': t=t[:250]
        else: t=t[:900]
        local=datetime.fromisoformat(e['timestamp'].replace('Z','+00:00')).astimezone().strftime('%H:%M:%S')
        print(f"--- {local} {r}: {t}")
