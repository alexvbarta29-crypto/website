# Crew: Crew Chat, Truck & Shop, Contests

What the team uses among themselves. Nothing here mirrors Rotor, and nothing
here texts, emails or charges a customer. The office finds it at **Menu →
Crew**; a technician gets three tiles on Today.

| Permission | Who | What |
|---|---|---|
| `crew:use` | everyone | read and write in rooms, take and return gear, see contests |
| `crew:manage` | owner, office | make rooms, items and contests; return for others; remove any note |

## Crew Chat (`#/chat`)

Rooms, each with its notes. **Only the office writes here** makes a notices
room. **Only the people picked below** hides a room from everyone else (they
get "That room isn't there"); the office opens every room. `@` and a first
name, or `@all`, puts the note in those people's notifications (not in
anyone's who can't open the room). An open room looks for new notes every 12
seconds. A room shows this month's and last month's notes, 200 at most; older
ones are kept. Removing a note takes its words off the room list too.

## Truck & Shop (`#/gear`)

A **tool** comes back: people take some and return them, and the item says who
has it since when. A **supply** gets used up: taking some lowers the count.
"Warn when this many are left" marks it Low; a service day in the past marks
it Service. Nobody can take more than there is, and an item can't be deleted
while some are out. What one costs is for the office only.

## Contests (`#/contests`)

One number, two dates, up to three prizes. Standings come from
`reports.leaderboard`, the Leaderboard's own numbers, so the two always agree.
Ties share a place. On a contest measured in dollars a technician sees the
places without the amounts. The CRM hands out no prizes and adds nothing to
payroll.

## Job checks (`#/job-checks`)

Visits finished in the last 14 days with their photos, the ones nobody has
looked over first. **Looks good**, or **Needs another look** with what to fix:
the people on the visit get a notification. The customer hears nothing and pay
doesn't change.

## First days and Staff files (`#/first-days`, `#/staff-files`)

The office lists the steps for someone new (read, open a page, add a file, get
something done) for everyone, technicians or the office; each person ticks
their own. An agreement is signed by typing a full name under its text: the CRM
keeps the name, the time and a fingerprint of that exact text, so changing the
words asks for a new signature. A staff file (a license, an insurance card) opens only for its
person and the office, and moves up the list 30 days before it runs out.

## My week, teams, supplies used, voice memos

- **My week** (`#/week`): visits, hours, sales, doors and stars, Monday to
  Sunday, beside the week before. The office can see everyone's. Nothing is
  stored: it is worked out from the lists already there.
- **Teams** (`#/teams`): a contest can race by team. Nobody is on two.
- **Supplies used**: on a visit's "...", tap what went into the job. It comes
  off the shop's count and is kept with the visit; `#/gear-used` adds a month up.
- **Voice memos** on a customer: up to five minutes, played back there. The
  sound sits in the file store and is served in pieces (iPhones ask that way).
- **One to one** in Crew Chat: a room for two people. The office doesn't see it
  in the CRM; it is in the backups like everything. Notes take reactions.

## Files

- Server: `netlify/lib/crm/modules/crew/` (`chat.mjs`, `gear.mjs`,
  `contests.mjs`, `quality.mjs`, `onboard.mjs`, `week.mjs`, `memos.mjs`, `common.mjs`). Types `chat_room` (ch), `chat_note` (cp),
  `chat_seen` (cs), `gear` (ge), `contest` (cx), `gear_used` (gu), `voice_memo` (vm). Notes are indexed per room
  and month (`chat-notes/{room}--{yyyy-mm}`).
- Client: `crm-app/modules/crew/`.
- Tests: `tests/crm/crew/`, `tests/e2e/crew.spec.mjs`, `more.spec.mjs`, `memo.spec.mjs`.
