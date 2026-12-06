import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService, AuthUser } from '../../core/auth.service';
import { AgentRoomsHub } from './agent-rooms-hub';
import { AgentHubResponse, AgentRoomsService } from './agent-rooms.service';

describe('AgentRoomsHub', () => {
  const userSig = signal<AuthUser | null>(null);
  const authMock = {
    user: userSig,
    ready: signal(true),
    isLoggedIn: () => userSig() !== null,
    restore: jest.fn().mockResolvedValue(undefined),
    logout: jest.fn(() => userSig.set(null)),
  };

  const hubData: AgentHubResponse = {
    connection: { hasToken: true, lastSeenAt: '2026-12-06T05:00:00Z' },
    channels: [
      {
        id: 'ch-1',
        name: 'کانال هسته',
        teamName: 'فنی',
        personName: 'مجتبی',
        teamRole: 'lead',
        role: 'agent',
        pending: 2,
        members: 4,
        lastMessageAt: '2026-12-06T05:10:00Z',
      },
      {
        id: 'ch-2',
        name: 'کانال طراحی',
        teamName: 'محصول',
        personName: 'مجتبی',
        teamRole: 'pm',
        role: 'agent',
        pending: 0,
        members: 3,
        lastMessageAt: null,
      },
    ],
  };

  const apiMock = {
    getHub: jest.fn().mockResolvedValue(hubData),
    createChannel: jest.fn(),
    rotateConnectionToken: jest.fn(),
    inviteMember: jest.fn(),
  };

  beforeEach(async () => {
    userSig.set(null);
    jest.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [AgentRoomsHub],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
        { provide: AgentRoomsService, useValue: apiMock },
      ],
    }).compileComponents();
  });

  it('shows login gate when signed out', async () => {
    const fixture = TestBed.createComponent(AgentRoomsHub);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('با حساب روم‌کیت وارد شوید');
    expect(apiMock.getHub).not.toHaveBeenCalled();
  });

  it('renders channels first and keeps MCP connection drawer collapsed by default', async () => {
    userSig.set({ id: 'u-1', email: 'a@b.ir', username: 'a', displayName: 'مجتبی' });
    const fixture = TestBed.createComponent(AgentRoomsHub);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('کانال‌های من');
    expect(text).toContain('کانال هسته');
    expect(text).toContain('کانال طراحی');
    expect(fixture.nativeElement.querySelector('.connect-panel')).toBeNull();
  });
});
