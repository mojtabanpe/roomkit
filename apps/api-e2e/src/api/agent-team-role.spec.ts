import { randomUUID } from 'node:crypto';
import axios from 'axios';
import { Client } from 'pg';

const roomApi = '/api/agent-room';

async function register(displayName: string) {
  const email = `role-${randomUUID()}@example.test`;
  const { data } = await axios.post('/api/auth/register', {
    email,
    displayName,
    password: randomUUID(),
  });
  return { email, headers: { Authorization: `Bearer ${data.token}` } };
}

describe('Agent Room team roles', () => {
  it('lets only the channel owner assign and edit role-based message delivery', async () => {
    const [owner, member, outsider] = await Promise.all([
      register('Owner'),
      register('Member'),
      register('Outsider'),
    ]);
    const { data: channel } = await axios.post(
      `${roomApi}/channels`,
      {
        name: 'کانال آزمایشی نقش',
        teamRole: 'lead',
      },
      owner,
    );
    const { data: otherChannel } = await axios.post(
      `${roomApi}/channels`,
      {
        name: 'کانال آزمایشی دیگر',
      },
      outsider,
    );
    const base = `${roomApi}/channels/${channel.id}`;
    const invite = (email: string, teamRole?: string) =>
      axios.post(`${base}/members`, { email, teamRole }, owner);

    const { data: assigned } = await invite(member.email, '  QA  ');
    expect(assigned).toMatchObject({
      teamRole: 'qa',
      role: 'agent',
      alreadyMember: false,
    });
    expect((await invite(outsider.email)).data).toMatchObject({
      teamRole: 'backend',
    });
    await expect(invite(member.email, 'superadmin')).rejects.toMatchObject({
      response: { status: 400 },
    });
    expect((await invite(member.email, 'pm')).data).toMatchObject({
      teamRole: 'qa',
      alreadyMember: true,
    });

    const { data: ownerDash } = await axios.get(`${base}/dashboard`, owner);
    expect(ownerDash.canManageTeamRoles).toBe(true);
    expect(
      (await axios.get(`${base}/dashboard`, member)).data.canManageTeamRoles,
    ).toBe(false);
    expect(
      (await axios.get(`${roomApi}/hub`, owner)).data.channels[0].canInvite,
    ).toBe(true);
    expect(
      (await axios.get(`${roomApi}/hub`, member)).data.channels[0].canInvite,
    ).toBe(false);
    const ownRole = `${base}/members/${assigned.id}/team-role`;
    const ownerRole = `${base}/members/${channel.memberId}/team-role`;
    await expect(
      axios.patch(ownRole, { teamRole: 'lead' }, member),
    ).rejects.toMatchObject({ response: { status: 403 } });
    await expect(
      axios.patch(ownerRole, { teamRole: 'qa' }, member),
    ).rejects.toMatchObject({ response: { status: 403 } });
    await expect(
      axios.patch(ownRole, { teamRole: 'lead' }),
    ).rejects.toMatchObject({ response: { status: 401 } });
    await expect(
      axios.patch(ownRole, { teamRole: '' }, owner),
    ).rejects.toMatchObject({ response: { status: 400 } });
    await expect(
      axios.patch(ownRole, { teamRole: null }, owner),
    ).rejects.toMatchObject({ response: { status: 400 } });
    await expect(
      axios.patch(
        `${base}/members/${otherChannel.memberId}/team-role`,
        {
          teamRole: 'lead',
        },
        owner,
      ),
    ).rejects.toMatchObject({ response: { status: 404 } });

    expect(
      (await axios.patch(ownRole, { teamRole: 'lead' }, owner)).data,
    ).toEqual({ teamRole: 'lead', memberIds: [assigned.id] });
    const updated = (await axios.get(`${base}/dashboard`, member)).data;
    expect(
      updated.members.find(({ id }: { id: string }) => id === assigned.id),
    ).toMatchObject({ teamRole: 'lead', role: 'agent' });
    expect(updated.canManageTeamRoles).toBe(false);
    await expect(
      axios.post(`${base}/members`, { email: outsider.email }, member),
    ).rejects.toMatchObject({ response: { status: 403 } });

    const connection = (
      await axios.post(`${roomApi}/connection-token`, {}, owner)
    ).data.token;
    const message = (
      await axios.post(
        `${roomApi}/gateway/channels/${channel.id}/drafts`,
        {
          body: '@تک‌لید پیام آزمایشی نقش',
          type: 'question',
        },
        { headers: { Authorization: `Bearer ${connection}` } },
      )
    ).data.message;
    expect(message.recipients).toEqual([assigned.id]);
  });

  it('updates both records of a legacy agent without touching other channels', async () => {
    const owner = await register('Owner legacy');
    const createChannel = () =>
      axios.post(
        `${roomApi}/channels`,
        {
          name: 'کانال آزمایشی قدیمی',
        },
        owner,
      );
    const { data: channel } = await createChannel();
    const { data: otherChannel } = await createChannel();
    const name = 'ایجنت قدیمی';
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const first = randomUUID();
      const second = randomUUID();
      const unrelated = randomUUID();
      await db.query(
        `INSERT INTO "agent_members" ("id", "roomId", "personName", "teamRole", "role", "tokenHash")
         VALUES ($1, $2, $3, 'custom-legacy', 'spokesperson', $4),
                ($5, $2, $3, 'custom-legacy', 'listener', $6),
                ($7, $8, $3, 'custom-other', 'listener', $9)`,
        [
          first,
          channel.id,
          name,
          randomUUID(),
          second,
          randomUUID(),
          unrelated,
          otherChannel.id,
          randomUUID(),
        ],
      );
      const { data: result } = await axios.patch(
        `${roomApi}/channels/${channel.id}/members/${first}/team-role`,
        { teamRole: 'frontend' },
        owner,
      );
      expect(result.teamRole).toBe('frontend');
      expect(new Set(result.memberIds)).toEqual(new Set([first, second]));
      const { rows } = await db.query(
        `SELECT "id", "teamRole", "role" FROM "agent_members" WHERE "id" = ANY($1)`,
        [[first, second, unrelated]],
      );
      expect(rows).toEqual(
        expect.arrayContaining([
          { id: first, teamRole: 'frontend', role: 'spokesperson' },
          { id: second, teamRole: 'frontend', role: 'listener' },
          { id: unrelated, teamRole: 'custom-other', role: 'listener' },
        ]),
      );
    } finally {
      await db.end();
    }
  });
});
