import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PublicShell } from '../../shared/public-shell';

/**
 * Privacy policy (/privacy). Linked from the Cafe Bazaar and Myket listings,
 * so it stays reachable in App Mode too (no websiteOnlyGuard). Keep the text in
 * step with what the code really collects: user/meeting/message/contact
 * entities in the api, localStorage auth token, Adtrace web + Android SDKs.
 */
@Component({
  selector: 'app-privacy',
  imports: [RouterLink, PublicShell],
  templateUrl: './privacy.html',
  styleUrl: '../../shared/seo-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Privacy {
  protected readonly updated = '۱۸ آذر ۱۴۰۵';
}
