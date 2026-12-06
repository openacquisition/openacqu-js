/**
 * Indicator colors from openacqu-python `openacqu.colors`.
 *
 * The screen uses the sRGB hex. `pwm` is `indicator_pwm(name)` at brightness
 * 1 with the probe RGB profile, which is what the physical LED should show.
 * Würth 150141M173100 gains make equal sRGB channels unequal PWM.
 */

export const INDICATOR_COLORS = Object.freeze([
  Object.freeze({ name: "red", css: "#ff0000", pwm: Object.freeze([217, 0, 0]) }),
  Object.freeze({ name: "yellow", css: "#ffff00", pwm: Object.freeze([109, 31, 0]) }),
  Object.freeze({ name: "green", css: "#00ff00", pwm: Object.freeze([0, 62, 0]) }),
  Object.freeze({ name: "blue", css: "#0000ff", pwm: Object.freeze([0, 0, 255]) }),
  Object.freeze({ name: "magenta", css: "#ff00ff", pwm: Object.freeze([109, 0, 128]) }),
  Object.freeze({ name: "white", css: "#ffffff", pwm: Object.freeze([72, 21, 85]) }),
]);

export function indicatorColor(index) {
  const count = INDICATOR_COLORS.length;
  const wrapped = ((index % count) + count) % count;
  return INDICATOR_COLORS[wrapped];
}
