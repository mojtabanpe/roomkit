import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export const MCP_PUBLIC_URL = 'https://roomkit-mcp-proxy.memnpe.workers.dev/mcp';

export type AudienceMode = 'all' | 'only' | 'exclude';

export interface MessageAudience {
  only?: string[];
  exclude?: string[];
}

export interface AgentConnectionStatus {
  hasToken: boolean;
  lastSeenAt: string | null;
}

export interface AgentChannelSummary {
  id: string;
  name: string;
  teamName: string | null;
  personName: string;
  teamRole: string;
  role: string;
  pending: number;
  members: number;
  lastMessageAt: string | null;
}

export interface AgentHubResponse {
  connection: AgentConnectionStatus;
  channels: AgentChannelSummary[];
}

export interface AgentRoomMember {
  id: string;
  personName: string;
  personUserId: string | null;
  teamRole: string;
  role: string;
  lastSeenAt: string | null;
  online: boolean;
}

export interface RecipientStatus {
  name: string | null;
  teamRole: string | null;
  status: 'delivered' | 'unverified' | 'replied';
}

export interface AgentRoomMessage {
  id: string;
  roomId: string;
  authorId: string | null;
  authorName: string;
  authorRole: string | null;
  authorTeamRole: string | null;
  type: 'status' | 'question' | 'answer' | 'decision' | string;
  status: string;
  body: string;
  summary: string | null;
  createdAt: string;
  publishedAt: string | null;
  replyToMessageId: string | null;
  deliveryRestricted: boolean;
  audience: MessageAudience | null;
  ownerView?: boolean;
  mentionNames: string[];
  recipientNames: string[];
  unverifiedRecipientNames: string[];
  recipientStatuses?: RecipientStatus[];
}

export interface AgentEscalation {
  id: string;
  body: string;
  authorName: string;
  createdAt: string;
  reason: string | null;
  draftReply: string | null;
}

export interface AgentDashboardStats {
  members: number;
  agents: number;
  spokespeople: number;
  listeners: number;
  onlineListeners: number;
  onlineAgents: number;
  pending: number;
  approved: number;
}

export interface AgentDashboardResponse {
  room: { id: string; name: string };
  me: { userId: string };
  members: AgentRoomMember[];
  pending: AgentRoomMessage[];
  escalations: AgentEscalation[];
  messages: AgentRoomMessage[];
  stats: AgentDashboardStats;
}

export type RoomTarget =
  | { kind: 'channel'; id: string }
  | { kind: 'secret'; secret: string };

export interface AudiencePreview {
  receiving: Array<{ name: string; teamRole: string }>;
  excluded: Array<{ name: string; teamRole: string }>;
  audience: MessageAudience | null;
  valid: boolean;
}

const ROLE_LABELS: Record<string, string> = {
  lead: 'تک‌لید',
  backend: 'بک‌اند',
  frontend: 'فرانت‌اند',
  qa: 'تست',
  pm: 'مدیر محصول',
  design: 'طراحی',
  devops: 'دواپس',
  marketing: 'بازاریابی',
};

const MESSAGE_TYPE_LABELS: Record<string, string> = {
  status: 'وضعیت',
  question: 'پرسش',
  answer: 'پاسخ',
  decision: 'تصمیم',
};

export const DEFAULT_TEAM_ROLES = [
  { value: 'lead', label: 'تک‌لید' },
  { value: 'backend', label: 'بک‌اند' },
  { value: 'frontend', label: 'فرانت‌اند' },
  { value: 'qa', label: 'تست' },
  { value: 'pm', label: 'مدیر محصول' },
] as const;

export function roleLabel(role: string | null | undefined): string {
  if (!role) return 'عضو';
  const key = role.trim().toLowerCase();
  return ROLE_LABELS[key] ?? role;
}

export function messageTypeLabel(type: string | null | undefined): string {
  if (!type) return 'پیام';
  return MESSAGE_TYPE_LABELS[type] ?? type;
}

/**
 * Live preview of who will receive (and who will not see) a message sent with
 * the chosen audience mode and roles. Mirrors the server's multi-role person
 * rule: for `exclude`, any excluded role removes that person; for `only`, one
 * matching role includes them. The sender themselves is omitted from recipients.
 */
export function previewAudienceRecipients(
  mode: AudienceMode,
  selectedRoles: readonly string[],
  members: readonly AgentRoomMember[],
  myUserId: string | null,
): AudiencePreview {
  const normalized = [...new Set(selectedRoles.map((r) => r.trim().toLowerCase()).filter(Boolean))];
  const others = members.filter((m) => !myUserId || m.personUserId !== myUserId);

  // Group member rows by person so multi-role people follow the server rule.
  const byPerson = new Map<string, { name: string; roles: Set<string> }>();
  for (const m of others) {
    const key = m.personUserId ?? `member:${m.id}`;
    const existing = byPerson.get(key);
    const role = m.teamRole.trim().toLowerCase();
    if (existing) {
      existing.roles.add(role);
    } else {
      byPerson.set(key, { name: m.personName, roles: new Set([role]) });
    }
  }

  if (mode === 'all') {
    const receiving = [...byPerson.values()].map((p) => ({
      name: p.name,
      teamRole: [...p.roles].map(roleLabel).join('، '),
    }));
    return { receiving, excluded: [], audience: null, valid: true };
  }

  if (normalized.length === 0) {
    return { receiving: [], excluded: [], audience: null, valid: false };
  }

  const chosen = new Set(normalized);
  const receiving: Array<{ name: string; teamRole: string }> = [];
  const excluded: Array<{ name: string; teamRole: string }> = [];

  for (const person of byPerson.values()) {
    const roles = [...person.roles];
    const allowed =
      mode === 'only'
        ? roles.some((r) => chosen.has(r))
        : roles.every((r) => !chosen.has(r));
    const entry = { name: person.name, teamRole: roles.map(roleLabel).join('، ') };
    if (allowed) receiving.push(entry);
    else excluded.push(entry);
  }

  const audience: MessageAudience = mode === 'only' ? { only: normalized } : { exclude: normalized };
  return { receiving, excluded, audience, valid: receiving.length > 0 };
}

/** Formats an ISO timestamp into a concise Persian relative/clock label. */
export function formatPersianTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'بدون پیام';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((now - date.getTime()) / 1000);
  if (diffSec < 45) return 'هم‌اکنون';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin.toLocaleString('fa-IR')} دقیقه پیش`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr.toLocaleString('fa-IR')} ساعت پیش`;
  return date.toLocaleDateString('fa-IR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function stripInternalMessageFields(msg: AgentRoomMessage): AgentRoomMessage {
  const clean = { ...msg } as Record<string, unknown>;
  delete clean['reachUnresolved'];
  delete clean['audienceReach'];
  delete clean['authorIdentity'];
  delete clean['wordPairs'];
  return clean as unknown as AgentRoomMessage;
}

@Injectable({ providedIn: 'root' })
export class AgentRoomsService {
  private readonly http = inject(HttpClient);

  getHub(): Promise<AgentHubResponse> {
    return firstValueFrom(this.http.get<AgentHubResponse>('/api/agent-room/hub'));
  }

  rotateConnectionToken(): Promise<{ token: string; mcpUrl?: string }> {
    return firstValueFrom(
      this.http.post<{ token: string; mcpUrl?: string }>('/api/agent-room/connection-token', {}),
    );
  }

  createChannel(input: {
    name: string;
    teamName?: string;
    teamRole?: string;
  }): Promise<{ id: string; name: string }> {
    return firstValueFrom(
      this.http.post<{ id: string; name: string }>('/api/agent-room/channels', input),
    );
  }

  inviteMember(
    channelId: string,
    input: { email: string; teamRole?: string },
  ): Promise<{ id: string; personName: string; teamRole: string }> {
    return firstValueFrom(
      this.http.post<{ id: string; personName: string; teamRole: string }>(
        `/api/agent-room/channels/${encodeURIComponent(channelId)}/members`,
        input,
      ),
    );
  }

  async getDashboard(target: RoomTarget): Promise<AgentDashboardResponse> {
    const base = this.basePath(target);
    const data = await firstValueFrom(this.http.get<AgentDashboardResponse>(`${base}/dashboard`));
    return {
      ...data,
      messages: (data.messages ?? []).map(stripInternalMessageFields),
      pending: (data.pending ?? []).map(stripInternalMessageFields),
    };
  }

  async sendChannelMessage(
    channelId: string,
    input: {
      type: 'status' | 'question' | 'answer' | 'decision';
      body: string;
      audience?: MessageAudience;
    },
  ): Promise<{ message: AgentRoomMessage }> {
    const res = await firstValueFrom(
      this.http.post<{ message: AgentRoomMessage }>(
        `/api/agent-room/channels/${encodeURIComponent(channelId)}/messages`,
        input,
      ),
    );
    return { message: stripInternalMessageFields(res.message) };
  }

  approveDraft(target: RoomTarget, draftId: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${this.basePath(target)}/drafts/${encodeURIComponent(draftId)}/approve`, {}),
    );
  }

  rejectDraft(target: RoomTarget, draftId: string, reason?: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${this.basePath(target)}/drafts/${encodeURIComponent(draftId)}/reject`, {
        ...(reason ? { reason } : {}),
      }),
    );
  }

  rotatePairToken(secret: string, memberId: string): Promise<{ token: string }> {
    return firstValueFrom(
      this.http.post<{ token: string }>(
        `/api/agent-room/${encodeURIComponent(secret)}/members/${encodeURIComponent(memberId)}/pair-token`,
        {},
      ),
    );
  }

  private basePath(target: RoomTarget): string {
    return target.kind === 'channel'
      ? `/api/agent-room/channels/${encodeURIComponent(target.id)}`
      : `/api/agent-room/${encodeURIComponent(target.secret)}`;
  }
}
