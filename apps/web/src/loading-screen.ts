// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * The loading screen (ours): the project's wordmark over a spinning wheel, a line saying what's
 * loading and, while a race loads, a bar of its files. Its markup is in index.html, so it shows
 * from the page's first paint, before the scripts and the game's files arrive.
 */
export class LoadingScreen {
  private readonly text: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly fill: HTMLElement;
  private total = 0;
  private done = 0;

  constructor(readonly element: HTMLElement) {
    this.text = element.querySelector(".loading-text")!;
    this.bar = element.querySelector(".loading-bar")!;
    this.fill = element.querySelector(".loading-fill")!;
  }

  get shown(): boolean {
    return !this.element.hidden;
  }

  /** Shows the screen saying `text`, without a bar until `count` gives one. */
  show(text: string): void {
    this.element.hidden = false;
    this.element.classList.remove("failed");
    this.text.textContent = text;
    this.total = this.done = 0;
    this.bar.hidden = true;
  }

  /** Changes the line, keeping the bar. */
  say(text: string): void {
    this.text.textContent = text;
  }

  /** A load of `total` parts starts: the bar shows how many are done. */
  count(total: number): void {
    this.total = total;
    this.done = 0;
    this.bar.hidden = total === 0;
    this.draw();
  }

  /** Passes `promise` through, counting one part done when it settles. */
  track<T>(promise: Promise<T>): Promise<T> {
    return promise.finally(() => {
      this.done++;
      this.draw();
    });
  }

  /** The load failed: the wheel stops and the screen says why. */
  fail(text: string): void {
    this.show(text);
    this.element.classList.add("failed");
  }

  hide(): void {
    this.element.hidden = true;
  }

  private draw(): void {
    this.fill.style.width = `${this.total ? (100 * Math.min(this.done, this.total)) / this.total : 0}%`;
  }
}
