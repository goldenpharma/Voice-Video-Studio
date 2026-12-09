# <App name>

## What this app is
Business, who uses it, and the problem it solves — 3 to 5 lines.

## Users and roles
| Role | Who | Device | Can see / do |
|---|---|---|---|

## Business rules
Numbered, one rule per line, in plain words. These are never changed without the user's say-so.
1. ...

## Language
Languages for labels and messages (e.g. English, Tamil).

## Tech stack
Framework, database (e.g. Supabase), hosting (e.g. Vercel, auto-deploy from main), payments, other integrations.

## Design system
Colours, fonts, spacing, component library, icon set. Mobile first.

## Cost rules
Paid services the user has decided NOT to use, and the free alternatives chosen.

## Workflow
This repo uses the app-build-team skill:
planner (Fable, or Opus if Fable is unavailable) writes docs/plans/roadmap.md + every phase plan → user approves ONCE → builder (Opus) builds all phases without stopping → ui-reviewer (Opus) checks each → one PR with a preview link → user tests → live.

Auto-merge: no
(no = wait for the user to say "merge all" before going live. yes = go live automatically when every phase is Built and checks pass.)

## Roadmap
See docs/plans/roadmap.md for phases and status.
