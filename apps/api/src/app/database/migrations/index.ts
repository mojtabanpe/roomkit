import { AgentDeliveryVisibility1789550000000 } from './1789550000000-AgentDeliveryVisibility';
import { InitialSchema1785658283780 } from './1785658283780-InitialSchema';
import { AddTenantMembers1786000000000 } from './1786000000000-AddTenantMembers';
import { AddIndependentTenantAccounts1786700000000 } from './1786700000000-AddIndependentTenantAccounts';
import { AddTenantWebhooksAndSessionCap1787200000000 } from './1787200000000-AddTenantWebhooksAndSessionCap';
import { AddBillingAndPaidUntil1787900000000 } from './1787900000000-AddBillingAndPaidUntil';
import { AddUserFirstRoomAt1788500000000 } from './1788500000000-AddUserFirstRoomAt';
import { AddAgentRooms1789000000000 } from './1789000000000-AddAgentRooms';
import { AddAgentPairToken1789100000000 } from './1789100000000-AddAgentPairToken';
import { AddAgentHub1789200000000 } from './1789200000000-AddAgentHub';
import { PublishPendingMessages1789300000000 } from './1789300000000-PublishPendingMessages';
import { AgentMessageHandling1789600000000 } from './1789600000000-AgentMessageHandling';
import { AgentDeliveryChannels1789700000000 } from './1789700000000-AgentDeliveryChannels';
import { AgentInboxAcks1789710000000 } from './1789710000000-AgentInboxAcks';
import { AgentUnverifiedDelivery1789720000000 } from './1789720000000-AgentUnverifiedDelivery';
import { AgentUnverifiedIndex1789730000000 } from './1789730000000-AgentUnverifiedIndex';
import { AgentMessageAudience1789740000000 } from './1789740000000-AgentMessageAudience';
import { AgentAudienceRestricted1789750000000 } from './1789750000000-AgentAudienceRestricted';
import { AgentAudienceRecipientsIndex1789760000000 } from './1789760000000-AgentAudienceRecipientsIndex';
import { AgentAudienceReach1789770000000 } from './1789770000000-AgentAudienceReach';
import { AgentReshareIdentity1789780000000 } from './1789780000000-AgentReshareIdentity';
import { AgentReachUnresolved1789790000000 } from './1789790000000-AgentReachUnresolved';
import { AgentReachUnresolvedRemoved1789800000000 } from './1789800000000-AgentReachUnresolvedRemoved';
import { AgentRestrictedRecentIndex1789810000000 } from './1789810000000-AgentRestrictedRecentIndex';
import { AgentReshareHistory1789820000000 } from './1789820000000-AgentReshareHistory';
import { AddContactRequests1789830000000 } from './1789830000000-AddContactRequests';
import { AgentOAuth1789400000000 } from './1789400000000-AgentOAuth';

/**
 * Migrations are listed explicitly rather than found with a glob.
 *
 * The API ships as a single webpack bundle (`apps/api/webpack.config.cjs`), and
 * a glob resolved at runtime finds nothing inside it — the files no longer
 * exist as files. Anything added here must be imported, or it will run in
 * development and silently not in production, which is the worst of both.
 *
 * Order matters: TypeORM runs them in array order, not by timestamp.
 */
export const MIGRATIONS = [
  InitialSchema1785658283780,
  AddTenantMembers1786000000000,
  AddIndependentTenantAccounts1786700000000,
  AddTenantWebhooksAndSessionCap1787200000000,
  AddBillingAndPaidUntil1787900000000,
  AddUserFirstRoomAt1788500000000,
  AddAgentRooms1789000000000,
  AddAgentPairToken1789100000000,
  AddAgentHub1789200000000,
  PublishPendingMessages1789300000000,
  AgentOAuth1789400000000,
  AgentDeliveryVisibility1789550000000,
  AgentMessageHandling1789600000000,
  AgentDeliveryChannels1789700000000,
  AgentInboxAcks1789710000000,
  AgentUnverifiedDelivery1789720000000,
  AgentUnverifiedIndex1789730000000,
  AgentMessageAudience1789740000000,
  AgentAudienceRestricted1789750000000,
  AgentAudienceRecipientsIndex1789760000000,
  AgentAudienceReach1789770000000,
  AgentReshareIdentity1789780000000,
  AgentReachUnresolved1789790000000,
  AgentReachUnresolvedRemoved1789800000000,
  AgentRestrictedRecentIndex1789810000000,
  AgentReshareHistory1789820000000,
  AddContactRequests1789830000000,
];
