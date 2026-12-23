// Client manifest of the "reach" module: Fill a Day, web forms and your own
// fields. No data, keys or customer names ever go in crm-app/ (design §2.3).

export default {
  name: "reach",
  routes: [
    { path: "/schedule/fill", load: () => import("./fill.js"), title: "Fill a Day", perm: "schedule:write", parent: "/schedule", skeleton: "list" },
    { path: "/forms", load: () => import("./forms.js"), title: "Forms", perm: "forms:manage", parent: "/today", skeleton: "list" },
    { path: "/forms/new", load: () => import("./form-edit.js"), title: "New form", perm: "forms:manage", parent: "/forms" },
    { path: "/forms/:id", load: () => import("./form-edit.js"), title: "Form", perm: "forms:manage", parent: "/forms" },
    { path: "/settings/own-fields", load: () => import("./fields-setup.js"), title: "Your own fields", perm: "settings:general", parent: "/settings" },
    { path: "/own-fields/:id", load: () => import("./fields-of.js"), title: "More details", perm: "contacts:read_all", parent: "/today" },
    { path: "/repeat/:job", load: () => import("./repeat.js"), title: "Repeat this job", perm: "schedule:write", parent: "/jobs/:job" },
    { path: "/repeats", load: () => import("./repeats.js"), title: "Repeating jobs", perm: "schedule:write", parent: "/jobs", skeleton: "list" },
    { path: "/partners", load: () => import("./partners.js"), title: "Partners", perm: "contacts:read_all", parent: "/today", skeleton: "list" },
    { path: "/partners/:id", load: () => import("./partner.js"), title: "Partner", perm: "contacts:read_all", parent: "/partners" },
    { path: "/yard-signs", load: () => import("./yard-signs.js"), title: "Yard signs out", perm: "crew:use", parent: "/today", skeleton: "list" },
    { path: "/settings/job-rules", load: () => import("./rules.js"), title: "Job rules", perm: "settings:general", parent: "/settings" },
    { path: "/settings/feeds", load: () => import("./feeds.js"), title: "Data feeds", perm: "settings:owner", parent: "/settings" },
  ],
  nav: [],
  creates: [],
  contactTabs: [
    { key: "own", label: "More details", order: 58, place: "docs", perm: "contacts:read_all", load: () => import("./contact-tab.js") },
    { key: "people", label: "People", order: 57, place: "docs", perm: "contacts:read_all", load: () => import("./people-tab.js") }],
  visitActions: [],
  todayCards: [],
  settings: [{ label: "Your own fields", path: "/settings/own-fields", perm: "settings:general", icon: "clipboard", order: 18 },
    { label: "Job rules", path: "/settings/job-rules", perm: "settings:general", icon: "shield", order: 19 },
    { label: "Data feeds", path: "/settings/feeds", perm: "settings:owner", icon: "plug", order: 60 }],
  styles: ["./reach.css"],
};
