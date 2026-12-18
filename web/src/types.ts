export type Status = "online" | "offline";
export interface FunctionDef { id: string; label: string; kind: "level" | "toggle"; group?: string; feedback: boolean }
export interface ValueEntry { value: number; source: "device" | "sent" }
export interface Device {
  id: string; name: string; plugin: string; domain: "light" | "audio";
  status: Status; functions: FunctionDef[]; values: Record<string, ValueEntry>;
}
export interface SceneAction { device: string; fn: string; value: number }
export interface Scene { id: string; name: string; actions: SceneAction[]; shared: boolean }
export interface SceneDraft { id?: string; name: string; actions: SceneAction[]; shared?: boolean }
export interface PartResult { device: string; fn: string; ok: boolean; error?: string }
export interface SceneResult { sceneId: string; status: "applied" | "partial" | "failed"; parts: PartResult[]; at: number }

export type Right = "live" | "scene.run" | "scene.edit" | "config";
export interface Me { username: string; rights: Right[]; interfaces: string[] }
export interface Listed { id: string; username: string; rights: Right[]; interfaces: string[]; disabled: boolean }

/** Display only: the server decides. "*" means every device. */
export const canUse = (me: Me, device: string) => me.interfaces.includes("*") || me.interfaces.includes(device);
