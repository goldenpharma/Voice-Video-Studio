# UI Clarity Checklist

## Mobile first
- Works at ~380px width with no sideways scrolling
- Tap targets at least 44px; primary action reachable with a thumb
- Numbers and amounts readable without zooming (₹ with Indian digit grouping, e.g. ₹1,25,000)

## Clarity
- Every screen answers "what is this and what do I do here" within 3 seconds
- One clear primary action per screen; destructive actions need confirmation
- Labels use the business's own words (from CLAUDE.md), not developer terms
- Labels in the languages listed in CLAUDE.md
- Empty states say what to do next, not just "No data"
- Errors say what went wrong and how to fix it, in plain words

## Consistency
- Follows the design system in CLAUDE.md (colours, fonts, spacing, components)
- Same action looks and works the same on every screen
- Dates in DD/MM/YYYY

## Correctness
- Matches the approved plan — nothing missing, nothing extra
- Role permissions respected (staff see only what the plan allows)
- Business rules from CLAUDE.md enforced in the UI and on the server
- Works with slow or no network where the plan requires it
