import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
} from 'typeorm';

/**
 * OAuth state for the "give the app only a URL" connection flow. The app
 * (ChatGPT, Claude, …) registers itself, the person pastes their `ark_` token
 * on the consent page, and the app receives an access token that resolves to
 * the same AgentConnection. Only SHA-256 hashes of every secret are stored.
 */
@Entity('agent_oauth_clients')
export class AgentOAuthClient {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ type: 'jsonb' })
  metadata!: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}

/** A consent screen waiting for the person's token. Id is the request hash. */
@Entity('agent_oauth_pending')
export class AgentOAuthPending {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id!: string;

  @Column({ type: 'uuid' })
  clientId!: string;

  @Column({ type: 'jsonb' })
  params!: Record<string, unknown>;

  @Column({ type: 'varchar', length: 64 })
  csrfHash!: string;

  @Index('ix_agent_oauth_pending_expires')
  @Column({ type: 'timestamptz' })
  expiresAt!: Date;
}

/** A one-use authorization code. Id is the code hash. */
@Entity('agent_oauth_codes')
export class AgentOAuthCode {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id!: string;

  @Column({ type: 'uuid' })
  clientId!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'jsonb' })
  params!: Record<string, unknown>;

  @Index('ix_agent_oauth_codes_expires')
  @Column({ type: 'timestamptz' })
  expiresAt!: Date;
}

/** An issued access token plus its rotating refresh token. Id is the access hash. */
@Entity('agent_oauth_tokens')
export class AgentOAuthToken {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  id!: string;

  @Index('ix_agent_oauth_tokens_refresh')
  @Column({ type: 'varchar', length: 64 })
  refreshHash!: string;

  @Column({ type: 'uuid' })
  clientId!: string;

  @Column({ type: 'uuid' })
  connectionId!: string;

  @Column({ type: 'jsonb' })
  scopes!: string[];

  @Index('ix_agent_oauth_tokens_access_expires')
  @Column({ type: 'timestamptz' })
  accessExpires!: Date;

  @Column({ type: 'timestamptz' })
  refreshExpires!: Date;
}
