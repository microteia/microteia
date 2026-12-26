export const SKILLS_PAGE_KEY = 'skills';
export const SKILL_TAB_PREFIX = 'view-skill:';

/** `owner` é `organization`, `personal` ou o id da extensão. Nem ele nem o nome têm `:`. */
export const skillTabKey = (owner: string, name: string): string => `${SKILL_TAB_PREFIX}${owner}:${name}`;

export const skillOfTab = (tabKey: string): { owner: string; name: string } => {
  const [owner = '', name = ''] = tabKey.slice(SKILL_TAB_PREFIX.length).split(':');
  return { owner, name };
};
