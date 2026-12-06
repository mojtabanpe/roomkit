import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { AuthService, AuthUser } from '../../core/auth.service';
import { AgentRoomView } from './agent-room-view';
import { AgentDashboardResponse, AgentRoomsService } from './agent-rooms.service';

describe('AgentRoomView', () => {
  const userSig = signal<AuthUser | null>({
    id: 'u-me',
    email: 'me@roomkit.ir',
    username: 'me',
    displayName: 'آلفا',
  });
  const authMock = {
    user: userSig,
    ready: signal(true),
    isLoggedIn: () => userSig() !== null,
    restore: jest.fn().mockResolvedValue(undefined),
  };

  const dashboardData: AgentDashboardResponse = {
    room: { id: 'ch-1', name: 'کانال مهندسی' },
    me: { userId: 'u-me' },
    members: [
      { id: 'm-1', personName: 'آلفا', personUserId: 'u-me', teamRole: 'lead', role: 'agent', lastSeenAt: null, online: true },
      { id: 'm-2', personName: 'بتا', personUserId: 'u-b', teamRole: 'backend', role: 'agent', lastSeenAt: null, online: true },
      { id: 'm-3', personName: 'گاما', personUserId: 'u-g', teamRole: 'frontend', role: 'agent', lastSeenAt: null, online: false },
    ],
    pending: [],
    escalations: [],
    messages: [
      {
        id: 'msg-1',
        roomId: 'ch-1',
        authorId: 'm-2',
        authorName: 'بتا',
        authorRole: 'agent',
        authorTeamRole: 'backend',
        type: 'status',
        status: 'approved',
        body: 'گزارش پایگاه داده آماده است.',
        summary: null,
        createdAt: '2026-12-06T05:00:00Z',
        publishedAt: '2026-12-06T05:00:00Z',
        replyToMessageId: null,
        deliveryRestricted: true,
        audience: { only: ['backend'] },
        mentionNames: [],
        recipientNames: ['بتا'],
        unverifiedRecipientNames: ['گاما'],
      },
    ],
    stats: {
      members: 3,
      agents: 3,
      spokespeople: 0,
      listeners: 0,
      onlineListeners: 0,
      onlineAgents: 2,
      pending: 0,
      approved: 1,
    },
  };

  const apiMock = {
    getDashboard: jest.fn().mockResolvedValue(dashboardData),
    sendChannelMessage: jest.fn().mockResolvedValue({ message: dashboardData.messages[0] }),
    approveDraft: jest.fn(),
    rejectDraft: jest.fn(),
    inviteMember: jest.fn(),
    rotatePairToken: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [AgentRoomView],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
        { provide: AgentRoomsService, useValue: apiMock },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ id: 'ch-1' }) } },
        },
      ],
    }).compileComponents();
  });

  it('renders conversation, audience/unverified badges, and never leaks internal field names', async () => {
    const fixture = TestBed.createComponent(AgentRoomView);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('کانال مهندسی');
    expect(text).toContain('گزارش پایگاه داده آماده است.');
    expect(text).toContain('فقط بک‌اند');
    expect(text).toContain('تحویل تأییدنشده');
    for (const internal of ['reachUnresolved', 'audienceReach', 'authorIdentity', 'wordPairs']) {
      expect(text).not.toContain(internal);
    }
    fixture.destroy();
  });

  it('updates live recipient preview when switching audience mode and selecting roles', async () => {
    const fixture = TestBed.createComponent(AgentRoomView);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const comp = fixture.componentInstance as unknown as {
      setAudienceMode: (m: 'all' | 'only' | 'exclude') => void;
      toggleRole: (r: string) => void;
    };
    comp.setAudienceMode('only');
    comp.toggleRole('backend');
    fixture.detectChanges();

    const preview = fixture.nativeElement.querySelector('.recipient-preview')?.textContent as string;
    expect(preview).toContain('بتا');
    expect(preview).toContain('پنهان از');
    expect(preview).toContain('گاما');
    fixture.destroy();
  });

  it('keeps attention strip collapsed by default and uses a pure-Persian composer placeholder', async () => {
    apiMock.getDashboard.mockResolvedValueOnce({
      ...dashboardData,
      escalations: [
        {
          id: 'esc-1',
          body: 'پیام نیازمند بررسی',
          authorName: 'بتا',
          createdAt: '2026-12-06T05:05:00Z',
          reason: 'تحویل تأییدنشده',
          draftReply: null,
        },
      ],
    });
    const fixture = TestBed.createComponent(AgentRoomView);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.attention-strip')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.attention-list')).toBeNull();
    const textarea = fixture.nativeElement.querySelector('.composer-textarea') as HTMLTextAreaElement;
    expect(textarea.placeholder).toBe('پیام خود را بنویسید…');
    expect(textarea.placeholder).not.toContain('Ctrl');
    fixture.destroy();
  });
});
