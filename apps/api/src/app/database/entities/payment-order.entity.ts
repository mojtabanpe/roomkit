import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Tenant } from './tenant.entity';

export type PaymentOrderKind = 'pro_subscription' | 'usage_topup';
export type PaymentOrderStatus = 'PENDING' | 'PAID' | 'FAILED';

@Entity('payment_orders')
@Index('idx_payment_orders_status_created', ['status', 'createdAt'])
export class PaymentOrder {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_payment_orders_tenant')
  @Column({ type: 'uuid' })
  tenantId!: string;

  @ManyToOne(() => Tenant, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tenantId' })
  tenant!: Tenant;

  @Column({ type: 'varchar', length: 32 })
  kind!: PaymentOrderKind;

  /** Number of months granted for `pro_subscription`; null for usage top-ups. */
  @Column({ type: 'int', nullable: true })
  months!: number | null;

  /** Billable seconds granted for `usage_topup`; null for Pro subscriptions. */
  @Column({ type: 'int', nullable: true })
  units!: number | null;

  @Column({ type: 'int' })
  amountRial!: number;

  @Column({ type: 'varchar', length: 16, default: 'PENDING' })
  status!: PaymentOrderStatus;

  @Index('ux_payment_orders_track_id', {
    unique: true,
    where: '"trackId" IS NOT NULL',
  })
  @Column({ type: 'varchar', length: 64, nullable: true })
  trackId!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  refNumber!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  paidAt!: Date | null;
}
