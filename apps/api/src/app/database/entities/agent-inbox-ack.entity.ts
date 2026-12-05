import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/**
 * One row per (recipient person, delivered message) that the recipient's
 * agent confirmed. Acknowledging is exact: it never implies that any other
 * message was received. The per-scope checkpoint only advances over a
 * contiguous run of acknowledged messages (a low-water mark).
 */
@Entity('agent_inbox_acks')
export class AgentInboxAck {
  @PrimaryColumn('uuid')
  userId!: string;

  @PrimaryColumn('uuid')
  messageId!: string;

  /** 'ack' for an explicit inbox_ack; 'handled' when reply/escalate recorded it. */
  @Column({ type: 'varchar', length: 16, default: 'ack' })
  source!: 'ack' | 'handled';

  @CreateDateColumn({ type: 'timestamptz' })
  ackedAt!: Date;
}
