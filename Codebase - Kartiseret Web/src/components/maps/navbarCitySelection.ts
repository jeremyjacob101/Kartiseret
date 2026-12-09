import type { AppLocation } from "../../prefs/definitions/locations";
import { useEffect, useEffectEvent } from "react";

const navbarCitySelections = new EventTarget();

export function notifyNavbarCitySelection(city: AppLocation) {
  navbarCitySelections.dispatchEvent(
    new CustomEvent("select", { detail: city }),
  );
}

export function useNavbarCitySelection(onSelect: (city: AppLocation) => void) {
  const select = useEffectEvent(onSelect);
  useEffect(() => {
    const handleSelection = (event: Event) => {
      select((event as CustomEvent<AppLocation>).detail);
    };
    navbarCitySelections.addEventListener("select", handleSelection);
    return () =>
      navbarCitySelections.removeEventListener("select", handleSelection);
  }, []);
}
