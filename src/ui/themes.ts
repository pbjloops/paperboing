/**
 * Declarative World Theme Profiles for PaperBoing.
 *
 * Designed as a reusable "World Themes / Seasons" foundation (`THEME.WINTER = 4`,
 * reserving `5..15` for future seasonal packs) without hardcoding per-theme branches
 * across the renderer.
 */

import { THEME, type ThemeId } from '../core/types';

export interface ThemeProfile {
  readonly id: ThemeId;
  readonly skyTop: string;
  readonly skyMid: string;
  readonly skyBot: string;
  readonly sunCore: string;
  readonly sunHalo: string;
  readonly isNight: boolean;
  readonly isWinter: boolean;
  readonly hasSnow: boolean;
  readonly cloudFill: string;
  readonly cloudShade: string;
  readonly hillFar: string;
  readonly hillNear: string;
  readonly grassMain: string;
  readonly grassHi: string;
  readonly grassRim: string;
  readonly soilMain: string;
  readonly soilPebble: string;
  readonly soilRim: string;
  readonly dustColor: string;
  readonly swatch: string;
  readonly stageBorderTint?: string;
}

export const THEME_PROFILES: Record<ThemeId, ThemeProfile> = {
  [THEME.MEADOW]: {
    id: THEME.MEADOW,
    skyTop: '#62B8FA',
    skyMid: '#9AD8FF',
    skyBot: '#CDEEFF',
    sunCore: '#FFF9D6',
    sunHalo: 'rgba(255, 249, 214, 0.55)',
    isNight: false,
    isWinter: false,
    hasSnow: false,
    cloudFill: '#FFFFFF',
    cloudShade: '#E6F4FF',
    hillFar: '#A8E6B8',
    hillNear: '#7FD697',
    grassMain: '#39C05E',
    grassHi: '#66DF82',
    grassRim: '#238C42',
    soilMain: '#C88255',
    soilPebble: '#AE6B42',
    soilRim: '#7A4628',
    dustColor: '#FFF4E2',
    swatch: 'linear-gradient(135deg, #62B8FA 50%, #39C05E 50%)',
  },
  [THEME.SUNSET]: {
    id: THEME.SUNSET,
    skyTop: '#FF865E',
    skyMid: '#FFBD7A',
    skyBot: '#FFF1BF',
    sunCore: '#FFF7CE',
    sunHalo: 'rgba(255, 232, 160, 0.58)',
    isNight: false,
    isWinter: false,
    hasSnow: false,
    cloudFill: '#FFF5E8',
    cloudShade: '#FFDCC2',
    hillFar: '#EDA49D',
    hillNear: '#A4CC7E',
    grassMain: '#52BE5B',
    grassHi: '#82DF7D',
    grassRim: '#2D853D',
    soilMain: '#C7764D',
    soilPebble: '#A85C39',
    soilRim: '#743D25',
    dustColor: '#FFF4E2',
    swatch: 'linear-gradient(135deg, #FF865E 50%, #FFD43B 50%)',
  },
  [THEME.NIGHT]: {
    id: THEME.NIGHT,
    skyTop: '#24356B',
    skyMid: '#3B5698',
    skyBot: '#6C8AC9',
    sunCore: '#FFF7C8',
    sunHalo: 'rgba(255, 247, 200, 0.42)',
    isNight: true,
    isWinter: false,
    hasSnow: false,
    cloudFill: '#D4E4FF',
    cloudShade: '#AFC6F0',
    hillFar: '#3F6296',
    hillNear: '#32787F',
    grassMain: '#36B87A',
    grassHi: '#62DB9E',
    grassRim: '#1E7A50',
    soilMain: '#8D5F49',
    soilPebble: '#714937',
    soilRim: '#4E3024',
    dustColor: '#E8F2FF',
    swatch: 'linear-gradient(135deg, #24356B 50%, #62DB9E 50%)',
  },
  [THEME.CANDY]: {
    id: THEME.CANDY,
    skyTop: '#FF9CC7',
    skyMid: '#FFC8E0',
    skyBot: '#FFF0F7',
    sunCore: '#FFF7BA',
    sunHalo: 'rgba(255, 247, 186, 0.6)',
    isNight: false,
    isWinter: false,
    hasSnow: false,
    cloudFill: '#FFFFFF',
    cloudShade: '#FFE3F0',
    hillFar: '#D8A9F0',
    hillNear: '#93E5BE',
    grassMain: '#42CC7E',
    grassHi: '#74E8A4',
    grassRim: '#248F55',
    soilMain: '#D69566',
    soilPebble: '#BB7A4E',
    soilRim: '#854E2B',
    dustColor: '#FFF4E2',
    swatch: 'linear-gradient(135deg, #FF9CC7 50%, #93E5BE 50%)',
  },
  [THEME.WINTER]: {
    id: THEME.WINTER,
    // Powder-periwinkle -> frosty sky -> warm winter-parchment horizon
    skyTop: '#7FA9DE',
    skyMid: '#B8D8F5',
    skyBot: '#F6EFE6',
    sunCore: '#FFFDF0',
    sunHalo: 'rgba(255, 250, 224, 0.56)',
    isNight: false,
    isWinter: true,
    hasSnow: true,
    cloudFill: '#FFFFFF',
    cloudShade: '#DDEBF9',
    // Frosted pine-sage rolling hills
    hillFar: '#B5D3DF',
    hillNear: '#8AB5AE',
    // Pillowy white snow cap over warm gingerbread-cocoa soil
    grassMain: '#F8FCFF',
    grassHi: '#FFFFFF',
    grassRim: '#7DB2D8',
    soilMain: '#9E7158',
    soilPebble: '#835943',
    soilRim: '#5A3A29',
    dustColor: '#EEF8FF',
    swatch: 'linear-gradient(135deg, #7FA9DE 50%, #F8FCFF 50%)',
    stageBorderTint: '#b8dff5',
  },
};

export function getThemeProfile(themeId: ThemeId): ThemeProfile {
  return THEME_PROFILES[themeId] ?? THEME_PROFILES[THEME.MEADOW];
}
