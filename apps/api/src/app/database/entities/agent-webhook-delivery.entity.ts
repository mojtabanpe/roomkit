import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
} from 'typeorm';

export type AgentWebhookDeliveryStatus = 'delivered' | 'failed';

@Entity('agent_webhook_deliveries')
export class AgentWebhookDelivery {
  @PrimaryColumn('uuid')
  webhookId!: string;

  @PrimaryColumn('uuid')
  messageId!: string;

  @Column({ type: 'varchar', length: 80 })
  eventId!: string;

  @Column({ type: 'varchar', length: 16 })
  status!: AgentWebhookDeliveryStatus;

  @Column({ type: 'int', default: 1 })
  attempts!: number;

  @Column({ type: 'int', nullable: true })
  lastStatusCode!: number | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  lastError!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt!: Date | null;
}
