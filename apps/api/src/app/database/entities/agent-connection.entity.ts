import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * One long-lived agent connection per RoomKit user. Unlike the per-room member
 * tokens, this token is not scoped to a single channel: the gateway uses it to
 * list every channel the person belongs to and to act in any of them.
 */
@Entity('agent_connections')
export class AgentConnection {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('ux_agent_connections_user', { unique: true })
  @Column({ type: 'uuid' })
  userId!: string;

  /** SHA-256 of the `ark_` token; never selected by normal queries. */
  @Index('ux_agent_connections_token', { unique: true })
  @Column({ type: 'varchar', length: 64, select: false })
  tokenHash!: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastSeenAt!: Date | null;
}
