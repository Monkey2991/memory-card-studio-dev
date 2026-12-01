import { ICONS, ICON_GROUPS } from './icons.data.ts';
import type { IconInfo } from './types.ts';

export { ICONS, ICON_GROUPS };

const byKey = new Map<string, IconInfo>(ICONS.map((icon) => [icon.key, icon]));

export const getIcon = (key: string): IconInfo | undefined => byKey.get(key);

export const iconsInGroup = (group: string): IconInfo[] =>
  ICONS.filter((icon) => icon.group === group);
