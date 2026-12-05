import type { SelectQueryBuilder } from 'typeorm';
import type { AgentMessage } from '../database/entities/agent-message.entity';

/** Preserve the channel archive for ordinary messages and limit restricted ones to participants. */
export function restrictDeliveryVisibility(
  query: SelectQueryBuilder<AgentMessage>,
  viewerIds: string[],
  { includeAudience = false }: { includeAudience?: boolean } = {},
): SelectQueryBuilder<AgentMessage> {
  // includeAudience: the channel owner's panel also lists messages sent with
  // a structured audience.
  // A message with an audience is never open to the whole channel, even if
  // an older row was stored without the restricted flag.
  const open = '(NOT message."deliveryRestricted" AND message.audience IS NULL)';
  const audience = includeAudience ? ' OR message.audience IS NOT NULL' : '';
  if (viewerIds.length === 0) {
    return query.andWhere(`(${open}${audience})`);
  }

  return query.andWhere(
    `(
      ${open}${audience}
      OR message."authorId" IN (:...deliveryViewerIds)
      OR message.recipients ?| ARRAY[:...deliveryViewerIds]::text[]
    )`,
    { deliveryViewerIds: viewerIds },
  );
}
