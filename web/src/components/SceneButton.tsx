import { ControlButton } from "./ControlButton";

export function SceneButton({ name, active, disabled, onPress }: { name: string; active: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <ControlButton isDisabled={disabled} onPress={onPress} className={`scene-button ${active ? "is-on" : ""}`} aria-pressed={active}>
      {name}
    </ControlButton>
  );
}
