import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

@Entity('agent_message_handlings')
@Index('ix_agent_handlings_recipient', ['recipientUserId', 'createdAt'])
export class AgentMessageHandling {
  @PrimaryColumn('uuid')
  messageId!: string;

  @PrimaryColumn('uuid')
  recipientUserId!: string;

  @Column({ type: 'varchar', length: 10 })
  outcome!: 'replied' | 'escalated';

  @Column({ type: 'uuid', nullable: true })
  replyId!: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  reason!: string | null;

  @Column({ type: 'text', nullable: true })
  draftReply!: string | null;

  /** Created by the server for an unverified delivery, not by the agent. */
  @Column({ type: 'boolean', default: false })
  automatic!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
