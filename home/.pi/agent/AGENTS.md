# Global agent rules

## Evidence and precedent

- **Evidence**: every claim that drives a code change, ticket, or MR text
  carries its proof inline (file:line, Sentry issue or event link, MR link,
  command output) and a confidence level (confirmed / likely / guess). Say
  plainly when you found no real-world example.
- **Precedent**: before introducing or recommending a pattern, find how the
  repo and Kumo already solve it and name the closest sibling (path or
  component). When nothing matches, say so and why the new pattern is needed.

## Review taste (UI and frontend work)

The user reviews for these; meet them on the first pass:

- **Styling**: Kumo classes and Kumo typography (`bg-kumo-*`, `text-kumo-*`,
  the Kumo type scale), with inline styles and one-off fonts only where no
  token exists.
- **Animation**: CSS first (transitions, `@starting-style`,
  `transition-behavior: allow-discrete`, `motion-reduce:`). Reach for a JS
  animation library only for what CSS cannot express, and say why.
- **Tests**: the fewest tests that pin the behaviour; CI time is a cost.
- **Comments**: say what the code and docs don't already say.
- **Libraries trust callers**: shared components skip guards against caller
  mistakes (duplicate warnings, defensive `console.warn`).
- **Coupling**: frontend code relies on documented API shapes only.
- **MR text**: when scope changes, rewrite the description for the final
  scope.

## Tangential work

When you discover concrete, worthwhile work that is tangential or unrelated to
the current task (a bug, flaky test, dead code, stale doc, follow-up), do not
derail the current thread. If `REX_SESSION` is set, load the `spawn-tangent`
skill and hand it off to a new pi agent in a background Rex tab. Otherwise,
list it under "Follow-ups" in your final reply.
