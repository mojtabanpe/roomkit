export interface TileState {
  sid: string;
  isLocal: boolean;
  screen: boolean;
  camera: boolean;
  speaking: boolean;
  level: number;
}

export function roomLayout(tiles: TileState[]) {
  const self = tiles.length === 2 ? tiles.find((t) => t.isLocal) : undefined;
  const peer = self ? tiles.find((t) => !t.isLocal) : undefined;
  const videos = tiles.filter((t) => t.screen || t.camera);
  const speakers = videos.filter((t) => t.speaking);
  const focus =
    videos.find((t) => t.screen) ??
    peer ??
    speakers.sort((a, b) => b.level - a.level)[0] ??
    (videos.length === 1 ? videos[0] : undefined);
  const count = focus ? tiles.length - 1 : videos.length || tiles.length;
  return {
    focus: focus?.sid,
    floating: peer && focus === peer ? self?.sid : undefined,
    avatars: new Set(
      tiles.filter((t) => !t.screen && !t.camera).map((t) => t.sid),
    ),
    columns: Math.max(1, Math.ceil(Math.sqrt(count))),
  };
}
