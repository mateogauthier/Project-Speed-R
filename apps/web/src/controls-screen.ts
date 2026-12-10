// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The controls screen (ours): every driving action with its key or pad binding, one device at a
 * time. Left and right switch between the keyboard and the gamepad; confirm on an action waits for
 * the next key, or pad button or stick push, and binds it (InputManager.rebind); Escape cancels
 * the wait (the pad's back button can be bound like any other). The last row puts the shown device's defaults back.
 */

import {
  ACTIONS,
  defaultBindings,
  glyphLabel,
  type Action,
  type ControllerFamily,
  type InputManager,
} from "@speed-r/engine";
import { currentLanguage, type MenuCommand } from "./front-menu.ts";
import { ListScreen, makeCard, type ListItem, type Strings } from "./menu-screens.ts";

type Device = "keyboard" | "gamepad";

/** Ours: the screen's texts and the actions' names. */
const TEXT = {
  en: {
    device: "Device",
    keyboard: "Keyboard",
    gamepad: "Gamepad",
    reset: "Reset to defaults",
    resetHint: "Puts back the default bindings of the device shown.",
    pressKey: "Press a key…",
    pressButton: "Press a button or push a stick…",
    cancel: "Esc to cancel",
    change: "Confirm to change it.",
    unbound: "Not bound",
    actions: {
      accelerate: "Accelerate",
      brake: "Brake / reverse",
      steerLeft: "Steer left",
      steerRight: "Steer right",
      strafeLeft: "Strafe left",
      strafeRight: "Strafe right",
      boost: "Boost",
      shuntLeft: "Shunt left",
      shuntRight: "Shunt right",
      spin: "Spin",
      handBrake: "Hand brake",
      jackForward: "Jack jump forward",
      jackBack: "Jack jump back",
      jackLeft: "Jack jump left",
      jackRight: "Jack jump right",
      jumpJack: "Jump jack",
      lifeSupport: "Life support",
      camera: "Change camera",
      reset: "Back on track",
      pause: "Pause",
    } satisfies Record<Action, string>,
  },
  es: {
    device: "Dispositivo",
    keyboard: "Teclado",
    gamepad: "Control",
    reset: "Restablecer",
    resetHint: "Devuelve los controles por defecto del dispositivo mostrado.",
    pressKey: "Pulsa una tecla…",
    pressButton: "Pulsa un botón o mueve una palanca…",
    cancel: "Esc para cancelar",
    change: "Confirma para cambiarlo.",
    unbound: "Sin asignar",
    actions: {
      accelerate: "Acelerar",
      brake: "Frenar / reversa",
      steerLeft: "Girar a la izquierda",
      steerRight: "Girar a la derecha",
      strafeLeft: "Desplazarse a la izquierda",
      strafeRight: "Desplazarse a la derecha",
      boost: "Turbo",
      shuntLeft: "Embestir a la izquierda",
      shuntRight: "Embestir a la derecha",
      spin: "Giro",
      handBrake: "Freno de mano",
      jackForward: "Salto adelante",
      jackBack: "Salto atrás",
      jackLeft: "Salto a la izquierda",
      jackRight: "Salto a la derecha",
      jumpJack: "Salto con gatos",
      lifeSupport: "Soporte vital",
      camera: "Cambiar cámara",
      reset: "Volver a la pista",
      pause: "Pausa",
    } satisfies Record<Action, string>,
  },
};

/** After a binding is caught, the menus ignore input this long (s), so the same press isn't
 * also taken as a confirm. Ours. */
const SETTLE = 0.3;

export interface ControlsOptions {
  strings: Strings;
  input: InputManager;
  /** The family of the last pad used, for its button names. */
  padFamily: () => ControllerFamily;
  /** Called after the bindings change (to save them and redraw the race's prompts). */
  changed: () => void;
  back: () => void;
}

export class ControlsScreen extends ListScreen {
  private device: Device = "keyboard";
  private listening = false;
  private settleUntil = 0;
  private readonly text: (typeof TEXT)["en"];
  private readonly cardEl: HTMLElement;
  private readonly controls: ControlsOptions;

  constructor(o: ControlsOptions) {
    const text = currentLanguage().startsWith("spanish") ? TEXT.es : TEXT.en;
    const card = makeCard("keyboard", "", "");
    const items: ListItem[] = [
      { name: "device", label: text.device, detail: " " },
      ...ACTIONS.map((a) => ({ name: a, label: text.actions[a], detail: " " })),
      { name: "reset", label: text.reset },
    ];
    super({
      title: o.strings.OPTIONS_CONTROLS ?? "Controls",
      section: "options",
      items,
      rows: 7,
      card,
      strings: o.strings,
      accept: (item) => this.choose(item),
      back: o.back,
      focus: () => this.fillCard(),
    });
    this.text = text;
    this.cardEl = card;
    this.controls = o;
    this.element.classList.add("home-controls");
    this.refresh();
    // Escape cancels a wait. Read here, after the menus' own key handling (which ignores keys
    // while waiting), and before the driving controls' (which would bind it).
    document.addEventListener(
      "keydown",
      (e) => {
        if (this.listening && e.key === "Escape") this.controls.input.cancelRebind();
      },
      true,
    );
  }

  override command(command: MenuCommand): boolean {
    if (this.listening) return true;
    if (performance.now() / 1000 < this.settleUntil) return true;
    if (command === "left" || command === "right") {
      this.device = this.device === "keyboard" ? "gamepad" : "keyboard";
      this.refresh();
      return true;
    }
    return super.command(command);
  }

  protected override setFocus(index: number): void {
    if (!this.listening) super.setFocus(index);
  }

  protected override activate(): void {
    if (!this.listening) super.activate();
  }

  override show(): void {
    this.refresh();
    super.show();
  }

  override hide(): void {
    this.controls.input.cancelRebind();
    super.hide();
  }

  private family(): ControllerFamily {
    if (this.device === "keyboard") return "keyboard";
    const f = this.controls.padFamily();
    return f === "keyboard" ? "xbox" : f;
  }

  private label(action: Action): string {
    const bound = this.controls.input.bindings[this.device][action];
    return bound.map((b) => glyphLabel(b, this.family())).join(" / ") || this.text.unbound;
  }

  private refresh(): void {
    this.setDetail(0, `‹  ${this.text[this.device]}  ›`);
    ACTIONS.forEach((a, k) => this.setDetail(k + 1, this.label(a)));
    this.fillCard();
  }

  private fillCard(): void {
    const item = this.options.items[this.focus];
    if (!item) return;
    const art = this.cardEl.querySelector(".home-card-art")!;
    const icon = this.device === "keyboard" ? "keyboard" : "gamepad";
    if (art.getAttribute("data-icon") !== icon) {
      art.setAttribute("data-icon", icon);
      art.replaceChildren(makeCard(icon, "", "").querySelector(".home-icon")!);
    }
    const title = this.cardEl.querySelector(".home-card-title")!;
    const text = this.cardEl.querySelector(".home-card-text")!;
    if (item.name === "device") {
      title.textContent = this.text[this.device];
      text.textContent = `← →  ${this.text.device}`;
    } else if (item.name === "reset") {
      title.textContent = this.text.reset;
      text.textContent = this.text.resetHint;
    } else if (this.listening) {
      title.textContent = this.device === "keyboard" ? this.text.pressKey : this.text.pressButton;
      text.textContent = `${item.label} · ${this.text.cancel}`;
    } else {
      title.textContent = this.label(item.name as Action);
      text.textContent = `${item.label} · ${this.text.change}`;
    }
  }

  private choose(item: ListItem): void {
    if (item.name === "device") {
      this.command("right");
    } else if (item.name === "reset") {
      this.controls.input.bindings[this.device] = defaultBindings()[this.device];
      this.controls.changed();
      this.refresh();
    } else this.listen(item.name as Action);
  }

  private listen(action: Action): void {
    const row = this.rowEls[this.focus]!;
    this.listening = true;
    row.classList.add("listening");
    this.setDetail(this.focus, "…");
    this.fillCard();
    // Start waiting after this key's event has gone through, or the confirm key itself would be
    // caught as the new binding.
    setTimeout(() => {
      void this.controls.input.rebind(action, this.device).then(() => {
        this.listening = false;
        this.settleUntil = performance.now() / 1000 + SETTLE;
        row.classList.remove("listening");
        this.controls.changed();
        this.refresh();
      });
    });
  }
}
