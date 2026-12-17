import type { Device, FunctionDef } from "../types";
import { ControlButton } from "./ControlButton";
import { Fader } from "./Fader";
import { StatusIndicator } from "./StatusIndicator";

interface Props {
  device: Device;
  name: string;
  fader: FunctionDef;
  mute?: FunctionDef;
  failed: Record<string, string>;
  set: (device: string, fn: string, v: number) => void;
}

export function ChannelStrip({ device, name, fader, mute, failed, set }: Props) {
  const offline = device.status !== "online";
  const muted = mute ? device.values[mute.id]?.value === 1 : false;
  const fail = failed[`${device.id}/${fader.id}`] ?? (mute ? failed[`${device.id}/${mute.id}`] : undefined);
  return (
    <section className="strip" aria-label={`Kanal ${name}`}>
      <h3 className="strip-name">{name}</h3>
      <Fader
        label={`${name} Fader`}
        value={device.values[fader.id]?.value}
        disabled={offline}
        onCommit={(v) => set(device.id, fader.id, v)}
      />
      {mute && (
        <ControlButton
          variant="toggle"
          aria-pressed={muted}
          isDisabled={offline}
          onPress={() => set(device.id, mute.id, muted ? 0 : 1)}
          className={muted ? "is-on" : ""}
        >
          {muted ? "Stumm ✓" : "Stumm"}
        </ControlButton>
      )}
      <div className="strip-note">
        {offline ? <StatusIndicator tone="warn">Veraltet</StatusIndicator>
          : fail ? <StatusIndicator tone="error">Nicht angewendet</StatusIndicator> : null}
      </div>
    </section>
  );
}
