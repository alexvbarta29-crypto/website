# Reach: Fill a Day, web forms, your own fields

## Fill a Day (`#/schedule/fill`, Schedule → "...")

Pick a day with work on it and a distance: past customers near those visits,
nearest first, who aren't booked from today on. Left out: leads, anyone paused,
anyone who said STOP, anyone without a phone or a map point. **Text** opens
that one person's conversation. Nothing is sent from the list, on purpose.

## Web forms (`#/forms`, Leads → Forms)

Each form has its own page, `/p/form/{link}`. Someone who fills it in becomes
a lead through the website form's own path (`contacts.intake`, so nobody is
added twice) and a request in Service → Requests. **Let them ask for a day**
offers working days with room (fewer visits than "A day is full at", at least
"Earliest, in days" out). It is an ask: the office books it. The texting box
starts empty, and only a ticked one counts as consent. A hidden box drops
bots. While Rotor is in charge these leads land only in the CRM.

## Your own fields (`#/settings/own-fields`)

Extra things to keep on a customer, a job or a quote. The answers sit in one
`own_fields` record beside it, never inside it, so an import or a price can't
be changed by one. Turning a field off keeps its answers.

## At the door

A pin's Details has **What they said** (the list is `OBJECTIONS` in
`modules/map/types.mjs`); the door-to-door report counts them.

## Repeating jobs (a job's "..." → Repeat this job; `#/repeats`)

Every so many weeks or months, up to 12 more. The days are worked out once
and kept in `job_repeat`; the screen then books them one call at a time, each
as its own job with its own invoice, copying the first one's price, time and
crew. A lost signal picks up where it stopped, and pressing twice books
nothing twice. A closed day moves to the next open one. No confirmation text
goes out for these; the usual reminder before each visit does. **Change the
rest** moves the visits still to come (time, crew, some days later), quietly.
**Stop** cancels the ones still to come. A plan's job can't repeat: the plan
already books its visits.

## Other people and partners

- **Other people** on a customer's page: a spouse, a property manager. To call
  by hand; the CRM's own messages still go only to the customer.
- **Partners** (Leads → "..."): who they sent, what you owe, what you paid. One
  partner per customer. The CRM keeps count; it never pays anyone.

## Job rules (`#/settings/job-rules`)

Your own lead sources (and hiding standard ones), the smallest job New job
accepts (touch-ups and warranty visits are free anyway), and blocked numbers:
their texts aren't kept and nobody is told, except a STOP, which always counts.

## Yard signs out (`#/yard-signs`)

Log a sign when it goes in the ground; the ones to pick up come first.

## Data feeds (`#/settings/feeds`, owners)

A signed POST to an https address when something happens (14 events). Nothing
goes out while the CRM is in practice, except a test the owner sends, which has
no customer in it. The customer's name, phone and email go along only when that
box is ticked. The body is `{ id, event, at, data, customer? }`; the header
`X-Barta-Signature: t=<seconds>,v1=<hmac sha256 of "t.body">` proves it is
ours. The secret is shown once. Failed sends retry like everything in the
queue; 20 failures in a row turn the feed off. `adapters/feeds.mjs` only
connects to public addresses, checked at the moment of connecting, and follows
no redirect.

## Elsewhere

- **Measure** (Map → "..."): tap corners for feet and square feet.
- **Door report** → "...": the doors as a spreadsheet (`GET /map/export-pins`).
- **Expenses** → "...": bring in a bank's CSV. It is read on the device; the
  same file twice adds nothing twice.

## Floating glass (the look, `crm-app/styles/crm.css`, last section)

The page stays plain: a flat background and solid cards with a thin outline.
Only what floats over it is frosted glass: the phone's bar and its +, the
quick actions, and drop-down menus. (Dec 22, the owner: no glass over the
whole screen.) "Reduce Transparency" on a device makes them solid.

**Liquid glass (Dec 24, the owner: "give everything like the glossy type
look or the glassy see-through transparent like on Flyra and iOS 27")**,
the section after it in crm.css, through the shared tokens (`--glow`,
`--gl-card`, `--gl-float`, `--gl-sheet`, `--gl-on`, `--gl-track`) so every
screen gets it: a few soft glows in the logo red, a peach and a rose on
the canvas (never blue); frosted top, bar, +, sheets, the Menu, menus,
toasts and the top's search (a blur with more saturation, a bright
hairline on top, a soft layered shadow); cards and lists a glossy sheen (a
light gradient, a hairline highlight, a gentle shadow) with no blur of
their own, so long lists scroll as before; segmented controls a clear
track with a glass pill; round buttons small glass lenses. Text stays on
near-opaque glass (4.5:1 and up, both themes). Without backdrop-filter the
floating pieces are solid; Reduce Transparency makes everything solid and
drops the glows. Nothing new animates.
