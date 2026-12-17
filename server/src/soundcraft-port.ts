import { SoundcraftUI, ConnectionStatus } from "soundcraft-ui-connection";
import WebSocket from "ws";
import type { MixerChannelPort, MixerPort, MixerPortFactory } from "./plugin-soundcraft.js";

/** Real adapter around soundcraft-ui-connection. Not tested against hardware yet. */
export const soundcraftPortFactory: MixerPortFactory = (host): MixerPort => {
  const ui = new SoundcraftUI({ targetIP: host, webSocketCtor: WebSocket as never });
  return {
    connect: () => ui.connect(),
    disconnect: () => ui.disconnect(),
    onConnection(cb) {
      const s = ui.status$.subscribe((e: { type: string }) => cb(e.type === ConnectionStatus.Open));
      return () => s.unsubscribe();
    },
    channel(type, number): MixerChannelPort {
      const ch = ui.master[type](number);
      return {
        onFader(cb) {
          const s = ch.faderLevel$.subscribe(cb);
          return () => s.unsubscribe();
        },
        onMute(cb) {
          const s = ch.mute$.subscribe(cb);
          return () => s.unsubscribe();
        },
        setFader: (v) => ch.setFaderLevel(v),
        setMute: (m) => ch.setMute(m),
      };
    },
  };
};
