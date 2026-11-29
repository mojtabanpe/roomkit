import { TestBed } from '@angular/core/testing';
import { EventEmitter } from 'events';
import { RoomEvent, Track } from 'livekit-client';
import { MeetingsService } from './meetings.service';
import { applySubscriptionPolicy, RoomService } from './room.service';
import { TokenService } from './token.service';

/** A remote publication that records what was asked of it. */
class FakePub {
  isDesired = false;
  calls: boolean[] = [];
  constructor(readonly source: Track.Source) {}
  setSubscribed(v: boolean) {
    this.isDesired = v;
    this.calls.push(v);
  }
}

function remote(identity: string, sources: Track.Source[]) {
  const pubs = new Map(
    sources.map((s, i) => [`${identity}-${i}`, new FakePub(s)]),
  );
  return {
    identity,
    isLocal: false,
    joinedAt: new Date(),
    trackPublications: pubs,
    pub: (s: Track.Source) =>
      [...pubs.values()].find((p) => p.source === s) as FakePub,
  };
}

/** Local publications have no setSubscribed — calling it is the original bug. */
const local = {
  identity: 'me',
  isLocal: true,
  joinedAt: new Date(),
  trackPublications: new Map([['me-cam', { source: Track.Source.Camera }]]),
  isMicrophoneEnabled: false,
  isCameraEnabled: false,
  isScreenShareEnabled: false,
  setMicrophoneEnabled: jest.fn(),
  setCameraEnabled: jest.fn(),
};

let fakeRoom: FakeRoom;
let preExisting: ReturnType<typeof remote>[] = [];

class FakeRoom extends EventEmitter {
  localParticipant = local;
  remoteParticipants = new Map<string, ReturnType<typeof remote>>();
  async connect() {
    // The server's join response: people already in the room. livekit-client
    // fires no TrackPublished for these.
    for (const p of preExisting) this.remoteParticipants.set(p.identity, p);
  }
  registerTextStreamHandler() {
    return undefined;
  }
  getParticipantByIdentity(id: string) {
    return id === local.identity ? local : this.remoteParticipants.get(id);
  }
}

jest.mock('livekit-client', () => ({
  ...jest.requireActual('livekit-client'),
  Room: jest.fn().mockImplementation(() => (fakeRoom = new FakeRoom())),
}));

const { Microphone: MIC, Camera: CAM, ScreenShare: SCREEN } = Track.Source;

describe('applySubscriptionPolicy', () => {
  it('skips the local participant instead of throwing', () => {
    expect(() =>
      applySubscriptionPolicy([local as never], () => true),
    ).not.toThrow();
  });

  it('subscribes mics and screen shares, cameras only when wanted', () => {
    const a = remote('a', [MIC, CAM, SCREEN]);
    const b = remote('b', [MIC, CAM]);
    applySubscriptionPolicy([a, b], (id) => id === 'a');
    expect([
      a.pub(MIC).isDesired,
      a.pub(CAM).isDesired,
      a.pub(SCREEN).isDesired,
    ]).toEqual([true, true, true]);
    expect([b.pub(MIC).isDesired, b.pub(CAM).isDesired]).toEqual([true, false]);
  });

  it('sends only changes', () => {
    const a = remote('a', [MIC, CAM]);
    expect(applySubscriptionPolicy([a], () => true)).toBe(2);
    expect(applySubscriptionPolicy([a], () => true)).toBe(0);
    expect(a.pub(MIC).calls).toEqual([true]);
  });

  it('keeps going when one publication throws', () => {
    const a = remote('a', [MIC]);
    a.pub(MIC).setSubscribed = () => {
      throw new Error('boom');
    };
    const b = remote('b', [MIC]);
    const errors: string[] = [];
    applySubscriptionPolicy(
      [a, b],
      () => true,
      (_e, id) => errors.push(id),
    );
    expect(errors).toEqual(['a']);
    expect(b.pub(MIC).isDesired).toBe(true);
  });
});

describe('RoomService subscriptions', () => {
  let rs: RoomService;

  async function join() {
    await rs.join('r', 'me', 'Me', {
      mic: false,
      cam: false,
      tokenResponse: {
        token: 't',
        serverUrl: 'wss://x',
        room: 'r',
        identity: 'me',
      },
    });
  }

  beforeEach(() => {
    preExisting = [];
    TestBed.configureTestingModule({
      providers: [
        RoomService,
        { provide: TokenService, useValue: {} },
        {
          provide: MeetingsService,
          useValue: new Proxy(
            {},
            { get: () => jest.fn().mockResolvedValue(null) },
          ),
        },
      ],
    });
    rs = TestBed.inject(RoomService);
  });

  it('a late joiner gets existing mics right after connect, without any event', async () => {
    const teacher = remote('teacher', [MIC, CAM]);
    const student = remote('student', [MIC]);
    preExisting = [teacher, student];
    await join();
    expect(teacher.pub(MIC).isDesired).toBe(true);
    expect(student.pub(MIC).isDesired).toBe(true);
    expect(teacher.pub(CAM).isDesired).toBe(false); // tile not on screen yet
  });

  it('subscribes cameras as tiles appear and unsubscribes hidden ones', async () => {
    const a = remote('a', [MIC, CAM]);
    preExisting = [a];
    await join();
    rs.setTileVisible('a', true);
    expect(a.pub(CAM).isDesired).toBe(true);
    rs.setTileVisible('a', false);
    expect(a.pub(CAM).isDesired).toBe(false);
    expect(a.pub(MIC).isDesired).toBe(true); // audio stays
  });

  it('ignores the local tile', async () => {
    await join();
    expect(() => rs.setTileVisible('me', true)).not.toThrow();
  });

  it('keeps an off-screen active speaker camera, never touching the local one', async () => {
    const a = remote('a', [MIC, CAM]);
    preExisting = [a];
    await join();
    expect(() =>
      fakeRoom.emit(RoomEvent.ActiveSpeakersChanged, [local, a]),
    ).not.toThrow();
    expect(a.pub(CAM).isDesired).toBe(true);
    fakeRoom.emit(RoomEvent.ActiveSpeakersChanged, []);
    expect(a.pub(CAM).isDesired).toBe(false);
  });

  it('resubscribes after a reconnect', async () => {
    const a = remote('a', [MIC, CAM]);
    preExisting = [a];
    await join();
    rs.setTileVisible('a', true);
    // Publications came back unsubscribed (e.g. re-created after a resume).
    a.pub(MIC).isDesired = false;
    a.pub(CAM).isDesired = false;
    fakeRoom.emit(RoomEvent.Reconnected);
    expect(a.pub(MIC).isDesired).toBe(true);
    expect(a.pub(CAM).isDesired).toBe(true);
  });

  it('handles people and tracks that arrive later', async () => {
    await join();
    const late = remote('late', [MIC]);
    fakeRoom.remoteParticipants.set('late', late);
    fakeRoom.emit(RoomEvent.ParticipantConnected, late);
    expect(late.pub(MIC).isDesired).toBe(true);

    const cam = new FakePub(CAM);
    late.trackPublications.set('late-cam', cam);
    rs.setTileVisible('late', true);
    cam.isDesired = false;
    fakeRoom.emit(RoomEvent.TrackPublished, cam, late);
    expect(cam.isDesired).toBe(true);
  });
});
