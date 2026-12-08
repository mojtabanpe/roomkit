import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type ContactTopic = 'demo' | 'sales' | 'support';
export type ContactChannel = 'email' | 'phone';

/**
 * A lead from the public /contact form (demo request, sales or support
 * question). Read by the team through the admin API; nothing here is shown
 * publicly. The sender's IP is kept only as a sha256 so repeated abuse can be
 * spotted without storing the address itself.
 */
@Entity('contact_requests')
export class ContactRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 16, default: 'demo' })
  topic!: ContactTopic;

  @Column({ type: 'varchar', length: 80 })
  name!: string;

  @Column({ type: 'varchar', length: 120 })
  organization!: string;

  /** Normalised email (lower-case) or phone (Latin digits, no separators). */
  @Column({ type: 'varchar', length: 160 })
  contact!: string;

  @Column({ type: 'varchar', length: 8 })
  contactChannel!: ContactChannel;

  @Column({ type: 'text', default: '' })
  message!: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ipHash!: string | null;

  @Column({ type: 'varchar', length: 16, default: 'new' })
  status!: 'new' | 'handled';

  @Index('idx_contact_requests_created')
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
