// Kept self-contained so Vite can embed the same calculation in the first-paint script.
export function getSiteColorVariables(
  siteColor: string,
): Record<string, string> {
  const muted = "#5d5469";
  const current = 33;
  const shadeGap = 12;
  const channels = [1, 3, 5].map((offset) =>
    Number.parseInt(siteColor.slice(offset, offset + 2), 16));
  const toHex = (rgb: number[]) =>
    "#" + rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("");
  const gray = (value: number) => [value, value, value];
  const luminance = (rgb: number[]) =>
    rgb.reduce((sum, value, index) => {
      const channel = value / 255;
      const linear =
        channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      return sum + linear * [0.2126, 0.7152, 0.0722][index]!;
    }, 0);
  const accentLuminance = luminance(channels);
  const whiteContrast = 1.05 / (accentLuminance + 0.05);
  const darkForeground = [33, 27, 39];
  const darkContrast =
    (accentLuminance + 0.05) / (luminance(darkForeground) + 0.05);
  const dark = darkContrast >= 4.5 ? toHex(darkForeground) : "#000000";
  const darkCandidateContrast =
    darkContrast >= 4.5 ? darkContrast : (accentLuminance + 0.05) / 0.05;
  const accentForeground =
    whiteContrast >= darkCandidateContrast ? "#ffffff" : dark;

  const minimumSurface = luminance(gray(shadeGap)) * 4.5 + 0.175;
  let background = channels;
  // Very dark custom accents need a lighter navbar surface to allow two dark,
  // distinguishable label colors. The rest of the theme keeps the custom accent.
  for (let tint = 1; luminance(background) < minimumSurface; tint++) {
    background = channels.map((channel) =>
      Math.round(channel + ((255 - channel) * tint) / 100));
  }

  const iconSurface = [245, 239, 251].map((channel, index) =>
    Math.floor(channel * 0.96 + background[index]! * 0.04));
  const iconSurfaceLuminance = luminance(iconSurface);
  let icon = channels;
  for (
    let shade = 1;
    (iconSurfaceLuminance + 0.05) / (luminance(icon) + 0.05) < 3;
    shade++
  ) {
    icon = channels.map((channel) =>
      Math.floor((channel * (100 - shade)) / 100));
  }

  const surfaceLuminance = luminance(background);
  const contrast = (foreground: number[]) =>
    (surfaceLuminance + 0.05) / (luminance(foreground) + 0.05);

  let unselected = current + shadeGap;
  while (unselected > shadeGap && contrast(gray(unselected)) < 4.5)
    unselected--;

  const useExistingMuted = contrast([93, 84, 105]) >= 4.5;
  return {
    "--navbar-icon-foreground": toHex(icon),
    "--accent-foreground": accentForeground,
    "--navbar-surface": toHex(background),
    "--navbar-current-label-stroke": useExistingMuted ? "0.5px" : "0.75px",
    "--navbar-current-foreground": toHex(
      gray(Math.min(current, unselected - shadeGap)),
    ),
    "--navbar-inactive-foreground": useExistingMuted
      ? muted
      : toHex(gray(unselected)),
  };
}
