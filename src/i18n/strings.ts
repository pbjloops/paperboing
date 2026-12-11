import type { IconId, Lang, TitleId } from '../core/types';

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
  | 'theme_4'
  | 'starter_0'
  | 'starter_1'
  | 'starter_2'
  | 'starter_3'
  | 'starter_4'
  | 'starter_5'
  | 'starter_6'
  | 'starter_7'
  | 'starter_8'
  | 'starter_9'
  | 'starter_10'
  | 'starter_11'
  | 'starter_12'
  | 'starter_13'
  | 'starter_14'
  | 'starter_15'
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
  | 'trigger_8'
  | 'trigger_9'
  | 'trigger_10'
  | 'trigger_11'
  | 'action_0'
  | 'action_1'
  | 'action_2'
  | 'action_3'
  | 'action_4'
  | 'action_5'
  | 'action_6'
  | 'action_7'
  | 'tile_0'
  | 'tile_1'
  | 'tile_2'
  | 'tile_3'
  | 'tile_4'
  | 'tile_5'
  | 'tile_6'
  | 'tile_7'
  | 'tile_8'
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
  | 'actor_10'
  | 'actor_11'
  | 'actor_12'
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
  | 'ruleHint'
  | 'showRules'
  | 'showPad'
  | 'inputTitle'
  | 'touchAuto'
  | 'touchOn'
  | 'touchOff'
  | 'p2Mirror'
  | 'srcPad'
  | 'srcTouch'
  | 'srcKeys'
  | 'gamepadConnected'
  | 'tapForSound'
  | 'stampMover'
  | 'stampPortal'
  | 'stampDecor'
  | 'playLocked'
  | 'holdToUnlock'
  | 'inkColor'
  | 'inkCrayon'
  | 'printScale100'
  | 'exportDeck'
  | 'importDeck'
  | 'deckImported'
  | 'deckImportErr'
  | 'themeTitle'
  | 'snowOn'
  | 'snowOff'
  | 'filterAll'
  | 'filterClassic'
  | 'filterWinter'
  | 'winterSpecial'
  | 'nextCard'
  | 'sessionOnlyWarn'
  | 'deckFullWarn'
  | 'actorLimitWarn'
  | 'updateReady'
  | 'reloadNow'
  | 'pocketMenu'
  | 'pocketRulesTitle'
  | 'tabletStudioHint'
  | 'switchFrog'
  | 'cardAdj_0'
  | 'cardAdj_1'
  | 'cardAdj_2'
  | 'cardAdj_3'
  | 'cardAdj_4'
  | 'cardAdj_5'
  | 'cardAdj_6'
  | 'cardAdj_7'
  | 'cardAdj_8'
  | 'cardAdj_9'
  | 'cardAdj_10'
  | 'cardAdj_11'
  | 'cardAdj_12'
  | 'cardAdj_13'
  | 'cardAdj_14'
  | 'cardAdj_15'
  | 'cardNoun_0'
  | 'cardNoun_1'
  | 'cardNoun_2'
  | 'cardNoun_3'
  | 'cardNoun_4'
  | 'cardNoun_5'
  | 'cardNoun_6'
  | 'cardNoun_7'
  | 'cardNoun_8'
  | 'cardNoun_9'
  | 'cardNoun_10'
  | 'cardNoun_11'
  | 'cardNoun_12'
  | 'cardNoun_13'
  | 'cardNoun_14'
  | 'cardNoun_15'
  | 'redo'
  | 'blankStage'
  | 'stageChanged'
  | 'buildLock'
  | 'cardRemixable'
  | 'cardPlayLock'
  | 'qrClarityEasy'
  | 'qrClarityGood'
  | 'qrClarityDense'
  | 'missingCrownWarn'
  | 'missingWinRuleWarn'
  | 'duplexFlipLongEdge'
  | 'selectAllToggle'
  | 'verifiedSeal'
  | 'beatenSeal'
  | 'allStarsSeal'
  | 'printSingleShort'
  | 'keyHintMove'
  | 'playLockHint'
  | 'autoRuleAdded'
  | 'crayonHandwriteHint'
  | 'stacksTab'
  | 'playStack'
  | 'saveStack'
  | 'stackSaved'
  | 'stackFullWarn'
  | 'stacksEmpty'
  | 'stackMapsCount'
  | 'stackComplete'
  | 'exitStack'
  | 'playStackAgain'
  | 'stackPrev'
  | 'stackNext'
  | 'stackIconHint'
  | 'stackRemoved'
  | 'curatedPacks'
  | 'myPacks'
  | 'curatedPackMeadow'
  | 'curatedPackWinter'
  | 'curatedPackCoop'
  | 'curatedPackPuzzle'
  | 'sharePackQr'
  | 'editPack'
  | 'doneEdit'
  | 'copyPackLink'
  | 'linkCopied'
  | 'printPackCover'
  | 'printPackCards'
  | 'packQrReady'
  | 'packCardReady'
  | 'packCoverOnly'
  | 'packLinkOnly'
  | 'packScanned'
  | 'savePackToBox'
  | 'scanSingleMode'
  | 'scanStackMode'
  | 'scanStackHint'
  | 'packMaxWarn'
  | 'nextUnbeaten'
  | 'addCurrentMap'
  | 'packTitle'
  | 'packTrophy'
  | 'fullscreen'
  | 'exitFullscreen'
  | 'installApp'
  | 'installIosStep1'
  | 'installIosStep2'
  | 'installInAppHint'
  | 'installReadyHint'
  | 'tapToRefresh'
  | 'aboutParents'
  | 'aboutPrivacyBadge'
  | 'aboutBackupTitle'
  | 'aboutLinksTitle'
  | 'aboutStudioLink'
  | 'aboutImpressum'
  | 'aboutPrivacy'
  | 'aboutGithub'
  | 'aboutLicense'
  | 'aboutOfflineActive'
  | 'aboutOfflineFirst';

export const STRINGS: Record<Lang, Record<StringKey, string>> = {
  en: {
    appName: 'PaperBoing',
    play: 'Play',
    edit: 'Build',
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
    theme_4: 'Winter',
    starter_0: 'Spring Crown',
    starter_1: 'Chili Dash',
    starter_2: 'Portal Buddies',
    starter_3: 'Sky Hop',
    starter_4: 'Star Park',
    starter_5: 'Crate Bounce',
    starter_6: 'Twin Leap',
    starter_7: 'My Card',
    starter_8: 'Switch Vault',
    starter_9: 'Critter Boing',
    starter_10: 'Star Bridge',
    starter_11: 'Hold the Bridge',
    starter_12: 'Frost Slide',
    starter_13: 'Cracking Lake',
    starter_14: 'Freeze the Bridge',
    starter_15: 'Sled Buddies',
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
    trigger_8: 'Switch',
    trigger_9: 'All Stars',
    trigger_10: 'Critter',
    trigger_11: 'Ice',
    action_0: 'Boing!',
    action_1: 'Win!',
    action_2: 'Zoom!',
    action_3: 'Warp!',
    action_4: 'Crumble',
    action_5: 'Sparkle',
    action_6: 'Pop!',
    action_7: 'Flip!',
    tile_0: 'Empty',
    tile_1: 'Grass',
    tile_2: 'Soil',
    tile_3: 'Crate',
    tile_4: 'Slide H',
    tile_5: 'Slide V',
    tile_6: 'Spike',
    tile_7: 'Bridge',
    tile_8: 'Ice',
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
    actor_10: 'Switch',
    actor_11: 'Gate',
    actor_12: 'Critter',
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
    showRules: 'Show Rules',
    showPad: 'Show Pad',
    inputTitle: 'Controllers',
    touchAuto: 'Auto',
    touchOn: 'Touch',
    touchOff: 'Off',
    p2Mirror: 'P2 Mirror',
    srcPad: 'Pad',
    srcTouch: 'Touch',
    srcKeys: 'Keys',
    gamepadConnected: 'Controller Ready!',
    tapForSound: 'Tap for Sound',
    stampMover: 'Mover ↔↕',
    stampPortal: 'Portal A/B',
    stampDecor: 'Decor',
    playLocked: 'Play Lock On',
    holdToUnlock: 'Hold 2s to Unlock',
    inkColor: 'Color',
    inkCrayon: 'Crayon',
    printScale100: '100%',
    exportDeck: 'Export',
    importDeck: 'Import',
    deckImported: 'Deck Imported!',
    deckImportErr: 'Invalid Deck File',
    themeTitle: 'World Theme',
    snowOn: 'Snow: On',
    snowOff: 'Snow: Off',
    filterAll: 'All',
    filterClassic: 'Classic',
    filterWinter: 'Winter',
    winterSpecial: 'Winter Cards',
    nextCard: 'Next',
    sessionOnlyWarn: 'Session only (Private)',
    deckFullWarn: 'Box full (36/36)',
    actorLimitWarn: 'Max 16 items!',
    updateReady: 'Update ready!',
    reloadNow: 'Reload',
    pocketMenu: 'Menu',
    pocketRulesTitle: 'Stage Rules',
    tabletStudioHint: 'Build on tablet or laptop',
    switchFrog: 'Switch Frog',
    cardAdj_0: 'Bouncy',
    cardAdj_1: 'Turbo',
    cardAdj_2: 'Magic',
    cardAdj_3: 'Cloud',
    cardAdj_4: 'Starry',
    cardAdj_5: 'Mega',
    cardAdj_6: 'Twin',
    cardAdj_7: 'Cozy',
    cardAdj_8: 'Secret',
    cardAdj_9: 'Zippy',
    cardAdj_10: 'Golden',
    cardAdj_11: 'Sunny',
    cardAdj_12: 'Candy',
    cardAdj_13: 'Super',
    cardAdj_14: 'Cosmic',
    cardAdj_15: 'Lucky',
    cardNoun_0: 'Frog',
    cardNoun_1: 'Chili',
    cardNoun_2: 'Portal',
    cardNoun_3: 'Crown',
    cardNoun_4: 'Star',
    cardNoun_5: 'Spring',
    cardNoun_6: 'Buddies',
    cardNoun_7: 'Shroom',
    cardNoun_8: 'Switch',
    cardNoun_9: 'Beetle',
    cardNoun_10: 'Bridge',
    cardNoun_11: 'Gate',
    cardNoun_12: 'Flower',
    cardNoun_13: 'Crate',
    cardNoun_14: 'Cloud',
    cardNoun_15: 'Rocket',
    redo: 'Redo',
    blankStage: 'Blank Floor',
    stageChanged: 'Stage changed',
    buildLock: 'Play Lock',
    cardRemixable: 'Remixable',
    cardPlayLock: 'Play-Locked',
    qrClarityEasy: 'Easy Scan',
    qrClarityGood: 'Good Scan',
    qrClarityDense: 'Dense QR',
    missingCrownWarn: 'Add a Crown to win!',
    missingWinRuleWarn: 'Add a Win rule!',
    duplexFlipLongEdge: 'Flip on Long Edge',
    selectAllToggle: 'Select All',
    verifiedSeal: 'Verified!',
    beatenSeal: 'Beaten',
    allStarsSeal: 'All Stars',
    printSingleShort: 'Print',
    keyHintMove: 'Move & Jump',
    playLockHint: 'Unlock in Controllers',
    autoRuleAdded: 'Rule added!',
    crayonHandwriteHint: 'Write name by hand',
    stacksTab: 'Packs',
    playStack: 'Play Pack',
    saveStack: 'Save Pack',
    stackSaved: 'Pack saved!',
    stackFullWarn: 'Packs full (8/8)',
    stacksEmpty: 'Pick 2+ maps to make a Pack!',
    stackMapsCount: 'Maps',
    stackComplete: 'Pack Complete!',
    exitStack: 'Exit Pack',
    playStackAgain: 'Replay Pack',
    stackPrev: 'Previous Map',
    stackNext: 'Next Map',
    stackIconHint: 'Tap icon to change',
    stackRemoved: 'Pack removed',
    curatedPacks: 'Adventure Packs',
    myPacks: 'My Packs',
    curatedPackMeadow: 'Meadow Warm-Up',
    curatedPackWinter: 'Snowflake Tour',
    curatedPackCoop: '2P Buddy Cup',
    curatedPackPuzzle: 'Switch & Critter',
    sharePackQr: 'Pack QR',
    editPack: 'Edit',
    doneEdit: 'Done',
    copyPackLink: 'Copy Link',
    linkCopied: 'Link copied!',
    printPackCover: 'Print Cover',
    printPackCards: 'Print Cards',
    packQrReady: 'Big Cover QR',
    packCardReady: 'Fits 55mm Card!',
    packCoverOnly: 'Print Cover / Screen',
    packLinkOnly: 'Use Copy Link',
    packScanned: 'Pack loaded!',
    savePackToBox: 'Save Pack',
    scanSingleMode: '1 Card',
    scanStackMode: 'Scan Pack',
    scanStackHint: 'Scan 2–9 cards in a row',
    packMaxWarn: 'Max 9 maps in a pack',
    nextUnbeaten: 'Next Map',
    addCurrentMap: '+ This Map',
    packTitle: 'Pack Name',
    packTrophy: 'Pack Complete!',
    fullscreen: 'Fullscreen',
    exitFullscreen: 'Exit Fullscreen',
    installApp: 'Install App',
    installIosStep1: '1. Tap Share',
    installIosStep2: '2. Add to Home Screen',
    installInAppHint: 'Open in Safari / Chrome',
    installReadyHint: 'Works offline anytime',
    tapToRefresh: 'Tap to refresh',
    aboutParents: 'About / Parents',
    aboutPrivacyBadge: 'No Accounts · No Tracking',
    aboutBackupTitle: 'Local Backup (.json)',
    aboutLinksTitle: 'PBJLoops Studio & Legal',
    aboutStudioLink: 'PBJLoops Studio',
    aboutImpressum: 'Impressum',
    aboutPrivacy: 'Privacy',
    aboutGithub: 'GitHub Source',
    aboutLicense: 'MIT License',
    aboutOfflineActive: 'Offline Ready (Cached)',
    aboutOfflineFirst: 'Offline-First · Zero Ads',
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
    theme_4: 'Winter',
    starter_0: 'Sprung-Krone',
    starter_1: 'Chili-Sprint',
    starter_2: 'Portal-Team',
    starter_3: 'Wolken-Hüpf',
    starter_4: 'Sternen-Park',
    starter_5: 'Kisten-Boing',
    starter_6: 'Duo-Sprung',
    starter_7: 'Meine Karte',
    starter_8: 'Schalter-Tresor',
    starter_9: 'Käfer-Boing',
    starter_10: 'Sternen-Brücke',
    starter_11: 'Halte die Brücke',
    starter_12: 'Eisrutsche',
    starter_13: 'Knack-Eis',
    starter_14: 'Eisbrücke',
    starter_15: 'Schlitten-Duo',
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
    trigger_8: 'Schalter',
    trigger_9: 'Alle Sterne',
    trigger_10: 'Käfer',
    trigger_11: 'Eis',
    action_0: 'Boing!',
    action_1: 'Sieg!',
    action_2: 'Turbo!',
    action_3: 'Beam!',
    action_4: 'Brösel',
    action_5: 'Funkel',
    action_6: 'Plopp!',
    action_7: 'Schalten!',
    tile_0: 'Leer',
    tile_1: 'Gras',
    tile_2: 'Erde',
    tile_3: 'Kiste',
    tile_4: 'Lift ↔',
    tile_5: 'Lift ↕',
    tile_6: 'Zacken',
    tile_7: 'Brücke',
    tile_8: 'Eis',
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
    actor_10: 'Schalter',
    actor_11: 'Tor',
    actor_12: 'Käfer',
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
    showRules: 'Regeln zeigen',
    showPad: 'Pad zeigen',
    inputTitle: 'Steuerung',
    touchAuto: 'Auto',
    touchOn: 'Touch',
    touchOff: 'Aus',
    p2Mirror: 'P2 Spiegeln',
    srcPad: 'Pad',
    srcTouch: 'Touch',
    srcKeys: 'Tasten',
    gamepadConnected: 'Controller bereit!',
    tapForSound: 'Tippen für Ton',
    stampMover: 'Lift ↔↕',
    stampPortal: 'Portal A/B',
    stampDecor: 'Deko',
    playLocked: 'Spiel-Sperre an',
    holdToUnlock: '2s halten zum Entsperren',
    inkColor: 'Farbe',
    inkCrayon: 'Ausmal',
    printScale100: '100%',
    exportDeck: 'Export',
    importDeck: 'Import',
    deckImported: 'Deck geladen!',
    deckImportErr: 'Ungültige Datei',
    themeTitle: 'Welt-Thema',
    snowOn: 'Schnee: An',
    snowOff: 'Schnee: Aus',
    filterAll: 'Alle',
    filterClassic: 'Klassik',
    filterWinter: 'Winter',
    winterSpecial: 'Winter-Karten',
    nextCard: 'Weiter',
    sessionOnlyWarn: 'Nur Sitzung (Privat)',
    deckFullWarn: 'Box voll (36/36)',
    actorLimitWarn: 'Max. 16 Teile!',
    updateReady: 'Update bereit!',
    reloadNow: 'Neu laden',
    pocketMenu: 'Menü',
    pocketRulesTitle: 'Spiel-Regeln',
    tabletStudioHint: 'Bauen auf Tablet / Laptop',
    switchFrog: 'Frosch wechseln',
    cardAdj_0: 'Hüpf',
    cardAdj_1: 'Turbo',
    cardAdj_2: 'Zauber',
    cardAdj_3: 'Wolken',
    cardAdj_4: 'Stern',
    cardAdj_5: 'Mega',
    cardAdj_6: 'Duo',
    cardAdj_7: 'Wunder',
    cardAdj_8: 'Geheim',
    cardAdj_9: 'Flitz',
    cardAdj_10: 'Gold',
    cardAdj_11: 'Sonnen',
    cardAdj_12: 'Bonbon',
    cardAdj_13: 'Super',
    cardAdj_14: 'Kosmo',
    cardAdj_15: 'Glücks',
    cardNoun_0: 'Frosch',
    cardNoun_1: 'Chili',
    cardNoun_2: 'Portal',
    cardNoun_3: 'Krone',
    cardNoun_4: 'Stern',
    cardNoun_5: 'Feder',
    cardNoun_6: 'Team',
    cardNoun_7: 'Pilz',
    cardNoun_8: 'Schalter',
    cardNoun_9: 'Käfer',
    cardNoun_10: 'Brücke',
    cardNoun_11: 'Tor',
    cardNoun_12: 'Blume',
    cardNoun_13: 'Kiste',
    cardNoun_14: 'Wolke',
    cardNoun_15: 'Rakete',
    redo: 'Wiederholen',
    blankStage: 'Leerer Boden',
    stageChanged: 'Level geändert',
    buildLock: 'Spiel-Sperre',
    cardRemixable: 'Bearbeitbar',
    cardPlayLock: 'Spielgesperrt',
    qrClarityEasy: 'Leicht scanbar',
    qrClarityGood: 'Gut scanbar',
    qrClarityDense: 'Dichter QR',
    missingCrownWarn: 'Krone fehlt zum Gewinnen!',
    missingWinRuleWarn: 'Gewinn-Regel fehlt!',
    duplexFlipLongEdge: 'Lange Kante wenden',
    selectAllToggle: 'Alle wählen',
    verifiedSeal: 'Geprüft!',
    beatenSeal: 'Geschafft',
    allStarsSeal: 'Alle Sterne',
    printSingleShort: 'Drucken',
    keyHintMove: 'Laufen & Hüpfen',
    playLockHint: 'In Steuerung entsperren',
    autoRuleAdded: 'Regel ergänzt!',
    crayonHandwriteHint: 'Name per Hand schreiben',
    stacksTab: 'Pakete',
    playStack: 'Paket spielen',
    saveStack: 'Als Paket',
    stackSaved: 'Paket gesichert!',
    stackFullWarn: 'Pakete voll (8/8)',
    stacksEmpty: '2+ Karten für ein Paket!',
    stackMapsCount: 'Karten',
    stackComplete: 'Paket geschafft!',
    exitStack: 'Paket verlassen',
    playStackAgain: 'Paket nochmal',
    stackPrev: 'Vorherige Karte',
    stackNext: 'Nächste Karte',
    stackIconHint: 'Symbol antippen',
    stackRemoved: 'Paket entfernt',
    curatedPacks: 'Abenteuer-Pakete',
    myPacks: 'Meine Pakete',
    curatedPackMeadow: 'Wiesen-Start',
    curatedPackWinter: 'Schnee-Tour',
    curatedPackCoop: '2P-Team-Cup',
    curatedPackPuzzle: 'Schalter & Käfer',
    sharePackQr: 'Paket-QR',
    editPack: 'Ändern',
    doneEdit: 'Fertig',
    copyPackLink: 'Link kopieren',
    linkCopied: 'Link kopiert!',
    printPackCover: 'Deckblatt',
    printPackCards: 'Karten drucken',
    packQrReady: 'Großer Paket-QR',
    packCardReady: 'Passt auf Karte!',
    packCoverOnly: 'Für Deckblatt / Screen',
    packLinkOnly: 'Per Link teilen',
    packScanned: 'Paket geladen!',
    savePackToBox: 'Paket sichern',
    scanSingleMode: '1 Karte',
    scanStackMode: 'Paket-Scan',
    scanStackHint: '2–9 Karten nacheinander',
    packMaxWarn: 'Max. 9 Karten pro Paket',
    nextUnbeaten: 'Nächste Karte',
    addCurrentMap: '+ Aktuelle',
    packTitle: 'Paket-Name',
    packTrophy: 'Paket geschafft!',
    fullscreen: 'Vollbild',
    exitFullscreen: 'Vollbild beenden',
    installApp: 'App installieren',
    installIosStep1: '1. Teilen tippen',
    installIosStep2: '2. Zum Home-Bildschirm',
    installInAppHint: 'In Safari / Chrome öffnen',
    installReadyHint: 'Läuft immer offline',
    tapToRefresh: 'Tippen zum Laden',
    aboutParents: 'Info / Eltern',
    aboutPrivacyBadge: 'Keine Konten · Kein Tracking',
    aboutBackupTitle: 'Lokales Backup (.json)',
    aboutLinksTitle: 'PBJLoops Studio & Recht',
    aboutStudioLink: 'PBJLoops Studio',
    aboutImpressum: 'Impressum',
    aboutPrivacy: 'Datenschutz',
    aboutGithub: 'GitHub Quellcode',
    aboutLicense: 'MIT-Lizenz',
    aboutOfflineActive: 'Offline bereit (Gespeichert)',
    aboutOfflineFirst: 'Offline-First · Werbefrei',
  },
};

export function t(lang: Lang, key: StringKey): string {
  const dict = STRINGS[lang] ?? STRINGS.en;
  return dict[key] ?? STRINGS.en[key];
}

export function formatCardTitle(lang: Lang, iconId: IconId, titleId: TitleId): string {
  const ic = (iconId | 0) & 15;
  const ti = (titleId | 0) & 15;
  if (ic === ti && ti < 16) {
    return t(lang, `starter_${ti}` as StringKey);
  }
  const adj = t(lang, `cardAdj_${ti}` as StringKey);
  const noun = t(lang, `cardNoun_${ic}` as StringKey);
  return lang === 'de' ? `${adj}-${noun}` : `${adj} ${noun}`;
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
      const candidates: string[] = [];
      if (Array.isArray(navigator.languages)) {
        for (const entry of navigator.languages) {
          if (typeof entry === 'string' && entry.trim().length > 0) {
            candidates.push(entry);
          }
        }
      }
      if (typeof navigator.language === 'string' && navigator.language.trim().length > 0) {
        candidates.push(navigator.language);
      }

      for (const candidate of candidates) {
        const primary = candidate.trim().toLowerCase().split(/[-_]/)[0];
        if (primary === 'de') {
          return 'de';
        }
        if (primary === 'en') {
          return 'en';
        }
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
