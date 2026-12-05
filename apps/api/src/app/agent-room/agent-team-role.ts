export const TEAM_ROLE_LABELS = {
  lead: 'تک‌لید',
  backend: 'بک‌اند',
  frontend: 'فرانت‌اند',
  qa: 'تست',
  pm: 'مدیر محصول',
} as const;

export type TeamRole = keyof typeof TEAM_ROLE_LABELS;
export const TEAM_ROLES = Object.keys(TEAM_ROLE_LABELS) as TeamRole[];

export function teamRoleOptions(selected: TeamRole): string {
  return TEAM_ROLES.map(
    (role) =>
      `<option value="${role}"${role === selected ? ' selected' : ''}>${TEAM_ROLE_LABELS[role]}</option>`,
  ).join('');
}
