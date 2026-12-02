import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { CalendarDays, ChevronRight } from "lucide-react";
import type { DateStampColor, DateStampPosition, DateStampSettings, DateStampStyle } from "@/types";
import { DATE_STAMP_COLORS, formatFilmDateStamp } from "@/lib/filmEngine";
import { triggerSelectionHaptic } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";
import "./DevelopSpatial.css";

type WheelStop =
  | { kind: "off"; id: "off"; label: string }
  | { kind: "style"; id: DateStampStyle; label: string };

const WHEEL_STOPS: readonly WheelStop[] = [
  { kind: "style", id: "classic", label: "Quartz ’98" },
  { kind: "style", id: "short", label: "Cinema 35" },
  { kind: "style", id: "iso", label: "Minimal" },
  { kind: "off", id: "off", label: "Off" },
  { kind: "style", id: "dot", label: "Dot LED" },
  { kind: "style", id: "editorial", label: "Editorial" },
  { kind: "style", id: "month-year", label: "Archive" },
  { kind: "style", id: "numeric", label: "35mm Lab" },
  { kind: "style", id: "time", label: "Chrono" },
  { kind: "style", id: "kanji", label: "Tokyo" },
];

const STAMP_PICKER_COLORS: readonly { id: DateStampColor; label: string; glow: string }[] = [
  { id: "amber", label: "Amber", glow: "rgba(255, 148, 54, 0.78)" },
  { id: "red", label: "Crimson", glow: "rgba(255, 59, 48, 0.68)" },
  { id: "ivory", label: "Ivory", glow: "rgba(241, 223, 190, 0.56)" },
  { id: "white", label: "White", glow: "rgba(255, 255, 255, 0.52)" },
  { id: "ink", label: "Ink", glow: "rgba(229, 218, 200, 0.34)" },
];

const POSITIONS: readonly { id: DateStampPosition; label: string; shortCode: string }[] = [
  { id: "vertical-left", label: "Vertical left", shortCode: "V · L" },
  { id: "top-left", label: "Top left", shortCode: "T · L" },
  { id: "top-right", label: "Top right", shortCode: "T · R" },
  { id: "bottom-left", label: "Bottom left", shortCode: "B · L" },
  { id: "bottom-right", label: "Bottom right", shortCode: "B · R" },
];

const TICK_COUNT = 31;

function toValidDate(isoDate: string): Date {
  const parsed = new Date(isoDate);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function formatDateInputValue(isoDate: string): string {
  const d = toValidDate(isoDate);
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatHumanDateLabel(isoDate: string): string {
  const d = toValidDate(isoDate);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function DateStampControls({
  settings,
  date,
  customDateActive = false,
  embedded = false,
  onChange,
  onDateChange,
  onDone,
  titleId,
}: {
  settings: DateStampSettings;
  date: string;
  customDateActive?: boolean;
  embedded?: boolean;
  onChange: (changes: Partial<DateStampSettings>) => void;
  onDateChange?: (isoDate?: string) => void;
  onDone?: () => void;
  titleId?: string;
}) {
  const [fallbackDate, setFallbackDate] = useState<string | undefined>(undefined);
  const trackRef = useRef<HTMLDivElement>(null);
  const activeStopRef = useRef<HTMLButtonElement>(null);
  const effectiveDate = fallbackDate ?? date;
  const isCustom = customDateActive || fallbackDate !== undefined;
  const activeStyle: DateStampStyle = settings.dateStyle ?? "classic";
  const defaultColor: DateStampColor = activeStyle === "dot" ? "amber" : "white";
  const activeColor: DateStampColor = settings.dateColor ?? defaultColor;
  const activePosition: DateStampPosition = settings.datePosition ?? "bottom-right";
  const activePalette = DATE_STAMP_COLORS[activeColor] ?? DATE_STAMP_COLORS.amber;
  const activePosSpec = POSITIONS.find((p) => p.id === activePosition) ?? POSITIONS[4];

  const activeStopIndex = !settings.dateStamp
    ? WHEEL_STOPS.findIndex((s) => s.kind === "off")
    : Math.max(0, WHEEL_STOPS.findIndex((s) => s.kind === "style" && s.id === activeStyle));
  const hotTickIndex = Math.round((activeStopIndex / Math.max(1, WHEEL_STOPS.length - 1)) * (TICK_COUNT - 1));

  useEffect(() => {
    const track = trackRef.current;
    const stop = activeStopRef.current;
    if (!track || !stop) return;
    const targetLeft = stop.offsetLeft - (track.clientWidth - stop.offsetWidth) / 2;
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const clamped = Math.max(0, Math.min(maxScroll, targetLeft));
    if (typeof track.scrollTo === "function") {
      track.scrollTo({ left: clamped, behavior: "auto" });
    } else {
      track.scrollLeft = clamped;
    }
  }, [settings.dateStamp, activeStyle]);

  const update = (changes: Partial<DateStampSettings>) => {
    onChange(changes);
    playDialTick();
    void triggerSelectionHaptic();
  };

  const handleDateInput = (rawValue: string) => {
    if (!rawValue) {
      setFallbackDate(undefined);
      onDateChange?.(undefined);
      return;
    }
    const base = toValidDate(effectiveDate);
    const [y, m, d] = rawValue.split("-").map(Number);
    if (!y || !m || !d) return;
    const next = new Date(y, m - 1, d, base.getHours(), base.getMinutes(), base.getSeconds());
    const iso = next.toISOString();
    if (onDateChange) onDateChange(iso);
    else setFallbackDate(iso);
    if (!settings.dateStamp) onChange({ dateStamp: true });
    void triggerSelectionHaptic();
  };

  return (
    <div className="stamp-dial" data-embedded={embedded ? "" : undefined}>
      {!embedded && (
        <div className="stamp-dial-header">
          <div className="stamp-dial-title-group">
            <h2 id={titleId} className={`stamp-dial-title${onDone ? "" : " stamp-dial-title-embedded"}`}>
              Date Stamp
            </h2>
            <span
              className="stamp-dial-live-preview"
              data-off={!settings.dateStamp ? "" : undefined}
              style={{ "--stamp-preview-ink": activePalette.ink } as CSSProperties}
            >
              {settings.dateStamp ? formatFilmDateStamp(effectiveDate, activeStyle) : "OFF"}
            </span>
          </div>
          {onDone && (
            <button type="button" className="stamp-dial-done" onClick={onDone}>
              Done
            </button>
          )}
        </div>
      )}

      <div className="stamp-wheel-box">
        <div ref={trackRef} className="stamp-wheel-track" role="group" aria-label="Date stamp format">
          {WHEEL_STOPS.map((stop) => {
            const pressed = stop.kind === "off"
              ? !settings.dateStamp
              : Boolean(settings.dateStamp) && activeStyle === stop.id;
            return (
              <button
                key={stop.id}
                ref={pressed ? activeStopRef : undefined}
                type="button"
                className="stamp-wheel-stop"
                data-off-stop={stop.kind === "off" ? "" : undefined}
                aria-pressed={pressed}
                onClick={() => {
                  if (stop.kind === "off") update({ dateStamp: false });
                  else update({ dateStamp: true, dateStyle: stop.id });
                }}
              >
                <span className="stamp-wheel-name">{stop.label}</span>
                <span className="stamp-wheel-sample">
                  {stop.kind === "off" ? "—" : formatFilmDateStamp(effectiveDate, stop.id)}
                </span>
              </button>
            );
          })}
        </div>
        <div className="stamp-wheel-ticks" aria-hidden="true">
          {Array.from({ length: TICK_COUNT }, (_, idx) => (
            <span
              key={idx}
              className={idx === hotTickIndex ? "is-hot" : idx % 5 === 0 ? "is-major" : undefined}
            />
          ))}
        </div>
      </div>

      <div className="stamp-controls-row">
        <div className="stamp-module" role="group" aria-label="Date stamp color">
          <div className="stamp-colors-group">
            {STAMP_PICKER_COLORS.map(({ id, label, glow }) => {
              const selected = Boolean(settings.dateStamp) && activeColor === id;
              return (
                <button
                  key={id}
                  type="button"
                  className="stamp-color-btn"
                  aria-label={label}
                  aria-pressed={selected}
                  style={{ "--orb-glow": glow } as CSSProperties}
                  onClick={() => update({ dateStamp: true, dateColor: id })}
                >
                  <span className="stamp-color-orb" data-color={id} aria-hidden="true" />
                  <span className="stamp-color-label">{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="stamp-module stamp-corner-module">
          <div className="stamp-frame-pad" role="group" aria-label="Date stamp placement">
            {POSITIONS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className="stamp-frame-cell"
                data-corner={id}
                aria-label={label}
                title={label}
                aria-pressed={activePosition === id}
                onClick={() => update({ dateStamp: true, datePosition: id })}
              >
                <span className="stamp-frame-pip" aria-hidden="true" />
              </button>
            ))}
          </div>
          <div className="stamp-corner-readout" aria-hidden="true">
            <strong>{activePosition === "vertical-left" ? "Spine" : "Corner"}</strong>
            <span>{activePosSpec.shortCode}</span>
          </div>
        </div>
      </div>

      <div className="stamp-custom-date-pill">
        <span className="stamp-custom-date-left">
          <CalendarDays size={15} strokeWidth={1.85} aria-hidden="true" />
          <span>Custom Date</span>
        </span>
        <input
          type="date"
          className="stamp-custom-date-input"
          aria-label="Custom date stamp date"
          value={formatDateInputValue(effectiveDate)}
          onChange={(event) => handleDateInput(event.target.value)}
        />
        <span className="stamp-custom-date-right">
          <span>{formatHumanDateLabel(effectiveDate)}</span>
          <ChevronRight size={13} strokeWidth={1.9} aria-hidden="true" />
        </span>
        {isCustom && (
          <button
            type="button"
            className="stamp-custom-date-reset"
            aria-label="Reset custom date"
            onClick={() => {
              setFallbackDate(undefined);
              onDateChange?.(undefined);
              void triggerSelectionHaptic();
            }}
          >
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

export function DateStampSheet({
  settings,
  date,
  customDateActive = false,
  onChange,
  onDateChange,
  onClose,
}: {
  settings: DateStampSettings;
  date: string;
  customDateActive?: boolean;
  onChange: (changes: Partial<DateStampSettings>) => void;
  onDateChange?: (isoDate?: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="tactile-stamp-sheet screen-dark-locked"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="stamp-sheet-grabber" aria-hidden="true" />
      <DateStampControls
        titleId={titleId}
        settings={settings}
        date={date}
        customDateActive={customDateActive}
        onChange={onChange}
        onDateChange={onDateChange}
        onDone={onClose}
      />
    </dialog>
  );
}
