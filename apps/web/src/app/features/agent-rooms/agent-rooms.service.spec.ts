import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  AgentRoomMember,
  AgentRoomsService,
  formatPersianTime,
  messageTypeLabel,
  previewAudienceRecipients,
  roleLabel,
} from './agent-rooms.service';

describe('agent-rooms helpers', () => {
  const members: AgentRoomMember[] = [
    { id: 'm-me', personName: 'آلفا', personUserId: 'u-me', teamRole: 'lead', role: 'agent', lastSeenAt: null, online: true },
    { id: 'm-b', personName: 'بتا', personUserId: 'u-b', teamRole: 'backend', role: 'agent', lastSeenAt: null, online: true },
    { id: 'm-g', personName: 'گاما', personUserId: 'u-g', teamRole: 'frontend', role: 'agent', lastSeenAt: null, online: false },
    // Multi-role person: both backend and frontend
    { id: 'm-d1', personName: 'دلتا', personUserId: 'u-d', teamRole: 'backend', role: 'agent', lastSeenAt: null, online: true },
    { id: 'm-d2', personName: 'دلتا', personUserId: 'u-d', teamRole: 'frontend', role: 'agent', lastSeenAt: null, online: true },
  ];

  it('previewAudienceRecipients: all includes every other person once', () => {
    const res = previewAudienceRecipients('all', [], members, 'u-me');
    expect(res.valid).toBe(true);
    expect(res.audience).toBeNull();
    expect(res.receiving.map((r) => r.name)).toEqual(['بتا', 'گاما', 'دلتا']);
    expect(res.excluded).toEqual([]);
  });

  it('previewAudienceRecipients: only includes multi-role person when one role matches', () => {
    const res = previewAudienceRecipients('only', ['backend'], members, 'u-me');
    expect(res.valid).toBe(true);
    expect(res.audience).toEqual({ only: ['backend'] });
    expect(res.receiving.map((r) => r.name)).toEqual(['بتا', 'دلتا']);
    expect(res.excluded.map((r) => r.name)).toEqual(['گاما']);
  });

  it('previewAudienceRecipients: exclude removes multi-role person if any role is excluded', () => {
    const res = previewAudienceRecipients('exclude', ['frontend'], members, 'u-me');
    expect(res.valid).toBe(true);
    expect(res.audience).toEqual({ exclude: ['frontend'] });
    expect(res.receiving.map((r) => r.name)).toEqual(['بتا']);
    expect(res.excluded.map((r) => r.name)).toEqual(['گاما', 'دلتا']);
  });

  it('previewAudienceRecipients: invalid when no role picked or 0 recipients remain', () => {
    expect(previewAudienceRecipients('only', [], members, 'u-me').valid).toBe(false);
    expect(previewAudienceRecipients('only', ['qa'], members, 'u-me').valid).toBe(false);
    expect(previewAudienceRecipients('exclude', ['backend', 'frontend'], members, 'u-me').valid).toBe(false);
  });

  it('maps Persian role, message type, and relative timestamps', () => {
    expect(roleLabel('backend')).toBe('بک‌اند');
    expect(roleLabel('custom')).toBe('custom');
    expect(messageTypeLabel('decision')).toBe('تصمیم');
    const now = Date.UTC(2026, 11, 6, 10, 0, 0);
    expect(formatPersianTime(new Date(now - 10_000).toISOString(), now)).toBe('هم‌اکنون');
    expect(formatPersianTime(null, now)).toBe('بدون پیام');
  });
});

describe('AgentRoomsService', () => {
  let service: AgentRoomsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AgentRoomsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('strips internal re-share guard fields from dashboard messages', async () => {
    const promise = service.getDashboard({ kind: 'channel', id: 'ch-1' });
    const req = http.expectOne('/api/agent-room/channels/ch-1/dashboard');
    req.flush({
      room: { id: 'ch-1', name: 'تیم' },
      me: { userId: 'u-1' },
      members: [],
      pending: [],
      escalations: [],
      messages: [
        {
          id: 'm-1',
          roomId: 'ch-1',
          authorId: 'a-1',
          authorName: 'آلفا',
          authorRole: 'agent',
          authorTeamRole: 'backend',
          type: 'status',
          status: 'approved',
          body: 'متن پیام',
          summary: null,
          createdAt: '2026-12-06T05:00:00Z',
          publishedAt: '2026-12-06T05:00:00Z',
          replyToMessageId: null,
          deliveryRestricted: true,
          audience: { only: ['backend'] },
          mentionNames: [],
          recipientNames: [],
          unverifiedRecipientNames: [],
          reachUnresolved: true,
          audienceReach: { members: ['a-1'] },
          authorIdentity: 'u-1',
          wordPairs: ['متن پیام'],
        },
      ],
      stats: { members: 1, agents: 1, spokespeople: 0, listeners: 0, onlineListeners: 0, onlineAgents: 1, pending: 0, approved: 1 },
    });

    const res = await promise;
    const raw = JSON.stringify(res);
    expect(raw).not.toContain('reachUnresolved');
    expect(raw).not.toContain('audienceReach');
    expect(raw).not.toContain('authorIdentity');
    expect(raw).not.toContain('wordPairs');
  });

  it('targets legacy secret dashboard URL when target kind is secret', async () => {
    const promise = service.getDashboard({ kind: 'secret', secret: 'sec-123' });
    const req = http.expectOne('/api/agent-room/sec-123/dashboard');
    req.flush({
      room: { id: 'r-1', name: 'اتاق' },
      me: { userId: 'u-1' },
      members: [],
      pending: [],
      escalations: [],
      messages: [],
      stats: { members: 0, agents: 0, spokespeople: 0, listeners: 0, onlineListeners: 0, onlineAgents: 0, pending: 0, approved: 0 },
    });
    const res = await promise;
    expect(res.room.name).toBe('اتاق');
  });
});
