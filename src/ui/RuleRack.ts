/**
 * Oversized 3-Slot Picture Rule Rack ([Subject] + [Trigger] -> [Action])
 * plus compact rule-selector strip and viewport-clamped visual Pictogram Picker.
 */

import {
  LIMITS,
  RULE_ACTION,
  RULE_ACTIONS,
  RULE_SUBJECT,
  RULE_SUBJECTS,
  RULE_TRIGGER,
  RULE_TRIGGERS,
  type Lang,
  type Rule,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
} from '../core/types';
import { toySynth } from '../audio/synth';
import { t, type StringKey } from '../i18n/strings';
import {
  getActionSvg,
  getSubjectSvg,
  getTriggerSvg,
  getUiIconSvg,
} from './pictograms';

export type RuleSlotKind = 'subject' | 'trigger' | 'action';

export interface RuleRackCallbacks {
  onUpdateRule: (index: number, next: Rule) => void;
  onAddRule: (rule: Rule) => void;
  onDeleteRule: (index: number) => void;
  onCollapseToDock?: () => void;
}

export class RuleRack {
  private readonly host: HTMLElement;
  private readonly callbacks: RuleRackCallbacks;
  private rules: Rule[] = [];
  private lang: Lang = 'en';
  private activeIndex = 0;
  private openSlot: RuleSlotKind | null = null;
  private pickerEl: HTMLDivElement | null = null;
  private slotButtons: Partial<Record<RuleSlotKind, HTMLButtonElement>> = {};
  private chipButtons: HTMLButtonElement[] = [];
  private lastGlowMask = 0;
  private lastActiveSlotGlow = false;
  private locked = false;
  private showDockCollapse = false;

  private readonly onDocPointerDownBound: (e: PointerEvent) => void;
  private readonly onDocKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onWindowResizeBound: () => void;

  constructor(host: HTMLElement, callbacks: RuleRackCallbacks) {
    this.host = host;
    this.callbacks = callbacks;

    this.onDocPointerDownBound = (e) => {
      if (!this.openSlot || !this.pickerEl) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (this.pickerEl.contains(target)) return;
      const activeBtn = this.slotButtons[this.openSlot];
      if (activeBtn && activeBtn.contains(target)) return;
      this.closePicker();
    };

    this.onDocKeyDownBound = (e) => {
      if (e.key === 'Escape' && this.openSlot) {
        this.closePicker();
      }
    };

    this.onWindowResizeBound = () => {
      if (this.openSlot) {
        this.positionPicker();
      }
    };

    document.addEventListener('pointerdown', this.onDocPointerDownBound);
    document.addEventListener('keydown', this.onDocKeyDownBound);
    window.addEventListener('resize', this.onWindowResizeBound);
  }

  public destroy(): void {
    this.closePicker();
    document.removeEventListener('pointerdown', this.onDocPointerDownBound);
    document.removeEventListener('keydown', this.onDocKeyDownBound);
    window.removeEventListener('resize', this.onWindowResizeBound);
  }

  public setState(rules: Rule[], lang: Lang, preferredIndex?: number): void {
    this.rules = rules;
    this.lang = lang;
    if (preferredIndex !== undefined) {
      this.activeIndex = preferredIndex;
    }
    if (this.rules.length === 0) {
      this.activeIndex = 0;
    } else if (this.activeIndex >= this.rules.length) {
      this.activeIndex = this.rules.length - 1;
    } else if (this.activeIndex < 0) {
      this.activeIndex = 0;
    }
    this.render();
    if (this.openSlot) {
      this.renderPicker();
    }
  }

  public setLocked(locked: boolean): void {
    const next = Boolean(locked);
    if (next) {
      this.closePicker();
    }
    this.locked = next;
    this.host.classList.toggle('is-play-locked', this.locked);
    this.render();
  }

  public setShowDockCollapse(show: boolean): void {
    const next = Boolean(show);
    if (this.showDockCollapse === next) return;
    this.showDockCollapse = next;
    this.render();
  }

  public focusRuleIndex(index: number): void {
    if (this.openSlot !== null) return;
    if (index < 0 || index >= this.rules.length) return;
    if (index === this.activeIndex) return;
    this.activeIndex = index;
    this.render();
  }

  public focusRuleForTrigger(trigger: RuleTrigger): void {
    if (this.openSlot !== null) return;
    const current = this.rules[this.activeIndex];
    if (current && current.trigger === trigger) return;
    let idx = this.rules.findIndex((r) => r.enabled && r.trigger === trigger);
    if (idx < 0) {
      idx = this.rules.findIndex((r) => r.trigger === trigger);
    }
    if (idx >= 0) {
      this.focusRuleIndex(idx);
    }
  }

  public closePicker(): void {
    this.openSlot = null;
    if (this.pickerEl) {
      this.pickerEl.remove();
      this.pickerEl = null;
    }
    this.updateSlotSelectionClasses();
  }

  public syncGlow(activeRuleGlow: Uint8Array): void {
    let mask = 0;
    for (let i = 0; i < this.chipButtons.length; i++) {
      const glowing = (activeRuleGlow[i] ?? 0) > 0;
      if (glowing) mask |= 1 << i;
    }

    if (mask !== this.lastGlowMask) {
      this.lastGlowMask = mask;
      for (let i = 0; i < this.chipButtons.length; i++) {
        const chip = this.chipButtons[i];
        if (!chip) continue;
        chip.classList.toggle('is-glowing', (mask & (1 << i)) !== 0);
      }
    }

    const activeGlow = (activeRuleGlow[this.activeIndex] ?? 0) > 0;
    if (activeGlow !== this.lastActiveSlotGlow) {
      this.lastActiveSlotGlow = activeGlow;
      const actionBtn = this.slotButtons.action;
      if (actionBtn) {
        actionBtn.classList.toggle('is-firing', activeGlow);
      }
      const triggerBtn = this.slotButtons.trigger;
      if (triggerBtn) {
        triggerBtn.classList.toggle('is-firing', activeGlow);
      }
    }
  }

  private render(): void {
    this.host.innerHTML = '';
    this.slotButtons = {};
    this.chipButtons = [];
    this.lastGlowMask = 0;
    this.lastActiveSlotGlow = false;

    const current = this.rules[this.activeIndex];

    // Row 1: Oversized 3-Slot Picture Cards
    const row1 = document.createElement('div');
    row1.className = 'rule-rack-cards';

    if (current) {
      const subjectKey = `subject_${current.subject}` as StringKey;
      const triggerKey = `trigger_${current.trigger}` as StringKey;
      const actionKey = `action_${current.action}` as StringKey;

      const subBtn = this.createSlotButton(
        'subject',
        'rule-slot-subject',
        getSubjectSvg(current.subject),
        t(this.lang, subjectKey),
        !current.enabled,
      );

      const plusOp = document.createElement('div');
      plusOp.className = 'rule-op rule-op-plus';
      plusOp.setAttribute('aria-hidden', 'true');
      plusOp.textContent = '+';

      const trigBtn = this.createSlotButton(
        'trigger',
        'rule-slot-trigger',
        getTriggerSvg(current.trigger),
        t(this.lang, triggerKey),
        !current.enabled,
      );

      const arrowOp = document.createElement('div');
      arrowOp.className = 'rule-op rule-op-arrow';
      arrowOp.setAttribute('aria-hidden', 'true');
      arrowOp.innerHTML = `<svg viewBox="0 0 36 28" width="32" height="24" fill="none"><path d="M4 14H28M28 14L19 5M28 14L19 23" stroke="#2DB95B" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

      const actBtn = this.createSlotButton(
        'action',
        'rule-slot-action',
        getActionSvg(current.action),
        t(this.lang, actionKey),
        !current.enabled,
      );

      this.slotButtons.subject = subBtn;
      this.slotButtons.trigger = trigBtn;
      this.slotButtons.action = actBtn;

      row1.append(subBtn, plusOp, trigBtn, arrowOp, actBtn);
    } else {
      const emptyBtn = document.createElement('button');
      emptyBtn.type = 'button';
      emptyBtn.className = 'rule-card rule-card-empty';
      if (this.locked) {
        emptyBtn.classList.add('is-locked-ctrl');
        emptyBtn.setAttribute('aria-disabled', 'true');
      }
      emptyBtn.innerHTML = `<span class="rule-card-icon">${getUiIconSvg('plus')}</span><span class="rule-card-label">${t(this.lang, 'addRule')}</span>`;
      emptyBtn.addEventListener('click', () => {
        if (this.locked) {
          this.triggerLockWiggle(emptyBtn);
          return;
        }
        this.handleAddRule();
      });
      row1.append(emptyBtn);
    }

    // Row 2: Compact Rule Chips + Add / Eye Toggle / Delete Controls
    const row2 = document.createElement('div');
    row2.className = 'rule-strip';

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'rule-chips';
    for (let i = 0; i < this.rules.length; i++) {
      const rule = this.rules[i];
      if (!rule) continue;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'toy-chip rule-chip';
      chip.dataset.testid = `rule-chip-${i}`;
      if (i === this.activeIndex) chip.classList.add('is-selected');
      if (!rule.enabled) chip.classList.add('is-muted');
      chip.innerHTML = `<span class="rule-chip-num">#${i + 1}</span><span class="rule-chip-mini">${getTriggerSvg(rule.trigger)}</span>`;
      chip.setAttribute('aria-label', `#${i + 1}`);
      chip.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.activeIndex = i;
        this.closePicker();
        this.render();
      });
      this.chipButtons.push(chip);
      chipsWrap.append(chip);
    }

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'rule-strip-actions';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = `toy-btn toy-btn-cream rule-ctrl-btn ${this.locked ? 'is-locked-ctrl' : ''}`;
    addBtn.dataset.testid = 'rule-add-btn';
    addBtn.disabled = !this.locked && this.rules.length >= LIMITS.MAX_RULES;
    if (this.locked) addBtn.setAttribute('aria-disabled', 'true');
    addBtn.title = t(this.lang, 'addRule');
    addBtn.setAttribute('aria-label', t(this.lang, 'addRule'));
    addBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('plus')}</span>`;
    addBtn.addEventListener('click', () => {
      if (this.locked) {
        this.triggerLockWiggle(addBtn);
        return;
      }
      this.handleAddRule();
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `toy-btn toy-btn-cream rule-ctrl-btn ${this.locked ? 'is-locked-ctrl' : ''}`;
    toggleBtn.dataset.testid = 'rule-toggle-btn';
    toggleBtn.disabled = !current;
    if (this.locked) toggleBtn.setAttribute('aria-disabled', 'true');
    const isEnabled = current?.enabled ?? false;
    toggleBtn.title = t(this.lang, isEnabled ? 'ruleOn' : 'ruleOff');
    toggleBtn.setAttribute('aria-label', t(this.lang, isEnabled ? 'ruleOn' : 'ruleOff'));
    toggleBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg(isEnabled ? 'eyeOn' : 'eyeOff')}</span>`;
    if (current && !current.enabled) {
      toggleBtn.classList.add('is-muted-ctrl');
    }
    toggleBtn.addEventListener('click', () => {
      if (!current) return;
      if (this.locked) {
        this.triggerLockWiggle(toggleBtn);
        return;
      }
      toySynth.play('uiPop');
      this.callbacks.onUpdateRule(this.activeIndex, {
        ...current,
        enabled: !current.enabled,
      });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = `toy-btn toy-btn-cream rule-ctrl-btn rule-ctrl-del ${this.locked ? 'is-locked-ctrl' : ''}`;
    delBtn.dataset.testid = 'rule-delete-btn';
    delBtn.disabled = !current;
    if (this.locked) delBtn.setAttribute('aria-disabled', 'true');
    delBtn.title = t(this.lang, 'deleteRule');
    delBtn.setAttribute('aria-label', t(this.lang, 'deleteRule'));
    delBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('trash')}</span>`;
    delBtn.addEventListener('click', () => {
      if (!current) return;
      if (this.locked) {
        this.triggerLockWiggle(delBtn);
        return;
      }
      toySynth.play('uiPop');
      this.closePicker();
      this.callbacks.onDeleteRule(this.activeIndex);
    });

    actionsWrap.append(addBtn, toggleBtn, delBtn);

    if (this.showDockCollapse && this.callbacks.onCollapseToDock) {
      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'toy-btn toy-btn-cream rule-ctrl-btn rack-collapse-btn';
      collapseBtn.dataset.testid = 'rack-collapse-dock-btn';
      collapseBtn.title = t(this.lang, 'showPad');
      collapseBtn.setAttribute('aria-label', t(this.lang, 'showPad'));
      collapseBtn.innerHTML = `<span class="btn-icon">${getUiIconSvg('gamepad')}</span>`;
      collapseBtn.addEventListener('click', () => {
        toySynth.play('uiPop');
        this.closePicker();
        this.callbacks.onCollapseToDock?.();
      });
      actionsWrap.append(collapseBtn);
    }

    row2.append(chipsWrap, actionsWrap);

    this.host.append(row1, row2);
    this.updateSlotSelectionClasses();
  }

  private createSlotButton(
    slot: RuleSlotKind,
    testId: string,
    svg: string,
    label: string,
    muted: boolean,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `rule-card rule-card-${slot}`;
    if (muted) btn.classList.add('is-muted');
    if (this.locked) {
      btn.classList.add('is-locked-ctrl');
      btn.setAttribute('aria-disabled', 'true');
    }
    btn.dataset.testid = testId;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = `<span class="rule-card-icon">${svg}</span><span class="rule-card-label">${label}</span>`;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.locked) {
        this.triggerLockWiggle(btn);
        return;
      }
      toySynth.play('uiPop');
      if (this.openSlot === slot) {
        this.closePicker();
      } else {
        this.openSlot = slot;
        this.updateSlotSelectionClasses();
        this.renderPicker();
      }
    });
    return btn;
  }

  private triggerLockWiggle(el: HTMLElement): void {
    toySynth.play('uiPop');
    el.classList.remove('is-lock-wiggling');
    void el.offsetWidth;
    el.classList.add('is-lock-wiggling');
  }

  private updateSlotSelectionClasses(): void {
    const slots: RuleSlotKind[] = ['subject', 'trigger', 'action'];
    for (const s of slots) {
      const btn = this.slotButtons[s];
      if (!btn) continue;
      // Match north_star_mockup.png: highlight active open slot, or gently accent Action when idle
      const isHighlighted = this.openSlot === s || (this.openSlot === null && s === 'action');
      btn.classList.toggle('is-gold', isHighlighted);
      btn.setAttribute('aria-expanded', String(this.openSlot === s));
    }
  }

  private handleAddRule(): void {
    if (this.locked) return;
    if (this.rules.length >= LIMITS.MAX_RULES) return;
    toySynth.play('uiPop');
    this.closePicker();
    // Pick a fun unused trigger if available so kids immediately get a fresh rule!
    const usedTriggers = new Set(this.rules.map((r) => r.trigger));
    const nextTrigger =
      RULE_TRIGGERS.find((tr) => !usedTriggers.has(tr)) ?? RULE_TRIGGER.SPRING;
    const defaultAction: RuleAction =
      nextTrigger === RULE_TRIGGER.CHILI
        ? RULE_ACTION.SPEED_BURST
        : nextTrigger === RULE_TRIGGER.PORTAL
          ? RULE_ACTION.TELEPORT
          : nextTrigger === RULE_TRIGGER.STAR
            ? RULE_ACTION.SPARK_POP
            : nextTrigger === RULE_TRIGGER.CROWN
              ? RULE_ACTION.CONFETTI_WIN
              : nextTrigger === RULE_TRIGGER.SWITCH || nextTrigger === RULE_TRIGGER.ALL_STARS
                ? RULE_ACTION.FLIP_SWITCH
                : RULE_ACTION.BOING;

    const newRule: Rule = {
      subject: RULE_SUBJECT.FROG,
      trigger: nextTrigger,
      action: defaultAction,
      enabled: true,
    };
    this.activeIndex = this.rules.length;
    this.callbacks.onAddRule(newRule);
  }

  private renderPicker(): void {
    const current = this.rules[this.activeIndex];
    if (!this.openSlot || !current) {
      this.closePicker();
      return;
    }

    if (this.pickerEl) {
      this.pickerEl.remove();
    }

    const popover = document.createElement('div');
    popover.className = `rule-picker rule-picker-${this.openSlot}`;
    popover.dataset.testid = 'rule-picker';
    popover.setAttribute('role', 'dialog');

    const grid = document.createElement('div');
    grid.className = 'rule-picker-grid';

    if (this.openSlot === 'subject') {
      grid.classList.add('cols-2');
      for (const val of RULE_SUBJECTS) {
        const label = t(this.lang, `subject_${val}` as StringKey);
        grid.append(
          this.createPickerOption(
            val,
            getSubjectSvg(val),
            label,
            current.subject === val,
            () => this.applySlotChoice({ ...current, subject: val as RuleSubject }),
          ),
        );
      }
    } else if (this.openSlot === 'trigger') {
      grid.classList.add('cols-4');
      for (const val of RULE_TRIGGERS) {
        const label = t(this.lang, `trigger_${val}` as StringKey);
        grid.append(
          this.createPickerOption(
            val,
            getTriggerSvg(val),
            label,
            current.trigger === val,
            () => this.applySlotChoice({ ...current, trigger: val as RuleTrigger }),
          ),
        );
      }
    } else {
      grid.classList.add('cols-4');
      for (const val of RULE_ACTIONS) {
        const label = t(this.lang, `action_${val}` as StringKey);
        grid.append(
          this.createPickerOption(
            val,
            getActionSvg(val),
            label,
            current.action === val,
            () => this.applySlotChoice({ ...current, action: val as RuleAction }),
          ),
        );
      }
    }

    popover.append(grid);
    document.body.append(popover);
    this.pickerEl = popover;
    this.positionPicker();
  }

  private createPickerOption(
    value: number,
    svg: string,
    label: string,
    selected: boolean,
    onSelect: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rule-picker-opt';
    if (selected) btn.classList.add('is-selected');
    btn.dataset.optionValue = String(value);
    btn.dataset.testid = `rule-opt-${this.openSlot}-${value}`;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = `<span class="rule-picker-icon">${svg}</span><span class="rule-picker-label">${label}</span>`;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onSelect();
    });
    return btn;
  }

  private applySlotChoice(updated: Rule): void {
    const slot = this.openSlot;
    toySynth.play('uiPop');
    this.closePicker();
    this.callbacks.onUpdateRule(this.activeIndex, updated);
    if (slot) {
      const btn = this.slotButtons[slot];
      if (btn) {
        btn.classList.remove('is-popping');
        void btn.offsetWidth;
        btn.classList.add('is-popping');
      }
    }
  }

  private positionPicker(): void {
    if (!this.pickerEl || !this.openSlot) return;
    const anchor = this.slotButtons[this.openSlot];
    if (!anchor) return;

    const aRect = anchor.getBoundingClientRect();
    const pRect = this.pickerEl.getBoundingClientRect();
    const margin = 10;

    let left = aRect.left + (aRect.width - pRect.width) / 2;
    left = Math.max(margin, Math.min(window.innerWidth - pRect.width - margin, left));

    let top = aRect.top - pRect.height - 10;
    if (top < margin) {
      top = Math.min(window.innerHeight - pRect.height - margin, aRect.bottom + 10);
    }
    top = Math.max(margin, top);

    this.pickerEl.style.left = `${Math.round(left)}px`;
    this.pickerEl.style.top = `${Math.round(top)}px`;
  }
}
