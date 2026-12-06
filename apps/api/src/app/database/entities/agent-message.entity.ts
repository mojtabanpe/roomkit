import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AgentRoom } from './agent-room.entity';
import { AgentMember } from './agent-member.entity';

export type AgentMessageType =
  | 'announcement'
  | 'change'
  | 'question'
  | 'answer'
  | 'blocker'
  | 'status'
  | 'decision'
  | 'correction';

/**
 * A message only exists in the room after a human approved it. Agents create
 * `pending` rows; the approval endpoint flips them to `approved` or `rejected`.
 * Nothing is ever hard-deleted: a correction is a new message that points at
 * the old one.
 */
export type AgentMessageStatus = 'pending' | 'approved' | 'rejected';

/** A part of the message that has its own audience, e.g. frontend vs qa. */
export interface AgentMessageSection {
  audience: string;
  text: string;
  memberIds?: string[];
}

/**
 * Roles chosen by the sender in a structured way. When set, the server
 * delivers only to members whose team role passes it; no model vote can add
 * a role back. Stored normalised (lower-case team roles of the channel).
 */
export interface AgentMessageAudience {
  only?: string[];
  exclude?: string[];
}

export interface AgentMessageAudienceReach {
  members: string[];
  people: string[];
  author: string | null;
  owner: string | null;
  /**
   * Identities of every recipient, also `unverified` ones (user id; for a
   * member without an account `member:<id>` and `name:<roomId>:<name>`), so
   * the re-share guard finds what a person received with any membership.
   */
  received?: string[];
}

@Entity('agent_messages')
@Index('ux_agent_messages_idempotency', ['roomId', 'authorId', 'idempotencyKey'], {
  unique: true,
  where: '"idempotencyKey" IS NOT NULL',
})
@Index('ix_agent_messages_room_status_created', ['roomId', 'status', 'createdAt'])
export class AgentMessage {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @ManyToOne(() => AgentRoom, (room) => room.messages, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'roomId' })
  room!: AgentRoom;

  @Column({ type: 'uuid' })
  roomId!: string;

  @ManyToOne(() => AgentMember, (member) => member.messages, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'authorId' })
  author!: AgentMember | null;

  @Column({ type: 'uuid', nullable: true })
  authorId!: string | null;

  /** Snapshot of the name, so history survives a member being removed. */
  @Column({ type: 'varchar', length: 80 })
  authorName!: string;

  @Column({ type: 'varchar', length: 16 })
  type!: AgentMessageType;

  @Column({ type: 'varchar', length: 12, default: 'pending' })
  status!: AgentMessageStatus;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'varchar', length: 300, nullable: true })
  summary!: string | null;

  /** Member ids resolved from @mentions at draft time. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  mentionIds!: string[];

  /** Member ids that should receive this message. */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  recipients!: string[];

  /** Optional per-audience sections; empty means "the whole body". */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  sections!: AgentMessageSection[];

  @Column({ type: 'uuid', nullable: true })
  approvedByUserId!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  approvedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  publishedAt!: Date | null;

  /** Set on a correction; points at the message being corrected. */
  @Column({ type: 'uuid', nullable: true })
  correctsMessageId!: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  rejectionReason!: string | null;

  @Column({ type: 'boolean', default: false })
  deliveryRestricted!: boolean;

  @Column({ type: 'boolean', default: false })
  handlingEligible!: boolean;

  /**
   * Recipient member ids whose delivery the two delivery models did not agree
   * on. They received the message tagged `unverified`: their agent may only
   * pass it to its owner (escalate), never answer it.
   */
  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  unverifiedRecipients!: string[];

  @Column({ type: 'uuid', nullable: true })
  replyToMessageId!: string | null;

  /** Structured audience chosen by the sender; null when not given. */
  @Column({ type: 'jsonb', nullable: true })
  audience!: AgentMessageAudience | null;

  /**
   * Who a message with an audience reached when it was sent (re-share
   * guard): `members` are the recipient member ids delivered without the
   * `unverified` tag, `people` their person keys (RoomKit user id, else
   * `member:<id>`), plus the author's person key and the channel owner at
   * that time. Current membership, roles or owner never change it. Not
   * selected by default and never returned to clients.
   */
  @Column({ type: 'jsonb', nullable: true, select: false })
  audienceReach!: AgentMessageAudienceReach | null;

  /**
   * Stable identity of the author for the re-share guard: RoomKit user id,
   * or `name:<roomId>:<lower-case name>` for a member without an account.
   * Survives a removed member row. Internal, never returned.
   */
  @Column({ type: 'varchar', length: 160, nullable: true, select: false })
  authorIdentity!: string | null;

  /**
   * A recipient of this audience message has no stable identity (a member
   * without an account, or a removed row no trace could tie to an account).
   * The re-share guard then applies to every sender, in every channel, not
   * only to known recipients. Internal, never returned.
   */
  @Column({ type: 'boolean', default: false, select: false })
  reachUnresolved!: boolean;

  /**
   * Counting word pairs of body and summary (re-share guard: the piece
   * window reads only messages sharing wording with the original). NULL
   * for rows written by the rollback build (treated as sharing). Internal,
   * never returned.
   */
  @Column({ type: 'text', array: true, nullable: true, select: false })
  wordPairs!: string[] | null;

  @Column({ type: 'uuid', nullable: true, select: false })
  idempotencyKey!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
