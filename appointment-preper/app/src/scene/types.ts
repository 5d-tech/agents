// Local copy of the scene API types: the subset of `SceneWindowApi` in
// portal/packages/ts/src/v1/scene-bridge.ts that this scene uses. Copied,
// not imported: this app is a pnpm package outside the Bun workspace, and the
// host injects `window.scene` at run time, so nothing from the SDK is bundled.

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | JsonObject;
export type JsonObject = { [key: string]: JsonValue };

export type SceneMode = "replay" | "readOnly" | "live";

export interface SceneStatus {
  mode: SceneMode;
  busy: boolean;
  visible: boolean;
}

/** The subset of a Portal event a scene reads. */
export interface AgentEvent {
  sessionId?: string;
  sequence?: number;
  commandId?: string;
  payload: {
    type: string;
    sceneId?: string;
    name?: string;
    data?: JsonValue;
  };
}

export interface SceneWindowApi {
  onInit(fn: (initialState: JsonValue) => void): void;
  onEvent(fn: (event: AgentEvent, replay: boolean) => void): void;
  onStatus(fn: (status: SceneStatus) => void): void;
  send(name: string, data: JsonValue): Promise<{ sequence: number }>;
  saveFile(
    name: string,
    bytes: ArrayBuffer | ArrayBufferView,
  ): Promise<{ name: string }>;
  minimize(): Promise<void>;
}

declare global {
  interface Window {
    scene?: SceneWindowApi;
  }
}
