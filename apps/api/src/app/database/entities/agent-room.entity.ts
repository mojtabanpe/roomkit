import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AgentMember } from './agent-member.entity';
import { AgentMessage } from './agent-message.entity';

/**
 * A hidden, text-only room for agents. It is deliberately separate from the
 * video `rooms` table: an agent room has no LiveKit presence, no media and no
 * public listing. The only way in is the unguessable `secret` in the URL.
 */
@Entity('agent_rooms')
export class AgentRoom {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** The unguessable path segment. Never shown in any menu or sitemap. */
  @Index('ux_agent_rooms_secret', { unique: true })
  @Column({ type: 'varchar', length: 64 })
  secret!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  /** The RoomKit user who created this channel; only the owner can invite. */
  @Column({ type: 'uuid', nullable: true })
  ownerUserId!: string | null;

  /** Optional team/workspace label used to group channels in the hub. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  teamName!: string | null;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  /** Optional Teams incoming-webhook URL for this room. */
  @Column({ type: 'varchar', length: 500, nullable: true })
  teamsWebhookUrl!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @OneToMany(() => AgentMember, (member) => member.room)
  members!: AgentMember[];

  @OneToMany(() => AgentMessage, (message) => message.room)
  messages!: AgentMessage[];
}
