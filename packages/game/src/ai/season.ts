// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The AIs' form across a season (docs/executable/ai.md#difficulty-and-form): spread and shuffled
 * at the season's start (`0x0040acc0`, `0x0040cc20`), adjusted after each race (`0x0040ed70`).
 * The arbitrator multiplies the positive throttle by it (`arbitrator.ts`).
 */

import type { Random } from "./random.ts";
import type { AiSettings } from "./settings.ts";

/** Places up to this one gain form after a race. */
const FORM_PLACES = 5;
/** The form is kept within these after a race. */
const FORM_MIN = 0;
const FORM_MAX = 2;

/**
 * The forms of `count` AIs at the season's start: evenly spaced in (`form_range_low`,
 * `form_range_high`] and shuffled (Fisher–Yates), handed out to the non-player racers in order.
 */
export function seasonForms(
  count: number,
  s: Pick<AiSettings, "formRangeLow" | "formRangeHigh">,
  random: Random,
): number[] {
  const step = (s.formRangeHigh - s.formRangeLow) / count;
  const forms = Array.from({ length: count }, (_, i) => s.formRangeLow + step * (i + 1));
  // From the front: each place swaps with a random one at or after it (`0x0040cc20` picks it).
  for (let i = 0; i < count - 1; i++) {
    const j = i + Math.floor(random() * (count - i));
    [forms[i], forms[j]] = [forms[j]!, forms[i]!];
  }
  return forms;
}

/**
 * An AI's form after a race in which it finished `place` (1-based) of `racers`: a top-five place
 * adds `form_per_race_win` − `form_per_race_win_decrement`·(place − 1); the second-to-last place
 * loses `form_per_race_win_decrement` (places are the stats' `+0x34`, 1-based); then `form_per_race_gain` is
 * added and the form is kept within 0..2.
 */
export function formAfterRace(
  form: number,
  place: number,
  racers: number,
  g: AiSettings["globals"],
): number {
  let f = form;
  if (place <= FORM_PLACES) f += g.formPerRaceWin - g.formPerRaceWinDecrement * (place - 1);
  if (place === racers - 1) f -= g.formPerRaceWinDecrement;
  f += g.formPerRaceGain;
  return Math.max(FORM_MIN, Math.min(FORM_MAX, f));
}
