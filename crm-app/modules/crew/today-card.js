// The crew's screens on a technician's Today (they have no Menu).

import { html, icon } from "../../core/ui.js";

export default {
  load() { return {}; },
  render() {
    return html`<div class="links">
      <a class="tile" href="#/chat">${icon("chat")}<span>Crew Chat</span></a>
      <a class="tile" href="#/gear">${icon("truck")}<span>Truck & Shop: take or return gear</span></a>
      <a class="tile" href="#/contests">${icon("trophy")}<span>Contests</span></a>
      <a class="tile" href="#/week">${icon("trend")}<span>My week</span></a>
      <a class="tile" href="#/yard-signs">${icon("pin")}<span>Yard signs out</span></a>
      <a class="tile" href="#/first-days">${icon("check")}<span>First days and staff files</span></a></div>`;
  },
};
