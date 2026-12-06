import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  HlmAlertImports,
  HlmButton,
  HlmCardImports,
  HlmInput,
} from '@org/ui';
import { AuthService } from '../../core/auth.service';
import { Logo } from '../../shared/logo';
import {
  AgentDashboardResponse,
  AgentEscalation,
  AgentRoomMessage,
  AgentRoomsService,
  AudienceMode,
  DEFAULT_TEAM_ROLES,
  MCP_PUBLIC_URL,
  RoomTarget,
  formatPersianTime,
  messageTypeLabel,
  previewAudienceRecipients,
  roleLabel,
} from './agent-rooms.service';

@Component({
  selector: 'app-agent-room-view',
  imports: [
    FormsModule,
    RouterLink,
    Logo,
    HlmAlertImports,
    HlmButton,
    HlmCardImports,
    HlmInput,
  ],
  templateUrl: './agent-room-view.html',
  styleUrl: './agent-room-view.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgentRoomView implements OnInit, OnDestroy {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(AgentRoomsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly feedRef = viewChild<ElementRef<HTMLElement>>('feed');
  private readonly composerInput = viewChild<ElementRef<HTMLTextAreaElement>>('composerInput');

  protected readonly mcpUrl = MCP_PUBLIC_URL;
  protected readonly roleOptions = DEFAULT_TEAM_ROLES;
  protected readonly roleLabel = roleLabel;
  protected readonly typeLabel = messageTypeLabel;
  protected readonly formatTime = formatPersianTime;

  protected readonly target = signal<RoomTarget | null>(null);
  protected readonly loading = signal(true);
  protected readonly refreshing = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly toast = signal<string | null>(null);

  protected readonly dashboard = signal<AgentDashboardResponse | null>(null);
  protected readonly drawerOpen = signal(false);
  protected readonly drawerTab = signal<'members' | 'mcp'>('members');
  protected readonly attentionExpanded = signal(false);
  protected readonly audiencePickerOpen = signal(false);

  // Composer state (preserved across refreshes)
  protected readonly msgType = signal<'status' | 'question' | 'answer' | 'decision'>('status');
  protected readonly msgBody = signal('');
  protected readonly audienceMode = signal<AudienceMode>('all');
  protected readonly selectedRoles = signal<string[]>([]);
  protected readonly sending = signal(false);
  protected readonly sendError = signal<string | null>(null);

  // Drawer invite form (channel mode)
  protected readonly inviteEmail = signal('');
  protected readonly inviteRole = signal('backend');
  protected readonly inviting = signal(false);
  protected readonly inviteFeedback = signal<{ text: string; bad: boolean } | null>(null);

  // Legacy secret-mode pair token
  protected readonly rotatingMemberId = signal<string | null>(null);
  protected readonly issuedPairToken = signal<{ memberId: string; token: string } | null>(null);

  // Draft approve/reject busy state
  protected readonly actingDraftId = signal<string | null>(null);

  protected readonly canCompose = computed(() => this.target()?.kind === 'channel');

  protected readonly orderedMessages = computed<AgentRoomMessage[]>(() => {
    const list = this.dashboard()?.messages ?? [];
    return [...list].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
  });

  protected readonly channelRoles = computed<string[]>(() => {
    const members = this.dashboard()?.members ?? [];
    return [...new Set(members.map((m) => m.teamRole.trim().toLowerCase()).filter(Boolean))];
  });

  protected readonly onlineCount = computed(() => {
    const members = this.dashboard()?.members ?? [];
    return members.filter((m) => m.online).length;
  });

  protected readonly audiencePreview = computed(() =>
    previewAudienceRecipients(
      this.audienceMode(),
      this.selectedRoles(),
      this.dashboard()?.members ?? [],
      this.dashboard()?.me.userId ?? this.auth.user()?.id ?? null,
    ),
  );

  protected readonly audienceSummaryLabel = computed(() => {
    const mode = this.audienceMode();
    if (mode === 'all') {
      const count = this.audiencePreview().receiving.length;
      return count > 0
        ? `همهٔ اعضا (${count.toLocaleString('fa-IR')})`
        : 'همهٔ اعضا';
    }
    const roles = this.selectedRoles().map(roleLabel);
    if (roles.length === 0) {
      return mode === 'only' ? 'فقط نقش‌های انتخابی' : 'به‌جز نقش‌های انتخابی';
    }
    return mode === 'only' ? `فقط: ${roles.join('، ')}` : `به‌جز: ${roles.join('، ')}`;
  });

  protected readonly attentionCount = computed(() => {
    const d = this.dashboard();
    if (!d) return 0;
    return (d.escalations?.length ?? 0) + (d.pending?.length ?? 0);
  });

  private pollHandle: ReturnType<typeof setInterval> | null = null;
  private initialScrolled = false;

  async ngOnInit(): Promise<void> {
    const params = this.route.snapshot.paramMap;
    const channelId = params.get('id');
    const secret = params.get('secret');
    if (channelId) {
      this.target.set({ kind: 'channel', id: channelId });
    } else if (secret) {
      this.target.set({ kind: 'secret', secret });
    }

    if (!this.auth.ready()) {
      await this.auth.restore();
    }
    if (!this.auth.isLoggedIn()) {
      this.loading.set(false);
      return;
    }

    await this.load(true);
    if (this.isBrowser) {
      this.pollHandle = setInterval(() => {
        void this.load(false);
      }, 10_000);
    }
  }

  ngOnDestroy(): void {
    if (this.pollHandle !== null) {
      clearInterval(this.pollHandle);
      this.pollHandle = null;
    }
  }

  protected async load(initial: boolean): Promise<void> {
    const t = this.target();
    if (!t) return;
    if (initial) this.loading.set(true);
    else this.refreshing.set(true);

    const shouldStickBottom = initial || this.isNearBottom();
    try {
      const data = await this.api.getDashboard(t);
      this.dashboard.set(data);
      this.error.set(null);
      if (shouldStickBottom) {
        this.scrollToBottom();
      }
    } catch (err) {
      if (initial) {
        this.error.set(this.readError(err, 'بارگذاری اطلاعات اتاق ممکن نشد.'));
      }
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  protected setAudienceMode(mode: AudienceMode): void {
    this.audienceMode.set(mode);
    if (mode === 'all') {
      this.selectedRoles.set([]);
    }
    this.sendError.set(null);
  }

  protected toggleRole(role: string): void {
    const current = this.selectedRoles();
    if (current.includes(role)) {
      this.selectedRoles.set(current.filter((r) => r !== role));
    } else {
      this.selectedRoles.set([...current, role]);
    }
    this.sendError.set(null);
  }

  protected async sendMessage(): Promise<void> {
    const t = this.target();
    if (!t || t.kind !== 'channel') return;
    const body = this.msgBody().trim();
    if (!body) return;

    const preview = this.audiencePreview();
    if (!preview.valid) {
      this.sendError.set('با این انتخاب هیچ گیرنده‌ای باقی نمی‌ماند؛ نقش‌ها را بازبینی کنید.');
      return;
    }

    this.sending.set(true);
    this.sendError.set(null);
    try {
      await this.api.sendChannelMessage(t.id, {
        type: this.msgType(),
        body,
        ...(preview.audience ? { audience: preview.audience } : {}),
      });
      this.msgBody.set('');
      await this.load(false);
      this.scrollToBottom();
      this.composerInput()?.nativeElement.focus();
    } catch (err) {
      this.sendError.set(this.readError(err, 'ارسال پیام انجام نشد.'));
    } finally {
      this.sending.set(false);
    }
  }

  protected onComposerKeydown(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void this.sendMessage();
    }
  }

  protected async approveDraft(draftId: string): Promise<void> {
    const t = this.target();
    if (!t) return;
    this.actingDraftId.set(draftId);
    try {
      await this.api.approveDraft(t, draftId);
      this.flash('پیش‌نویس تأیید و منتشر شد.');
      await this.load(false);
    } catch (err) {
      this.flash(this.readError(err, 'تأیید پیش‌نویس انجام نشد.'));
    } finally {
      this.actingDraftId.set(null);
    }
  }

  protected async rejectDraft(draftId: string): Promise<void> {
    const t = this.target();
    if (!t) return;
    this.actingDraftId.set(draftId);
    try {
      await this.api.rejectDraft(t, draftId);
      this.flash('پیش‌نویس رد شد.');
      await this.load(false);
    } catch (err) {
      this.flash(this.readError(err, 'رد پیش‌نویس انجام نشد.'));
    } finally {
      this.actingDraftId.set(null);
    }
  }

  protected useEscalationDraft(esc: AgentEscalation): void {
    const text = esc.draftReply?.trim() || `پاسخ به ${esc.authorName}: `;
    this.msgType.set('answer');
    this.msgBody.set(text);
    this.composerInput()?.nativeElement.focus();
  }

  protected async sendInvite(): Promise<void> {
    const t = this.target();
    if (!t || t.kind !== 'channel') return;
    const email = this.inviteEmail().trim();
    if (!email) {
      this.inviteFeedback.set({ text: 'ایمیل عضو را وارد کنید.', bad: true });
      return;
    }
    this.inviting.set(true);
    this.inviteFeedback.set(null);
    try {
      const added = await this.api.inviteMember(t.id, {
        email,
        teamRole: this.inviteRole(),
      });
      this.inviteEmail.set('');
      this.inviteFeedback.set({
        text: `${added.personName} با نقش ${roleLabel(added.teamRole)} اضافه شد.`,
        bad: false,
      });
      await this.load(false);
    } catch (err) {
      this.inviteFeedback.set({
        text: this.readError(err, 'دعوت عضو انجام نشد.'),
        bad: true,
      });
    } finally {
      this.inviting.set(false);
    }
  }

  protected async rotatePairToken(memberId: string): Promise<void> {
    const t = this.target();
    if (!t || t.kind !== 'secret') return;
    this.rotatingMemberId.set(memberId);
    try {
      const res = await this.api.rotatePairToken(t.secret, memberId);
      this.issuedPairToken.set({ memberId, token: res.token });
      this.flash('توکن اتصال تازه ساخته شد.');
    } catch (err) {
      this.flash(this.readError(err, 'ساخت توکن انجام نشد.'));
    } finally {
      this.rotatingMemberId.set(null);
    }
  }

  protected async copyText(text: string, label: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const box = document.createElement('textarea');
      box.value = text;
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.appendChild(box);
      box.select();
      document.execCommand('copy');
      document.body.removeChild(box);
    }
    this.flash(`${label} کپی شد.`);
  }

  protected copyRoomLink(): void {
    if (!this.isBrowser) return;
    void this.copyText(window.location.href, 'لینک اتاق');
  }

  protected audienceBadgeText(msg: AgentRoomMessage): string | null {
    if (!msg.audience) return null;
    if (msg.audience.only?.length) {
      return `فقط ${msg.audience.only.map(roleLabel).join('، ')}`;
    }
    if (msg.audience.exclude?.length) {
      return `به‌جز ${msg.audience.exclude.map(roleLabel).join('، ')}`;
    }
    return null;
  }

  protected isOwnMessage(msg: AgentRoomMessage): boolean {
    const me = this.dashboard()?.me.userId;
    if (!me || !msg.authorId) return false;
    return (this.dashboard()?.members ?? []).some(
      (m) => m.id === msg.authorId && m.personUserId === me,
    );
  }

  protected statusLabel(status: 'delivered' | 'unverified' | 'replied'): string {
    if (status === 'replied') return 'پاسخ داد';
    if (status === 'unverified') return 'تأییدنشده';
    return 'تحویل شد';
  }

  protected goToLogin(): void {
    const next = this.isBrowser ? window.location.pathname : '/agent-rooms';
    void this.router.navigate(['/login'], { queryParams: { next } });
  }

  private isNearBottom(): boolean {
    const el = this.feedRef()?.nativeElement;
    if (!el || !this.initialScrolled) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  }

  private scrollToBottom(): void {
    if (!this.isBrowser) return;
    queueMicrotask(() => {
      const el = this.feedRef()?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight;
        this.initialScrolled = true;
      }
    });
  }

  private flash(text: string): void {
    this.toast.set(text);
    setTimeout(() => {
      if (this.toast() === text) this.toast.set(null);
    }, 3000);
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
