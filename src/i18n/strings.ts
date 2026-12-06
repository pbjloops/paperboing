import type { Lang } from '../core/types';

const LANG_STORAGE_KEY = 'paperboing_lang';

export type StringKey =
  | 'appName'
  | 'play'
  | 'edit'
  | 'stamp'
  | 'coop'
  | 'qrCard'
  | 'undo'
  | 'reset'
  | 'mute'
  | 'unmute'
  | 'printTab'
  | 'scanTab'
  | 'printCard'
  | 'cameraScan'
  | 'uploadPhoto'
  | 'stopCamera'
  | 'bytesLabel'
  | 'scanSuccess'
  | 'scanRetry'
  | 'scanCameraErr'
  | 'winBanner'
  | 'playAgain'
  | 'p1Controls'
  | 'p2Controls'
  | 'addRule'
  | 'ruleOn'
  | 'ruleOff'
  | 'deleteRule'
  | 'eraser'
  | 'close'
  | 'offlineReady'
  | 'cardFront'
  | 'cardBack'
  | 'theme_0'
  | 'theme_1'
  | 'theme_2'
  | 'theme_3'
  | 'starter_0'
  | 'starter_1'
  | 'starter_2'
  | 'starter_3'
  | 'starter_4'
  | 'starter_5'
  | 'starter_6'
  | 'starter_7'
  | 'subject_0'
  | 'subject_1'
  | 'trigger_0'
  | 'trigger_1'
  | 'trigger_2'
  | 'trigger_3'
  | 'trigger_4'
  | 'trigger_5'
  | 'trigger_6'
  | 'trigger_7'
  | 'action_0'
  | 'action_1'
  | 'action_2'
  | 'action_3'
  | 'action_4'
  | 'action_5'
  | 'action_6'
  | 'tile_0'
  | 'tile_1'
  | 'tile_2'
  | 'tile_3'
  | 'tile_4'
  | 'tile_5'
  | 'tile_6'
  | 'tile_7'
  | 'actor_0'
  | 'actor_1'
  | 'actor_2'
  | 'actor_3'
  | 'actor_4'
  | 'actor_5'
  | 'actor_6'
  | 'actor_7'
  | 'actor_8'
  | 'actor_9'
  | 'cardBox'
  | 'saveCard'
  | 'saveToBox'
  | 'savedOk'
  | 'remix'
  | 'touchControls'
  | 'duplicate'
  | 'cardRemoved'
  | 'cardBoxEmpty'
  | 'selectedCount'
  | 'selectAll'
  | 'clearSelection'
  | 'printA4'
  | 'modeSingle'
  | 'modeA4Fold'
  | 'modeA4Nine'
  | 'pageFronts'
  | 'pageBacks'
  | 'rotateLandscape'
  | 'qrModeOffline'
  | 'qrModeLink'
  | 'cameraLinkReady'
  | 'inkjetHint'
  | 'linkTooLong'
  | 'savePng'
  | 'cardIcon'
  | 'cardTitle'
  | 'starterPack'
  | 'ruleHint';

export const STRINGS: Record<Lang, Record<StringKey, string>> = {
  en: {
    appName: 'PaperBoing',
    play: 'Play',
    edit: 'Edit',
    stamp: 'Stamp',
    coop: '2P',
    qrCard: 'QR',
    undo: 'Undo',
    reset: 'Reset',
    mute: 'Mute',
    unmute: 'Sound',
    printTab: 'Print',
    scanTab: 'Scan',
    printCard: 'Print Card',
    cameraScan: 'Camera Scan',
    uploadPhoto: 'Upload Photo',
    stopCamera: 'Stop Camera',
    bytesLabel: 'QR Size',
    scanSuccess: 'Card Loaded!',
    scanRetry: 'Try Another QR',
    scanCameraErr: 'Camera Busy',
    winBanner: 'Yay! Crown!',
    playAgain: 'Play Again',
    p1Controls: 'P1: WASD',
    p2Controls: 'P2: Arrows',
    addRule: 'Add Rule',
    ruleOn: 'Rule On',
    ruleOff: 'Rule Off',
    deleteRule: 'Delete',
    eraser: 'Eraser',
    close: 'Close',
    offlineReady: 'Offline Ready',
    cardFront: 'Front',
    cardBack: 'Back',
    theme_0: 'Meadow',
    theme_1: 'Sunset',
    theme_2: 'Starlight',
    theme_3: 'Candy',
    starter_0: 'Spring Crown',
    starter_1: 'Chili Dash',
    starter_2: 'Portal Buddies',
    starter_3: 'Sky Hop',
    starter_4: 'Star Park',
    starter_5: 'Crate Bounce',
    starter_6: 'Twin Leap',
    starter_7: 'My Card',
    subject_0: 'Frog',
    subject_1: 'Both',
    trigger_0: 'Spring',
    trigger_1: 'Crown',
    trigger_2: 'Star',
    trigger_3: 'Chili',
    trigger_4: 'Crate',
    trigger_5: 'Portal',
    trigger_6: 'Spike',
    trigger_7: 'Buddy',
    action_0: 'Boing!',
    action_1: 'Win!',
    action_2: 'Zoom!',
    action_3: 'Warp!',
    action_4: 'Crumble',
    action_5: 'Sparkle',
    action_6: 'Pop!',
    tile_0: 'Empty',
    tile_1: 'Grass',
    tile_2: 'Soil',
    tile_3: 'Crate',
    tile_4: 'Slide H',
    tile_5: 'Slide V',
    tile_6: 'Spike',
    tile_7: 'Bridge',
    actor_0: 'Frog 1',
    actor_1: 'Frog 2',
    actor_2: 'Spring',
    actor_3: 'Star',
    actor_4: 'Crown',
    actor_5: 'Chili',
    actor_6: 'Portal A',
    actor_7: 'Portal B',
    actor_8: 'Mushroom',
    actor_9: 'Flower',
    cardBox: 'Card Box',
    saveCard: 'Save Stage',
    saveToBox: 'Save to Box',
    savedOk: 'Saved!',
    remix: 'Surprise!',
    touchControls: 'Touch Pad',
    duplicate: 'Remix Copy',
    cardRemoved: 'Card removed',
    cardBoxEmpty: 'Save your first card!',
    selectedCount: 'Selected',
    selectAll: 'All',
    clearSelection: 'None',
    printA4: 'Print A4',
    modeSingle: '1× Card',
    modeA4Fold: '4× A4 Fold',
    modeA4Nine: '9× A4 Deck',
    pageFronts: 'Fronts',
    pageBacks: 'Backs',
    rotateLandscape: 'Turn to Landscape',
    qrModeOffline: 'Pure Offline',
    qrModeLink: 'Camera Link',
    cameraLinkReady: 'Phone Camera Ready',
    inkjetHint: 'Dense — Offline sharper',
    linkTooLong: 'Offline only (large)',
    savePng: 'Save PNG',
    cardIcon: 'Card Badge',
    cardTitle: 'Card Name',
    starterPack: 'Starter Pack',
    ruleHint: 'Tap Rules!',
  },
  de: {
    appName: 'PaperBoing',
    play: 'Spielen',
    edit: 'Bauen',
    stamp: 'Stempel',
    coop: '2P',
    qrCard: 'QR',
    undo: 'Zurück',
    reset: 'Neu',
    mute: 'Stumm',
    unmute: 'Ton',
    printTab: 'Drucken',
    scanTab: 'Scannen',
    printCard: 'Karte drucken',
    cameraScan: 'Kamera-Scan',
    uploadPhoto: 'Foto laden',
    stopCamera: 'Kamera aus',
    bytesLabel: 'QR-Größe',
    scanSuccess: 'Karte geladen!',
    scanRetry: 'Anderen QR zeigen',
    scanCameraErr: 'Kamera blockiert',
    winBanner: 'Juhu! Krone!',
    playAgain: 'Nochmal',
    p1Controls: 'P1: WASD',
    p2Controls: 'P2: Pfeile',
    addRule: 'Neue Regel',
    ruleOn: 'Regel an',
    ruleOff: 'Regel aus',
    deleteRule: 'Löschen',
    eraser: 'Radierer',
    close: 'Zu',
    offlineReady: 'Offline bereit',
    cardFront: 'Vorne',
    cardBack: 'Hinten',
    theme_0: 'Wiese',
    theme_1: 'Abendrot',
    theme_2: 'Sternennacht',
    theme_3: 'Bonbon',
    starter_0: 'Sprung-Krone',
    starter_1: 'Chili-Sprint',
    starter_2: 'Portal-Team',
    starter_3: 'Wolken-Hüpf',
    starter_4: 'Sternen-Park',
    starter_5: 'Kisten-Boing',
    starter_6: 'Duo-Sprung',
    starter_7: 'Meine Karte',
    subject_0: 'Frosch',
    subject_1: 'Beide',
    trigger_0: 'Feder',
    trigger_1: 'Krone',
    trigger_2: 'Stern',
    trigger_3: 'Chili',
    trigger_4: 'Kiste',
    trigger_5: 'Portal',
    trigger_6: 'Zacken',
    trigger_7: 'Freund',
    action_0: 'Boing!',
    action_1: 'Sieg!',
    action_2: 'Turbo!',
    action_3: 'Beam!',
    action_4: 'Brösel',
    action_5: 'Funkel',
    action_6: 'Plopp!',
    tile_0: 'Leer',
    tile_1: 'Gras',
    tile_2: 'Erde',
    tile_3: 'Kiste',
    tile_4: 'Lift ↔',
    tile_5: 'Lift ↕',
    tile_6: 'Zacken',
    tile_7: 'Brücke',
    actor_0: 'Frosch 1',
    actor_1: 'Frosch 2',
    actor_2: 'Feder',
    actor_3: 'Stern',
    actor_4: 'Krone',
    actor_5: 'Chili',
    actor_6: 'Portal A',
    actor_7: 'Portal B',
    actor_8: 'Pilz',
    actor_9: 'Blume',
    cardBox: 'Kartenbox',
    saveCard: 'Speichern',
    saveToBox: 'In Box',
    savedOk: 'Gespeichert!',
    remix: 'Zufall!',
    touchControls: 'Touch-Pad',
    duplicate: 'Kopieren',
    cardRemoved: 'Entfernt',
    cardBoxEmpty: 'Erste Karte speichern!',
    selectedCount: 'Gewählt',
    selectAll: 'Alle',
    clearSelection: 'Keine',
    printA4: 'A4 drucken',
    modeSingle: '1× Karte',
    modeA4Fold: '4× A4 Falt',
    modeA4Nine: '9× A4 Bogen',
    pageFronts: 'Vorderseiten',
    pageBacks: 'Rückseiten',
    rotateLandscape: 'Bitte quer drehen',
    qrModeOffline: 'Nur Offline',
    qrModeLink: 'Kamera-Link',
    cameraLinkReady: 'Handy-Kamera bereit',
    inkjetHint: 'Dicht — Offline klarer',
    linkTooLong: 'Nur Offline (groß)',
    savePng: 'PNG sichern',
    cardIcon: 'Karten-Symbol',
    cardTitle: 'Karten-Name',
    starterPack: 'Starter-Paket',
    ruleHint: 'Regel tippen!',
  },
};

export function t(lang: Lang, key: StringKey): string {
  const dict = STRINGS[lang] ?? STRINGS.en;
  return dict[key] ?? STRINGS.en[key];
}

export function loadLang(): Lang {
  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'de') {
        return saved;
      }
    }
  } catch {
    // Ignore storage read errors in restricted environments.
  }

  try {
    if (typeof navigator !== 'undefined') {
      const primary =
        typeof navigator.language === 'string'
          ? navigator.language
          : Array.isArray(navigator.languages) && typeof navigator.languages[0] === 'string'
            ? navigator.languages[0]
            : '';
      if (primary.toLowerCase().startsWith('de')) {
        return 'de';
      }
    }
  } catch {
    // Ignore navigator inspection errors.
  }

  return 'en';
}

export function saveLang(lang: Lang): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    }
  } catch {
    // Ignore storage write errors in private mode or locked tablets.
  }
}
