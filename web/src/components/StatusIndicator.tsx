export type Tone = "ok" | "warn" | "error" | "muted";
const ICON: Record<Tone, string> = { ok: "●", warn: "▲", error: "■", muted: "○" };

/** Colour is never the only signal: every state has an icon and text. */
export function StatusIndicator({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className={`status status--${tone}`}>
      <span aria-hidden="true">{ICON[tone]}</span> {children}
    </span>
  );
}
