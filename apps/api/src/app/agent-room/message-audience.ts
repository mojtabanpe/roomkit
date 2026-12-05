import { BadRequestException } from '@nestjs/common';
import { AgentMessageAudience } from '../database/entities/agent-message.entity';

/** Persian and English aliases for team roles (mentions and audience). */
export const TEAM_ROLE_ALIASES: Record<string, string> = {
  backend: 'backend',
  'بک‌اند': 'backend',
  'بکاند': 'backend',
  'بک اند': 'backend',
  frontend: 'frontend',
  'فرانت‌اند': 'frontend',
  'فرانتاند': 'frontend',
  'فرانت اند': 'frontend',
  qa: 'qa',
  test: 'qa',
  تست: 'qa',
  lead: 'lead',
  'تک‌لید': 'lead',
  'تکلید': 'lead',
  'تک لید': 'lead',
  pm: 'pm',
  product: 'pm',
  'مدیرمحصول': 'pm',
};

export interface AudienceInput {
  only?: string[];
  exclude?: string[];
}

function roleKey(value: string): string {
  const lower = value.trim().toLowerCase();
  return TEAM_ROLE_ALIASES[lower] ?? lower;
}

/**
 * Checks a structured audience against the team roles that exist in the
 * channel and returns it normalised (lower-case channel roles, no
 * duplicates). Throws a 400 with a clear reason for an unknown role, an
 * empty selection, or a role that is both in `only` and in `exclude`.
 */
export function resolveAudience(
  input: AudienceInput | null | undefined,
  channelRoles: string[],
): AgentMessageAudience | null {
  if (input === undefined || input === null) return null;
  const known = new Set(channelRoles.map((role) => role.trim().toLowerCase()));
  const list = (field: 'only' | 'exclude') => {
    const raw = input[field];
    if (raw === undefined || raw === null) return undefined;
    const roles: string[] = [];
    for (const value of raw) {
      const key = roleKey(String(value));
      if (!known.has(key)) {
        throw new BadRequestException(
          `نقش «${value}» در audience.${field} در این کانال وجود ندارد. نقش‌های این کانال: ${[...known].sort().join('، ')}.`,
        );
      }
      if (!roles.includes(key)) roles.push(key);
    }
    return roles;
  };
  const only = list('only');
  const exclude = list('exclude');
  if (only !== undefined && only.length === 0) {
    throw new BadRequestException('audience.only خالی است؛ دست‌کم یک نقش بدهید یا only را نفرستید.');
  }
  if (!only?.length && !exclude?.length) {
    throw new BadRequestException('audience خالی است؛ only یا exclude را با دست‌کم یک نقش پر کنید یا audience را نفرستید.');
  }
  const both = (only ?? []).filter((role) => (exclude ?? []).includes(role));
  if (both.length > 0) {
    throw new BadRequestException(
      `نقش «${both.join('، ')}» هم در audience.only و هم در audience.exclude آمده است؛ این دو با هم متناقض‌اند.`,
    );
  }
  return {
    ...(only ? { only } : {}),
    ...(exclude?.length ? { exclude } : {}),
  };
}

/**
 * Same normal form as resolveAudience, without the channel check: used to
 * compare a replayed send (same idempotency key) with the stored message.
 */
export function normaliseAudience(input: AudienceInput | null | undefined): AgentMessageAudience | null {
  if (!input) return null;
  const list = (raw?: string[]) =>
    raw ? [...new Set(raw.map((value) => roleKey(String(value))))] : undefined;
  const only = list(input.only);
  const exclude = list(input.exclude);
  return {
    ...(only ? { only } : {}),
    ...(exclude?.length ? { exclude } : {}),
  };
}

/** Whether a member with this team role may receive the message. */
export function audienceAllows(
  audience: AgentMessageAudience | null | undefined,
  teamRole: string,
): boolean {
  if (!audience) return true;
  const role = teamRole.trim().toLowerCase();
  if (audience.only && !audience.only.includes(role)) return false;
  if (audience.exclude?.includes(role)) return false;
  return true;
}

/**
 * Person-level check. A person may have several members (roles) in one
 * channel; they receive the message only when none of their roles is in
 * `exclude` and, with `only`, at least one of their roles is in it.
 * Members without a person account are grouped by person name.
 */
export function personAllows(
  audience: AgentMessageAudience | null | undefined,
  roles: string[],
): boolean {
  if (!audience) return true;
  const own = roles.map((role) => role.trim().toLowerCase());
  if (audience.exclude && own.some((role) => audience.exclude?.includes(role))) return false;
  if (audience.only && !own.some((role) => audience.only?.includes(role))) return false;
  return true;
}

export function personAudience<M extends { teamRole: string; personUserId: string | null; personName: string }>(
  audience: AgentMessageAudience | null | undefined,
  members: M[],
): (member: M) => boolean {
  const key = (m: M) => m.personUserId ?? 'name:' + m.personName.trim().toLowerCase();
  const roles = new Map<string, string[]>();
  for (const m of members) roles.set(key(m), [...(roles.get(key(m)) ?? []), m.teamRole]);
  return (member) => personAllows(audience, roles.get(key(member)) ?? [member.teamRole]);
}

/** Stable form for comparing a replayed send with the stored message. */
export function audienceKey(audience: AgentMessageAudience | null | undefined): string {
  if (!audience) return '';
  return JSON.stringify({
    only: audience.only ? [...audience.only].sort() : null,
    exclude: audience.exclude ? [...audience.exclude].sort() : null,
  });
}
