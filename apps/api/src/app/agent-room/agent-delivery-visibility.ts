import type { SelectQueryBuilder } from 'typeorm';
import type { AgentMessage } from '../database/entities/agent-message.entity';

/** Preserve the channel archive for ordinary messages and limit restricted ones to participants. */
export function restrictDeliveryVisibility(
  query: SelectQueryBuilder<AgentMessage>,
  viewerIds: string[],
): SelectQueryBuilder<AgentMessage> {
  if (viewerIds.length === 0) {
    return query.andWhere('NOT message."deliveryRestricted"');
  }

  return query.andWhere(
    `(
      NOT message."deliveryRestricted"
      OR message."authorId" IN (:...deliveryViewerIds)
      OR message.recipients ?| ARRAY[:...deliveryViewerIds]::text[]
    )`,
    { deliveryViewerIds: viewerIds },
  );
}
