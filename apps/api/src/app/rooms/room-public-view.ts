import { Room, RoomVisibility } from '../database/entities/room.entity';

/** Never expose passcode hashes to clients. */
export interface RoomPublicView {
  slug: string;
  name: string;
  visibility: RoomVisibility;
}

export function toRoomPublicView(room: Room): RoomPublicView {
  return {
    slug: room.slug,
    name: room.name,
    visibility: room.visibility,
  };
}