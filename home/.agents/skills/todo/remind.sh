#!/usr/bin/env bash
# Apple Reminders helper for the todo skill. Reminders sync to iPhone and fire native notifications.
#
#   remind.sh add "<title>" "<YYYY-MM-DDTHH:MM>" [notes]   # create a reminder in the list
#   remind.sh list                                          # incomplete reminders in the list
#   remind.sh complete "<title substring>"                  # mark matching reminders complete
#
# List name defaults to "To-dos"; override with TODO_REMINDERS_LIST.
set -euo pipefail

LIST="${TODO_REMINDERS_LIST:-To-dos}"
cmd="${1:-}"; shift || true


case "$cmd" in
  add)
    title="${1:?title required}"; when="${2:?datetime required (YYYY-MM-DDTHH:MM)}"; notes="${3:-}"
    osascript -l JavaScript - "$LIST" "$title" "$when" "$notes" <<'JXA'
function run(argv) {
  const [listName, title, when, notes] = argv;
  const app = Application("Reminders");
  let list = app.lists.whose({ name: listName })[0];
  try { list.name(); } catch (e) { list = app.List({ name: listName }); app.lists.push(list); }
  const due = new Date(when);
  if (isNaN(due)) throw new Error("Bad datetime: " + when);
  const r = app.Reminder({ name: title, body: notes, dueDate: due, remindMeDate: due });
  list.reminders.push(r);
  return "Reminder set: " + title + " @ " + due.toString();
}
JXA
    ;;
  list)
    osascript -l JavaScript - "$LIST" <<'JXA'
function run(argv) {
  const app = Application("Reminders");
  const list = app.lists.whose({ name: argv[0] })[0];
  try { list.name(); } catch (e) { return "(no list " + argv[0] + ")"; }
  const rs = list.reminders.whose({ completed: false })();
  return rs.map(r => { const d = r.remindMeDate(); return "- " + r.name() + (d ? "  @ " + d.toString() : ""); }).join("\n") || "(none)";
}
JXA
    ;;
  complete)
    match="${1:?title substring required}"
    osascript -l JavaScript - "$LIST" "$match" <<'JXA'
function run(argv) {
  const app = Application("Reminders");
  const list = app.lists.whose({ name: argv[0] })[0];
  const rs = list.reminders.whose({ completed: false, name: { _contains: argv[1] } })();
  rs.forEach(r => r.completed = true);
  return "Completed " + rs.length + " reminder(s)";
}
JXA
    ;;
  *) sed -n '2,8p' "$0"; exit 1 ;;
esac
