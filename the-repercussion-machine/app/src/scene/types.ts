// Local copy of the scene API types (SceneWindowApi in
// portal/packages/ts/src/v1/scene-bridge.ts). Copied, not imported: the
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
  sequence?: number;
  /** Set on an input echo: the command that produced it. */
  commandId?: string;
  payload: {
    type: string;
    sceneId?: string;
    name?: string;
    data?: JsonValue;
    /** On `echoCommand`: the accepted command, unchanged. */
    command?: JsonValue;
  };
}

export interface SceneWindowApi {
  onInit(fn: (initialState: JsonValue) => void): void;
  onEvent(fn: (event: AgentEvent, replay: boolean) => void): void;
  onStatus(fn: (status: SceneStatus) => void): void;
  send(name: string, data: JsonValue): Promise<{ sequence: number }>;
  minimize(): Promise<void>;
}

declare global {
  interface Window {
    scene?: SceneWindowApi;
    /** The chalk board, which index.html loads before the app. */
    Chalk?: { attach(scene: SceneWindowApi): void };
  }
}
