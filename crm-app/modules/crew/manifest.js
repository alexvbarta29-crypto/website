// Client manifest of the "crew" module: Crew Chat, Truck & Shop (gear),
// Contests, Job checks, First days and Staff files. No data, keys or customer names ever go in crm-app/ (design §2.3).

export default {
  name: "crew",
  routes: [
    { path: "/chat", load: () => import("./rooms.js"), title: "Crew Chat", perm: "crew:use", parent: "/today", skeleton: "list" },
    { path: "/chat/new", load: () => import("./room-edit.js"), title: "New room", perm: "crew:manage", parent: "/chat" },
    { path: "/chat/:id", load: () => import("./room.js"), title: "Room", perm: "crew:use", parent: "/chat" },
    { path: "/chat/:id/edit", load: () => import("./room-edit.js"), title: "Room settings", perm: "crew:manage", parent: "/chat/:id" },
    { path: "/gear", load: () => import("./gear.js"), title: "Truck & Shop", perm: "crew:use", parent: "/today", skeleton: "list" },
    { path: "/gear/new", load: () => import("./gear-edit.js"), title: "New item", perm: "crew:manage", parent: "/gear" },
    { path: "/gear/:id", load: () => import("./gear-item.js"), title: "Item", perm: "crew:use", parent: "/gear" },
    { path: "/gear/:id/edit", load: () => import("./gear-edit.js"), title: "Edit item", perm: "crew:manage", parent: "/gear/:id" },
    { path: "/contests", load: () => import("./contests.js"), title: "Contests", perm: "crew:use", parent: "/today", skeleton: "list" },
    { path: "/contests/new", load: () => import("./contest-edit.js"), title: "New contest", perm: "crew:manage", parent: "/contests" },
    { path: "/contests/:id", load: () => import("./contest.js"), title: "Contest", perm: "crew:use", parent: "/contests" },
    { path: "/contests/:id/edit", load: () => import("./contest-edit.js"), title: "Edit contest", perm: "crew:manage", parent: "/contests/:id" },
    { path: "/job-checks", load: () => import("./checks.js"), title: "Job checks", perm: "crew:manage", parent: "/chat", skeleton: "list" },
    { path: "/first-days", load: () => import("./first-days.js"), title: "First days", perm: "crew:use", parent: "/today", skeleton: "list" },
    { path: "/staff-files", load: () => import("./staff-files.js"), title: "Staff files", perm: "crew:use", parent: "/today", skeleton: "list" },
    { path: "/teams", load: () => import("./teams.js"), title: "Teams", perm: "crew:manage", parent: "/contests" },
    { path: "/gear-used", load: () => import("./gear-used.js"), title: "Supplies used", perm: "crew:manage", parent: "/gear", skeleton: "list" },
    { path: "/week", load: () => import("./week.js"), title: "My week", perm: "crew:use", parent: "/today" },
  ],
  nav: [],
  creates: [],
  contactTabs: [{ key: "memos", label: "Voice memos", order: 56, place: "docs", perm: "contacts:read_all", load: () => import("./memos-tab.js") }],
  visitActions: [{ key: "crew.supplies", label: "Supplies used", when: "any", perm: "crew:use", order: 40, icon: "cart", load: () => import("./visit-supplies.js") }],
  // a technician's way in (they have no Menu); the office has Menu → Crew
  todayCards: [{ key: "crew", perm: "crew:use", order: 60, home: false, load: () => import("./today-card.js") }],
  settings: [],
  styles: ["./crew.css"],
};
