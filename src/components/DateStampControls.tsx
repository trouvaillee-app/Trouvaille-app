import type { CSSProperties } from "react";
import type { DateStampColor, DateStampPosition, DateStampSettings, DateStampStyle } from "@/types";
import { DATE_STAMP_COLORS, formatFilmDateStamp } from "@/lib/filmEngine";
import { triggerSelectionHaptic } from "@/lib/haptics";

const styles: DateStampStyle[] = ["classic", "editorial", "iso", "numeric", "short", "time"];
const positions: [DateStampPosition, string][] = [
  ["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"],
  ["top-right", "Top right"], ["top-left", "Top left"],
];

export function DateStampControls({ settings, date, onChange }: {
  settings: DateStampSettings;
  date: string;
  onChange: (changes: Partial<DateStampSettings>) => void;
}) {
  const update = (changes: Partial<DateStampSettings>) => {
    onChange(changes);
    void triggerSelectionHaptic();
  };
  const palette = DATE_STAMP_COLORS[settings.dateColor ?? "white"] ?? DATE_STAMP_COLORS.white;

  return (
    <div className="stamp-settings">
      <div className="stamp-format" role="group" aria-label="Date stamp format">
        <button type="button" aria-pressed={!settings.dateStamp} onClick={() => update({ dateStamp: false })}>Off</button>
        {styles.map((style) => (
          <button key={style} type="button" aria-pressed={settings.dateStamp && (settings.dateStyle ?? "classic") === style}
            onClick={() => update({ dateStamp: true, dateStyle: style })}>
            {formatFilmDateStamp(date, style)}
          </button>
        ))}
      </div>
      {settings.dateStamp && (
        <>
          <div className="stamp-colors" role="group" aria-label="Date stamp color">
            {(Object.keys(DATE_STAMP_COLORS) as DateStampColor[]).map((color) => (
              <button key={color} type="button" aria-pressed={(settings.dateColor ?? "white") === color}
                onClick={() => update({ dateColor: color })}>
                <span aria-hidden="true" style={{ backgroundColor: DATE_STAMP_COLORS[color].ink }} />
                {DATE_STAMP_COLORS[color].label}
              </button>
            ))}
          </div>
          <label className="stamp-position">
            Placement
            <select value={settings.datePosition ?? "bottom-right"} onChange={(event) => update({ datePosition: event.target.value as DateStampPosition })}>
              {positions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <div className="stamp-preview" aria-hidden="true">
            <span className="capture-date" data-position={settings.datePosition ?? "bottom-right"}
              style={{ "--stamp-ink": palette.ink, "--stamp-shadow": palette.shadow } as CSSProperties}>
              {formatFilmDateStamp(date, settings.dateStyle)}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
