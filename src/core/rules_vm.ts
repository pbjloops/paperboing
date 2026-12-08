/**
 * Bounded single-pass 3-slot Picture Rule VM for PaperBoing.
 * Evaluates [Subject] + [Trigger] -> [Action] rules deterministically with
 * strict per-tick fire caps, cooldowns, and zero-softlock fallbacks.
 */

import {
  ACTOR,
  GRID_H,
  GRID_W,
  LIMITS,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  TILE,
  getGateFootprint,
  getSpringLaunchVelocity,
  isGateSolid,
  tileIndex,
  type CrumbleState,
  type EntityState,
  type PlayerState,
  type RuleAction,
  type RuleTrigger,
  type SimState,
  type StageData,
} from './types';
import { rngRange } from './rng';

export interface TriggerHit {
  playerId: 0 | 1;
  trigger: RuleTrigger;
  gx: number;
  gy: number;
  entityId?: number;
}

const BOING_VY = -12.6;
const BOING_FORWARD_VX = 9.2;
const SPEED_BURST_TICKS = 150; // 2.5s at 60Hz
const CHILI_RESPAWN_TICKS = 180; // 3.0s at 60Hz
const CRUMBLE_SHAKE_TICKS = 21; // 0.35s at 60Hz
const RESPAWN_ANIM_TICKS = 20;
const RULE_GLOW_TICKS = 24;

const SWITCH_COOLDOWN_TICKS = 8;

function isGateSolidAt(state: SimState, gx: number, gy: number): boolean {
  for (let i = 0; i < state.entities.length; i += 1) {
    const ent = state.entities[i];
    if (!ent || !ent.active || ent.kind !== ACTOR.GATE) {
      continue;
    }
    if (!isGateSolid(ent.param, state.switchOn)) {
      continue;
    }
    const cells = getGateFootprint(ent.gx, ent.gy, ent.param);
    for (let c = 0; c < cells.length; c += 1) {
      const cell = cells[c];
      if (cell && cell.gx === gx && cell.gy === gy) {
        return true;
      }
    }
  }
  return false;
}

function isTileBlockingAt(state: SimState, stage: StageData, gx: number, gy: number): boolean {
  if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) {
    return true;
  }
  if (isGateSolidAt(state, gx, gy)) {
    return true;
  }
  const tile = stage.tiles[tileIndex(gx, gy)] ?? TILE.EMPTY;
  if (tile === TILE.GRASS || tile === TILE.DIRT || tile === TILE.SPIKE || tile === TILE.ICE) {
    return true;
  }
  if (tile === TILE.CRATE) {
    for (let i = 0; i < state.crumbles.length; i += 1) {
      const c = state.crumbles[i];
      if (c && c.gx === gx && c.gy === gy) {
        return c.state !== 2;
      }
    }
    return true;
  }
  return false;
}

function findEntityById(state: SimState, entityId: number | undefined): EntityState | undefined {
  if (entityId === undefined) {
    return undefined;
  }
  for (let i = 0; i < state.entities.length; i += 1) {
    const ent = state.entities[i];
    if (ent && ent.id === entityId) {
      return ent;
    }
  }
  return undefined;
}

function findPairedPortal(state: SimState, source: EntityState | undefined): EntityState | undefined {
  if (source && (source.kind === ACTOR.PORTAL_A || source.kind === ACTOR.PORTAL_B)) {
    const targetKind = source.kind === ACTOR.PORTAL_A ? ACTOR.PORTAL_B : ACTOR.PORTAL_A;
    for (let i = 0; i < state.entities.length; i += 1) {
      const ent = state.entities[i];
      if (ent && ent.active && ent.kind === targetKind && ent.id !== source.id) {
        return ent;
      }
    }
    return undefined;
  }
  // Remixed rule (e.g. Spring -> Teleport): warp to any active portal away from source
  for (let i = 0; i < state.entities.length; i += 1) {
    const ent = state.entities[i];
    if (
      ent &&
      ent.active &&
      (ent.kind === ACTOR.PORTAL_A || ent.kind === ACTOR.PORTAL_B) &&
      (!source || ent.id !== source.id)
    ) {
      return ent;
    }
  }
  return undefined;
}

function findBlinkTarget(
  state: SimState,
  stage: StageData,
  player: PlayerState,
): { x: number; y: number } {
  const baseGx = Math.max(0, Math.min(GRID_W - 1, Math.round(player.x)));
  const baseGy = Math.max(0, Math.min(GRID_H - 1, Math.round(player.y)));
  const dir = player.facing;

  const candidateSteps = [3 * dir, 2 * dir, 1 * dir, -1 * dir, -2 * dir];
  for (let i = 0; i < candidateSteps.length; i += 1) {
    const step = candidateSteps[i] ?? 0;
    const tx = Math.max(0, Math.min(GRID_W - 1, baseGx + step));
    if (tx === baseGx) {
      continue;
    }
    if (!isTileBlockingAt(state, stage, tx, baseGy)) {
      return { x: tx, y: baseGy };
    }
    if (baseGy > 0 && !isTileBlockingAt(state, stage, tx, baseGy - 1)) {
      return { x: tx, y: baseGy - 1 };
    }
  }
  return { x: player.x, y: Math.max(0, player.y - 0.35) };
}

function findCrumbleAt(state: SimState, gx: number, gy: number): CrumbleState | undefined {
  for (let i = 0; i < state.crumbles.length; i += 1) {
    const c = state.crumbles[i];
    if (c && c.gx === gx && c.gy === gy) {
      return c;
    }
  }
  return undefined;
}

function nextSparkColor(state: SimState): number {
  const res = rngRange(state.rngState, 0, 6);
  state.rngState = res.next;
  return Math.floor(res.value);
}

function executeAction(
  state: SimState,
  stage: StageData,
  player: PlayerState,
  hit: TriggerHit,
  action: RuleAction,
): boolean {
  const touchedEntity = findEntityById(state, hit.entityId);

  switch (action) {
    case RULE_ACTION.BOING: {
      if (hit.trigger === RULE_TRIGGER.SPRING && touchedEntity && touchedEntity.kind === ACTOR.SPRING) {
        const launch = getSpringLaunchVelocity(touchedEntity.param, player.vx, player.facing);
        player.vx = launch.vx;
        player.vy = launch.vy;
        const mode = (touchedEntity.param | 0) & 0x0f;
        if (mode === 1) {
          player.facing = 1;
        } else if (mode === 2) {
          player.facing = -1;
        }
      } else {
        player.vy = BOING_VY;
        // Preserve/nudge forward horizontal arc for joyful parabolic launches
        if (Math.abs(player.vx) > 0.25) {
          const dir = player.vx >= 0 ? 1 : -1;
          if (Math.abs(player.vx) < BOING_FORWARD_VX) {
            player.vx = dir * BOING_FORWARD_VX;
          }
        } else if (hit.trigger === RULE_TRIGGER.SPRING) {
          // Gentle facing nudge if player landed on spring from a brief pause
          player.vx = player.facing * 2.2;
        }
      }
      player.grounded = false;
      player.coyoteTicks = 0;

      player.squashX = 0.74;
      player.squashY = 1.34;

      if (touchedEntity) {
        touchedEntity.animTicks = 18;
      }

      // Playful squish on partner frog during 2P buddy catapult
      if (hit.trigger === RULE_TRIGGER.BUDDY && state.players.length > 1) {
        const other = state.players[player.id === 0 ? 1 : 0];
        if (other && other.respawnTicks === 0) {
          other.squashX = 1.32;
          other.squashY = 0.72;
        }
      }

      state.events.push(
        { type: 'sfx', sound: 'boing', ...(player.id === 1 ? { pitch: 1.22 } : {}) },
        {
          type: 'fx',
          kind: 'boingLines',
          x: player.x + 0.5,
          y: player.y + 0.9,
          color: nextSparkColor(state),
        },
      );
      return true;
    }

    case RULE_ACTION.CONFETTI_WIN: {
      // Defense-in-depth Star-Lock guard for CROWN.param === 1
      if (
        touchedEntity &&
        touchedEntity.kind === ACTOR.CROWN &&
        touchedEntity.param === 1 &&
        state.coinsTotal > 0 &&
        state.coinsCollected < state.coinsTotal
      ) {
        return false;
      }

      state.status = 'won';
      state.winTicks = 1;
      player.vy = Math.min(player.vy, -6.5);
      player.squashX = 0.8;
      player.squashY = 1.25;

      state.events.push(
        { type: 'sfx', sound: 'win' },
        {
          type: 'fx',
          kind: 'confetti',
          x: player.x + 0.5,
          y: player.y + 0.4,
          color: nextSparkColor(state),
        },
        { type: 'win', tick: state.tick },
      );
      return true;
    }

    case RULE_ACTION.SPEED_BURST: {
      player.speedTicks = SPEED_BURST_TICKS;
      player.squashX = 1.32;
      player.squashY = 0.78;
      if (Math.abs(player.vx) < 8.8) {
        player.vx = player.facing * 8.8;
      }

      if (touchedEntity && touchedEntity.kind === ACTOR.CHILI && touchedEntity.active) {
        touchedEntity.active = false;
        touchedEntity.cooldownTicks = CHILI_RESPAWN_TICKS;
      }

      state.events.push(
        { type: 'sfx', sound: 'speed' },
        {
          type: 'fx',
          kind: 'burst',
          x: player.x + 0.5,
          y: player.y + 0.5,
          color: nextSparkColor(state),
        },
      );
      return true;
    }

    case RULE_ACTION.TELEPORT: {
      if (player.portalCdTicks > 0) {
        return false;
      }
      if (
        touchedEntity &&
        (touchedEntity.kind === ACTOR.PORTAL_A || touchedEntity.kind === ACTOR.PORTAL_B) &&
        player.portalLockId === touchedEntity.id
      ) {
        return false;
      }
      const oldX = player.x;
      const oldY = player.y;
      const paired = findPairedPortal(state, touchedEntity);

      if (paired) {
        let destX = paired.gx;
        let destY = paired.gy;
        if (isTileBlockingAt(state, stage, destX, destY)) {
          if (destY > 0 && !isTileBlockingAt(state, stage, destX, destY - 1)) {
            destY -= 1;
          } else {
            let found = false;
            for (let r = 1; r <= 3 && !found; r += 1) {
              for (let dy = -r; dy <= r && !found; dy += 1) {
                for (let dx = -r; dx <= r && !found; dx += 1) {
                  if (Math.abs(dx) !== r && Math.abs(dy) !== r) {
                    continue;
                  }
                  const cx = paired.gx + dx;
                  const cy = paired.gy + dy;
                  if (
                    cx >= 0 &&
                    cx < GRID_W &&
                    cy >= 0 &&
                    cy < GRID_H &&
                    !isTileBlockingAt(state, stage, cx, cy)
                  ) {
                    destX = cx;
                    destY = cy;
                    found = true;
                  }
                }
              }
            }
          }
        }
        player.x = destX;
        player.y = destY;
        player.portalLockId = paired.id;
        paired.animTicks = 20;
      } else {
        const blink = findBlinkTarget(state, stage, player);
        player.x = blink.x;
        player.y = blink.y;
        if (
          touchedEntity &&
          (touchedEntity.kind === ACTOR.PORTAL_A || touchedEntity.kind === ACTOR.PORTAL_B)
        ) {
          player.portalLockId = touchedEntity.id;
        }
      }

      if (touchedEntity) {
        touchedEntity.animTicks = 20;
      }

      player.vy = Math.min(player.vy, -3.5);
      player.grounded = false;
      player.portalCdTicks = LIMITS.PORTAL_COOLDOWN_TICKS;
      player.squashX = 0.72;
      player.squashY = 1.32;

      state.events.push(
        { type: 'sfx', sound: 'teleport' },
        { type: 'fx', kind: 'ring', x: oldX + 0.5, y: oldY + 0.5, color: 0 },
        { type: 'fx', kind: 'ring', x: player.x + 0.5, y: player.y + 0.5, color: 1 },
      );
      return true;
    }

    case RULE_ACTION.CRUMBLE_DROP: {
      const crumble = findCrumbleAt(state, hit.gx, hit.gy);
      if (crumble) {
        if (crumble.state !== 0) {
          return false;
        }
        crumble.state = 1;
        crumble.timer = CRUMBLE_SHAKE_TICKS;
        state.events.push(
          { type: 'sfx', sound: 'crumble' },
          { type: 'fx', kind: 'dust', x: crumble.gx + 0.5, y: crumble.gy + 0.5 },
        );
        return true;
      }

      // Remixed non-crate trigger -> playful rattle puff + tiny bounce
      player.vy = Math.min(player.vy, -4.0);
      player.squashX = 1.18;
      player.squashY = 0.84;
      state.events.push(
        { type: 'sfx', sound: 'crumble' },
        { type: 'fx', kind: 'dust', x: hit.gx + 0.5, y: hit.gy + 0.5 },
      );
      return true;
    }

    case RULE_ACTION.SPARK_POP: {
      if (touchedEntity && touchedEntity.active) {
        if (touchedEntity.kind === ACTOR.STAR) {
          touchedEntity.active = false;
          state.coinsCollected += 1;
        } else if (touchedEntity.kind === ACTOR.CHILI) {
          touchedEntity.active = false;
          touchedEntity.cooldownTicks = CHILI_RESPAWN_TICKS;
        } else {
          touchedEntity.animTicks = 16;
        }
      }

      player.vy = Math.min(player.vy, -4.5);
      player.squashX = 0.86;
      player.squashY = 1.18;

      const pitch = 1 + Math.min(state.coinsCollected, 8) * 0.08;
      state.events.push(
        { type: 'sfx', sound: 'spark', pitch },
        {
          type: 'fx',
          kind: 'spark',
          x: hit.gx + 0.5,
          y: hit.gy + 0.5,
          color: nextSparkColor(state),
        },
      );
      return true;
    }

    case RULE_ACTION.SHAKE_POP: {
      const popX = player.x + 0.5;
      const popY = player.y + 0.5;

      state.screenShake = Math.max(state.screenShake, 12);
      player.x = player.spawnX;
      player.y = player.spawnY;
      player.vx = 0;
      player.vy = 0;
      player.grounded = false;
      player.coyoteTicks = 0;
      player.jumpBufTicks = 0;
      player.speedTicks = 0;
      player.portalLockId = 0;
      player.respawnTicks = RESPAWN_ANIM_TICKS;
      player.squashX = 1.28;
      player.squashY = 0.74;
      player.trail = [];

      state.events.push(
        { type: 'sfx', sound: 'shakePop' },
        { type: 'fx', kind: 'shake', x: popX, y: popY },
        { type: 'fx', kind: 'bubble', x: player.x + 0.5, y: player.y + 0.5 },
        { type: 'respawn', playerId: player.id, x: player.x + 0.5, y: player.y + 0.5 },
      );
      return true;
    }

    case RULE_ACTION.FLIP_SWITCH: {
      if (hit.trigger !== RULE_TRIGGER.ALL_STARS && state.switchCooldownTicks > 0) {
        return false;
      }

      const is2pPressure =
        touchedEntity !== undefined &&
        touchedEntity.kind === ACTOR.SWITCH &&
        (touchedEntity.param & 1) === 1 &&
        state.players.length >= 2;

      if (is2pPressure) {
        if (state.switchOn) {
          return false;
        }
        state.switchOn = true;
      } else {
        state.switchOn = !state.switchOn;
      }

      state.switchCooldownTicks = SWITCH_COOLDOWN_TICKS;
      if (touchedEntity && touchedEntity.kind === ACTOR.SWITCH) {
        touchedEntity.animTicks = 16;
      }

      state.events.push(
        { type: 'sfx', sound: 'switchClick', pitch: state.switchOn ? 1.12 : 0.88 },
        {
          type: 'fx',
          kind: 'ring',
          x: hit.gx + 0.5,
          y: hit.gy + 0.5,
          color: state.switchOn ? 2 : 0,
        },
      );
      return true;
    }

    default: {
      return false;
    }
  }
}

/**
 * Evaluates all TriggerHits for the current tick in a single bounded pass.
 */
export function applyTriggers(
  state: SimState,
  stage: StageData,
  hits: readonly TriggerHit[],
): void {
  if (state.status === 'won') {
    return;
  }

  const ruleCount = Math.min(stage.rules.length, LIMITS.MAX_RULES);
  let firesThisTick = 0;
  let wonThisTick = false;
  let lastStarCollectorId: 0 | 1 | undefined;

  for (let h = 0; h < hits.length; h += 1) {
    if (firesThisTick >= LIMITS.MAX_RULE_FIRES_PER_TICK || wonThisTick) {
      break;
    }

    const hit = hits[h];
    if (!hit) {
      continue;
    }

    const player = state.players[hit.playerId];
    if (!player || player.respawnTicks > 0) {
      continue;
    }

    for (let ruleIdx = 0; ruleIdx < ruleCount; ruleIdx += 1) {
      if (firesThisTick >= LIMITS.MAX_RULE_FIRES_PER_TICK || wonThisTick) {
        break;
      }

      const rule = stage.rules[ruleIdx];
      if (!rule || !rule.enabled || rule.trigger !== hit.trigger) {
        continue;
      }

      const cdIdx = ruleIdx * 2 + hit.playerId;
      if ((state.ruleCooldowns[cdIdx] ?? 0) > 0) {
        continue;
      }

      let isBothFrogs2P = false;
      if (rule.subject === RULE_SUBJECT.BOTH_FROGS && state.players.length > 1) {
        isBothFrogs2P = true;
        const prevSelfTick = state.bothReachTimers[cdIdx] ?? -1;
        state.bothReachTimers[cdIdx] = state.tick;

        const otherId: 0 | 1 = hit.playerId === 0 ? 1 : 0;
        const otherTick = state.bothReachTimers[ruleIdx * 2 + otherId] ?? -1;

        if (otherTick < 0 || state.tick - otherTick > LIMITS.BOTH_REACH_WINDOW_TICKS) {
          // Gentle visual tag sparkle so P1/P2 sees they've checked in while waiting for buddy
          if (prevSelfTick < 0 || state.tick - prevSelfTick > 30) {
            state.events.push({
              type: 'fx',
              kind: 'spark',
              x: hit.gx + 0.5,
              y: hit.gy + 0.5,
              color: nextSparkColor(state),
            });
          }
          continue;
        }
      }

      const prevCoins = state.coinsCollected;
      const fired = executeAction(state, stage, player, hit, rule.action);
      if (!fired) {
        continue;
      }
      if (state.coinsCollected > prevCoins) {
        lastStarCollectorId = hit.playerId;
      }

      if (hit.trigger === RULE_TRIGGER.CRITTER) {
        const critter = findEntityById(state, hit.entityId);
        if (critter && critter.kind === ACTOR.CRITTER) {
          critter.animTicks = 18;
        }
        state.events.push({
          type: 'sfx',
          sound: 'critterBoop',
          ...(player.id === 1 ? { pitch: 1.16 } : {}),
        });
      }

      if (rule.action === RULE_ACTION.CONFETTI_WIN) {
        wonThisTick = true;
      }

      if (isBothFrogs2P) {
        state.bothReachTimers[ruleIdx * 2] = -1;
        state.bothReachTimers[ruleIdx * 2 + 1] = -1;
        state.ruleCooldowns[ruleIdx * 2] = LIMITS.RULE_COOLDOWN_TICKS;
        state.ruleCooldowns[ruleIdx * 2 + 1] = LIMITS.RULE_COOLDOWN_TICKS;
      } else {
        state.ruleCooldowns[cdIdx] = LIMITS.RULE_COOLDOWN_TICKS;
      }

      state.activeRuleGlow[ruleIdx] = RULE_GLOW_TICKS;
      state.events.push({
        type: 'ruleFired',
        ruleIndex: ruleIdx,
        playerId: hit.playerId,
        action: rule.action,
      });
      firesThisTick += 1;

      // If this action respawned the player (e.g. SHAKE_POP), stop further rules on this hit
      if (player.respawnTicks > 0) {
        break;
      }
    }
  }

  // Same-tick bounded evaluation of RULE_TRIGGER.ALL_STARS (once-only latch, 0-star no-op)
  if (
    !wonThisTick &&
    !state.allStarsFired &&
    state.coinsTotal > 0 &&
    state.coinsCollected >= state.coinsTotal
  ) {
    state.allStarsFired = true;
    const collector =
      (lastStarCollectorId !== undefined ? state.players[lastStarCollectorId] : undefined) ??
      state.players[0];

    if (collector) {
      const allStarsHit: TriggerHit = {
        playerId: collector.id,
        trigger: RULE_TRIGGER.ALL_STARS,
        gx: Math.max(0, Math.min(GRID_W - 1, Math.floor(collector.x + 0.5))),
        gy: Math.max(0, Math.min(GRID_H - 1, Math.floor(collector.y + 0.5))),
      };

      for (let ruleIdx = 0; ruleIdx < ruleCount; ruleIdx += 1) {
        if (firesThisTick >= LIMITS.MAX_RULE_FIRES_PER_TICK || wonThisTick) {
          break;
        }
        const rule = stage.rules[ruleIdx];
        if (!rule || !rule.enabled || rule.trigger !== RULE_TRIGGER.ALL_STARS) {
          continue;
        }
        const fired = executeAction(state, stage, collector, allStarsHit, rule.action);
        if (!fired) {
          continue;
        }
        if (rule.action === RULE_ACTION.CONFETTI_WIN) {
          wonThisTick = true;
        }
        state.ruleCooldowns[ruleIdx * 2 + collector.id] = LIMITS.RULE_COOLDOWN_TICKS;
        state.activeRuleGlow[ruleIdx] = RULE_GLOW_TICKS;
        state.events.push({
          type: 'ruleFired',
          ruleIndex: ruleIdx,
          playerId: collector.id,
          action: rule.action,
        });
        firesThisTick += 1;
      }
    }
  }
}
