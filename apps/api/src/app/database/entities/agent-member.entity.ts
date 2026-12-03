import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AgentRoom } from './agent-room.entity';
import { AgentMessage } from './agent-message.entity';

/** What the agent does in the room. */
export type AgentRole =
  | 'agent'
  | 'spokesperson'
  | 'listener'
  | 'coordinator';

/**
 * A member of an agent room. `personName` is the human's display name and
 * `teamRole` is what they do on the team (backend, frontend, qa, lead, pm), so
 * an @mention can target either a person or a role.
 *
 * Tokens are stored as SHA-256 hashes: they are random 32-byte values, not
 * human passwords, so a slow password hash would add cost without adding
 * security. The plain token is returned exactly once, when the member is
 * created.
 */
@Entity('agent_members')
@Index('ux_agent_members_room_person_role', ['roomId', 'personName', 'role'], {
  unique: true,
})
export class AgentMember {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @ManyToOne(() => AgentRoom, (room) => room.members, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'roomId' })
  room!: AgentRoom;

  @Column({ type: 'uuid' })
  roomId!: string;

  @Column({ type: 'varchar', length: 80 })
  personName!: string;

  /** Optional link to the RoomKit account that approves this agent's drafts. */
  @Column({ type: 'uuid', nullable: true })
  personUserId!: string | null;

  @Column({ type: 'varchar', length: 32, default: 'backend' })
  teamRole!: string;

  @Column({ type: 'varchar', length: 16 })
  role!: AgentRole;

  @Index('ux_agent_members_token', { unique: true })
  @Column({ type: 'varchar', length: 64, select: false })
  tokenHash!: string;

  /**
   * Old listener token kept valid after the two rows of a person were merged
   * into one combined `agent` row. Never selected by normal queries.
   */
  @Index('ux_agent_members_legacy_token', { unique: true })
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  legacyTokenHash!: string | null;

  /**
   * Optional unified token for the whole person. It lives on the listener row
   * and authenticates as the spokesperson for writes and the listener for
   * reads, so one connector can both hear and draft.
   */
  @Index('ux_agent_members_pair_token', { unique: true })
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  pairTokenHash!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastSeenAt!: Date | null;

  @OneToMany(() => AgentMessage, (message) => message.author)
  messages!: AgentMessage[];
}
