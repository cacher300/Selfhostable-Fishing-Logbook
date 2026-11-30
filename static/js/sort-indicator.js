import { html } from "./html.js";

export const sortIndicator = html`<svg class="sort-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path class="sort-icon-neutral" d="m7 9 5-5 5 5m-10 6 5 5 5-5"></path>
  <path class="sort-icon-up" d="m6 11 6-6 6 6M12 5v14"></path>
  <path class="sort-icon-down" d="m6 13 6 6 6-6M12 19V5"></path>
</svg>`;
