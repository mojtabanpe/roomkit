import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type AgentWebhookKind = 'webhook' | 'mcp_event';

@Entity('agent_webhooks')
@Index('ix_agent_webhooks_user_active', ['userId', 'active'])
export class AgentWebhook {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  userId!: string;

  /** Null means subscribed to all channels the user belongs to. */
  @Column({ type: 'uuid', nullable: true })
  roomId!: string | null;

  @Column({ type: 'varchar', length: 24, default: 'webhook' })
  kind!: AgentWebhookKind;

  @Column({ type: 'varchar', length: 512 })
  url!: string;

  @Column({ type: 'varchar', length: 128 })
  secret!: string;

  @Column({
    type: 'jsonb',
    default: () => `'["message.delivered"]'::jsonb`,
  })
  eventTypes!: string[];

  @Column({ type: 'boolean', default: true })
  active!: boolean;

  @Column({ type: 'int', default: 0 })
  failureCount!: number;

  @Column({ type: 'timestamptz', nullable: true })
  lastFailureAt!: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  lastError!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
