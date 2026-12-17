import { Button, type ButtonProps } from "react-aria-components";

export function ControlButton({ variant = "default", className, ...p }: ButtonProps & { variant?: "default" | "toggle" }) {
  return <Button {...p} className={`control-button control-button--${variant} ${className ?? ""}`} />;
}
