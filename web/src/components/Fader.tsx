import { useRef, useState } from "react";
import { Group, Input, Label, NumberField, Slider, SliderThumb, SliderTrack } from "react-aria-components";

interface Props {
  label: string;
  /** Server value 0..1, or undefined if the value is not known yet. */
  value?: number;
  onCommit: (v: number) => void;
  orientation?: "vertical" | "horizontal";
  disabled?: boolean;
}

/** One fader for light and sound: drag, or type a value without dragging. */
export function Fader({ label, value, onCommit, orientation = "vertical", disabled }: Props) {
  // While the handle is held, the local value wins; foreign updates must not pull it away.
  const [local, setLocal] = useState<number | null>(null);
  const lastSent = useRef(0);
  const shown = local ?? value;
  const pct = shown === undefined ? 0 : Math.round(shown * 100);


  return (
    <div className={`fader fader--${orientation}`}>
      <Slider
        aria-label={label}
        orientation={orientation}
        minValue={0}
        maxValue={100}
        step={1}
        value={pct}
        isDisabled={disabled}
        onChange={(v) => {
          setLocal(v / 100);
          const now = performance.now();
          if (now - lastSent.current > 80) { lastSent.current = now; onCommit(v / 100); } // limit network updates
        }}
        onChangeEnd={(v) => { onCommit(v / 100); setLocal(null); }}
      >
        <SliderTrack className="fader-track">
          <div className="fader-fill" style={orientation === "vertical" ? { height: `${pct}%` } : { width: `${pct}%` }} />
          <SliderThumb className={`fader-thumb ${shown === undefined ? "is-unknown" : ""}`} />
        </SliderTrack>
      </Slider>
      <NumberField
        aria-label={`${label} in Prozent`}
        value={shown === undefined ? NaN : pct}
        minValue={0}
        maxValue={100}
        isDisabled={disabled}
        onChange={(v) => { if (!Number.isNaN(v)) onCommit(v / 100); }}
        className="fader-number"
      >
        <Label className="visually-hidden">{label} in Prozent</Label>
        <Group>
          <Input inputMode="numeric" placeholder="–" />
          <span className="unit" aria-hidden="true">%</span>
        </Group>
      </NumberField>
    </div>
  );
}
