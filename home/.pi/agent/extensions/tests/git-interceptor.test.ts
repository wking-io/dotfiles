import assert from "node:assert/strict";
import test from "node:test";

import { findsGlabMultipartUpload } from "../git-interceptor.ts";

test("blocks glab api multipart uploads (retro 2026-11-04 card-shared-traffic-security)", () => {
	const commands = [
		`cd /tmp/sts-shots/states && for f in *-after-*.png; do u=$(glab api -X POST projects/5762/uploads -F "file=@$f" 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)['url'])"); echo "$f $u"; done`,
		`glab api projects/5762/uploads --field file=@shot.png`,
		`glab api --method POST "projects/5762/uploads" -F 'file=@a.png'`,
	];
	for (const command of commands) assert.equal(findsGlabMultipartUpload(command), true, command);
});

test("allows other glab calls and the upload script", () => {
	const commands = [
		`~/.agents/skills/deseng-ship/scripts/upload-to-gitlab.sh /tmp/a.png /tmp/b.png`,
		`glab api projects/5762/merge_requests/47971/notes -f body=@/tmp/note.md`,
		`glab mr update 47971 --description "$(cat /tmp/d.md)"; echo see /uploads/abc`,
		`glab api projects/5762/merge_requests/47971 | jq .description | grep /uploads/`,
	];
	for (const command of commands) assert.equal(findsGlabMultipartUpload(command), false, command);
});
