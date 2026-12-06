import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  HlmAlertImports,
  HlmBadge,
  HlmButton,
  HlmCardImports,
  HlmInput,
  HlmLabel,
} from '@org/ui';
import { AuthService } from '../../core/auth.service';
import { Logo } from '../../shared/logo';
import {
  AgentChannelSummary,
  AgentConnectionStatus,
  AgentRoomsService,
  DEFAULT_TEAM_ROLES,
  MCP_PUBLIC_URL,
  formatPersianTime,
  roleLabel,
} from './agent-rooms.service';

@Component({
  selector: 'app-agent-rooms-hub',
  imports: [
    FormsModule,
    RouterLink,
    Logo,
    HlmAlertImports,
    HlmBadge,
    HlmButton,
    HlmCardImports,
    HlmInput,
    HlmLabel,
  ],
  templateUrl: './agent-rooms-hub.html',
  styleUrl: './agent-rooms-hub.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentRoomsHub implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(AgentRoomsService);
  private readonly router = inject(Router);

  protected readonly mcpUrl = MCP_PUBLIC_URL;
  protected readonly roleOptions = DEFAULT_TEAM_ROLES;
  protected readonly roleLabel = roleLabel;
  protected readonly formatTime = formatPersianTime;

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly toast = signal<string | null>(null);

  protected readonly connection = signal<AgentConnectionStatus | null>(null);
  protected readonly channels = signal<AgentChannelSummary[]>([]);
  protected readonly query = signal('');

  // Collapsible secondary sections (keep channels first and uncluttered)
  protected readonly showConnect = signal(false);
  protected readonly showCreate = signal(false);

  // Create channel form
  protected readonly newName = signal('');
  protected readonly newTeamName = signal('');
  protected readonly newRole = signal('lead');
  protected readonly creating = signal(false);
  protected readonly createError = signal<string | null>(null);

  // Connection token rotation
  protected readonly rotating = signal(false);
  protected readonly issuedToken = signal<string | null>(null);
  protected readonly copiedMcp = signal(false);
  protected readonly copiedToken = signal(false);

  // Per-channel inline invite state
  protected readonly inviteOpenId = signal<string | null>(null);
  protected readonly inviteEmail = signal('');
  protected readonly inviteRole = signal('backend');
  protected readonly inviting = signal(false);
  protected readonly inviteFeedback = signal<{ id: string; text: string; bad: boolean } | null>(null);

  protected readonly filteredChannels = computed(() => {
    const q = this.query().trim().toLocaleLowerCase('fa');
    const list = this.channels();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.name.toLocaleLowerCase('fa').includes(q) ||
        (c.teamName ?? '').toLocaleLowerCase('fa').includes(q) ||
        roleLabel(c.teamRole).includes(q),
    );
  });

  protected readonly totalPending = computed(() =>
    this.channels().reduce((sum, c) => sum + (c.pending || 0), 0),
  );

  async ngOnInit(): Promise<void> {
    if (!this.auth.ready()) {
      await this.auth.restore();
    }
    if (!this.auth.isLoggedIn()) {
      this.loading.set(false);
      return;
    }
    await this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const hub = await this.api.getHub();
      this.connection.set(hub.connection);
      this.channels.set(hub.channels ?? []);
    } catch (err) {
      this.error.set(this.readError(err, 'بارگذاری کانال‌ها ممکن نشد.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected async createChannel(): Promise<void> {
    const name = this.newName().trim();
    if (!name) {
      this.createError.set('نام کانال را بنویسید.');
      return;
    }
    this.creating.set(true);
    this.createError.set(null);
    try {
      const created = await this.api.createChannel({
        name,
        teamName: this.newTeamName().trim() || undefined,
        teamRole: this.newRole(),
      });
      this.newName.set('');
      this.newTeamName.set('');
      this.showCreate.set(false);
      this.flash(`کانال «${created.name}» ساخته شد.`);
      await this.load();
    } catch (err) {
      this.createError.set(this.readError(err, 'ساخت کانال انجام نشد.'));
    } finally {
      this.creating.set(false);
    }
  }

  protected async rotateToken(): Promise<void> {
    this.rotating.set(true);
    try {
      const res = await this.api.rotateConnectionToken();
      this.issuedToken.set(res.token);
      this.connection.set({ hasToken: true, lastSeenAt: this.connection()?.lastSeenAt ?? null });
      this.flash('توکن اتصال تازه ساخته شد. آن را همین الان کپی کنید؛ فقط یک‌بار نمایش داده می‌شود.');
    } catch (err) {
      this.error.set(this.readError(err, 'ساخت توکن انجام نشد.'));
    } finally {
      this.rotating.set(false);
    }
  }

  protected toggleInvite(channelId: string): void {
    if (this.inviteOpenId() === channelId) {
      this.inviteOpenId.set(null);
    } else {
      this.inviteOpenId.set(channelId);
      this.inviteEmail.set('');
      this.inviteRole.set('backend');
      this.inviteFeedback.set(null);
    }
  }

  protected async sendInvite(channelId: string): Promise<void> {
    const email = this.inviteEmail().trim();
    if (!email) {
      this.inviteFeedback.set({ id: channelId, text: 'ایمیل عضو را وارد کنید.', bad: true });
      return;
    }
    this.inviting.set(true);
    this.inviteFeedback.set(null);
    try {
      const added = await this.api.inviteMember(channelId, {
        email,
        teamRole: this.inviteRole(),
      });
      this.inviteEmail.set('');
      this.inviteFeedback.set({
        id: channelId,
        text: `${added.personName} با نقش ${roleLabel(added.teamRole)} اضافه شد.`,
        bad: false,
      });
      await this.load();
    } catch (err) {
      this.inviteFeedback.set({
        id: channelId,
        text: this.readError(err, 'دعوت انجام نشد.'),
        bad: true,
      });
    } finally {
      this.inviting.set(false);
    }
  }

  protected async copy(text: string, kind: 'mcp' | 'token'): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for restricted clipboard contexts
      const box = document.createElement('textarea');
      box.value = text;
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.appendChild(box);
      box.select();
      document.execCommand('copy');
      document.body.removeChild(box);
    }
    if (kind === 'mcp') {
      this.copiedMcp.set(true);
      setTimeout(() => this.copiedMcp.set(false), 1800);
    } else {
      this.copiedToken.set(true);
      setTimeout(() => this.copiedToken.set(false), 1800);
    }
  }

  protected goToLogin(): void {
    void this.router.navigate(['/login'], { queryParams: { next: '/agent-rooms' } });
  }

  protected signOut(): void {
    this.auth.logout();
    this.channels.set([]);
    this.connection.set(null);
    this.issuedToken.set(null);
  }

  private flash(message: string): void {
    this.toast.set(message);
    setTimeout(() => {
      if (this.toast() === message) this.toast.set(null);
    }, 3500);
  }

  private readError(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      const msg = err.error?.message;
      if (typeof msg === 'string' && msg.trim()) return msg;
      if (Array.isArray(msg) && msg.length > 0) return String(msg[0]);
    }
    return fallback;
  }
}
