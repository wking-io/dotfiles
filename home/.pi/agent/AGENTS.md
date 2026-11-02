# Global agent rules

## Evidence and precedent

- **Evidence**: every claim that drives a code change, ticket, or MR text
  carries its proof inline (file:line, Sentry issue or event link, MR link,
  command output) and a confidence level (confirmed / likely / guess). Say
  plainly when you found no real-world example.
- **Precedent**: before introducing or recommending a pattern, find how the
  repo and Kumo already solve it and name the closest sibling (path or
  component). When nothing matches, say so and why the new pattern is needed.

## Tangential work

When you discover concrete, worthwhile work that is tangential or unrelated to
the current task (a bug, flaky test, dead code, stale doc, follow-up), do not
derail the current thread. If `REX_SESSION` is set, load the `spawn-tangent`
skill and hand it off to a new pi agent in a background Rex tab. Otherwise,
list it under "Follow-ups" in your final reply.
