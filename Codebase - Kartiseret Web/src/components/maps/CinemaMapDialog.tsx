import type { PublicCinemaPageData } from "@kartiseret/contracts/public-data";
import { useModalFocus } from "../../hooks/useModalFocus";
import { ExternalLink, MapPin, X } from "lucide-react";
import { useLocale } from "../../i18n/locale";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./TheaterMapDialog.css";
import "./CinemaMapDialog.css";

export function CinemaMapDialog({ cinema }: { cinema: PublicCinemaPageData }) {
  const { language, t } = useLocale();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useModalFocus(open, dialogRef, triggerRef, close);
  const name = t(cinema.displayName);

  return (
    <>
      <button
        type="button"
        className="cinema-map-trigger"
        ref={triggerRef}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <MapPin size={17} aria-hidden="true" />
        {t("View map")}
      </button>
      {open &&
        createPortal(
          <div
            className="theater-map-backdrop is-visible"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) close();
            }}
          >
            <div
              className="theater-map-dialog cinema-map-dialog is-visible"
              role="dialog"
              aria-modal="true"
              aria-label={name}
              tabIndex={-1}
              ref={dialogRef}
            >
              <div className="cinema-map-heading">
                <div>
                  <h2>{name}</h2>
                  {cinema.address && <p dir="auto">{cinema.address}</p>}
                </div>
                <button
                  type="button"
                  aria-label={t("Close map")}
                  onClick={close}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
              <iframe
                title={`${name} · Google Maps`}
                src={`https://www.google.com/maps?q=${cinema.latitude},${cinema.longitude}&z=16&hl=${language}&output=embed`}
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
              <a href={cinema.mapUrl} target="_blank" rel="noopener noreferrer">
                {t("Open in Google Maps")}
                <ExternalLink size={16} aria-hidden="true" />
              </a>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
