# Cloudflare work rules

These add to the global rules in `~/.pi/agent/AGENTS.md`. They come from the
dotfiles `work` profile (`~/.dotfiles/work/.pi/agent/APPEND_SYSTEM.md`).

## Evidence, precedent and results

- **Precedent**: the design system is Kumo; name how Kumo already solves a
  pattern, as well as the repo.
- **Dash URLs**: when a reply ends with the URL of a local Dash page, give a
  `?to=` deep link to the changed page on the `stratus-prod --review` server.
- **Decision pages** are local Kumo forms.

## Review taste (Cloudflare frontend work)

These come on top of the review taste in AGENTS.md:

- **Styling**: Kumo classes and Kumo typography (`bg-kumo-*`, `text-kumo-*`,
  the Kumo type scale), with inline styles and one-off fonts only where no
  token exists.
- **Kumo props**: when work touches a Kumo component, even in a mechanical
  sweep, route content and look through its props (`icon`, `variant`,
  `size`) and drop className size and colour overrides. A Button restyled
  into a card or disclosure becomes the Kumo component built for it (Card,
  Radio or Checkbox card, Collapsible); split that into a follow-up when
  large.
- **Async-gated actions**: the precedent is !48180.
- **Local first**: in Stratus, `common/blocks` is for shared code.

## Migrations (Kumo package migrations and similar sweeps)

- **One MR per migration.** Ship a package migration (for example, removing
  `@cloudflare/component-box`) as a single MR, not one per area or per
  10–15 files. Large mechanical MRs are accepted here (Div → `div`, !46918,
  700+ files).
- **Orchestrate, don't do the work.** In Rex, the parent tab plans and hands
  work to child tabs (`spawn-tangent`), including tooling fixes such as
  codemods. Child tabs may split the work by area, but they commit to area
  branches that one integration tab combines into the single MR branch; they
  do not open their own MRs.
