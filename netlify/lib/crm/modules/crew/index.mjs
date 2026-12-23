// Barta CRM module "crew": what the team uses among themselves. Crew Chat
// (chat.mjs), Truck & Shop (gear.mjs), Contests (contests.mjs), Job checks (quality.mjs), First days
// and Staff files (onboard.mjs), My week (week.mjs), voice memos (memos.mjs).
// docs/CRM-CREW.md describes it. The CRM's own records: nothing mirrors
// Rotor, nothing here texts, emails or charges a customer.

import { defineModule } from "../../core/registry.mjs";
import { chat } from "./chat.mjs";
import { gear } from "./gear.mjs";
import { contests } from "./contests.mjs";
import { quality } from "./quality.mjs";
import { onboard } from "./onboard.mjs";
import { week } from "./week.mjs";
import { memos } from "./memos.mjs";

export default defineModule({
  name: "crew",
  perms: [
    { key: "crew:use", label: "Crew Chat, gear and contests", roles: { owner: true, admin: true, tech: true } },
    { key: "crew:manage", label: "Set up rooms, gear and contests", roles: { owner: true, admin: true, tech: false } },
  ],
  parts: [chat, gear, contests, quality, onboard, week, memos],
});
