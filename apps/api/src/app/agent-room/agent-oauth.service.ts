import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import type {
  AuthorizationParams,
  OAuthServerProvider,
} from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidScopeError,
  InvalidTargetError,
  InvalidTokenError,
  OAuthError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import {
  createOAuthMetadata,
  mcpAuthRouter,
} from '@modelcontextprotocol/sdk/server/auth/router.js';
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Express, Request, Response } from 'express';
import { DataSource, EntityManager, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import { AgentConnection } from '../database/entities/agent-connection.entity';
import {
  AgentOAuthClient,
  AgentOAuthCode,
  AgentOAuthPending,
  AgentOAuthToken,
} from '../database/entities/agent-oauth.entity';
import { consentPage, errorPage } from './agent-oauth.pages';

const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

export const AGENT_OAUTH_SCOPES = ['roomkit'] as const;

const PENDING_LIFETIME = 10 * 60_000;
const CODE_LIFETIME = 5 * 60_000;
const ACCESS_LIFETIME = 60 * 60_000;
const REFRESH_LIFETIME = 30 * 86_400_000;

/** Callback hosts of the apps people connect: ChatGPT, Claude and Muse. */
const REDIRECT_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
  'claude.com',
  'agent.meta.ai',
];
const LOOPBACK = ['127.0.0.1', 'localhost', '[::1]'];

interface StoredParams {
  state?: string;
  scopes: string[];
  codeChallenge: string;
  redirectUri: string;
  resource: string;
}

/**
 * The "paste only a URL" connection: the app registers itself (dynamic client
 * registration), the person confirms on a Persian consent page by pasting the
 * `ark_` token they made in the hub, and the app gets an access token bound to
 * that same connection. Both ChatGPT and Claude use this flow.
 */
@Injectable()
export class AgentOAuthService implements OAuthServerProvider {
  private readonly logger = new Logger(AgentOAuthService.name);

  constructor(
    @InjectRepository(AgentOAuthClient)
    private readonly clients: Repository<AgentOAuthClient>,
    @InjectRepository(AgentOAuthPending)
    private readonly pending: Repository<AgentOAuthPending>,
    @InjectRepository(AgentOAuthCode)
    private readonly codes: Repository<AgentOAuthCode>,
    @InjectRepository(AgentOAuthToken)
    private readonly tokens: Repository<AgentOAuthToken>,
    @InjectRepository(AgentConnection)
    private readonly connections: Repository<AgentConnection>,
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
  ) {}

  /** The public origin of the MCP endpoint: the Cloudflare worker by default. */
  get origin(): string {
    const configured =
      this.config.get<string>('AGENT_ROOM_MCP_PUBLIC_URL') ||
      'https://roomkit-mcp-proxy.memnpe.workers.dev';
    const url = new URL(configured);
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) {
      throw new Error('AGENT_ROOM_MCP_PUBLIC_URL must use HTTPS.');
    }
    return url.origin;
  }

  get resource(): URL {
    return new URL('/mcp', this.origin);
  }

  /** The site the person already uses; the consent page must open from Iran. */
  get siteUrl(): string {
    const configured =
      this.config.get<string>('AGENT_ROOM_SITE_URL') || 'https://roomkit.ir';
    const url = new URL(configured);
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !local) {
      throw new Error('AGENT_ROOM_SITE_URL must use HTTPS.');
    }
    return url.origin;
  }

  get authorizationUrl(): string {
    return `${this.siteUrl}/authorize`;
  }

  get accountUrl(): string {
    return `${this.siteUrl}/agent-room/panel`;
  }

  private resourceCheck(resource?: URL) {
    const strip = (url: URL) => url.href.replace(/\/+$/, '');
    if (resource && strip(resource) !== strip(this.resource)) {
      throw new InvalidTargetError('نشانی مقصد باید همین نشانی ابزار باشد.');
    }
  }

  readonly clientsStore = {
    getClient: async (
      id: string,
    ): Promise<OAuthClientInformationFull | undefined> => {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
      const row = await this.clients.findOne({ where: { id } });
      return row?.metadata as unknown as
        | OAuthClientInformationFull
        | undefined;
    },
    registerClient: async (
      client: Omit<
        OAuthClientInformationFull,
        'client_id' | 'client_id_issued_at'
      >,
    ): Promise<OAuthClientInformationFull> => {
      const allowed = (uri: string) => {
        const url = new URL(uri);
        return (
          !url.hash &&
          !url.username &&
          !url.password &&
          ((url.protocol === 'https:' &&
            !url.port &&
            REDIRECT_HOSTS.includes(url.hostname)) ||
            (url.protocol === 'http:' && LOOPBACK.includes(url.hostname)))
        );
      };
      if (
        !client.redirect_uris.length ||
        client.redirect_uris.length > 10 ||
        !client.redirect_uris.every((uri) => allowed(String(uri)))
      ) {
        throw new InvalidClientMetadataError(
          'نشانی بازگشت باید از طرف کلاد، جی‌پی‌تی یا یک نشانی محلی باشد.',
        );
      }
      const full: OAuthClientInformationFull = {
        ...client,
        client_id: randomUUID(),
        client_id_issued_at: Math.floor(Date.now() / 1000),
      };
      await this.clients.save({
        id: full.client_id,
        metadata: JSON.parse(JSON.stringify(full)) as Record<string, unknown>,
      });
      return full;
    },
  };

  // ------------------------------------------------------------------ setup

  /** Installs /authorize, /token, /register, /revoke and the metadata pages. */
  mount(app: Express) {
    // The consent screen is opened by the person's browser, which reaches the
    // site; only the protocol calls need the worker. The browser therefore
    // goes to the site's /authorize even though the token endpoint is on the
    // worker.
    const metadata = createOAuthMetadata({
      provider: this,
      issuerUrl: new URL(this.origin),
      scopesSupported: [...AGENT_OAUTH_SCOPES],
    });
    metadata.authorization_endpoint = this.authorizationUrl;
    app.get('/.well-known/oauth-authorization-server', (_request, response) => {
      response.setHeader('Cache-Control', 'no-store');
      response.json(metadata);
    });

    app.use(
      mcpAuthRouter({
        provider: this,
        issuerUrl: new URL(this.origin),
        resourceServerUrl: this.resource,
        scopesSupported: [...AGENT_OAUTH_SCOPES],
        resourceName: 'اتاق ایجنت روم‌کیت',
      }),
    );

    app.post(
      '/mcp-oauth/consent',
      (request: Request, response: Response, next) => {
        let body = '';
        request.setEncoding('utf8');
        request.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > 8_192) request.destroy();
        });
        request.on('end', () => {
          const form = new URLSearchParams(body);
          void this.consent(
            form.get('request') ?? '',
            request.headers.cookie ?? '',
            form.get('token') ?? '',
            response,
          ).catch((error: unknown) => {
            if (error instanceof OAuthError) errorPage(response, error.message);
            else next(error);
          });
        });
      },
    );
  }

  // ------------------------------------------------------------------ OAuth

  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    response: Response,
  ): Promise<void> {
    this.resourceCheck(params.resource);
    const known = (params.scopes ?? []).filter((scope) =>
      (AGENT_OAUTH_SCOPES as readonly string[]).includes(scope),
    );
    const scopes = known.length ? known : [...AGENT_OAUTH_SCOPES];
    if (!/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge)) {
      throw new InvalidGrantError('چالش امنیتی اتصال درست نیست.');
    }
    const request = secret();
    const csrf = secret();
    const now = Date.now();
    await this.dataSource.transaction(async (tx) => {
      await tx.delete(AgentOAuthPending, { expiresAt: LessThanOrEqual(new Date()) });
      await tx.delete(AgentOAuthCode, { expiresAt: LessThanOrEqual(new Date()) });
      await tx.delete(AgentOAuthToken, {
        refreshExpires: LessThanOrEqual(new Date()),
      });
      await tx.insert(AgentOAuthPending, {
        id: hash(request),
        clientId: client.client_id,
        params: {
          ...params,
          resource: this.resource.href,
          scopes,
        } as unknown as Record<string, unknown>,
        csrfHash: hash(csrf),
        expiresAt: new Date(now + PENDING_LIFETIME),
      });
    });
    response.cookie('roomkit_mcp_consent', csrf, {
      httpOnly: true,
      secure: this.origin.startsWith('https:'),
      sameSite: 'lax',
      path: '/mcp-oauth',
      maxAge: PENDING_LIFETIME,
    });
    consentPage(response, {
      request,
      client: client.client_name || 'این برنامه',
      redirectUri: params.redirectUri,
      accountUrl: this.accountUrl,
    });
  }

  private cookieValue(cookieHeader: string, name: string) {
    return cookieHeader
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`))
      ?.slice(name.length + 1);
  }

  /** The consent form: a valid personal token becomes a one-use code. */
  async consent(
    request: string,
    cookieHeader: string,
    token: string,
    response: Response,
  ): Promise<void> {
    const csrf = this.cookieValue(cookieHeader, 'roomkit_mcp_consent');
    if (!request || !csrf) {
      throw new InvalidGrantError(
        'درخواست اتصال پیدا نشد. از برنامه دوباره شروع کنید.',
      );
    }
    const connection = await this.connections.findOne({
      where: { tokenHash: hash(token.trim()) },
    });
    if (!connection) {
      throw new InvalidTokenError(
        'توکن اتصال درست نیست یا باطل شده. در صفحهٔ اتاق‌های من توکن تازه بسازید.',
      );
    }
    const code = secret();
    const params = await this.dataSource.transaction(async (tx) => {
      const pending = await tx.findOne(AgentOAuthPending, {
        where: {
          id: hash(request),
          csrfHash: hash(csrf),
          expiresAt: MoreThan(new Date()),
        },
      });
      if (!pending) {
        throw new InvalidGrantError(
          'این درخواست اتصال منقضی شده. از برنامه دوباره شروع کنید.',
        );
      }
      const stored = pending.params as unknown as StoredParams;
      const used = await tx.delete(AgentOAuthPending, { id: pending.id });
      if (!used.affected) {
        throw new InvalidGrantError('این درخواست قبلاً استفاده شده.');
      }
      await tx.insert(AgentOAuthCode, {
        id: hash(code),
        clientId: pending.clientId,
        connectionId: connection.id,
        params: pending.params,
        expiresAt: new Date(Date.now() + CODE_LIFETIME),
      });
      return stored;
    });
    response.clearCookie('roomkit_mcp_consent', { path: '/mcp-oauth' });
    const redirect = new URL(params.redirectUri);
    redirect.searchParams.set('code', code);
    if (params.state) redirect.searchParams.set('state', params.state);
    response.redirect(303, redirect.href);
  }

  private async code(
    client: OAuthClientInformationFull,
    authorizationCode: string,
  ) {
    const row = await this.codes.findOne({
      where: {
        id: hash(authorizationCode),
        clientId: client.client_id,
        expiresAt: MoreThan(new Date()),
      },
    });
    if (!row) {
      throw new InvalidGrantError('کد اتصال منقضی شده یا درست نیست.');
    }
    return row;
  }

  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
  ) {
    return ((await this.code(client, authorizationCode))
      .params as unknown as StoredParams).codeChallenge;
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    this.resourceCheck(resource);
    const row = await this.code(client, authorizationCode);
    const params = row.params as unknown as StoredParams;
    if (redirectUri !== params.redirectUri) {
      throw new InvalidGrantError('نشانی بازگشت یکی نیست.');
    }
    return this.dataSource.transaction(async (tx) => {
      const used = await tx.delete(AgentOAuthCode, {
        id: row.id,
        clientId: client.client_id,
      });
      if (!used.affected) {
        throw new InvalidGrantError('کد اتصال قبلاً استفاده شده.');
      }
      return this.issue(tx, row.connectionId, client.client_id, params.scopes);
    });
  }

  private async issue(
    tx: EntityManager,
    connectionId: string,
    clientId: string,
    scopes: string[],
  ): Promise<OAuthTokens> {
    const connection = await tx.findOne(AgentConnection, {
      where: { id: connectionId },
    });
    if (!connection) {
      throw new InvalidGrantError('اتصال صاحب توکن باطل شده.');
    }
    const access = secret();
    const refresh = secret();
    await tx.insert(AgentOAuthToken, {
      id: hash(access),
      refreshHash: hash(refresh),
      clientId,
      connectionId,
      scopes,
      accessExpires: new Date(Date.now() + ACCESS_LIFETIME),
      refreshExpires: new Date(Date.now() + REFRESH_LIFETIME),
    });
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: ACCESS_LIFETIME / 1000,
      scope: scopes.join(' '),
    };
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
    scopes?: string[],
    resource?: URL,
  ): Promise<OAuthTokens> {
    this.resourceCheck(resource);
    return this.dataSource.transaction(async (tx) => {
      const row = await tx.findOne(AgentOAuthToken, {
        where: {
          refreshHash: hash(refreshToken),
          clientId: client.client_id,
          refreshExpires: MoreThan(new Date()),
        },
      });
      if (!row) {
        throw new InvalidGrantError('توکن تازه‌سازی منقضی شده.');
      }
      if (scopes && !scopes.every((scope) => row.scopes.includes(scope))) {
        throw new InvalidScopeError('دسترسی تازه را نمی‌توان از این اتصال گرفت.');
      }
      const used = await tx.delete(AgentOAuthToken, {
        refreshHash: row.refreshHash,
      });
      if (!used.affected) {
        throw new InvalidGrantError('توکن تازه‌سازی قبلاً استفاده شده.');
      }
      return this.issue(
        tx,
        row.connectionId,
        row.clientId,
        scopes ?? row.scopes,
      );
    });
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const row = await this.tokens.findOne({
      where: { id: hash(token), accessExpires: MoreThan(new Date()) },
    });
    if (!row) throw new InvalidTokenError('توکن دسترسی معتبر نیست.');
    return {
      token,
      clientId: row.clientId,
      scopes: row.scopes,
      expiresAt: Math.floor(row.accessExpires.getTime() / 1000),
      resource: this.resource,
      extra: { connectionId: row.connectionId },
    };
  }

  async revokeToken(
    client: OAuthClientInformationFull,
    request: OAuthTokenRevocationRequest,
  ): Promise<void> {
    const digest = hash(request.token);
    await this.tokens.delete([
      { id: digest, clientId: client.client_id },
      { refreshHash: digest, clientId: client.client_id },
    ]);
    this.logger.log(`revoked a token for client ${client.client_id}`);
  }
}
