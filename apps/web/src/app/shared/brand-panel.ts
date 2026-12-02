import { Component, input } from '@angular/core';

/**
 * The dark, product-forward side panel shared by sign-in, sign-up and the room
 * lobby. It shows the real room UI (as markup) next to a short headline and
 * checklist, so these pages carry the product instead of a blank background.
 */
@Component({
  selector: 'app-brand-panel',
  template: `
    <div class="panel" [class.mock-only]="mockOnly()">
      @if (!mockOnly()) {
      <h2>{{ title() }}</h2>
      <ul>
        @for (p of points(); track p) {
          <li>{{ p }}</li>
        }
      </ul>
      }
      <div class="mock" aria-hidden="true">
        <div class="bar">
          <span class="latin">team-sync</span><span><i></i> ۴ نفر آنلاین</span>
        </div>
        <div class="grid">
          <div class="t t1"><b></b><s>سارا</s></div>
          <div class="t t2"><b></b><s>علی</s></div>
          <div class="t t3"><b></b><s>مریم</s></div>
          <div class="t t4"><b></b><s>شما</s></div>
        </div>
        <div class="dock">
          <u></u><u></u><u class="on"></u><u class="end"></u>
        </div>
      </div>
    </div>
  `,
  styleUrl: './brand-panel.scss',
})
export class BrandPanel {
  readonly title = input<string>('');
  /** Mobile footer variant: just the product sample, no headline or list. */
  readonly mockOnly = input(false);
  readonly points = input<string[]>([]);
}
