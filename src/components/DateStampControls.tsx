import type { DateStampColor, DateStampPosition, DateStampSettings, DateStampStyle } from "@/types";
import { DATE_STAMP_COLORS, formatFilmDateStamp } from "@/lib/filmEngine";
import { triggerSelectionHaptic } from "@/lib/haptics";

const styles: DateStampStyle[] = ["classic", "dot", "month-year", "editorial", "iso", "numeric", "short", "time"];
const STAMP_PICKER_COLORS: readonly DateStampColor[] = ["white", "ink", "amber"];
const positions: [DateStampPosition, string][] = [
  ["top-left", "Top left"],
  ["top-right", "Top right"],
  ["bottom-left", "Bottom left"],
  ["bottom-right", "Bottom right"],
  ["vertical-left", "Vertical left"],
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

  return (
    <div className="stamp-settings">
      <div className="stamp-toggle-row">
        <span className="stamp-section-label">Stamp</span>
        <div className="stamp-switch" role="group" aria-label="Date stamp status">
          <button
            type="button"
            aria-pressed={!settings.dateStamp}
            onClick={() => update({ dateStamp: false })}
          >
            Off
          </button>
          <button
            type="button"
            aria-pressed={Boolean(settings.dateStamp)}
            onClick={() => update({ dateStamp: true })}
          >
            On
          </button>
        </div>
      </div>

      <div
        className="stamp-format"
        role="group"
        aria-label="Date stamp format"
        data-inactive={!settings.dateStamp || undefined}
      >
        {styles.map((style) => (
          <button
            key={style}
            type="button"
            aria-pressed={settings.dateStamp && (settings.dateStyle ?? "classic") === style}
            onClick={() => update({ dateStamp: true, dateStyle: style })}
          >
            {formatFilmDateStamp(date, style)}
          </button>
        ))}
      </div>

      {settings.dateStamp && (
        <div className="stamp-meta-row">
          <div className="stamp-colors" role="group" aria-label="Date stamp color">
            {STAMP_PICKER_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-pressed={(settings.dateColor ?? "white") === color}
                onClick={() => update({ dateColor: color })}
              >
                <span
                  aria-hidden="true"
                  data-color={color}
                  style={{ backgroundColor: DATE_STAMP_COLORS[color].ink }}
                />
                {DATE_STAMP_COLORS[color].label}
              </button>
            ))}
          </div>

          <div className="stamp-corner-pad" role="group" aria-label="Date stamp placement">
            {positions.map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-corner={id}
                aria-label={label}
                title={label}
                aria-pressed={(settings.datePosition ?? "bottom-right") === id}
                onClick={() => update({ datePosition: id })}
              >
                <span aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
