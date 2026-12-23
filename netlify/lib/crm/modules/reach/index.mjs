// Barta CRM module "reach": Fill a Day (fill.mjs), web forms (forms.mjs),
// your own fields (fields.mjs), repeating jobs (repeat.mjs), other people on
// a customer and referral partners (people.mjs), job rules and yard signs
// (rules.mjs), data feeds to other apps (feeds.mjs). docs/CRM-REACH.md describes it.

import { defineModule } from "../../core/registry.mjs";
import { R } from "../crew/common.mjs";
import { fillDay } from "./fill.mjs";
import { forms } from "./forms.mjs";
import { fields } from "./fields.mjs";
import { repeat } from "./repeat.mjs";
import { people } from "./people.mjs";
import { rules } from "./rules.mjs";
import { feeds } from "./feeds.mjs";

export default defineModule({
  name: "reach",
  perms: [{ key: "forms:manage", label: "Make web forms", roles: { owner: true, admin: true, tech: false } }],
  parts: [{ routes: [R("GET", "/fill-day", "schedule:write", "none", fillDay, { maxCalls: 60 })] }, forms, fields, repeat, people, rules, feeds],
});
