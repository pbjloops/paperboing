import type {
  ActorKind,
  IconId,
  RuleAction,
  RuleSubject,
  RuleTrigger,
  TileId,
} from '../core/types';

export type UiIconName =
  | 'frogBadge'
  | 'play'
  | 'stop'
  | 'stamp'
  | 'coop'
  | 'qr'
  | 'print'
  | 'camera'
  | 'upload'
  | 'undo'
  | 'reset'
  | 'trash'
  | 'soundOn'
  | 'soundOff'
  | 'airplane'
  | 'cardScan'
  | 'eyeOn'
  | 'eyeOff'
  | 'plus'
  | 'eraser'
  | 'checkOk'
  | 'frogCurious'
  | 'close'
  | 'cardBox'
  | 'gamepad'
  | 'dice'
  | 'copy'
  | 'save'
  | 'chevronLeft'
  | 'chevronRight'
  | 'chevronUp'
  | 'sheetFold'
  | 'sheetGrid'
  | 'link'
  | 'download'
  | 'scissors'
  | 'fold'
  | 'pack'
  | 'arrowDown'
  | 'rotateTablet'
  | 'lock'
  | 'crayon'
  | 'palette'
  | 'scale100'
  | 'touchHand'
  | 'keyboard'
  | 'snowflake'
  | 'menu'
  | 'tablet'
  | 'build'
  | 'redo'
  | 'unlock'
  | 'verified'
  | 'warn'
  | 'duplexFlip'
  | 'blankFloor'
  | 'fullscreen'
  | 'fullscreenExit'
  | 'info'
  | 'install'
  | 'shareIos'
  | 'externalLink';

function svg(body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

// ---------------------------------------------------------------------------
// Shared Handmade Toy Artwork Primitives (3-Tone Fills + Tinted Ink + Glints)
// ---------------------------------------------------------------------------

const SVG_FROG_GREEN = svg(`
  <circle cx="24" cy="24" r="21" fill="#E2F7E9"/>
  <circle cx="15" cy="17" r="6.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.5"/>
  <circle cx="33" cy="17" r="6.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.5"/>
  <ellipse cx="24" cy="27.5" rx="14.5" ry="11.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.5"/>
  <ellipse cx="24" cy="31.5" rx="10.2" ry="5.6" fill="#FFF6D6"/>
  <path d="M13.5 23.5C16.2 19.8 20 18.8 24 18.8C28 18.8 31.8 19.8 34.5 23.5" stroke="#66DF82" stroke-width="2.2"/>
  <circle cx="15" cy="17" r="3.6" fill="#FFFFFF"/>
  <circle cx="33" cy="17" r="3.6" fill="#FFFFFF"/>
  <circle cx="15.8" cy="17.2" r="2" fill="#1B4332"/>
  <circle cx="32.2" cy="17.2" r="2" fill="#1B4332"/>
  <circle cx="14.7" cy="16.1" r="0.95" fill="#FFFFFF"/>
  <circle cx="31.1" cy="16.1" r="0.95" fill="#FFFFFF"/>
  <ellipse cx="14.2" cy="28.2" rx="2.3" ry="1.4" fill="#F9A89B" opacity="0.72"/>
  <ellipse cx="33.8" cy="28.2" rx="2.3" ry="1.4" fill="#F9A89B" opacity="0.72"/>
  <path d="M17.5 28.5C19.5 31.6 28.5 31.6 30.5 28.5" stroke="#1B4332" stroke-width="2.5"/>
`);

const SVG_FROG_TEAL = svg(`
  <circle cx="24" cy="24" r="21" fill="#DCF6FA"/>
  <circle cx="15" cy="17" r="6.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.5"/>
  <circle cx="33" cy="17" r="6.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.5"/>
  <ellipse cx="24" cy="27.5" rx="14.5" ry="11.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.5"/>
  <ellipse cx="24" cy="31.5" rx="10.2" ry="5.6" fill="#FFF8DE"/>
  <path d="M13.5 23.5C16.2 19.8 20 18.8 24 18.8C28 18.8 31.8 19.8 34.5 23.5" stroke="#62DCEB" stroke-width="2.2"/>
  <path d="M24 20.6L25 22.7L27.3 23L25.6 24.5L26 26.7L24 25.6L22 26.7L22.4 24.5L20.7 23L23 22.7Z" fill="#FFD23F" stroke="#9E6309" stroke-width="1.2"/>
  <circle cx="15" cy="17" r="3.6" fill="#FFFFFF"/>
  <circle cx="33" cy="17" r="3.6" fill="#FFFFFF"/>
  <circle cx="15.8" cy="17.2" r="2" fill="#144A54"/>
  <circle cx="32.2" cy="17.2" r="2" fill="#144A54"/>
  <circle cx="14.7" cy="16.1" r="0.95" fill="#FFFFFF"/>
  <circle cx="31.1" cy="16.1" r="0.95" fill="#FFFFFF"/>
  <ellipse cx="14.2" cy="28.2" rx="2.3" ry="1.4" fill="#F9A89B" opacity="0.72"/>
  <ellipse cx="33.8" cy="28.2" rx="2.3" ry="1.4" fill="#F9A89B" opacity="0.72"/>
  <path d="M17.5 29C19.5 32 28.5 32 30.5 29" stroke="#144A54" stroke-width="2.5"/>
`);

const SVG_BOTH_FROGS = svg(`
  <circle cx="24" cy="24" r="21" fill="#E1F6F1"/>
  <circle cx="10.5" cy="19.5" r="4.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.2"/>
  <circle cx="21.5" cy="19.5" r="4.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.2"/>
  <ellipse cx="16" cy="27.5" rx="9.5" ry="7.6" fill="#39C05E" stroke="#1B4332" stroke-width="2.3"/>
  <ellipse cx="16" cy="30.4" rx="6.3" ry="3.5" fill="#FFF6D6"/>
  <circle cx="10.5" cy="19.5" r="2.3" fill="#FFFFFF"/>
  <circle cx="21.5" cy="19.5" r="2.3" fill="#FFFFFF"/>
  <circle cx="11" cy="19.7" r="1.25" fill="#1B4332"/>
  <circle cx="21" cy="19.7" r="1.25" fill="#1B4332"/>
  <circle cx="10.4" cy="19" r="0.6" fill="#FFFFFF"/>
  <circle cx="20.4" cy="19" r="0.6" fill="#FFFFFF"/>
  <path d="M12.2 28.6C13.6 30.6 18.4 30.6 19.8 28.6" stroke="#1B4332" stroke-width="2.1"/>

  <circle cx="26.5" cy="19.5" r="4.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.2"/>
  <circle cx="37.5" cy="19.5" r="4.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.2"/>
  <ellipse cx="32" cy="27.5" rx="9.5" ry="7.6" fill="#29B6C9" stroke="#144A54" stroke-width="2.3"/>
  <ellipse cx="32" cy="30.4" rx="6.3" ry="3.5" fill="#FFF8DE"/>
  <circle cx="26.5" cy="19.5" r="2.3" fill="#FFFFFF"/>
  <circle cx="37.5" cy="19.5" r="2.3" fill="#FFFFFF"/>
  <circle cx="27" cy="19.7" r="1.25" fill="#144A54"/>
  <circle cx="37" cy="19.7" r="1.25" fill="#144A54"/>
  <circle cx="26.4" cy="19" r="0.6" fill="#FFFFFF"/>
  <circle cx="36.4" cy="19" r="0.6" fill="#FFFFFF"/>
  <path d="M28.2 28.6C29.6 30.6 34.4 30.6 35.8 28.6" stroke="#144A54" stroke-width="2.1"/>
  <path d="M24 9.5L25.1 12.1L27.7 13.2L25.1 14.3L24 16.9L22.9 14.3L20.3 13.2L22.9 12.1Z" fill="#FFD23F" stroke="#B5750D" stroke-width="1.3"/>
`);

const SVG_SPRING = svg(`
  <path d="M16 17.5L32 22.5L16 28L32 33L16 37" stroke="#94620B" stroke-width="6.2"/>
  <path d="M16 17.5L32 22.5L16 28L32 33L16 37" stroke="#F7C62E" stroke-width="3.4"/>
  <path d="M17.5 18L30.5 22.1M17.5 28.4L30.5 32.5" stroke="#FFF2A6" stroke-width="1.4"/>
  <rect x="9.5" y="9" width="29" height="9.2" rx="4.6" fill="#EE4D3A" stroke="#8A2218" stroke-width="2.5"/>
  <path d="M14.5 12.2H27" stroke="#FFFFFF" stroke-width="2.2" opacity="0.72"/>
  <rect x="11.5" y="35.5" width="25" height="6" rx="3" fill="#3A4352" stroke="#24303F" stroke-width="2.5"/>
  <path d="M15.5 37.8H26" stroke="#7A869A" stroke-width="1.6"/>
`);

const SVG_SPRING_RIGHT = svg(`
  <g transform="rotate(22 24 36)">
    <path d="M17 18.5L31 23L17 28L31 32.5L18 36" stroke="#94620B" stroke-width="5.8"/>
    <path d="M17 18.5L31 23L17 28L31 32.5L18 36" stroke="#F7C62E" stroke-width="3.2"/>
    <path d="M18.5 19L29.5 22.6M18.5 28.4L29.5 32" stroke="#FFF2A6" stroke-width="1.3"/>
    <rect x="10.5" y="9.5" width="27" height="9.2" rx="4.6" fill="#EE4D3A" stroke="#8A2218" stroke-width="2.5"/>
    <path d="M20.5 15.8L24 12.2L27.5 15.8" stroke="#FFFFFF" stroke-width="2.6"/>
  </g>
  <rect x="11.5" y="35.5" width="25" height="6" rx="3" fill="#3A4352" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M15.5 37.8H26" stroke="#7A869A" stroke-width="1.6"/>
`);

const SVG_SPRING_LEFT = svg(`
  <g transform="rotate(-22 24 36)">
    <path d="M17 18.5L31 23L17 28L31 32.5L18 36" stroke="#94620B" stroke-width="5.8"/>
    <path d="M17 18.5L31 23L17 28L31 32.5L18 36" stroke="#F7C62E" stroke-width="3.2"/>
    <path d="M18.5 19L29.5 22.6M18.5 28.4L29.5 32" stroke="#FFF2A6" stroke-width="1.3"/>
    <rect x="10.5" y="9.5" width="27" height="9.2" rx="4.6" fill="#EE4D3A" stroke="#8A2218" stroke-width="2.5"/>
    <path d="M20.5 15.8L24 12.2L27.5 15.8" stroke="#FFFFFF" stroke-width="2.6"/>
  </g>
  <rect x="11.5" y="35.5" width="25" height="6" rx="3" fill="#3A4352" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M15.5 37.8H26" stroke="#7A869A" stroke-width="1.6"/>
`);

const SVG_CROWN = svg(`
  <circle cx="24" cy="25" r="19" fill="#FFF5CC"/>
  <path d="M9 35L7 17.5L16.5 24L24 12.5L31.5 24L41 17.5L39 35C39 36.7 37.7 38 36 38H12C10.3 38 9 36.7 9 35Z" fill="#FFC933" stroke="#8A540A" stroke-width="2.5"/>
  <path d="M11 33.5H37" stroke="#E09412" stroke-width="3"/>
  <path d="M12.5 21.5L16.5 24.5M24 14.5L26 20" stroke="#FFF4B8" stroke-width="2"/>
  <circle cx="7" cy="16.5" r="2.6" fill="#FFD966" stroke="#8A540A" stroke-width="2"/>
  <circle cx="24" cy="11.5" r="3" fill="#FFD966" stroke="#8A540A" stroke-width="2"/>
  <circle cx="41" cy="16.5" r="2.6" fill="#FFD966" stroke="#8A540A" stroke-width="2"/>
  <polygon points="24,23.5 27.6,27.5 24,31.5 20.4,27.5" fill="#EA483A" stroke="#8A2218" stroke-width="1.8"/>
  <circle cx="15" cy="29" r="2.3" fill="#45C8F5" stroke="#1B6482" stroke-width="1.6"/>
  <circle cx="33" cy="29" r="2.3" fill="#39C05E" stroke="#1B5E2E" stroke-width="1.6"/>
  <path d="M39.5 7.5L40.3 9.7L42.5 10.5L40.3 11.3L39.5 13.5L38.7 11.3L36.5 10.5L38.7 9.7Z" fill="#FFC933"/>
  <path d="M9.5 8.5L10.1 10.1L11.7 10.7L10.1 11.3L9.5 12.9L8.9 11.3L7.3 10.7L8.9 10.1Z" fill="#45C8F5"/>
`);

const SVG_CROWN_LOCKED = svg(`
  <circle cx="24" cy="24" r="20" fill="#FFF5CC" stroke="#E09818" stroke-width="2.2" stroke-dasharray="4.5 3.5"/>
  <path d="M10.5 33.5L9 18.5L17.2 24L24 14L30.8 24L39 18.5L37.5 33.5C37.5 35 36.3 36 34.8 36H13.2C11.7 36 10.5 35 10.5 33.5Z" fill="#FFC933" stroke="#8A540A" stroke-width="2.3"/>
  <path d="M12.5 32H35.5" stroke="#E09412" stroke-width="2.6"/>
  <circle cx="24" cy="13" r="2.5" fill="#FFD966" stroke="#8A540A" stroke-width="1.8"/>
  <polygon points="24,23.5 27,27 24,30.5 21,27" fill="#EA483A" stroke="#8A2218" stroke-width="1.5"/>
  <circle cx="35.5" cy="34.5" r="9" fill="#FFFBF2" stroke="#995E0E" stroke-width="2"/>
  <path d="M32.5 33.5V31.2C32.5 29.5 33.8 28.2 35.5 28.2C37.2 28.2 38.5 29.5 38.5 31.2V33.5" stroke="#4C5D73" stroke-width="2.2"/>
  <rect x="30.5" y="33.2" width="10" height="7.2" rx="2.2" fill="#F5B623" stroke="#8C520B" stroke-width="1.8"/>
  <circle cx="35.5" cy="36.4" r="1.1" fill="#5C3B0D"/>
`);

const SVG_STAR = svg(`
  <circle cx="24" cy="24" r="19" fill="#FFF7D6"/>
  <path d="M24 7.5L28.7 16.9L39.2 18.4L31.6 25.8L33.4 36.2L24 31.3L14.6 36.2L16.4 25.8L8.8 18.4L19.3 16.9Z" fill="#FFD23F" stroke="#9C6009" stroke-width="2.5"/>
  <path d="M24 11.5L26.8 17.5" stroke="#FFF6B8" stroke-width="2.2"/>
  <circle cx="20.4" cy="23.2" r="1.7" fill="#6E4208"/>
  <circle cx="27.6" cy="23.2" r="1.7" fill="#6E4208"/>
  <circle cx="19.8" cy="22.5" r="0.65" fill="#FFFFFF"/>
  <circle cx="27" cy="22.5" r="0.65" fill="#FFFFFF"/>
  <path d="M21.4 26.8C22.6 28.4 25.4 28.4 26.6 26.8" stroke="#6E4208" stroke-width="2"/>
  <path d="M39.5 9L40.3 11L42.3 11.8L40.3 12.6L39.5 14.6L38.7 12.6L36.7 11.8L38.7 11Z" fill="#FFA928"/>
`);

const SVG_CHILI = svg(`
  <circle cx="24" cy="24" r="19" fill="#FFE8E3"/>
  <path d="M31.5 13C35 16.5 34.5 26 27.8 32.8C21.8 38.8 13.8 40 10.5 38.5C9.5 38 9.6 36.5 10.8 35.8C15.5 33.2 19.2 29.8 22 25C24.5 20.6 25.5 15.8 27.6 13.4C28.8 12 30.4 11.9 31.5 13Z" fill="#EE4236" stroke="#8A1C16" stroke-width="2.5"/>
  <path d="M28.2 18.5C27.2 23.2 24.4 27.8 20.2 31.5" stroke="#FF9B90" stroke-width="2.4"/>
  <path d="M29.4 17.5C29 19.6 28.2 21.6 27 23.4" stroke="#FFFFFF" stroke-width="1.8" opacity="0.8"/>
  <path d="M26.5 13.8C28.2 11.2 31.5 11.6 33.2 14.2L30.5 16.5L26.5 13.8Z" fill="#39C05E" stroke="#1B5E2E" stroke-width="2.2"/>
  <path d="M30.8 11.8C32.2 9.2 34.8 8.2 37 8.8" stroke="#1B5E2E" stroke-width="2.5"/>
  <path d="M12.5 16.5C12.5 14 14.5 12 15.2 10.2C16.8 12.2 17.8 14 17.5 16.5C17.2 18.2 15.8 19.4 14.8 19.4C13.5 19.4 12.5 18.2 12.5 16.5Z" fill="#FFC933" stroke="#C96412" stroke-width="1.8"/>
`);

const SVG_CRATE = svg(`
  <rect x="8.5" y="8.5" width="31" height="31" rx="6" fill="#DFA05B" stroke="#6E3F19" stroke-width="2.5"/>
  <rect x="13.5" y="13.5" width="21" height="21" rx="3" fill="#C67F3C" stroke="#6E3F19" stroke-width="2.2"/>
  <path d="M14.5 33.5L33.5 14.5" stroke="#DFA05B" stroke-width="5.2"/>
  <path d="M14.5 33.5L33.5 14.5" stroke="#6E3F19" stroke-width="2.2"/>
  <path d="M12.5 11.2H27" stroke="#F6D19E" stroke-width="2"/>
  <circle cx="11.5" cy="11.5" r="1.2" fill="#6E3F19"/>
  <circle cx="36.5" cy="11.5" r="1.2" fill="#6E3F19"/>
  <circle cx="11.5" cy="36.5" r="1.2" fill="#6E3F19"/>
  <circle cx="36.5" cy="36.5" r="1.2" fill="#6E3F19"/>
`);

const SVG_PORTAL_BLUE = svg(`
  <circle cx="24" cy="24" r="18.5" fill="#E3EEFF"/>
  <ellipse cx="24" cy="24" rx="14.5" ry="16" fill="#4A90F2" stroke="#263B8A" stroke-width="2.5"/>
  <ellipse cx="24" cy="24" rx="10" ry="11.4" fill="#7B5CF5" stroke="#263B8A" stroke-width="2"/>
  <ellipse cx="24" cy="24" rx="5.4" ry="6.4" fill="#C4F1FF"/>
  <path d="M17.5 15.5C21 12.2 27.5 12.4 30.8 16.2" stroke="#FFFFFF" stroke-width="2.2" opacity="0.85"/>
  <path d="M30.5 32.2C27 35.4 20.5 35.2 17.2 31.6" stroke="#B8E6FF" stroke-width="2"/>
  <path d="M39 9L39.8 11.2L42 12L39.8 12.8L39 15L38.2 12.8L36 12L38.2 11.2Z" fill="#FFD23F"/>
  <circle cx="10" cy="35" r="2" fill="#45C8F5"/>
`);

const SVG_PORTAL_CORAL = svg(`
  <circle cx="24" cy="24" r="18.5" fill="#FFF0E3"/>
  <ellipse cx="24" cy="24" rx="14.5" ry="16" fill="#F9733A" stroke="#8C2F16" stroke-width="2.5"/>
  <ellipse cx="24" cy="24" rx="10" ry="11.4" fill="#F45D8A" stroke="#8C2F16" stroke-width="2"/>
  <ellipse cx="24" cy="24" rx="5.4" ry="6.4" fill="#FFF3B8"/>
  <path d="M17.5 15.5C21 12.2 27.5 12.4 30.8 16.2" stroke="#FFFFFF" stroke-width="2.2" opacity="0.88"/>
  <path d="M30.5 32.2C27 35.4 20.5 35.2 17.2 31.6" stroke="#FFE09E" stroke-width="2"/>
  <path d="M9.5 9.5L10.3 11.7L12.5 12.5L10.3 13.3L9.5 15.5L8.7 13.3L6.5 12.5L8.7 11.7Z" fill="#FFD23F"/>
  <circle cx="38" cy="35" r="2" fill="#FB7185"/>
`);

const SVG_SPIKE = svg(`
  <path d="M9 36L13.5 19.5C14.2 17 16.8 17 17.5 19.5L20 29L22.2 14.5C22.8 11.8 25.2 11.8 25.8 14.5L28 29L30.5 19.5C31.2 17 33.8 17 34.5 19.5L39 36Z" fill="#8B5CF6" stroke="#482985" stroke-width="2.5"/>
  <path d="M23.5 17.5L22.5 26M15.2 21.5L14.3 27.5M32.4 21.5L33.2 27.5" stroke="#DDD0FF" stroke-width="2"/>
  <rect x="7" y="34" width="34" height="6.5" rx="3.2" fill="#3A4352" stroke="#24303F" stroke-width="2.5"/>
  <path d="M11.5 36.4H24" stroke="#7A869A" stroke-width="1.6"/>
`);

const SVG_BUDDY = svg(`
  <circle cx="24" cy="24" r="21" fill="#DCF6FA"/>
  <circle cx="15" cy="19.5" r="5.4" fill="#29B6C9" stroke="#144A54" stroke-width="2.4"/>
  <circle cx="31" cy="19.5" r="5.4" fill="#29B6C9" stroke="#144A54" stroke-width="2.4"/>
  <ellipse cx="23" cy="29" rx="13" ry="9.8" fill="#29B6C9" stroke="#144A54" stroke-width="2.4"/>
  <ellipse cx="23" cy="32.4" rx="8.8" ry="4.8" fill="#FFF8DE"/>
  <circle cx="15" cy="19.5" r="3.1" fill="#FFFFFF"/>
  <circle cx="31" cy="19.5" r="3.1" fill="#FFFFFF"/>
  <circle cx="15.6" cy="19.7" r="1.7" fill="#144A54"/>
  <circle cx="30.4" cy="19.7" r="1.7" fill="#144A54"/>
  <circle cx="14.8" cy="18.8" r="0.8" fill="#FFFFFF"/>
  <circle cx="29.6" cy="18.8" r="0.8" fill="#FFFFFF"/>
  <path d="M17.5 30C19.5 32.5 26.5 32.5 28.5 30" stroke="#144A54" stroke-width="2.3"/>
  <path d="M36 9.5C34.5 7.5 31.3 8.2 31.3 10.8C31.3 13.4 36 16.2 36 16.2C36 16.2 40.7 13.4 40.7 10.8C40.7 8.2 37.5 7.5 36 9.5Z" fill="#FF6B7A" stroke="#9E2434" stroke-width="2"/>
`);

const SVG_SWITCH_TOGGLE = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#E5F2FF"/>
  <path d="M13 29.5C13 21.8 17.8 16.5 24 16.5C30.2 16.5 35 21.8 35 29.5Z" fill="#EE4D3A" stroke="#8C2318" stroke-width="2.5"/>
  <path d="M17.5 22.8C19 20.4 21.4 19.2 24.4 19.2" stroke="#FFFFFF" stroke-width="2.4" opacity="0.82"/>
  <rect x="7.5" y="28.5" width="33" height="9.5" rx="4.5" fill="#4C5D73" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M12.5 31.6H35.5" stroke="#7E93AD" stroke-width="2"/>
  <circle cx="12.5" cy="33.4" r="1.5" fill="#CBD8E6"/>
  <circle cx="35.5" cy="33.4" r="1.5" fill="#CBD8E6"/>
  <path d="M24 9.5V12.5M14.5 12.5L16.5 14.8M33.5 12.5L31.5 14.8" stroke="#F59E2D" stroke-width="2.4"/>
`);

const SVG_SWITCH_PAD = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#E5F2FF"/>
  <rect x="10" y="20.5" width="28" height="8.5" rx="4" fill="#3FA9F5" stroke="#1E5585" stroke-width="2.5"/>
  <path d="M14.5 23.4H26.5" stroke="#A6DDFF" stroke-width="2.2"/>
  <path d="M21 12.5L24 15.8L27 12.5" stroke="#2E8BE6" stroke-width="2.8"/>
  <rect x="6.5" y="27.5" width="35" height="9.5" rx="4.5" fill="#4C5D73" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M11.5 30.6H36.5" stroke="#7E93AD" stroke-width="1.9"/>
  <circle cx="11.5" cy="32.4" r="1.6" fill="#CBD8E6"/>
  <circle cx="36.5" cy="32.4" r="1.6" fill="#CBD8E6"/>
`);

const SVG_ALL_STARS = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#FFF5CC"/>
  <circle cx="24" cy="24" r="16.5" stroke="#F5B623" stroke-width="1.8" stroke-dasharray="4 3.5" opacity="0.72"/>
  <path d="M24 7.5L26.8 13.3L33.2 14.2L28.6 18.7L29.7 25L24 22L18.3 25L19.4 18.7L14.8 14.2L21.2 13.3Z" fill="#FFD23F" stroke="#9C6009" stroke-width="2.2"/>
  <path d="M24 10.6L25.6 14" stroke="#FFF8C4" stroke-width="1.8"/>
  <path d="M13.5 23.5L15.4 27.4L19.7 28L16.6 31L17.3 35.3L13.5 33.3L9.7 35.3L10.4 31L7.3 28L11.6 27.4Z" fill="#FFC933" stroke="#9C6009" stroke-width="2"/>
  <path d="M34.5 23.5L36.4 27.4L40.7 28L37.6 31L38.3 35.3L34.5 33.3L30.7 35.3L31.4 31L28.3 28L32.6 27.4Z" fill="#FFC933" stroke="#9C6009" stroke-width="2"/>
  <path d="M38 9.5L38.8 11.4L40.7 12.2L38.8 13L38 14.9L37.2 13L35.3 12.2L37.2 11.4Z" fill="#FFA928"/>
  <path d="M10 11L10.7 12.6L12.3 13.3L10.7 14L10 15.6L9.3 14L7.7 13.3L9.3 12.6Z" fill="#FFA928"/>
`);

const SVG_CRITTER_GENTLE = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#FFEAE6"/>
  <path d="M14 35.5V39M21 36V39.5M28 36V39.5" stroke="#2D3548" stroke-width="2.6"/>
  <path d="M34.5 19.5C36 15.2 38.5 13.5 40.5 13.8" stroke="#2D3548" stroke-width="2.2"/>
  <circle cx="40.8" cy="13.8" r="1.8" fill="#EE4D3A" stroke="#2D3548" stroke-width="1.5"/>
  <path d="M31.5 18.2C32.2 14 34 12.2 36 11.8" stroke="#2D3548" stroke-width="2.2"/>
  <circle cx="36.2" cy="11.8" r="1.6" fill="#EE4D3A" stroke="#2D3548" stroke-width="1.5"/>
  <ellipse cx="22.5" cy="34.2" rx="13.2" ry="3.2" fill="#FFF4DE" stroke="#2D3548" stroke-width="2"/>
  <path d="M8.8 33.2C8.8 21.8 15.6 15.5 24 15.5C31.2 15.5 36.2 20.5 36.8 33.2Z" fill="#EE4D3A" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M13 24C14.8 20.4 18.2 18.6 22 18.5" stroke="#FF9B8E" stroke-width="2.4"/>
  <circle cx="15.5" cy="26.5" r="2.5" fill="#2D3548"/>
  <circle cx="22.5" cy="22.2" r="2.6" fill="#2D3548"/>
  <circle cx="22.5" cy="29.8" r="2.2" fill="#2D3548"/>
  <path d="M29.2 18.5C34.2 18.8 38.2 22.8 38.5 29.5C38.5 32.5 36.4 34.4 33.4 34.4H29.2Z" fill="#3A4352" stroke="#2D3548" stroke-width="2.4"/>
  <circle cx="34.5" cy="24.8" r="3.4" fill="#FFFFFF"/>
  <circle cx="35.3" cy="25" r="1.8" fill="#2D3548"/>
  <circle cx="34.3" cy="23.8" r="0.85" fill="#FFFFFF"/>
  <path d="M32 30.2C33.4 31.6 35.4 31.4 36.5 30.2" stroke="#FFF4DE" stroke-width="1.8"/>
`);

const SVG_CRITTER_BRISK = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#FFF3D6"/>
  <path d="M5.5 21H11.5M4.5 26H10M6.5 31H11" stroke="#45B5F5" stroke-width="2.4"/>
  <path d="M15 35.5L13.5 39M22 36L20.5 39.5M29 36L28 39.5" stroke="#2D3548" stroke-width="2.6"/>
  <path d="M35.5 19.5C37.5 15.8 40 14.5 42 14.8" stroke="#2D3548" stroke-width="2.2"/>
  <circle cx="42" cy="14.8" r="1.7" fill="#FFD23F" stroke="#2D3548" stroke-width="1.5"/>
  <ellipse cx="23.5" cy="34.2" rx="12.8" ry="3" fill="#FFF4DE" stroke="#2D3548" stroke-width="2"/>
  <path d="M10.5 33.2C10.5 22.2 17 16.5 25 16.5C32 16.5 36.8 21.2 37.5 33.2Z" fill="#F59E2D" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M14.5 22.8L19.5 26.2L14.5 29.6" stroke="#FFF6B8" stroke-width="2.6"/>
  <path d="M21 22.2L26 26.2L21 30.2" stroke="#FFD23F" stroke-width="2.8"/>
  <path d="M29.8 19C34.8 19.4 38.8 23.2 39.2 29.6C39.2 32.5 37.2 34.2 34.2 34.2H29.8Z" fill="#3A4352" stroke="#2D3548" stroke-width="2.4"/>
  <circle cx="35.2" cy="24.8" r="3.4" fill="#FFFFFF"/>
  <circle cx="36" cy="25" r="1.8" fill="#2D3548"/>
  <circle cx="35" cy="23.8" r="0.85" fill="#FFFFFF"/>
  <path d="M32.5 30.2C34 31.5 36 31.2 37.2 30" stroke="#FFF4DE" stroke-width="1.8"/>
`);

const SVG_GATE_1X1 = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#E6EEF8"/>
  <rect x="9" y="9" width="30" height="30" rx="6.5" fill="#4A6B8A" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M14 12.2H34" stroke="#85A7C7" stroke-width="2.2"/>
  <rect x="13.5" y="14" width="21" height="20" rx="3" fill="#344C66" stroke="#2D3548" stroke-width="2"/>
  <path d="M18.5 14.5V33.5M24 14.5V33.5M29.5 14.5V33.5" stroke="#E6EEF6" stroke-width="3.2"/>
  <path d="M18.5 14.5V33.5M24 14.5V33.5M29.5 14.5V33.5" stroke="#2D3548" stroke-width="1"/>
  <polygon points="24,19.5 28.2,24 24,28.5 19.8,24" fill="#EE4D3A" stroke="#2D3548" stroke-width="2"/>
  <circle cx="23.2" cy="23" r="1" fill="#FFFFFF"/>
`);

const SVG_GATE_1X2 = svg(`
  <rect x="13" y="5.5" width="22" height="37" rx="5.5" fill="#4A6B8A" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M17.5 8.5H30.5" stroke="#85A7C7" stroke-width="2"/>
  <rect x="16.8" y="10.2" width="14.4" height="27.6" rx="2.5" fill="#344C66" stroke="#2D3548" stroke-width="1.8"/>
  <path d="M21 10.8V37.2M27 10.8V37.2" stroke="#E6EEF6" stroke-width="2.8"/>
  <rect x="15.5" y="21.5" width="17" height="5" rx="2" fill="#4A6B8A" stroke="#2D3548" stroke-width="2"/>
  <polygon points="24,20 27.6,24 24,28 20.4,24" fill="#EE4D3A" stroke="#2D3548" stroke-width="1.8"/>
  <circle cx="23.3" cy="23.2" r="0.9" fill="#FFFFFF"/>
`);

const SVG_GATE_2X1 = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#FFF2DC"/>
  <rect x="8.5" y="20" width="32" height="12" rx="4.5" fill="#E0A25E" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M13 23H36" stroke="#FCE09B" stroke-width="2.2"/>
  <path d="M24.5 20.5V31.5" stroke="#7A4B24" stroke-width="2.2"/>
  <rect x="11" y="29.5" width="28" height="3.5" rx="1.6" fill="#4A6B8A" stroke="#2D3548" stroke-width="1.8"/>
  <circle cx="11.5" cy="26" r="5.2" fill="#4A6B8A" stroke="#2D3548" stroke-width="2.2"/>
  <circle cx="11.5" cy="26" r="2.2" fill="#30C567"/>
  <path d="M26 14H36M33 11L36.5 14L33 17" stroke="#2E8BE6" stroke-width="2.4"/>
`);

const SVG_GATE_3X1 = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#FFF2DC"/>
  <rect x="5.5" y="20.5" width="37" height="11" rx="4" fill="#E0A25E" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M10 23.2H39" stroke="#FCE09B" stroke-width="2"/>
  <path d="M18.5 21V31M30.5 21V31" stroke="#7A4B24" stroke-width="2.2"/>
  <rect x="8" y="29.2" width="33" height="3.4" rx="1.5" fill="#4A6B8A" stroke="#2D3548" stroke-width="1.8"/>
  <circle cx="9.2" cy="26" r="4.6" fill="#4A6B8A" stroke="#2D3548" stroke-width="2.2"/>
  <circle cx="9.2" cy="26" r="1.9" fill="#30C567"/>
  <path d="M22 14.5H39M36 11.5L39.5 14.5L36 17.5" stroke="#2E8BE6" stroke-width="2.4"/>
`);

const SVG_FLIP_SWITCH = svg(`
  <path d="M8.5 31.5C8.5 27.2 11.4 24.5 15.2 24.5C19 24.5 22 27.2 22 31.5Z" fill="#30C567" stroke="#1B6B38" stroke-width="2.3"/>
  <rect x="5.5" y="31" width="19.5" height="6.8" rx="3.2" fill="#4C5D73" stroke="#2D3548" stroke-width="2.3"/>
  <rect x="29.5" y="13.5" width="12" height="23.5" rx="3.5" fill="#DCEEF8" stroke="#30C567" stroke-width="2.2" stroke-dasharray="3.5 3"/>
  <rect x="29.5" y="12" width="12" height="5" rx="2.2" fill="#4A6B8A" stroke="#2D3548" stroke-width="2"/>
  <rect x="29.5" y="34" width="12" height="5" rx="2.2" fill="#4A6B8A" stroke="#2D3548" stroke-width="2"/>
  <path d="M15.5 21C16.5 12.5 23.5 9.5 29.5 12" stroke="#30C567" stroke-width="3.2"/>
  <path d="M25.5 8.5L30.8 12.4L25 15" stroke="#30C567" stroke-width="3"/>
  <path d="M24 21L25.2 23.8L28 25L25.2 26.2L24 29L22.8 26.2L20 25L22.8 23.8Z" fill="#FFD23F" stroke="#9C6009" stroke-width="1.4"/>
`);

const SVG_FLOWER_CREST = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#E8FAEC"/>
  <path d="M24 24V39" stroke="#2D9E4B" stroke-width="3.2"/>
  <path d="M24 33.5C19.5 33.3 16.5 31.5 15.5 28.8C19 28.3 22.5 30 24 33.5Z" fill="#39C05E" stroke="#1E6B34" stroke-width="2"/>
  <circle cx="24" cy="11.5" r="4.8" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
  <circle cx="31.2" cy="16.4" r="4.8" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
  <circle cx="28.6" cy="24.5" r="4.8" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
  <circle cx="19.4" cy="24.5" r="4.8" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
  <circle cx="16.8" cy="16.4" r="4.8" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
  <circle cx="24" cy="18.8" r="5.4" fill="#FFC933" stroke="#9C6009" stroke-width="2.2"/>
  <circle cx="22.4" cy="17.2" r="1.4" fill="#FFF7C2"/>
`);

const SVG_CRATE_CREST = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#FCEFD9"/>
  <rect x="10.5" y="10.5" width="27" height="27" rx="5.5" fill="#DFA05B" stroke="#6E3F19" stroke-width="2.5"/>
  <rect x="15" y="15" width="18" height="18" rx="2.8" fill="#C67F3C" stroke="#6E3F19" stroke-width="2.1"/>
  <path d="M15.8 32.2L32.2 15.8" stroke="#DFA05B" stroke-width="4.8"/>
  <path d="M15.8 32.2L32.2 15.8" stroke="#6E3F19" stroke-width="2.1"/>
  <path d="M14 13H26.5" stroke="#F6D19E" stroke-width="2"/>
  <circle cx="13" cy="13" r="1.1" fill="#6E3F19"/>
  <circle cx="35" cy="13" r="1.1" fill="#6E3F19"/>
  <circle cx="13" cy="35" r="1.1" fill="#6E3F19"/>
  <circle cx="35" cy="35" r="1.1" fill="#6E3F19"/>
`);

const SVG_CLOUD_CREST = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#E4F4FF"/>
  <circle cx="33" cy="16" r="6.2" fill="#FFD23F" stroke="#C97F10" stroke-width="2"/>
  <path d="M13 33.5H34.5C38 33.5 40.5 31 40.5 27.8C40.5 24.8 38.2 22.4 35.3 22.1C34.3 17.5 30.2 14.2 25.3 14.2C20.8 14.2 17 17.1 15.7 21.1C11.8 21.4 8.8 24.4 8.8 28.2C8.8 31.2 10.6 33.5 13 33.5Z" fill="#FFFFFF" stroke="#3A6E9E" stroke-width="2.5"/>
  <path d="M13.5 30.8H35.5" stroke="#CBE9FF" stroke-width="2.6"/>
  <path d="M19.5 18.8C21.2 17.4 23.4 16.8 25.8 17" stroke="#A6DDFF" stroke-width="2"/>
  <path d="M11.5 11L12.3 13L14.3 13.8L12.3 14.6L11.5 16.6L10.7 14.6L8.7 13.8L10.7 13Z" fill="#FFD23F"/>
`);

const SVG_ROCKET_CREST = svg(`
  <circle cx="24" cy="24" r="20.5" fill="#F1ECFF"/>
  <path d="M10.5 37.5C11.2 33 13.5 30.8 16.5 30.5C16.2 33.5 14 36.2 10.5 37.5Z" fill="#FFD23F" stroke="#D96B14" stroke-width="2"/>
  <path d="M14.5 24.5L10.5 27L14 31.5L18.2 29Z" fill="#EE4D3A" stroke="#8C2318" stroke-width="2.2"/>
  <path d="M23.5 33.5L21 37.5L16.5 34L19 29.8Z" fill="#EE4D3A" stroke="#8C2318" stroke-width="2.2"/>
  <path d="M36.5 11.5C30 11.5 22.8 14.8 17.2 21.4L14.8 26.8L21.2 33.2L26.6 30.8C33.2 25.2 36.5 18 36.5 11.5Z" fill="#FFFDF6" stroke="#2D3548" stroke-width="2.5"/>
  <path d="M36.5 11.5C33.2 11.5 29.8 12.6 26.8 14.4L33.6 21.2C35.4 18.2 36.5 14.8 36.5 11.5Z" fill="#EE4D3A" stroke="#8C2318" stroke-width="2.2"/>
  <circle cx="25.8" cy="22.2" r="4.1" fill="#45C8F5" stroke="#2D3548" stroke-width="2.2"/>
  <circle cx="24.5" cy="21" r="1.3" fill="#FFFFFF"/>
  <path d="M12.5 12.5L13.3 14.5L15.3 15.3L13.3 16.1L12.5 18.1L11.7 16.1L9.7 15.3L11.7 14.5Z" fill="#FFD23F"/>
  <circle cx="36" cy="34" r="2" fill="#8B5CF6"/>
`);

// ---------------------------------------------------------------------------
// 3-Slot Picture Rule Pictograms
// ---------------------------------------------------------------------------

const SUBJECT_SVGS: Record<RuleSubject, string> = {
  0: SVG_FROG_GREEN,
  1: SVG_BOTH_FROGS,
};

const SVG_ICE = svg(`
  <path d="M11.5 11.5H36.5C38.5 11.5 40 13 40 15V31.5C40 33.5 38.5 35 36.5 35H11.5C9.5 35 8 33.5 8 31.5V15C8 13 9.5 11.5 11.5 11.5Z" fill="#7AD7F7" stroke="#1E5F8A" stroke-width="2.5"/>
  <rect x="10.2" y="13.5" width="27.6" height="5.5" rx="2" fill="#C7F2FF"/>
  <rect x="10.2" y="29" width="27.6" height="4" rx="1.6" fill="#4FB5E0"/>
  <path d="M13 24.5L21 16.5M18.5 31L31.5 18M28.5 31.5L35.5 24.5" stroke="#FFFFFF" stroke-width="2.6"/>
  <path d="M13.5 35L16 40.5L18.5 35M21.5 35L24.5 42L27.5 35M30.5 35L33 40L35.5 35" fill="#B8EEFF" stroke="#1E5F8A" stroke-width="2.1"/>
  <path d="M13 7.5C18.5 5 28 5 34.5 7.5M31.5 5.2L35.5 7.8L31 9.6" stroke="#3FA9F5" stroke-width="2.3"/>
`);

const TRIGGER_SVGS: Record<RuleTrigger, string> = {
  0: SVG_SPRING,
  1: SVG_CROWN,
  2: SVG_STAR,
  3: SVG_CHILI,
  4: SVG_CRATE,
  5: SVG_PORTAL_BLUE,
  6: SVG_SPIKE,
  7: SVG_BUDDY,
  8: SVG_SWITCH_TOGGLE,
  9: SVG_ALL_STARS,
  10: SVG_CRITTER_GENTLE,
  11: SVG_ICE,
};

const ACTION_SVGS: Record<RuleAction, string> = {
  // 0: BOING — Exact North Star mockup comic starburst + double white upward chevrons ^^
  0: svg(`
    <polygon points="24,4 28.4,14.2 39.2,9.8 34.4,20.2 44.5,24.8 34,29 38.4,39.5 27.8,34.8 24,44.5 20.2,34.8 9.6,39.5 14,29 3.5,24.8 13.6,20.2 8.8,9.8 19.6,14.2" fill="#FFD23F" stroke="#C97F10" stroke-width="2.3"/>
    <polygon points="24,10.2 27.2,17.4 34.6,14.6 31.2,21.8 38,25 30.8,28 33.8,35 26.8,31.8 24,38.4 21.2,31.8 14.2,35 17.2,28 10,25 16.8,21.8 13.4,14.6 20.8,17.4" fill="#EE4D3A" stroke="#A6281A" stroke-width="2"/>
    <path d="M18.2 24.4L24 18.6L29.8 24.4" stroke="#FFFFFF" stroke-width="3.2"/>
    <path d="M18.2 31.2L24 25.4L29.8 31.2" stroke="#FFFFFF" stroke-width="3.2"/>
  `),

  // 1: CONFETTI_WIN — Golden crown + playful confetti ribbons & sparkles
  1: svg(`
    <path d="M11 12L14 16M37 11L34 15.5" stroke="#EE4D3A" stroke-width="2.8"/>
    <path d="M8 22L12.5 21M40 22L35.5 21" stroke="#45C8F5" stroke-width="2.8"/>
    <circle cx="17" cy="9.5" r="2.2" fill="#39C05E"/>
    <circle cx="31.5" cy="9.5" r="2.2" fill="#8B5CF6"/>
    <circle cx="9.5" cy="30" r="2.2" fill="#FFD23F"/>
    <circle cx="38.5" cy="30" r="2.2" fill="#FF6B7A"/>
    <path d="M13.5 36.5L12 23.5L18.5 28L24 19L29.5 28L36 23.5L34.5 36.5C34.5 37.8 33.4 39 32 39H16C14.6 39 13.5 37.8 13.5 36.5Z" fill="#FFC933" stroke="#8A540A" stroke-width="2.4"/>
    <polygon points="24,27.5 26.8,30.7 24,33.9 21.2,30.7" fill="#EA483A" stroke="#8A2218" stroke-width="1.6"/>
    <path d="M24 8L25 10.6L27.6 11.6L25 12.6L24 15.2L23 12.6L20.4 11.6L23 10.6Z" fill="#FFC933"/>
  `),

  // 2: SPEED_BURST — Blazing turbo lightning bolt + crisp zoom streaks
  2: svg(`
    <path d="M6.5 16H17M5 24H14.5M8 32H16.5" stroke="#45B5F5" stroke-width="3"/>
    <path d="M9.5 20H15.5M10.5 28H15" stroke="#FF8D4D" stroke-width="2.4"/>
    <path d="M29 7.5L17.5 25H26L21.5 40.5L39 20.5H29.8L34.5 7.5Z" fill="#FFC933" stroke="#9A4A0B" stroke-width="2.5"/>
    <path d="M28.5 13L22.5 22.8H28.5L26 32.5L34.2 22.4H28.8Z" fill="#F05537"/>
    <path d="M27.8 13.5L24.5 19" stroke="#FFFFFF" stroke-width="2" opacity="0.85"/>
  `),

  // 3: TELEPORT — Sparkling magic warp ring + curved jump arrow
  3: svg(`
    <ellipse cx="17.5" cy="28" rx="9.5" ry="11.5" fill="#7B5CF5" stroke="#2E2978" stroke-width="2.5"/>
    <ellipse cx="17.5" cy="28" rx="4.8" ry="6.2" fill="#C4F1FF"/>
    <path d="M18.5 25.5C21.5 14 31.5 11.5 37.5 16.5" stroke="#2E8BE6" stroke-width="3.6"/>
    <path d="M32.2 12.2L38.8 17.2L31.6 19.6" stroke="#2E8BE6" stroke-width="3.2"/>
    <path d="M36 27L37.4 30.2L40.6 31.6L37.4 33L36 36.2L34.6 33L31.4 31.6L34.6 30.2Z" fill="#FFD23F" stroke="#9E6309" stroke-width="1.4"/>
    <circle cx="31" cy="10" r="2.2" fill="#45C8F5"/>
  `),

  // 4: CRUMBLE_DROP — Wooden crate cracking into tumbling blocks + dust puffs
  4: svg(`
    <rect x="9" y="10" width="14" height="14" rx="3.2" transform="rotate(-10 16 17)" fill="#DFA05B" stroke="#6E3F19" stroke-width="2.4"/>
    <rect x="25.5" y="12.5" width="13.5" height="13.5" rx="3.2" transform="rotate(14 32 19)" fill="#C67F3C" stroke="#6E3F19" stroke-width="2.4"/>
    <rect x="17" y="25.5" width="13.5" height="13.5" rx="3.2" transform="rotate(-6 23.5 32)" fill="#DFA05B" stroke="#6E3F19" stroke-width="2.4"/>
    <path d="M13 15L19 19M30 16L34 22M21 30L27 34" stroke="#6E3F19" stroke-width="2"/>
    <path d="M11 33.5C11 31.5 13 31 14 32.5M35.5 34C37 32.5 39 33 39 35" stroke="#A68A6E" stroke-width="2.4"/>
    <path d="M23.5 6.5V10.5M8 27L6 29.5M40.5 27.5L42.5 30" stroke="#E08B3C" stroke-width="2.4"/>
  `),

  // 5: SPARK_POP — Rainbow 4-point toy sparkles + bouncy music note
  5: svg(`
    <path d="M21 10L23.6 17.6L31.2 20.2L23.6 22.8L21 30.4L18.4 22.8L10.8 20.2L18.4 17.6Z" fill="#FFD23F" stroke="#9C6009" stroke-width="2.3"/>
    <path d="M11.5 31L12.7 34.3L16 35.5L12.7 36.7L11.5 40L10.3 36.7L7 35.5L10.3 34.3Z" fill="#45C8F5" stroke="#1E6C8A" stroke-width="1.8"/>
    <circle cx="11" cy="11.5" r="2.6" fill="#39C05E"/>
    <circle cx="35.5" cy="11" r="2.3" fill="#8B5CF6"/>
    <path d="M35.5 33.5V19.5L41.5 17.5V22.5L35.5 24.5" fill="#F05545" stroke="#942419" stroke-width="2.2"/>
    <ellipse cx="32.5" cy="34.5" rx="4.2" ry="3.2" transform="rotate(-16 32.5 34.5)" fill="#F05545" stroke="#942419" stroke-width="2.2"/>
  `),

  // 6: SHAKE_POP — Funny bouncy glossy cartoon bubble + comic wavy jiggle rings
  6: svg(`
    <path d="M8.5 16.5C6.2 21 6.2 27 8.5 31.5" stroke="#8B5CF6" stroke-width="2.6"/>
    <path d="M39.5 16.5C41.8 21 41.8 27 39.5 31.5" stroke="#8B5CF6" stroke-width="2.6"/>
    <circle cx="24" cy="24" r="12.8" fill="#8CE0FF" stroke="#286E9E" stroke-width="2.5"/>
    <circle cx="24" cy="24" r="9.6" fill="#BCEEFF" opacity="0.65"/>
    <path d="M16.5 20C17.4 16.8 20 14.8 23.2 14.5" stroke="#FFFFFF" stroke-width="3"/>
    <circle cx="29.5" cy="29.2" r="1.8" fill="#FFFFFF" opacity="0.9"/>
    <path d="M24 6.5V9.5M24 38.5V41.5" stroke="#F59E2D" stroke-width="2.5"/>
  `),

  // 7: FLIP_SWITCH — Emerald switch pressing down + curved flip arrow opening steel gate + spark
  7: SVG_FLIP_SWITCH,
};

// ---------------------------------------------------------------------------
// Stamp Palette SVGs (Tiles 0..7 & Actors 0..9)
// ---------------------------------------------------------------------------

const TILE_STAMP_SVGS: Record<TileId, string> = {
  // 0: EMPTY
  0: svg(`
    <rect x="9" y="9" width="30" height="30" rx="7" fill="#EAF6FF" stroke="#88A4BE" stroke-width="2.5" stroke-dasharray="5 5"/>
    <path d="M18 24H30" stroke="#88A4BE" stroke-width="2.5"/>
  `),

  // 1: GRASS (exact North Star soil + overhanging grass cap)
  1: svg(`
    <rect x="8.5" y="17" width="31" height="22.5" rx="6" fill="#C88255" stroke="#6E3F19" stroke-width="2.5"/>
    <circle cx="16" cy="28" r="2.2" fill="#A6623B"/>
    <circle cx="30.5" cy="31.5" r="2.5" fill="#A6623B"/>
    <circle cx="23.5" cy="33.5" r="1.5" fill="#A6623B"/>
    <path d="M7.5 16.5C7.5 11.8 11.3 8.5 16 8.5H32C36.7 8.5 40.5 11.8 40.5 16.5V19C40.5 21.8 38.2 23.5 35.5 23.5C33.2 23.5 32 22 29.8 22C27.5 22 26.2 23.8 24 23.8C21.8 23.8 20.5 22 18.2 22C16 22 14.8 23.5 12.5 23.5C9.8 23.5 7.5 21.8 7.5 19Z" fill="#39C05E" stroke="#1E6B34" stroke-width="2.5"/>
    <path d="M13 12.8H29" stroke="#85F09D" stroke-width="2.4"/>
    <path d="M13.5 12.6H19.5" stroke="#FFFFFF" stroke-width="1.8" opacity="0.72"/>
  `),

  // 2: DIRT
  2: svg(`
    <rect x="8.5" y="8.5" width="31" height="31" rx="7" fill="#C88255" stroke="#6E3F19" stroke-width="2.5"/>
    <path d="M13.5 12.5H28.5" stroke="#E0A176" stroke-width="2.4"/>
    <circle cx="16.5" cy="21" r="2.6" fill="#A6623B"/>
    <circle cx="30" cy="25.5" r="3" fill="#A6623B"/>
    <circle cx="20.5" cy="31.5" r="2.1" fill="#A6623B"/>
    <circle cx="31.5" cy="15.5" r="1.6" fill="#A6623B"/>
  `),

  // 3: CRATE
  3: SVG_CRATE,

  // 4: MOVER_H (matched to canvas tangerine #FF9F43 so glacial-cyan ICE stands out unmistakably)
  4: svg(`
    <circle cx="9.5" cy="24" r="2" fill="#E6A96E"/>
    <circle cx="38.5" cy="24" r="2" fill="#E6A96E"/>
    <rect x="8.5" y="15" width="31" height="18" rx="7" fill="#FF9F43" stroke="#9C4D0B" stroke-width="2.5"/>
    <path d="M14 18.5H34" stroke="#FFD39B" stroke-width="2.2"/>
    <path d="M17.5 24H30.5M20.5 20.8L17 24L20.5 27.2M27.5 20.8L31 24L27.5 27.2" stroke="#FFFFFF" stroke-width="2.6"/>
  `),

  // 5: MOVER_V (matched to canvas tangerine #FF9F43)
  5: svg(`
    <circle cx="24" cy="8.5" r="2" fill="#E6A96E"/>
    <circle cx="24" cy="39.5" r="2" fill="#E6A96E"/>
    <rect x="12" y="11.5" width="24" height="25" rx="7" fill="#FF9F43" stroke="#9C4D0B" stroke-width="2.5"/>
    <path d="M16 15.2H32" stroke="#FFD39B" stroke-width="2.2"/>
    <path d="M24 17.8V30.8M20.8 20.8L24 17.4L27.2 20.8M20.8 27.8L24 31.2L27.2 27.8" stroke="#FFFFFF" stroke-width="2.6"/>
  `),

  // 6: SPIKE
  6: SVG_SPIKE,

  // 7: BRIDGE
  7: svg(`
    <path d="M10 29V35M38 29V35" stroke="#7A4628" stroke-width="2.8"/>
    <rect x="6.5" y="18" width="35" height="11" rx="4.5" fill="#DFA05B" stroke="#6E3F19" stroke-width="2.5"/>
    <path d="M18 18.5V28.5M30 18.5V28.5" stroke="#6E3F19" stroke-width="2.3"/>
    <path d="M10.5 21.2H15M21 21.2H27M33 21.2H37.5" stroke="#F6D19E" stroke-width="2"/>
  `),

  // 8: ICE (faceted glacial crystal block with diagonal glass-sheen slashes, icicle teeth & skid arc)
  8: SVG_ICE,
};

const ACTOR_STAMP_SVGS: Record<ActorKind, string> = {
  0: SVG_FROG_GREEN,
  1: SVG_FROG_TEAL,
  2: SVG_SPRING,
  3: SVG_STAR,
  4: SVG_CROWN,
  5: SVG_CHILI,
  6: SVG_PORTAL_BLUE,
  7: SVG_PORTAL_CORAL,
  // 8: SHROOM (exact North Star red-spotted toadstool)
  8: svg(`
    <path d="M18 26H30L31.5 37.5C31.7 39.2 30.3 40.5 28.6 40.5H19.4C17.7 40.5 16.3 39.2 16.5 37.5Z" fill="#FFF3D6" stroke="#7A5236" stroke-width="2.5"/>
    <path d="M8.5 26C8.5 15.8 15.2 9.5 24 9.5C32.8 9.5 39.5 15.8 39.5 26C39.5 28.4 37.6 29.8 35.2 29.8H12.8C10.4 29.8 8.5 28.4 8.5 26Z" fill="#EE4D3A" stroke="#8A2218" stroke-width="2.5"/>
    <circle cx="17.5" cy="18.5" r="3.4" fill="#FFFFFF"/>
    <circle cx="29.5" cy="17.5" r="3.8" fill="#FFFFFF"/>
    <circle cx="24" cy="24.5" r="2.5" fill="#FFFFFF"/>
    <path d="M13 21C13.6 17.5 16 14.5 19.5 13" stroke="#FF9B8E" stroke-width="2" opacity="0.75"/>
  `),
  // 9: FLOWER (exact North Star meadow daisy)
  9: svg(`
    <path d="M24 24V40" stroke="#2D9E4B" stroke-width="3.2"/>
    <path d="M24 34C19.5 33.8 16.5 31.8 15.5 29C19 28.5 22.5 30.2 24 34Z" fill="#39C05E" stroke="#1E6B34" stroke-width="2"/>
    <circle cx="24" cy="11.5" r="5" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
    <circle cx="31.5" cy="16.5" r="5" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
    <circle cx="28.8" cy="24.8" r="5" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
    <circle cx="19.2" cy="24.8" r="5" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
    <circle cx="16.5" cy="16.5" r="5" fill="#FFFFFF" stroke="#4A6857" stroke-width="2.2"/>
    <circle cx="24" cy="19" r="5.6" fill="#FFC933" stroke="#9C6009" stroke-width="2.2"/>
    <circle cx="22.4" cy="17.4" r="1.4" fill="#FFF7C2"/>
  `),
  // 10: SWITCH (Toggle default; Pressure Pad via getActorStampSvg(10, 1))
  10: SVG_SWITCH_TOGGLE,
  // 11: GATE (1x1 barred door default; 1x2 / 2x1 / 3x1 via getActorStampSvg(11, param))
  11: SVG_GATE_1X1,
  // 12: CRITTER (Gentle ladybug default; Brisk beetle via getActorStampSvg(12, 1))
  12: SVG_CRITTER_GENTLE,
};

// ---------------------------------------------------------------------------
// Tactile UI Control & Feedback Icons (23 Exact UiIconName Keys)
// ---------------------------------------------------------------------------

const UI_ICON_SVGS: Record<UiIconName, string> = {
  // Brand mascot badge matching top-left of north_star_mockup.png
  frogBadge: svg(`
    <rect x="4" y="5" width="40" height="39" rx="11" fill="#39C05E" stroke="#1F7A3B" stroke-width="2.5"/>
    <path d="M11 9.5H37" stroke="#7AE896" stroke-width="2.4"/>
    <circle cx="17" cy="11.5" r="3" fill="#66DF82"/>
    <circle cx="31" cy="11.5" r="3" fill="#66DF82"/>
    <rect x="11.5" y="14.5" width="25" height="17.5" rx="6.5" fill="#FFFDF6" stroke="#1F7A3B" stroke-width="2.2"/>
    <circle cx="19" cy="22.8" r="2.7" fill="#1F7A3B"/>
    <circle cx="29" cy="22.8" r="2.7" fill="#1F7A3B"/>
    <circle cx="18.2" cy="21.9" r="0.95" fill="#FFFFFF"/>
    <circle cx="28.2" cy="21.9" r="0.95" fill="#FFFFFF"/>
    <path d="M19 36.2C21.2 38.2 26.8 38.2 29 36.2" stroke="#FFFDF6" stroke-width="2.8"/>
  `),

  play: svg(`
    <path d="M15.5 11.2C15.5 9.4 17.5 8.3 19 9.2L36.8 21.8C38.1 22.8 38.1 25.2 36.8 26.2L19 38.8C17.5 39.7 15.5 38.6 15.5 36.8Z" fill="currentColor" stroke="currentColor" stroke-width="2.5"/>
  `),

  stop: svg(`
    <rect x="12" y="12" width="24" height="24" rx="5.5" fill="currentColor" stroke="currentColor" stroke-width="2.5"/>
  `),

  // Chunky rubber-stamp icon matching Coral top-bar button in north_star_mockup.png
  stamp: svg(`
    <path d="M19.5 23V18C19.5 15 17.5 13 17.5 10.8C17.5 7.8 20.2 6 24 6C27.8 6 30.5 7.8 30.5 10.8C30.5 13 28.5 15 28.5 18V23" fill="currentColor"/>
    <rect x="11" y="22.5" width="26" height="9.5" rx="4" fill="currentColor"/>
    <rect x="9" y="34.5" width="30" height="4.5" rx="2.2" fill="currentColor"/>
  `),

  // 2P Couch Co-Op twin heads icon
  coop: svg(`
    <circle cx="17.5" cy="18.5" r="6" fill="currentColor"/>
    <path d="M8.5 35.5C9.2 29.8 12.8 27 17.5 27C22.2 27 25.8 29.8 26.5 35.5Z" fill="currentColor"/>
    <circle cx="32" cy="16.5" r="5" stroke="currentColor" stroke-width="3.2"/>
    <path d="M27.5 26.2C29 25.6 30.5 25.4 32 25.4C36 25.4 39.2 28 39.8 33.5H28.8" stroke="currentColor" stroke-width="3.2"/>
  `),

  // Crisp QR icon (matches Cobalt QR Card button)
  qr: svg(`
    <rect x="8.5" y="8.5" width="12.5" height="12.5" rx="2.5" stroke="currentColor" stroke-width="3.2"/>
    <rect x="13" y="13" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
    <rect x="27" y="8.5" width="12.5" height="12.5" rx="2.5" stroke="currentColor" stroke-width="3.2"/>
    <rect x="31.5" y="13" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
    <rect x="8.5" y="27" width="12.5" height="12.5" rx="2.5" stroke="currentColor" stroke-width="3.2"/>
    <rect x="13" y="31.5" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
    <path d="M27.5 27.5H32V32M38.5 27.5V34.5M27.5 38.5H33M38.5 38.5H38.6" stroke="currentColor" stroke-width="3.4"/>
  `),

  // Chunky printer icon matching Blue top-bar button in north_star_mockup.png
  print: svg(`
    <path d="M14.5 15V9.5C14.5 8.4 15.4 7.5 16.5 7.5H31.5C32.6 7.5 33.5 8.4 33.5 9.5V15" stroke="currentColor" stroke-width="3.2"/>
    <rect x="8" y="15.5" width="32" height="16.5" rx="4.5" stroke="currentColor" stroke-width="3.2"/>
    <rect x="14.5" y="26.5" width="19" height="13" rx="2.5" fill="currentColor"/>
    <circle cx="33.5" cy="21" r="1.9" fill="currentColor"/>
  `),

  camera: svg(`
    <path d="M15.5 14L18.2 9.5H29.8L32.5 14H37C39.2 14 41 15.8 41 18V35C41 37.2 39.2 39 37 39H11C8.8 39 7 37.2 7 35V18C7 15.8 8.8 14 11 14H15.5Z" stroke="currentColor" stroke-width="3.2"/>
    <circle cx="24" cy="26.5" r="6.8" stroke="currentColor" stroke-width="3.2"/>
    <circle cx="34.5" cy="20" r="1.8" fill="currentColor"/>
  `),

  upload: svg(`
    <path d="M24 31V11.5M16 19L24 10.5L32 19" stroke="currentColor" stroke-width="3.4"/>
    <path d="M10 29V35.5C10 37.2 11.4 38.5 13 38.5H35C36.6 38.5 38 37.2 38 35.5V29" stroke="currentColor" stroke-width="3.4"/>
  `),

  undo: svg(`
    <path d="M17.5 13L10 20.5L17.5 28" stroke="currentColor" stroke-width="3.6"/>
    <path d="M11.5 20.5H27.5C33.5 20.5 38 24.8 38 30.2C38 34.4 35 37.5 30.5 38" stroke="currentColor" stroke-width="3.6"/>
  `),

  reset: svg(`
    <path d="M36.5 24C36.5 30.9 30.9 36.5 24 36.5C17.1 36.5 11.5 30.9 11.5 24C11.5 17.1 17.1 11.5 24 11.5C28.4 11.5 32.3 13.8 34.5 17.2" stroke="currentColor" stroke-width="3.5"/>
    <path d="M35.5 10.5V18H28" stroke="currentColor" stroke-width="3.5"/>
  `),

  trash: svg(`
    <path d="M11 14.5H37M18.5 14.5V10.5C18.5 9.4 19.4 8.5 20.5 8.5H27.5C28.6 8.5 29.5 9.4 29.5 10.5V14.5" stroke="currentColor" stroke-width="3.2"/>
    <path d="M14 14.5L15.8 36.5C16 38 17.2 39 18.8 39H29.2C30.8 39 32 38 32.2 36.5L34 14.5" stroke="currentColor" stroke-width="3.2"/>
    <path d="M20.5 21V32.5M27.5 21V32.5" stroke="currentColor" stroke-width="3"/>
  `),

  soundOn: svg(`
    <path d="M9.5 19.5H15.5L24.5 12V36L15.5 28.5H9.5C8.4 28.5 7.5 27.6 7.5 26.5V21.5C7.5 20.4 8.4 19.5 9.5 19.5Z" fill="currentColor" stroke="currentColor" stroke-width="2.6"/>
    <path d="M30.5 18.5C32.8 20.5 32.8 27.5 30.5 29.5" stroke="currentColor" stroke-width="3.2"/>
    <path d="M35.5 14C39.6 18.5 39.6 29.5 35.5 34" stroke="currentColor" stroke-width="3.2"/>
  `),

  soundOff: svg(`
    <path d="M9.5 19.5H15.5L24.5 12V36L15.5 28.5H9.5C8.4 28.5 7.5 27.6 7.5 26.5V21.5C7.5 20.4 8.4 19.5 9.5 19.5Z" fill="currentColor" stroke="currentColor" stroke-width="2.6"/>
    <path d="M30.5 19L39.5 29M39.5 19L30.5 29" stroke="currentColor" stroke-width="3.4"/>
  `),

  // Offline-ready airplane icon matching QR card back in north_star_mockup.png
  airplane: svg(`
    <path d="M38.5 10.5L27 21.8L31.5 36.5L27 39.5L21 27.5L13.5 32.5L14 37.5L10.5 39L8.5 31.5L1.5 29.5L3 26L8 26.5L13 19L1 13L4 8.5L18.7 13L30 1.5C32.2 -0.5 35.8 -0.2 37.8 2C39.8 4.2 40.3 8.5 38.5 10.5Z" transform="translate(4 4) scale(0.84)" fill="currentColor"/>
  `),

  // Card-scan icon matching QR card back in north_star_mockup.png
  cardScan: svg(`
    <rect x="10" y="13" width="28" height="22" rx="5" stroke="currentColor" stroke-width="3.2"/>
    <rect x="17" y="19.5" width="14" height="9" rx="2.5" stroke="currentColor" stroke-width="2.6"/>
    <circle cx="24" cy="24" r="1.8" fill="currentColor"/>
  `),

  eyeOn: svg(`
    <path d="M6.5 24C10.5 16.5 16.8 13 24 13C31.2 13 37.5 16.5 41.5 24C37.5 31.5 31.2 35 24 35C16.8 35 10.5 31.5 6.5 24Z" stroke="currentColor" stroke-width="3.2"/>
    <circle cx="24" cy="24" r="5.5" fill="currentColor"/>
  `),

  eyeOff: svg(`
    <path d="M10.5 19C14.2 15.2 18.8 13.5 24 13.5C31.2 13.5 37.5 17 41.5 24C39.8 27.2 37.6 29.8 35 31.6" stroke="currentColor" stroke-width="3.2"/>
    <path d="M6.5 24C8.4 27.5 11 30.2 14.2 32.1C17.2 33.8 20.5 34.5 24 34.5C26.2 34.5 28.4 34.2 30.4 33.5" stroke="currentColor" stroke-width="3.2"/>
    <path d="M9.5 9.5L38.5 38.5" stroke="currentColor" stroke-width="3.4"/>
  `),

  plus: svg(`
    <path d="M24 11V37M11 24H37" stroke="currentColor" stroke-width="4"/>
  `),

  eraser: svg(`
    <path d="M10.5 28.5L25.5 13.5C27.5 11.5 30.8 11.5 32.8 13.5L37.5 18.2C39.5 20.2 39.5 23.5 37.5 25.5L26 37H16L10.5 31.5C9.5 30.5 9.5 29.5 10.5 28.5Z" fill="#FF9EB0" stroke="#7A2E44" stroke-width="2.5"/>
    <path d="M18.5 20.5L29.5 31.5L26 37H16L10.5 31.5C9.5 30.5 9.5 29.5 10.5 28.5Z" fill="#FFF4E6" stroke="#7A2E44" stroke-width="2.5"/>
    <path d="M24 37H38" stroke="#7A2E44" stroke-width="2.8"/>
  `),

  checkOk: svg(`
    <circle cx="24" cy="24" r="19" fill="#30C567" stroke="#1E8242" stroke-width="2.5"/>
    <path d="M14.5 13C17.2 10.6 20.4 9.5 24 9.5" stroke="#85F0AA" stroke-width="2.5"/>
    <path d="M15.5 24.5L21.5 30.5L33.5 17.5" stroke="#FFFFFF" stroke-width="4"/>
  `),

  frogCurious: svg(`
    <circle cx="24" cy="24" r="20.5" fill="#FFF2CC"/>
    <circle cx="15" cy="18.5" r="5.5" fill="#39C05E" stroke="#1B4332" stroke-width="2.4"/>
    <circle cx="31" cy="16.5" r="6.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.4"/>
    <ellipse cx="23" cy="28.5" rx="13.2" ry="10" fill="#39C05E" stroke="#1B4332" stroke-width="2.4"/>
    <ellipse cx="23" cy="32" rx="8.8" ry="4.6" fill="#FFF6D6"/>
    <circle cx="15" cy="18.5" r="3.1" fill="#FFFFFF"/>
    <circle cx="31" cy="16.5" r="3.6" fill="#FFFFFF"/>
    <circle cx="15.8" cy="18.2" r="1.7" fill="#1B4332"/>
    <circle cx="31.5" cy="16.2" r="2" fill="#1B4332"/>
    <circle cx="15" cy="17.4" r="0.7" fill="#FFFFFF"/>
    <circle cx="30.6" cy="15.2" r="0.8" fill="#FFFFFF"/>
    <path d="M19.5 30.5C21.5 29.2 24.5 29.2 26.5 30.5" stroke="#1B4332" stroke-width="2.4"/>
    <path d="M36.5 8.5C38.5 7.5 41 8.5 41 10.8C41 12.6 38.8 13.2 38.6 15" stroke="#D97706" stroke-width="2.6"/>
    <circle cx="38.6" cy="18.2" r="1.4" fill="#D97706"/>
  `),

  close: svg(`
    <path d="M14 14L34 34M34 14L14 34" stroke="currentColor" stroke-width="3.8"/>
  `),

  // Fanned cream trading cards matching north_star_mockup.png
  cardBox: svg(`
    <g transform="rotate(-11 19 26)">
      <rect x="7.5" y="10" width="21" height="29" rx="4.5" fill="#FFE6B8" stroke="#6E4B2A" stroke-width="2.4"/>
      <circle cx="18" cy="20" r="5" fill="#FFD23F" stroke="#9C6009" stroke-width="1.6"/>
    </g>
    <g transform="rotate(6 29 25)">
      <rect x="17.5" y="9" width="22.5" height="30.5" rx="4.8" fill="#FFFDF6" stroke="#24303F" stroke-width="2.5"/>
      <rect x="21" y="12.5" width="15.5" height="16.5" rx="2.8" fill="#7AC8FF" stroke="#2D6A9F" stroke-width="1.6"/>
      <path d="M21 25.5H36.5V29H21Z" fill="#39C05E"/>
      <circle cx="28.8" cy="21" r="3.4" fill="#39C05E" stroke="#1B4332" stroke-width="1.5"/>
      <circle cx="24" cy="34" r="1.8" fill="#39C05E"/>
      <circle cx="28.8" cy="34" r="1.8" fill="#EE4D3A"/>
      <circle cx="33.6" cy="34" r="1.8" fill="#FFD23F"/>
    </g>
  `),

  // Pastel toy gamepad matching north_star_mockup.png
  gamepad: svg(`
    <rect x="5" y="13" width="38" height="22" rx="11" fill="#68B5F8" stroke="#24303F" stroke-width="2.5"/>
    <path d="M13 17H35" stroke="#A6D6FF" stroke-width="2.2"/>
    <path d="M14.5 20V28M10.5 24H18.5" stroke="#FFFDF6" stroke-width="3.4"/>
    <circle cx="33" cy="20.2" r="2.2" fill="#FFD23F" stroke="#24303F" stroke-width="1.2"/>
    <circle cx="37" cy="24" r="2.2" fill="#EE4D3A" stroke="#24303F" stroke-width="1.2"/>
    <circle cx="33" cy="27.8" r="2.2" fill="#39C05E" stroke="#24303F" stroke-width="1.2"/>
    <circle cx="29" cy="24" r="2.2" fill="#2E8BE6" stroke="#24303F" stroke-width="1.2"/>
    <path d="M22 25.5L24.5 23.5" stroke="#FFFDF6" stroke-width="2"/>
  `),

  // Chunky surprise remix die
  dice: svg(`
    <rect x="8.5" y="8.5" width="31" height="31" rx="8" fill="#FFFDF6" stroke="#24303F" stroke-width="2.6"/>
    <path d="M14 12.5H31" stroke="#FFFFFF" stroke-width="2"/>
    <circle cx="16.5" cy="16.5" r="2.8" fill="#24303F"/>
    <circle cx="31.5" cy="16.5" r="2.8" fill="#24303F"/>
    <circle cx="24" cy="24" r="3.1" fill="#EA5B44"/>
    <circle cx="16.5" cy="31.5" r="2.8" fill="#24303F"/>
    <circle cx="31.5" cy="31.5" r="2.8" fill="#24303F"/>
  `),

  // Duplicate / Remix copy cards
  copy: svg(`
    <rect x="9" y="13" width="21" height="26" rx="4.5" stroke="currentColor" stroke-width="3"/>
    <path d="M18 13V10.5C18 8.8 19.3 7.5 21 7.5H35.5C37.2 7.5 38.5 8.8 38.5 10.5V30.5C38.5 32.2 37.2 33.5 35.5 33.5H30" stroke="currentColor" stroke-width="3"/>
    <path d="M19.5 21.5V30.5M15 26H24" stroke="currentColor" stroke-width="2.8"/>
  `),

  // Save card into box
  save: svg(`
    <path d="M24 9V27M16.5 20.5L24 28L31.5 20.5" stroke="currentColor" stroke-width="3.4"/>
    <path d="M9.5 28.5V35C9.5 37.2 11.3 39 13.5 39H34.5C36.7 39 38.5 37.2 38.5 35V28.5" stroke="currentColor" stroke-width="3.4"/>
  `),

  chevronLeft: svg(`
    <path d="M29 11L16 24L29 37" stroke="currentColor" stroke-width="4.6"/>
  `),

  chevronRight: svg(`
    <path d="M19 11L32 24L19 37" stroke="currentColor" stroke-width="4.6"/>
  `),

  chevronUp: svg(`
    <path d="M11 29L24 16L37 29" stroke="currentColor" stroke-width="4.6"/>
  `),

  // A4 4x Fold sheet icon
  sheetFold: svg(`
    <rect x="9" y="6" width="30" height="36" rx="4" stroke="currentColor" stroke-width="2.8"/>
    <rect x="13" y="10.5" width="9" height="11.5" rx="1.5" stroke="currentColor" stroke-width="2.2"/>
    <rect x="26" y="10.5" width="9" height="11.5" rx="1.5" stroke="currentColor" stroke-width="2.2"/>
    <rect x="13" y="26" width="9" height="11.5" rx="1.5" stroke="currentColor" stroke-width="2.2"/>
    <rect x="26" y="26" width="9" height="11.5" rx="1.5" stroke="currentColor" stroke-width="2.2"/>
    <path d="M13 16.2H22M26 16.2H35M13 31.8H22M26 31.8H35" stroke="currentColor" stroke-width="1.8" stroke-dasharray="2 2"/>
  `),

  // A4 9x Grid deck sheet icon
  sheetGrid: svg(`
    <rect x="9" y="6" width="30" height="36" rx="4" stroke="currentColor" stroke-width="2.8"/>
    <rect x="13" y="10.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="21.25" y="10.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="29.5" y="10.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="13" y="20.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="21.25" y="20.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="29.5" y="20.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="13" y="30.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="21.25" y="30.5" width="5.5" height="7" rx="1" fill="currentColor"/>
    <rect x="29.5" y="30.5" width="5.5" height="7" rx="1" fill="currentColor"/>
  `),

  // Camera Link chain icon
  link: svg(`
    <path d="M20.5 27.5L27.5 20.5" stroke="currentColor" stroke-width="3.6"/>
    <path d="M26 14.5L29.2 11.3C32.2 8.3 37 8.3 40 11.3C43 14.3 43 19.1 40 22.1L34.5 27.6C31.5 30.6 26.7 30.6 23.7 27.6" stroke="currentColor" stroke-width="3.6"/>
    <path d="M22 33.5L18.8 36.7C15.8 39.7 11 39.7 8 36.7C5 33.7 5 28.9 8 25.9L13.5 20.4C16.5 17.4 21.3 17.4 24.3 20.4" stroke="currentColor" stroke-width="3.6"/>
  `),

  // Crisp Save PNG download icon
  download: svg(`
    <path d="M24 10V29M15.5 21.5L24 30L32.5 21.5" stroke="currentColor" stroke-width="3.6"/>
    <path d="M10 30V35.5C10 37.4 11.6 39 13.5 39H34.5C36.4 39 38 37.4 38 35.5V30" stroke="currentColor" stroke-width="3.6"/>
  `),

  // Icon-only print cut scissors
  scissors: svg(`
    <circle cx="14.5" cy="15.5" r="5" stroke="currentColor" stroke-width="3.2"/>
    <circle cx="14.5" cy="32.5" r="5" stroke="currentColor" stroke-width="3.2"/>
    <path d="M18.8 18.2L39 30.5M18.8 29.8L39 17.5" stroke="currentColor" stroke-width="3.2"/>
  `),

  // Icon-only card fold crease mark
  fold: svg(`
    <path d="M9 12.5L24 8.5V39.5L9 35.5Z" stroke="currentColor" stroke-width="3"/>
    <path d="M39 12.5L24 8.5V39.5L39 35.5Z" stroke="currentColor" stroke-width="3"/>
    <path d="M24 6V42" stroke="currentColor" stroke-width="2.4" stroke-dasharray="3 3"/>
  `),

  // Curated 8-Level Starter Pack card bundle icon
  pack: svg(`
    <rect x="8" y="13" width="23" height="27" rx="5" fill="#FFE6B8" stroke="#6E4B2A" stroke-width="2.4"/>
    <rect x="15" y="8" width="25" height="31" rx="5.5" fill="#FFFDF6" stroke="#24303F" stroke-width="2.5"/>
    <path d="M27.5 14.5L29.6 19.3L34.8 19.9L30.9 23.4L32 28.5L27.5 25.9L23 28.5L24.1 23.4L20.2 19.9L25.4 19.3Z" fill="#FFD23F" stroke="#9C6009" stroke-width="2"/>
    <path d="M21 33.5H34" stroke="#30C567" stroke-width="2.8"/>
  `),

  // Chunky downward bounce arrow for first-visit Rule Rack hint
  arrowDown: svg(`
    <path d="M24 9V34" stroke="currentColor" stroke-width="5"/>
    <path d="M13 24.5L24 36.5L35 24.5" stroke="currentColor" stroke-width="5"/>
  `),

  // Rotating tablet + curved turn arrow for portrait guard
  rotateTablet: svg(`
    <rect x="12" y="10" width="20" height="28" rx="4.5" fill="#E6EEF6" stroke="#24303F" stroke-width="2.6"/>
    <rect x="15.5" y="14" width="13" height="19" rx="2" fill="#8CD4FF" stroke="#2D6A9F" stroke-width="1.6"/>
    <circle cx="22" cy="35.5" r="1.4" fill="#24303F"/>
    <path d="M35 14C39.5 17.5 41 24 38.5 30.5" stroke="#30C567" stroke-width="3.2"/>
    <path d="M34.5 27.5L38.2 31.8L42.5 28" stroke="#30C567" stroke-width="3"/>
    <path d="M36 9.5L37 11.7L39.2 12.7L37 13.7L36 15.9L35 13.7L32.8 12.7L35 11.7Z" fill="#FFD23F"/>
  `),

  // Session Play-Lock padlock
  lock: svg(`
    <path d="M16 21V15.5C16 11.1 19.6 7.5 24 7.5C28.4 7.5 32 11.1 32 15.5V21" stroke="currentColor" stroke-width="3.6"/>
    <rect x="11" y="20.5" width="26" height="19.5" rx="5.5" fill="currentColor" stroke="currentColor" stroke-width="2.4"/>
    <circle cx="24" cy="28.5" r="2.6" fill="#FFFDF6"/>
    <path d="M24 30.5V34.5" stroke="#FFFDF6" stroke-width="2.6"/>
  `),

  // Crayon B&W coloring-page print icon
  crayon: svg(`
    <path d="M11 37L14.5 27.5L31.5 10.5C33.1 8.9 35.7 8.9 37.3 10.5L37.5 10.7C39.1 12.3 39.1 14.9 37.5 16.5L20.5 33.5L11 37Z" stroke="currentColor" stroke-width="3.2"/>
    <path d="M15 27L21 33M26.5 15.5L32.5 21.5M20.5 21.5L26.5 27.5" stroke="currentColor" stroke-width="2.6"/>
  `),

  // Color print artist palette icon
  palette: svg(`
    <path d="M24 8.5C14.8 8.5 8 15 8 23.6C8 31.8 14.4 38.5 22.8 38.5C25.5 38.5 27.2 36.8 27.2 34.8C27.2 33.6 26.6 32.6 26.6 31.5C26.6 30.1 27.8 29 29.4 29H32.5C36.8 29 40 26.1 40 21.8C40 14.2 32.8 8.5 24 8.5Z" stroke="currentColor" stroke-width="3.1"/>
    <circle cx="16" cy="21" r="2.4" fill="currentColor"/>
    <circle cx="22" cy="15.5" r="2.4" fill="currentColor"/>
    <circle cx="30" cy="16.5" r="2.4" fill="currentColor"/>
    <circle cx="33.5" cy="22.5" r="2.2" fill="currentColor"/>
  `),

  // 100% true-scale card ruler icon
  scale100: svg(`
    <rect x="8.5" y="10.5" width="31" height="27" rx="4.5" stroke="currentColor" stroke-width="3"/>
    <path d="M14.5 10.5V16M20.5 10.5V14.5M26.5 10.5V16M32.5 10.5V14.5" stroke="currentColor" stroke-width="2.6"/>
    <path d="M15 29L33 20M15 24V29H20M28 20H33V25" stroke="currentColor" stroke-width="2.8"/>
  `),

  // Touch hand status icon for Input Popover
  touchHand: svg(`
    <path d="M16.5 13C18.5 10.8 21.1 9.5 24 9.5C26.9 9.5 29.5 10.8 31.5 13" stroke="currentColor" stroke-width="2.8"/>
    <path d="M21 27V15.5C21 13.8 22.3 12.5 24 12.5C25.7 12.5 27 13.8 27 15.5V23.5" stroke="currentColor" stroke-width="3"/>
    <path d="M27 22.5C27 21.1 28.1 20 29.5 20C30.9 20 32 21.1 32 22.5V24.5C32 23.1 33.1 22 34.5 22C35.9 22 37 23.1 37 24.5V30.5C37 35.5 33 39.5 27.5 39.5H23C19 39.5 16.2 37.2 14.5 33.6L12 28.4C11.3 26.9 12 25.1 13.5 24.5C14.9 23.9 16.5 24.6 17.2 26L19 29.5" stroke="currentColor" stroke-width="3"/>
  `),

  // Keyboard status icon for Input Popover
  keyboard: svg(`
    <rect x="6.5" y="13.5" width="35" height="21" rx="5" stroke="currentColor" stroke-width="3"/>
    <path d="M12.5 20H15.5M19.5 20H22.5M26.5 20H29.5M33.5 20H35.5" stroke="currentColor" stroke-width="3"/>
    <path d="M12.5 25H15.5M19.5 25H22.5M26.5 25H29.5M33.5 25H35.5" stroke="currentColor" stroke-width="3"/>
    <path d="M16 30H32" stroke="currentColor" stroke-width="3"/>
  `),

  // Crisp 6-point vector snowflake for Winter theme, Snow toggle, filter pill & print corners
  snowflake: svg(`
    <path d="M24 6V42M8.4 15L39.6 33M39.6 15L8.4 33" stroke="currentColor" stroke-width="3.2"/>
    <path d="M19.5 11.5L24 15.5L28.5 11.5M19.5 36.5L24 32.5L28.5 36.5" stroke="currentColor" stroke-width="2.8"/>
    <path d="M11 21L16.2 19.5L14.5 14.5M37 27L31.8 28.5L33.5 33.5" stroke="currentColor" stroke-width="2.8"/>
    <path d="M33.5 14.5L31.8 19.5L37 21M14.5 33.5L16.2 28.5L11 27" stroke="currentColor" stroke-width="2.8"/>
    <circle cx="24" cy="24" r="3" fill="currentColor"/>
  `),

  // Chunky 3-bar toy menu icon for Phone Pocket Player
  menu: svg(`
    <path d="M10 14.5H38M10 24H38M10 33.5H38" stroke="currentColor" stroke-width="4.4"/>
  `),

  // Friendly landscape tablet icon for the "Build & print on tablet or laptop" hint
  tablet: svg(`
    <rect x="6.5" y="10.5" width="35" height="27" rx="5.5" fill="#E6EEF6" stroke="currentColor" stroke-width="2.8"/>
    <rect x="11" y="14.5" width="23.5" height="19" rx="2.5" fill="#9AD8FF" stroke="currentColor" stroke-width="1.8"/>
    <circle cx="38" cy="24" r="1.7" fill="currentColor"/>
    <path d="M14 29.5C17 26.5 21 26.5 24.5 29.5C27.5 27.5 30.5 27.8 33 29.5V33H14Z" fill="#39C05E"/>
    <circle cx="17" cy="19.5" r="2.2" fill="#FFD23F"/>
  `),

  // Bold friendly Crossed Toy Hammer & Wrench for Workshop Gold Build button
  build: svg(`
    <path d="M11.5 36.5L26 22" stroke="currentColor" stroke-width="4.4"/>
    <path d="M26 22C25.2 18.2 26.4 14.2 29.4 11.4C31.8 9.2 35.1 8.5 38 9.4L33.2 14.2L35.8 16.8L40.6 12C41.5 14.9 40.8 18.2 38.6 20.6C35.8 23.6 31.8 24.8 28 24" fill="currentColor" stroke="currentColor" stroke-width="2.4"/>
    <path d="M36.5 36.5L18.5 18.5" stroke="currentColor" stroke-width="4.4"/>
    <rect x="9" y="11" width="16" height="8.6" rx="3.8" transform="rotate(-45 17 15.3)" fill="currentColor" stroke="currentColor" stroke-width="2.2"/>
    <circle cx="11.5" cy="36.5" r="2.3" fill="currentColor"/>
    <circle cx="36.5" cy="36.5" r="2.3" fill="currentColor"/>
  `),

  // Curved redo arrow (mirrored undo)
  redo: svg(`
    <path d="M30.5 13L38 20.5L30.5 28" stroke="currentColor" stroke-width="3.6"/>
    <path d="M36.5 20.5H20.5C14.5 20.5 10 24.8 10 30.2C10 34.4 13 37.5 17.5 38" stroke="currentColor" stroke-width="3.6"/>
  `),

  // Open padlock for Remixable / Unlocked state
  unlock: svg(`
    <path d="M16 21V14.5C16 10.1 19.6 6.5 24 6.5C27.5 6.5 30.5 8.8 31.5 12" stroke="currentColor" stroke-width="3.6"/>
    <rect x="11" y="20.5" width="26" height="19.5" rx="5.5" fill="currentColor" stroke="currentColor" stroke-width="2.4"/>
    <circle cx="24" cy="28.5" r="2.6" fill="#FFFDF6"/>
    <path d="M24 30.5V34.5" stroke="#FFFDF6" stroke-width="2.6"/>
  `),

  // Gold ribbon & checkmark creator-verified seal badge
  verified: svg(`
    <path d="M17.5 30L14 41.5L21 38L24 42L27 38L34 41.5L30.5 30" fill="#EE4D3A" stroke="#8A2218" stroke-width="2.2"/>
    <polygon points="24,6.5 27.6,10.2 32.8,9.4 34.2,14.4 39,16.6 37.6,21.6 40.5,26 36.6,29.6 36.8,34.8 31.8,36 28.8,40.2 24,38.2 19.2,40.2 16.2,36 11.2,34.8 11.4,29.6 7.5,26 10.4,21.6 9,16.6 13.8,14.4 15.2,9.4 20.4,10.2" fill="#FFD23F" stroke="#8A540A" stroke-width="2.2"/>
    <circle cx="24" cy="23.5" r="10.2" fill="#FFC426" stroke="#A6650A" stroke-width="1.8"/>
    <path d="M18.8 23.6L22.4 27.2L29.6 19.8" stroke="#FFFDF6" stroke-width="3.6"/>
  `),

  // Calm rounded triangle warning exclamation
  warn: svg(`
    <path d="M21.2 10.5C22.4 8.2 25.6 8.2 26.8 10.5L40.2 34.8C41.4 37 39.8 39.5 37.3 39.5H10.7C8.2 39.5 6.6 37 7.8 34.8Z" stroke="currentColor" stroke-width="3.2"/>
    <path d="M24 19V27.5" stroke="currentColor" stroke-width="3.6"/>
    <circle cx="24" cy="33.2" r="2" fill="currentColor"/>
  `),

  // Long-edge duplex card flip diagram icon for 9x A4 Deck
  duplexFlip: svg(`
    <rect x="7" y="13.5" width="13.5" height="23" rx="3" stroke="currentColor" stroke-width="2.8"/>
    <rect x="27.5" y="13.5" width="13.5" height="23" rx="3" stroke="currentColor" stroke-width="2.8"/>
    <path d="M24 9V40" stroke="currentColor" stroke-width="2.2" stroke-dasharray="3.2 3.2"/>
    <path d="M14.5 10C17.8 6.8 29.8 6.8 33.5 10" stroke="currentColor" stroke-width="3"/>
    <path d="M29.8 6.8L34.2 10.4L29.2 12.2" stroke="currentColor" stroke-width="2.8"/>
  `),

  // Flat green ground + open sky icon for Blank Floor canvas starter
  blankFloor: svg(`
    <rect x="7" y="8" width="34" height="32" rx="7" fill="#E4F4FF" stroke="#2D6A9F" stroke-width="2.5"/>
    <circle cx="33.5" cy="15.5" r="3.4" fill="#FFD23F" stroke="#C97F10" stroke-width="1.6"/>
    <path d="M13 18.5H21.5C23 18.5 24 17.5 24 16.2C24 15 23.1 14.1 22 14C21.5 12.2 19.8 11 17.8 11C15.7 11 14 12.4 13.5 14.3C12 14.5 11 15.6 11 16.9C11 17.8 11.9 18.5 13 18.5Z" fill="#FFFFFF" stroke="#6298C9" stroke-width="1.5"/>
    <rect x="8.2" y="31.5" width="31.6" height="7.3" rx="3" fill="#C88255" stroke="#6E3F19" stroke-width="2"/>
    <rect x="8.2" y="27.5" width="31.6" height="5.5" rx="2.5" fill="#39C05E" stroke="#1E6B34" stroke-width="2"/>
    <path d="M12.5 29.8H26" stroke="#85F09D" stroke-width="1.8"/>
  `),

  // Expand to Fullscreen (4 outward corner brackets)
  fullscreen: svg(`
    <path d="M10 18V10H18" stroke="currentColor" stroke-width="3.6"/>
    <path d="M30 10H38V18" stroke="currentColor" stroke-width="3.6"/>
    <path d="M38 30V38H30" stroke="currentColor" stroke-width="3.6"/>
    <path d="M18 38H10V30" stroke="currentColor" stroke-width="3.6"/>
  `),

  // Exit Fullscreen (4 inward corner brackets)
  fullscreenExit: svg(`
    <path d="M18 10V18H10" stroke="currentColor" stroke-width="3.6"/>
    <path d="M38 18H30V10" stroke="currentColor" stroke-width="3.6"/>
    <path d="M30 38V30H38" stroke="currentColor" stroke-width="3.6"/>
    <path d="M10 30H18V38" stroke="currentColor" stroke-width="3.6"/>
  `),

  // Calm circled info icon for About / Parents modal
  info: svg(`
    <circle cx="24" cy="24" r="16" stroke="currentColor" stroke-width="3.4"/>
    <circle cx="24" cy="16.5" r="2.2" fill="currentColor"/>
    <path d="M24 22.5V32.5" stroke="currentColor" stroke-width="3.6"/>
  `),

  // App install (phone/tablet with downward arrow)
  install: svg(`
    <rect x="11" y="7" width="26" height="34" rx="6" stroke="currentColor" stroke-width="3.2"/>
    <path d="M24 14V27" stroke="currentColor" stroke-width="3.4"/>
    <path d="M18 22L24 28.5L30 22" stroke="currentColor" stroke-width="3.4"/>
    <path d="M19 34.5H29" stroke="currentColor" stroke-width="3"/>
  `),

  // iOS Safari Share icon (box with upward arrow)
  shareIos: svg(`
    <path d="M24 27V9" stroke="currentColor" stroke-width="3.4"/>
    <path d="M17 15.5L24 8.5L31 15.5" stroke="currentColor" stroke-width="3.4"/>
    <path d="M15 21H12C9.8 21 8 22.8 8 25V36C8 38.2 9.8 40 12 40H36C38.2 40 40 38.2 40 36V25C40 22.8 38.2 21 36 21H33" stroke="currentColor" stroke-width="3.2"/>
  `),

  // External link arrow (for About / Parents studio links)
  externalLink: svg(`
    <path d="M28 10H38V20" stroke="currentColor" stroke-width="3.4"/>
    <path d="M22 26L37.5 10.5" stroke="currentColor" stroke-width="3.4"/>
    <path d="M35 28V35C35 37.2 33.2 39 31 39H13C10.8 39 9 37.2 9 35V17C9 14.8 10.8 13 13 13H20" stroke="currentColor" stroke-width="3.2"/>
  `),
};

// ---------------------------------------------------------------------------
// Trading Card Badge Icons (IconId 0..15) & Matching Pastel Pill Backgrounds
// ---------------------------------------------------------------------------

export const CARD_ICON_BG: Record<IconId, string> = {
  0: '#E2F7E9', // Green Frog
  1: '#FFE8E3', // Chili
  2: '#E3EEFF', // Portal
  3: '#FFF5CC', // Crown
  4: '#FFF7D6', // Star
  5: '#FFEEDB', // Spring
  6: '#DCF6FA', // Both Frogs
  7: '#FDE8E6', // Mushroom
  8: '#E5F2FF', // Switch
  9: '#FFEAE6', // Beetle
  10: '#FFF2DC', // Bridge
  11: '#E6EEF8', // Gate
  12: '#E8FAEC', // Flower
  13: '#FCEFD9', // Crate
  14: '#E4F4FF', // Cloud
  15: '#F1ECFF', // Rocket
};

const CARD_ICON_SVGS: Record<IconId, string> = {
  0: SVG_FROG_GREEN,
  1: SVG_CHILI,
  2: SVG_PORTAL_BLUE,
  3: SVG_CROWN,
  4: SVG_STAR,
  5: SVG_SPRING,
  6: SVG_BOTH_FROGS,
  7: ACTOR_STAMP_SVGS[8],
  8: SVG_SWITCH_TOGGLE,
  9: SVG_CRITTER_GENTLE,
  10: SVG_GATE_2X1,
  11: SVG_GATE_1X1,
  12: SVG_FLOWER_CREST,
  13: SVG_CRATE_CREST,
  14: SVG_CLOUD_CREST,
  15: SVG_ROCKET_CREST,
};

export function getCardIconSvg(iconId: IconId): string {
  return CARD_ICON_SVGS[iconId] ?? CARD_ICON_SVGS[0];
}

export function getSubjectSvg(subject: RuleSubject): string {
  return SUBJECT_SVGS[subject] ?? SUBJECT_SVGS[0];
}

export function getTriggerSvg(trigger: RuleTrigger): string {
  return TRIGGER_SVGS[trigger] ?? TRIGGER_SVGS[0];
}

export function getActionSvg(action: RuleAction): string {
  return ACTION_SVGS[action] ?? ACTION_SVGS[0];
}

export function getTileStampSvg(tile: TileId): string {
  return TILE_STAMP_SVGS[tile] ?? TILE_STAMP_SVGS[0];
}

export function getActorStampSvg(actor: ActorKind, param = 0): string {
  const p = (param | 0) & 0x0f;
  if (actor === 2) {
    if (p === 1) return SVG_SPRING_RIGHT;
    if (p === 2) return SVG_SPRING_LEFT;
    return SVG_SPRING;
  }
  if (actor === 4) {
    return (p & 1) !== 0 ? SVG_CROWN_LOCKED : SVG_CROWN;
  }
  if (actor === 10) {
    return (p & 1) !== 0 ? SVG_SWITCH_PAD : SVG_SWITCH_TOGGLE;
  }
  if (actor === 11) {
    const span = (p >>> 2) & 3;
    if (span === 1) return SVG_GATE_1X2;
    if (span === 2) return SVG_GATE_2X1;
    if (span === 3) return SVG_GATE_3X1;
    return SVG_GATE_1X1;
  }
  if (actor === 12) {
    return (p & 1) !== 0 ? SVG_CRITTER_BRISK : SVG_CRITTER_GENTLE;
  }
  return ACTOR_STAMP_SVGS[actor] ?? ACTOR_STAMP_SVGS[0];
}

export function getUiIconSvg(name: UiIconName): string {
  return UI_ICON_SVGS[name] ?? UI_ICON_SVGS.frogBadge;
}
