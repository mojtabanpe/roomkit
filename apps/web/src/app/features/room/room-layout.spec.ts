import { roomLayout } from './room-layout';
const camera = {
  sid: 'a',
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
