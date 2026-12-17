import { ControlButton } from "./ControlButton";

export function SceneButton({ name, active, onPress }: { name: string; active: boolean; onPress: () => void }) {
  return (
    <ControlButton onPress={onPress} className={`scene-button ${active ? "is-on" : ""}`} aria-pressed={active}>
      {name}
    </ControlButton>
  );
}
