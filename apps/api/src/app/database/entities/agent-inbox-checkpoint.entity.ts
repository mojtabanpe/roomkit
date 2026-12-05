import {
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('agent_inbox_checkpoints')
export class AgentInboxCheckpoint {
  @PrimaryColumn('uuid')
  userId!: string;

  /** Either a channel roomId UUID or '__all__' for the cross-channel inbox. */
  @PrimaryColumn({ type: 'varchar', length: 64 })
  channelKey!: string;

  @Column({ type: 'timestamptz' })
  lastCreatedAt!: Date;

  @Column({ type: 'uuid' })
  lastMessageId!: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
