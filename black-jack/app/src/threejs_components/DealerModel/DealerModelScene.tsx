import { Canvas, useThree } from "@react-three/fiber";
import { Component, type ReactNode, useEffect, useRef, useState } from "react";
import {
  ACESFilmicToneMapping,
  PerspectiveCamera,
  PMREMGenerator,
  SkeletonHelper,
  Vector3,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import DealerModel, { type DealerModelHandle } from "./DealerModel";
import styles from "./DealerModelScene.module.css";
import { DEALER_POSE_NAMES, DEALER_POSES, type DealerPoseName } from "./rig";

type View = "full" | "portrait" | "profile";
function Studio({ view, bind }: { view: View; bind: boolean }) {
  const { camera, gl, scene, invalidate, size } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  useEffect(() => {
    const orbit = new OrbitControls(camera, gl.domElement);
    orbit.enablePan = false;
    orbit.minDistance = 0.35;
    orbit.maxDistance = 3;
    orbit.target.set(0, 0.47, 0);
    const onChange = () => invalidate();
    orbit.addEventListener("change", onChange);
    controls.current = orbit;
    return () => {
      orbit.removeEventListener("change", onChange);
      orbit.dispose();
      controls.current = null;
    };
  }, [camera, gl, invalidate]);
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const target = new Vector3(
      0,
      view === "portrait" ? 0.787 : bind ? 0.39 : 0.47,
      0.02,
    );
    const direction =
      view === "profile"
        ? new Vector3(1.5, 0.08, 1)
        : new Vector3(0.13, 0.035, 1);
    const portrait = view === "portrait";
    const distance = Math.max(
      portrait ? 0.54 : bind ? 1.9 : 1.62,
      (portrait ? 0.39 : 1.15) / (size.width / size.height),
    );
    camera.position
      .copy(target)
      .addScaledVector(direction.normalize(), distance);
    camera.lookAt(target);
    controls.current?.target.copy(target);
    controls.current?.update();
    invalidate();
  }, [view, bind, size, camera, invalidate]);
  useEffect(() => {
    const generator = new PMREMGenerator(gl),
      room = new RoomEnvironment();
    const environment = generator.fromScene(room, 0.04);
    const old = scene.environment,
      oldIntensity = scene.environmentIntensity;
    // The effect owns this mutable Three.js renderer resource.
    // oxlint-disable-next-line react/immutability
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.35;
    invalidate();
    return () => {
      scene.environment = old;
      scene.environmentIntensity = oldIntensity;
      environment.dispose();
      room.dispose();
      generator.dispose();
    };
  }, [scene, gl, invalidate]);
  return (
    <>
      <ambientLight intensity={0.18} />
      <directionalLight
        position={[-1.5, 2.4, 2]}
        color="#fff0db"
        intensity={2.3}
      />
      <directionalLight
        position={[1.8, 1.1, 1.2]}
        color="#d8e3f2"
        intensity={0.65}
      />
      <directionalLight
        position={[0.6, 1.8, -1.5]}
        color="#e5c299"
        intensity={3.2}
      />
    </>
  );
}
function RigOverlay({
  dealer,
  visible,
}: {
  dealer: DealerModelHandle | null;
  visible: boolean;
}) {
  const { scene, invalidate } = useThree();
  useEffect(() => {
    if (!dealer || !visible) return;
    const helper = new SkeletonHelper(dealer.bones.root);
    const material = Array.isArray(helper.material)
      ? helper.material[0]
      : helper.material;
    material.depthTest = false;
    material.transparent = true;
    material.opacity = 0.75;
    helper.renderOrder = 10;
    scene.add(helper);
    invalidate();
    return () => {
      scene.remove(helper);
      helper.dispose();
      invalidate();
    };
  }, [dealer, visible, scene, invalidate]);
  return null;
}
function Unavailable() {
  return (
    <p className={styles.unavailable} role="status">
      The dealer preview requires WebGL. Enable hardware acceleration to view
      the model.
    </p>
  );
}
class PreviewBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <Unavailable /> : this.props.children;
  }
}

/** Standalone inspection studio, separate from the model and eventual game scene. */
export default function DealerModelScene({ onBack }: { onBack?: () => void }) {
  const [view, setView] = useState<View>("full");
  const [pose, setPose] = useState<DealerPoseName>("ready");
  const [bones, setBones] = useState(false);
  const [dealer, setDealer] = useState<DealerModelHandle | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section className={styles.studio} aria-label="Dealer model studio">
      <header className={styles.header}>
        <button
          type="button"
          className={styles.back}
          onClick={() => onBack?.()}
          aria-label="Back to lobby"
        >
          ↖ <span>BLACK JACK</span>
        </button>
        <span className={styles.edition}>CHARACTER STUDY / 001</span>
      </header>
      <div className={styles.intro}>
        <p className={styles.eyebrow}>MEET YOUR DEALER</p>
        <h1 ref={heading} tabIndex={-1}>
          Elegance,
          <br />
          <em>in play.</em>
        </h1>
        <p className={styles.description}>
          Old-world elegance.
          <br />A steady hand at the table.
        </p>
        <div className={styles.swatches}>
          <i />
          <i />
          <i />
          <span>SILK · ESPRESSO · GOLD</span>
        </div>
      </div>
      <div className={styles.canvas}>
        <PreviewBoundary>
          <Canvas
            aria-label="Interactive 3D portrait of a female blackjack dealer with loose dark hair and a black dress"
            frameloop="demand"
            dpr={[1, 2]}
            camera={{
              position: [0.2, 0.55, 1.65],
              fov: 36,
              near: 0.01,
              far: 20,
            }}
            gl={{
              antialias: true,
              alpha: true,
              toneMapping: ACESFilmicToneMapping,
              toneMappingExposure: 1.05,
            }}
            fallback={<Unavailable />}
          >
            <Studio view={view} bind={pose === "bind"} />
            <DealerModel pose={DEALER_POSES[pose]} onReady={setDealer} />
            <RigOverlay dealer={dealer} visible={bones} />
          </Canvas>
        </PreviewBoundary>
      </div>
      <aside className={styles.annotation}>
        <span>01 / THE PORTRAIT</span>
        <p>
          Loose waves.
          <br />A little pearl.
          <br />
          Understated black.
        </p>
      </aside>
      <footer className={styles.footer}>
        <fieldset className={styles.controls} aria-label="Camera views">
          {(["full", "portrait", "profile"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={view === value}
              onClick={() => setView(value)}
            >
              {value === "full" ? "Upper body" : value}
            </button>
          ))}
        </fieldset>
        <div className={styles.rigControls}>
          <label>
            Pose{" "}
            <select
              value={pose}
              onChange={(event) => {
                const next = DEALER_POSE_NAMES.find(
                  (name) => name === event.target.value,
                );
                if (next) setPose(next);
              }}
            >
              <option value="ready">At the table</option>
              <option value="neutral">Neutral</option>
              <option value="bind">Bind pose</option>
            </select>
          </label>
          <button
            type="button"
            aria-pressed={bones}
            onClick={() => setBones(!bones)}
          >
            Show rig
          </button>
        </div>
        <p className={styles.hint}>
          DRAG TO ORBIT <span>·</span> SCROLL TO EXPLORE
        </p>
      </footer>
    </section>
  );
}
