import { roomLayout } from './room-layout';
const camera = {
  sid: 'a',
  isLocal: false,
  screen: false,
  camera: true,
  speaking: false,
  level: 0,
};
const avatar = { ...camera, sid: 'b', camera: false, speaking: true };
describe('room layout', () => {
  it('keeps the only camera large even when an avatar speaks', () => {
    const layout = roomLayout([avatar, camera]);
    expect(layout.focus).toBe('a');
    expect(layout.avatars).toEqual(new Set(['b']));
  });
  it('prioritizes sharing over the loudest camera', () => {
    const speaking = { ...camera, speaking: true, level: 0.9 };
    const other = { ...speaking, sid: 'c', level: 0.4 };
    expect(roomLayout([other, speaking]).focus).toBe('a');
    expect(
      roomLayout([other, speaking, { ...avatar, screen: true }]).focus,
    ).toBe('b');
  });
  it('returns to a gallery without a speaker or share', () => {
    expect(roomLayout([camera, { ...camera, sid: 'c' }])).toMatchObject({
      focus: undefined,
      columns: 2,
    });
    expect(roomLayout([avatar]).focus).toBeUndefined();
  });
});

describe('one-to-one stage', () => {
  const self = { ...camera, isLocal: true, speaking: true, level: 1 };
  const peer = { ...camera, sid: 'peer' };
  it('keeps the peer on stage while I speak or either camera is off', () => {
    for (const local of [self, { ...self, camera: false }]) {
      for (const remote of [peer, avatar]) {
        expect(roomLayout([remote, local])).toMatchObject({
          focus: remote.sid,
          floating: local.sid,
        });
      }
    }
  });
  it('never shrinks my presentation into a preview', () => {
    const layout = roomLayout([{ ...self, screen: true }, peer]);
    expect(layout.focus).toBe(self.sid);
    expect(layout.floating).toBeUndefined();
  });
  it('keeps a remote presentation on stage', () => {
    expect(roomLayout([self, { ...peer, screen: true }]).floating).toBe(
      self.sid,
    );
  });
  it('leaves floating mode for groups and solo calls', () => {
    expect(roomLayout([self, peer, avatar]).floating).toBeUndefined();
    expect(roomLayout([self]).floating).toBeUndefined();
  });
});
