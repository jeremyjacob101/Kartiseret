import type { AppLanguage } from "@kartiseret/contracts/preferences";

export function getHorizontalNavigationStep(
  key: string,
  language: AppLanguage,
): -1 | 1 | null {
  if (key !== "ArrowRight" && key !== "ArrowLeft") return null;
  return key === (language === "he" ? "ArrowLeft" : "ArrowRight") ? 1 : -1;
}
